import {
  CrossingKind,
  DesignStage,
  DraftingStyle,
  EngineeringPackage,
  EngineeringRuleParameter,
  EngineeringRuleProfile,
  HandholeNode,
  ParsedKmzData,
  RouteGeometry,
  ThrustBoringCrossing,
  TitleBlockStyle,
} from '../types/engineering';
import { getImmutableReferenceBlob } from './referenceBlobStore';
import type { ManagedReferenceRecord } from './referenceLibrary';

export type ChamberDesignStrategy = 'keep-supplied' | 'auto-space' | 'hybrid';

export interface AiPlannedCrossing {
  afterChainageMeters?: number;
  afterNodeId?: string;
  boreLengthMeters: number;
  pvcSpec: string;
  hdpeSpec?: string;
  roadCrossingLabel: string;
  crossingKind: CrossingKind;
}

export interface KmzDesignPlan {
  corridorUnderstanding: string;
  referencePatternsApplied: string[];
  questionsOrWarnings: string[];
  projectTitle: string;
  region: string;
  fibreCode: string;
  clientName: string;
  contractorName: string;
  drawnBy: string;
  stage: DesignStage;
  draftingStyle: DraftingStyle;
  titleBlockStyle: TitleBlockStyle;
  nodePrefix: string;
  cableSpec: string;
  fiberCount: number;
  hdpeSpec: string;
  hdpeDuctCount: number;
  trenchDepthMm: number;
  trenchWidthMm: number;
  chamberStrategy: ChamberDesignStrategy;
  targetSpacingMeters: number;
  chambersPerSheet: number;
  drumCapacityMeters: number;
  slackLoopMeters: number;
  jointSpliceSlackMeters: number;
  selectedReferenceIds: string[];
  brief: string;
  approveRuleProfile: boolean;
  approvedBy: string;
  plannedCrossings?: AiPlannedCrossing[];
}

export interface ReferenceAiPayload {
  id: string;
  name: string;
  region: string;
  fibreCode: string;
  stage: DesignStage;
  notes?: string;
  designFileName?: string;
  kmzFileName?: string;
  mimeType?: string;
  /** Base64 data for PDF or image reference originals (read-only copy). */
  inlineBase64?: string;
  /** Text/HTML/JSON excerpt for text-based reference originals. */
  textExcerpt?: string;
  /** Structured CAD characteristics extracted from the reference package. */
  cadSummary: {
    sheetCount: number;
    totalRouteMeters: number;
    nodeCount: number;
    nodePrefix?: string;
    draftingStyle?: DraftingStyle;
    titleBlockStyle?: TitleBlockStyle;
    cableSpec?: string;
    hdpeSpec?: string;
    trenchDepthMm?: number;
    trenchWidthMm?: number;
    averageChamberSpacingMeters?: number;
    jointBoxCount: number;
    crossingCount: number;
    sampleRoadNames: string[];
  };
}

function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Geodesically interpolates an exact (lat, lon) coordinate at `targetMeters`
 * along a real KMZ polyline. Strictly stays on the supplied route path.
 */
export function interpolatePointAlongPolyline(
  points: [number, number][],
  targetMeters: number
): [number, number] {
  if (points.length === 0) return [0, 0];
  if (points.length === 1 || targetMeters <= 0) return points[0];

  let traversed = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const segLen = haversineMeters(a[0], a[1], b[0], b[1]);
    if (segLen <= 0) continue;
    if (traversed + segLen >= targetMeters) {
      const t = Math.max(0, Math.min(1, (targetMeters - traversed) / segLen));
      return [
        Number((a[0] + (b[0] - a[0]) * t).toFixed(6)),
        Number((a[1] + (b[1] - a[1]) * t).toFixed(6)),
      ];
    }
    traversed += segLen;
  }

  const last = points[points.length - 1];
  return [Number(last[0].toFixed(6)), Number(last[1].toFixed(6))];
}

function parseFiberCountFromSpec(cableSpec: string): number {
  const m = cableSpec.match(/\b(\d{1,3})\s*(?:F|C|CORE|FIBRE|FIBER)\b/i);
  if (m) {
    const parsed = Number(m[1]);
    if (Number.isFinite(parsed) && parsed >= 2 && parsed <= 864) return parsed;
  }
  return 96;
}

function parseDuctCountFromSpec(hdpeSpec: string): number {
  const m = hdpeSpec.match(/\b(\d)\s*[x×*]/i) || hdpeSpec.match(/(\d)\s*way/i);
  if (m) {
    const parsed = Number(m[1]);
    if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 12) return parsed;
  }
  return 2;
}

function resolveNearestRoadName(
  lat: number,
  lon: number,
  roads: ParsedKmzData['roads'],
  fallback: string
): string {
  let best = fallback;
  let bestDist = 140;
  for (const r of roads) {
    for (const [rLat, rLon] of r.points) {
      const d = haversineMeters(lat, lon, rLat, rLon);
      if (d < bestDist) {
        bestDist = d;
        best = r.name;
      }
    }
  }
  return best;
}

/**
 * Computes sensible, non-hardcoded initial design defaults based strictly
 * on what was discovered inside the uploaded KMZ file.
 */
export function buildDefaultDesignPlan(
  kmz: ParsedKmzData,
  overrides?: Partial<KmzDesignPlan>
): KmzDesignPlan {
  const suppliedManholes = kmz.placemarks.filter((p) => p.inferredType === 'manhole');
  const suppliedSites = kmz.placemarks.filter((p) => p.inferredType === 'site');
  const isLongHaul = kmz.totalLengthMeters >= 10000;
  const defaultDraftingStyle: DraftingStyle = isLongHaul ? 'HIGHWAY_LONGHAUL' : 'VECTOR_URBAN';
  const defaultPrefix = isLongHaul ? 'MH' : 'HH';
  const defaultSpacing = isLongHaul ? 950 : 480;
  const defaultStrategy: ChamberDesignStrategy =
    suppliedManholes.length >= 2 ? 'keep-supplied' : 'auto-space';

  const cleanDocTitle = (
    kmz.documentName ||
    kmz.fileName.replace(/\.(kmz|kml)$/i, '')
  )
    .replace(/[_]+/g, ' ')
    .trim();

  const defaultFibreCode =
    suppliedSites.length >= 2
      ? suppliedSites
          .slice(0, 4)
          .map((s) => s.name.replace(/[^A-Za-z0-9_-]+/g, '').slice(0, 12).toUpperCase())
          .filter(Boolean)
          .join(' – ')
      : cleanDocTitle.toUpperCase().slice(0, 32);

  const warnings: string[] = [];
  if (suppliedManholes.length === 0) {
    warnings.push(
      `No manhole/handhole pins were found in "${kmz.fileName}". Chambers will be placed automatically along the exact KMZ route at ${defaultSpacing}m intervals.`
    );
  }
  if (kmz.roads.length === 0) {
    warnings.push(
      'No separate road polylines were detected in the KMZ; route leg names will be used as corridor labels until edited.'
    );
  }
  if (suppliedSites.length < 2) {
    warnings.push(
      'Fewer than 2 site pins were found; route start and end coordinates will serve as A-End / B-End terminals.'
    );
  }

  return {
    corridorUnderstanding: `Parsed "${kmz.fileName}" containing ${kmz.polylines.length} route leg(s) totaling ${(kmz.totalLengthMeters / 1000).toFixed(2)} km, ${suppliedSites.length} site(s), ${suppliedManholes.length} supplied chamber(s), ${kmz.roads.length} traced road(s), and ${kmz.crossings.length} crossing(s).`,
    referencePatternsApplied: [],
    questionsOrWarnings: warnings,
    projectTitle: cleanDocTitle || 'New Fiber Optic Route',
    region: '',
    fibreCode: defaultFibreCode,
    clientName: '',
    contractorName: '',
    drawnBy: '',
    stage: 'LLD',
    draftingStyle: defaultDraftingStyle,
    titleBlockStyle: 'CUSTOM',
    nodePrefix: defaultPrefix,
    cableSpec: 'GYFTY 96F G.652D',
    fiberCount: 96,
    hdpeSpec: '2×Ø40mm HDPE',
    hdpeDuctCount: 2,
    trenchDepthMm: isLongHaul ? 1200 : 900,
    trenchWidthMm: 300,
    chamberStrategy: defaultStrategy,
    targetSpacingMeters: defaultSpacing,
    chambersPerSheet: 3,
    drumCapacityMeters: 3000,
    slackLoopMeters: 30,
    jointSpliceSlackMeters: 40,
    selectedReferenceIds: [],
    brief: '',
    approveRuleProfile: true,
    approvedBy: 'Design Engineer',
    ...overrides,
  };
}

function makeRuleParam(
  value: number,
  unit: string,
  approved: boolean,
  approvedBy: string,
  nowIso: string,
  note: string
): EngineeringRuleParameter<number> {
  return approved
    ? {
        value,
        unit,
        status: 'engineer_approved',
        sourceEvidence: [],
        approvedBy: approvedBy || 'Design Engineer',
        approvedAt: nowIso,
        note,
      }
    : {
        value,
        unit,
        status: 'candidate_unapproved',
        sourceEvidence: [],
        note,
      };
}

function buildRuleProfileFromPlan(plan: KmzDesignPlan, kmzFileName: string): EngineeringRuleProfile {
  const nowIso = new Date().toISOString();
  const approved = Boolean(plan.approveRuleProfile);
  const approver = plan.approvedBy.trim() || plan.drawnBy.trim() || 'Design Engineer';
  const note = approved
    ? 'Confirmed in KMZ Design Studio before generating sheets'
    : 'Candidate parameter from KMZ Design Studio (awaiting sign-off)';

  const nominalSpan = Math.max(50, Math.round(plan.targetSpacingMeters * 1.04));
  const fiberCount = Math.max(2, Math.round(plan.fiberCount || parseFiberCountFromSpec(plan.cableSpec)));
  const ductCount = Math.max(1, Math.round(plan.hdpeDuctCount || parseDuctCountFromSpec(plan.hdpeSpec)));

  return {
    profileId: `design-profile-${kmzFileName.replace(/[^a-zA-Z0-9._-]/g, '-')}-${Date.now().toString(36)}`,
    version: 1,
    name: `${plan.projectTitle || 'Project'} (${plan.stage}) Rules`,
    scope: {
      region: plan.region.trim() || 'Project Corridor',
      stage: plan.stage,
    },
    createdBy: approver,
    createdAt: nowIso,
    parameters: {
      construction: {
        trenchWidthMm: makeRuleParam(Math.max(150, plan.trenchWidthMm || 300), 'mm', approved, approver, nowIso, note),
        trenchDepthMm: makeRuleParam(Math.max(400, plan.trenchDepthMm || 900), 'mm', approved, approver, nowIso, note),
        hdpeDuctCount: makeRuleParam(ductCount, 'ducts', approved, approver, nowIso, note),
        fiberCount: makeRuleParam(fiberCount, 'fibres', approved, approver, nowIso, note),
      },
      cable: {
        jointPlacementMode: approved
          ? {
              value: 'auto',
              unit: 'mode',
              status: 'engineer_approved',
              sourceEvidence: [],
              approvedBy: approver,
              approvedAt: nowIso,
              note,
            }
          : {
              value: 'auto',
              unit: 'mode',
              status: 'candidate_unapproved',
              sourceEvidence: [],
              note,
            },
        nominalSpanMeters: makeRuleParam(nominalSpan, 'm', approved, approver, nowIso, note),
        effectiveTrenchSpacingMeters: makeRuleParam(Math.max(50, Math.round(plan.targetSpacingMeters)), 'm', approved, approver, nowIso, note),
        drumLengthMeters: makeRuleParam(Math.max(500, Math.round(plan.drumCapacityMeters)), 'm', approved, approver, nowIso, note),
        chamberSlackMeters: makeRuleParam(Math.max(0, Math.round(plan.slackLoopMeters)), 'm', approved, approver, nowIso, note),
        slackEveryNChambers: makeRuleParam(2, 'chambers', approved, approver, nowIso, note),
        jointSpliceSlackMeters: makeRuleParam(Math.max(0, Math.round(plan.jointSpliceSlackMeters)), 'm', approved, approver, nowIso, note),
        odfSiteSlackMeters: makeRuleParam(50, 'm', approved, approver, nowIso, note),
        trenchSagPercent: makeRuleParam(3, '%', approved, approver, nowIso, note),
        drumSafetyReserveMeters: makeRuleParam(150, 'm', approved, approver, nowIso, note),
      },
      optical: {
        attenuation1310DbPerKm: makeRuleParam(0.35, 'dB/km', approved, approver, nowIso, note),
        attenuation1550DbPerKm: makeRuleParam(0.22, 'dB/km', approved, approver, nowIso, note),
        spliceLossDb: makeRuleParam(0.08, 'dB/splice', approved, approver, nowIso, note),
        connectorLossDb: makeRuleParam(0.5, 'dB/connector', approved, approver, nowIso, note),
        connectorPairsPerLink: makeRuleParam(2, 'pairs', approved, approver, nowIso, note),
        safetyMarginDb: makeRuleParam(3, 'dB', approved, approver, nowIso, note),
        maximumLoss1310Db: makeRuleParam(24, 'dB', approved, approver, nowIso, note),
        maximumLoss1550Db: makeRuleParam(24, 'dB', approved, approver, nowIso, note),
        fibersPerTube: makeRuleParam(12, 'fibres/tube', approved, approver, nowIso, note),
        routeConnectionToleranceMeters: makeRuleParam(25, 'm', approved, approver, nowIso, note),
        ringClosureToleranceMeters: makeRuleParam(50, 'm', approved, approver, nowIso, note),
      },
      boq: {
        hdpeAllowancePercent: makeRuleParam(5, '%', approved, approver, nowIso, note),
        ductCouplerSpacingMeters: makeRuleParam(100, 'm', approved, approver, nowIso, note),
        minimumDuctCouplers: makeRuleParam(2, 'couplers', approved, approver, nowIso, note),
        ductEntriesPerChamber: makeRuleParam(2, 'entries', approved, approver, nowIso, note),
        routeMarkerSpacingMeters: makeRuleParam(200, 'm', approved, approver, nowIso, note),
        routeMarkersPerCrossing: makeRuleParam(2, 'markers', approved, approver, nowIso, note),
        minimumRouteMarkers: makeRuleParam(4, 'markers', approved, approver, nowIso, note),
        sandBeddingDepthMeters: makeRuleParam(0.15, 'm', approved, approver, nowIso, note),
      },
    },
  };
}

/**
 * Generates exact geodesic chamber chainages along a single RouteGeometry.
 */
function buildAutoSpacedChainages(totalLenMeters: number, spacingMeters: number): number[] {
  const safeSpacing = Math.max(50, Math.min(2500, Math.round(spacingMeters)));
  if (totalLenMeters <= safeSpacing * 0.7) {
    return totalLenMeters <= 40 ? [0] : [0, Math.round(totalLenMeters)];
  }

  const chainages: number[] = [0];
  let cursor = safeSpacing;
  while (cursor < totalLenMeters - Math.min(120, safeSpacing * 0.35)) {
    chainages.push(Math.round(cursor));
    cursor += safeSpacing;
  }
  chainages.push(Math.round(totalLenMeters));
  return chainages;
}

/**
 * Applies a reviewed/AI-planned KmzDesignPlan onto a raw baseline EngineeringPackage:
 * 1. Places missing chambers strictly along exact KMZ RouteGeometry coordinates
 * 2. Paginates all chambers cleanly into 2–4 chambers per Strip Map sheet
 * 3. Allocates drum-boundary Joint Boxes (JO1..JOn) & computes realistic route cable lengths
 * 4. Re-links sites, landmarks, and crossings to the final chamber IDs
 * 5. Replaces generic placeholders with real confirmed project specs & rule profile
 */
export function applyDesignPlanToPackage(
  baselinePkg: EngineeringPackage,
  kmz: ParsedKmzData,
  plan: KmzDesignPlan
): EngineeringPackage {
  const prefix = (plan.nodePrefix || 'HH').trim().toUpperCase() || 'HH';
  const chambersPerSheet = Math.max(2, Math.min(4, Math.round(plan.chambersPerSheet || 3)));
  const spacingMeters = Math.max(50, Math.round(plan.targetSpacingMeters || 480));
  const drumLimitMeters = Math.max(500, Math.round(plan.drumCapacityMeters || 3000));
  const effectiveDrumThreshold = Math.max(300, drumLimitMeters - 150);
  const slackPerLoop = Math.max(0, Math.round(plan.slackLoopMeters ?? 30));
  const jointSpliceSlack = Math.max(0, Math.round(plan.jointSpliceSlackMeters ?? 40));

  const firstFallbackPt = baselinePkg.polyline[0];
  const routeGeometries: RouteGeometry[] =
    baselinePkg.routeGeometries && baselinePkg.routeGeometries.length > 0
      ? baselinePkg.routeGeometries
      : [
          {
            id: 'route-geo-1',
            name: kmz.documentName || 'Main Corridor',
            folderPath: [],
            points: baselinePkg.polyline,
            originalCoordinates: baselinePkg.polyline.map(([lat, lon]) => ({ lat, lon })),
            lengthMeters: baselinePkg.kmzOriginalLengthMeters || 0,
            utmZone: firstFallbackPt ? Math.floor((firstFallbackPt[1] + 180) / 6) + 1 : 31,
            hemisphere: firstFallbackPt && firstFallbackPt[0] < 0 ? 'S' : 'N',
            connectedToPrevious: true,
            gapFromPreviousMeters: 0,
            assetStatus: 'supplied',
            source: 'kmz',
          },
        ];

  const existingByRoute = new Map<string, HandholeNode[]>();
  for (const rg of routeGeometries) {
    existingByRoute.set(rg.id, []);
  }
  for (const n of baselinePkg.nodes) {
    const targetId = n.routeGeometryId && existingByRoute.has(n.routeGeometryId)
      ? n.routeGeometryId
      : routeGeometries[0]?.id;
    if (targetId) {
      existingByRoute.get(targetId)!.push(n);
    }
  }

  const finalNodes: HandholeNode[] = [];
  let runningCumulativeBase = 0;
  let globalSheetGroup = 1;
  let globalJointIndex = 0;

  // Track cable consumption per routeGeometry for accurate route segment cable lengths
  const routeCableTotals = new Map<string, number>();

  for (const rg of routeGeometries) {
    const suppliedOnLeg = [...(existingByRoute.get(rg.id) || [])].sort(
      (a, b) => (a.legChainageMeters ?? a.cumulativeMeters) - (b.legChainageMeters ?? b.cumulativeMeters)
    );
    const legFallbackRoad = kmz.roads[0]?.name || rg.name || plan.region || 'Corridor Route';

    interface CandidateNode {
      legChainage: number;
      lat: number;
      lon: number;
      roadName: string;
      supplied?: HandholeNode;
    }

    const candidates: CandidateNode[] = [];

    if (
      plan.chamberStrategy === 'auto-space' ||
      (plan.chamberStrategy === 'hybrid' && suppliedOnLeg.length === 0)
    ) {
      const chainages = buildAutoSpacedChainages(rg.lengthMeters, spacingMeters);
      for (const ch of chainages) {
        const [lat, lon] = interpolatePointAlongPolyline(rg.points, ch);
        candidates.push({
          legChainage: ch,
          lat,
          lon,
          roadName: resolveNearestRoadName(lat, lon, kmz.roads, legFallbackRoad),
        });
      }
    } else if (plan.chamberStrategy === 'hybrid' && suppliedOnLeg.length > 0) {
      // Keep every supplied chamber and fill large gaps (> 1.75 * target spacing) along exact polyline
      let prevCh = 0;
      for (const sup of suppliedOnLeg) {
        const supCh = Math.max(0, Math.min(rg.lengthMeters, sup.legChainageMeters ?? sup.cumulativeMeters));
        const gap = supCh - prevCh;
        if (gap > spacingMeters * 1.75) {
          const fillCount = Math.floor(gap / spacingMeters);
          const step = gap / (fillCount + 1);
          for (let k = 1; k <= fillCount; k++) {
            const fillCh = Math.round(prevCh + step * k);
            const [lat, lon] = interpolatePointAlongPolyline(rg.points, fillCh);
            candidates.push({
              legChainage: fillCh,
              lat,
              lon,
              roadName: resolveNearestRoadName(lat, lon, kmz.roads, legFallbackRoad),
            });
          }
        }
        candidates.push({
          legChainage: Math.round(supCh),
          lat: sup.lat,
          lon: sup.lon,
          roadName: sup.roadName || resolveNearestRoadName(sup.lat, sup.lon, kmz.roads, legFallbackRoad),
          supplied: sup,
        });
        prevCh = supCh;
      }
      if (rg.lengthMeters - prevCh > spacingMeters * 1.5) {
        const gap = rg.lengthMeters - prevCh;
        const fillCount = Math.max(1, Math.floor(gap / spacingMeters));
        const step = gap / fillCount;
        for (let k = 1; k <= fillCount; k++) {
          const fillCh = Math.round(Math.min(rg.lengthMeters, prevCh + step * k));
          const [lat, lon] = interpolatePointAlongPolyline(rg.points, fillCh);
          candidates.push({
            legChainage: fillCh,
            lat,
            lon,
            roadName: resolveNearestRoadName(lat, lon, kmz.roads, legFallbackRoad),
          });
        }
      }
    } else {
      // keep-supplied
      for (const sup of suppliedOnLeg) {
        const supCh = Math.max(0, Math.min(rg.lengthMeters, sup.legChainageMeters ?? sup.cumulativeMeters));
        candidates.push({
          legChainage: Math.round(supCh),
          lat: sup.lat,
          lon: sup.lon,
          roadName: sup.roadName || resolveNearestRoadName(sup.lat, sup.lon, kmz.roads, legFallbackRoad),
          supplied: sup,
        });
      }
    }

    candidates.sort((a, b) => a.legChainage - b.legChainage);

    // Assign IDs, intervals, proper 2-4 chamber/sheet pagination, and deterministic drum-boundary Joint Boxes
    let prevLegCh = 0;
    let drumCableUsed = 50; // Initial ODF site entry slack
    let totalLegCable = 100; // A-End + B-End ODF entry slack (50m each)
    let legSheetOffset = 0;

    candidates.forEach((cand, localIdx) => {
      const interval = localIdx === 0 ? Math.round(cand.legChainage) : Math.max(0, Math.round(cand.legChainage - prevLegCh));
      prevLegCh = cand.legChainage;

      const spanCable = Math.round(interval * 1.03); // 3% trench sag
      const hasChamberSlack = localIdx > 0 && localIdx % 2 === 0;
      const chamberSlack = hasChamberSlack ? slackPerLoop : 0;

      let isJoint = Boolean(cand.supplied?.isJointBox);
      if (
        !isJoint &&
        localIdx > 0 &&
        localIdx < candidates.length - 1 &&
        drumCableUsed + spanCable + chamberSlack >= effectiveDrumThreshold
      ) {
        isJoint = true;
      }

      if (isJoint) {
        globalJointIndex += 1;
        totalLegCable += spanCable + jointSpliceSlack;
        drumCableUsed = Math.round(jointSpliceSlack / 2);
      } else {
        totalLegCable += spanCable + chamberSlack;
        drumCableUsed += spanCable + chamberSlack;
      }

      const globalIdx = finalNodes.length + 1;
      const sheetGroup = globalSheetGroup + Math.floor(localIdx / chambersPerSheet);
      legSheetOffset = Math.max(legSheetOffset, Math.floor(localIdx / chambersPerSheet) + 1);

      const jointCode = isJoint
        ? cand.supplied?.jointCode || `JO${globalJointIndex}`
        : undefined;
      const jointSerial = isJoint
        ? cand.supplied?.jointSerial || String(globalJointIndex).padStart(3, '0')
        : undefined;

      finalNodes.push({
        ...(cand.supplied || {}),
        id: `${prefix}${String(globalIdx).padStart(2, '0')}`,
        intervalMeters: interval,
        cumulativeMeters: Math.round(runningCumulativeBase + cand.legChainage),
        legChainageMeters: Math.round(cand.legChainage),
        lat: cand.lat,
        lon: cand.lon,
        isJointBox: isJoint,
        jointCode,
        jointSerial,
        slackMeters: isJoint ? jointSpliceSlack : chamberSlack || undefined,
        roadName: cand.roadName,
        sheetGroup,
        nodeType: isJoint
          ? 'JOINT_BOX'
          : prefix === 'MH'
            ? 'MANHOLE'
            : 'HANDHOLE',
        verified: cand.supplied ? cand.supplied.verified : false,
        assetStatus: cand.supplied ? cand.supplied.assetStatus || 'supplied' : 'proposed',
        isAutoGenerated: !cand.supplied,
        routeGeometryId: rg.id,
      });
    });

    routeCableTotals.set(rg.id, Math.max(Math.round(rg.lengthMeters), Math.round(totalLegCable)));
    if (candidates.length > 0) {
      globalSheetGroup += legSheetOffset;
    }
    runningCumulativeBase += rg.lengthMeters;
  }

  // Re-link sites to nearest final chamber on the same RouteGeometry
  const relinkedSites = baselinePkg.sites.map((s) => {
    const legNodes = finalNodes.filter((n) => n.routeGeometryId === s.routeGeometryId);
    const pool = legNodes.length > 0 ? legNodes : finalNodes;
    let bestId = pool[0]?.id;
    let bestDist = Infinity;
    for (const n of pool) {
      const d = haversineMeters(s.lat, s.lon, n.lat, n.lon);
      if (d < bestDist) {
        bestDist = d;
        bestId = n.id;
      }
    }
    return { ...s, nearNodeId: bestId };
  });

  // Re-link landmarks to nearest final chamber
  const relinkedLandmarks = baselinePkg.landmarks.map((lm) => {
    if (typeof lm.lat !== 'number' || typeof lm.lon !== 'number') return lm;
    const legNodes = finalNodes.filter((n) => n.routeGeometryId === lm.routeGeometryId);
    const pool = legNodes.length > 0 ? legNodes : finalNodes;
    let bestId = pool[0]?.id || lm.nearNodeId;
    let bestDist = Infinity;
    for (const n of pool) {
      const d = haversineMeters(lm.lat, lm.lon, n.lat, n.lon);
      if (d < bestDist) {
        bestDist = d;
        bestId = n.id;
      }
    }
    return { ...lm, nearNodeId: bestId };
  });

  // Re-link supplied crossings, or map AI-planned crossings if none were pinned in KMZ
  const relinkedCrossings: ThrustBoringCrossing[] =
    baselinePkg.crossings.length > 0
      ? baselinePkg.crossings.map((cx) => {
          if (typeof cx.lat !== 'number' || typeof cx.lon !== 'number') return cx;
          const legNodes = finalNodes.filter((n) => n.routeGeometryId === cx.routeGeometryId);
          const pool = legNodes.length > 0 ? legNodes : finalNodes;
          let bestId = pool[0]?.id || cx.afterNodeId;
          let bestDist = Infinity;
          for (const n of pool) {
            const d = haversineMeters(cx.lat, cx.lon, n.lat, n.lon);
            if (d < bestDist) {
              bestDist = d;
              bestId = n.id;
            }
          }
          return { ...cx, afterNodeId: bestId };
        })
      : (plan.plannedCrossings || [])
          .filter((pc) => Boolean(pc && pc.roadCrossingLabel))
          .map((pc, idx) => {
            let targetNode =
              (pc.afterNodeId && finalNodes.find((n) => n.id === pc.afterNodeId)) || undefined;
            if (!targetNode && typeof pc.afterChainageMeters === 'number') {
              targetNode = finalNodes.reduce<HandholeNode | undefined>((best, curr) => {
                if (!best) return curr;
                return Math.abs(curr.cumulativeMeters - pc.afterChainageMeters!) <
                  Math.abs(best.cumulativeMeters - pc.afterChainageMeters!)
                  ? curr
                  : best;
              }, undefined);
            }
            const resolvedNode = targetNode || finalNodes[Math.min(idx, Math.max(0, finalNodes.length - 1))];
            return {
              id: `cx-plan-${idx + 1}`,
              afterNodeId: resolvedNode?.id || `${prefix}01`,
              boreLengthMeters: Math.max(4, Math.round(pc.boreLengthMeters || 12)),
              pvcSpec: pc.pvcSpec || 'Ø110mm PVC Sleeve',
              hdpeSpec: pc.hdpeSpec || plan.hdpeSpec || undefined,
              roadCrossingLabel: pc.roadCrossingLabel,
              crossingKind: pc.crossingKind || (plan.draftingStyle === 'HIGHWAY_LONGHAUL' ? 'ROAD_CROSSING' : 'THRUSTBORING'),
              routeGeometryId: resolvedNode?.routeGeometryId,
              source: 'suggested' as const,
              assetStatus: 'proposed' as const,
            };
          });

  // Update route segment cable lengths proportionally per RouteGeometry
  const routeLenSumsByGeo = new Map<string, number>();
  for (const r of baselinePkg.routes) {
    const key = r.routeGeometryId || routeGeometries[0]?.id || 'route-geo-1';
    routeLenSumsByGeo.set(key, (routeLenSumsByGeo.get(key) || 0) + (r.lengthMeters || 0));
  }

  const updatedRoutes = baselinePkg.routes.map((r) => {
    const key = r.routeGeometryId || routeGeometries[0]?.id || 'route-geo-1';
    const geoCable = routeCableTotals.get(key);
    const geoRouteLenSum = routeLenSumsByGeo.get(key) || r.lengthMeters || 1;
    const cableLengthMeters =
      geoCable && r.lengthMeters > 0
        ? Math.max(r.lengthMeters, Math.round((geoCable * r.lengthMeters) / geoRouteLenSum))
        : Math.round(r.lengthMeters * 1.06);
    return {
      ...r,
      cableType: plan.cableSpec.trim() || r.cableType || 'GYFTY 96F G.652D',
      cableLengthMeters,
    };
  });

  const cleanClient = plan.clientName.trim();
  const cleanContractor = plan.contractorName.trim();
  const cleanRegion = plan.region.trim();
  const cleanTitle = plan.projectTitle.trim() || baselinePkg.meta.projectTitle;
  const cleanFibreCode = plan.fibreCode.trim() || baselinePkg.meta.fibreCode;
  const cleanDrawnBy =
    plan.drawnBy.trim() || (cleanContractor ? cleanContractor.split(/\s+/)[0].toUpperCase() : '');

  const ruleProfile = buildRuleProfileFromPlan(plan, kmz.fileName);

  const qaIssues = plan.questionsOrWarnings.map((w, idx) => ({
    id: `qa-intake-${idx + 1}`,
    severity: 'info' as const,
    sheetRef: 'PROJECT',
    category: 'Title Block' as const,
    title: 'Design Intake Note',
    description: w,
    suggestedFix: 'Review on the corresponding CAD sheet or 3D Globe and adjust as needed.',
    resolved: false,
  }));

  return {
    ...baselinePkg,
    updatedAt: new Date().toISOString(),
    meta: {
      ...baselinePkg.meta,
      projectTitle: cleanTitle,
      stage: plan.stage,
      region: cleanRegion.toUpperCase(),
      fibreCode: cleanFibreCode,
      clientName: cleanClient,
      partnerName: cleanContractor,
      contractorName: cleanContractor,
      drawnBy: cleanDrawnBy,
      cableSpec: plan.cableSpec.trim() || 'GYFTY 96F G.652D',
      hdpeSpec: plan.hdpeSpec.trim() || '2×Ø40mm HDPE',
      trenchDepthMm: Math.max(400, Math.round(plan.trenchDepthMm || 900)),
      trenchWidthMm: Math.max(150, Math.round(plan.trenchWidthMm || 300)),
      titleBlockStyle: plan.titleBlockStyle,
      draftingStyle: plan.draftingStyle,
      nodePrefix: prefix,
      distributionStyle:
        plan.draftingStyle === 'HIGHWAY_LONGHAUL' ? 'STACKED_WITH_LENGTHS' : 'INLINE',
    },
    routes: updatedRoutes,
    sites: relinkedSites,
    nodes: finalNodes,
    crossings: relinkedCrossings,
    landmarks: relinkedLandmarks,
    qaIssues,
    engineeringRuleProfile: ruleProfile,
  };
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/**
 * Reads selected user-uploaded Reference Designs strictly read-only from IndexedDB
 * (never modifying them) and prepares compact multimodal payloads so Gemini can
 * study the user's exact PDFs, images, HTML drawings, or CAD structures.
 */
export async function prepareReferencePayloadsForAi(
  references: ManagedReferenceRecord[]
): Promise<ReferenceAiPayload[]> {
  const MAX_INLINE_BYTES = 4 * 1024 * 1024; // 4 MB cap per binary ref for fast API calls
  const MAX_REFS = 3;
  const selected = references.slice(0, MAX_REFS);
  const payloads: ReferenceAiPayload[] = [];

  for (const ref of selected) {
    const intervals = ref.pkg.nodes
      .map((n) => n.intervalMeters)
      .filter((v) => Number.isFinite(v) && v > 0);
    const avgSpacing =
      intervals.length > 0
        ? Math.round(intervals.reduce((s, v) => s + v, 0) / intervals.length)
        : undefined;

    const payload: ReferenceAiPayload = {
      id: ref.id,
      name: ref.name,
      region: ref.region,
      fibreCode: ref.fibreCode,
      stage: ref.stage,
      notes: ref.notes,
      designFileName: ref.designFileName,
      kmzFileName: ref.kmzFileName,
      mimeType: ref.designMimeType,
      cadSummary: {
        sheetCount: ref.sheetCount,
        totalRouteMeters: ref.totalRouteMeters,
        nodeCount: ref.nodeCount,
        nodePrefix: ref.pkg.meta.nodePrefix,
        draftingStyle: ref.pkg.meta.draftingStyle,
        titleBlockStyle: ref.pkg.meta.titleBlockStyle,
        cableSpec: ref.pkg.meta.cableSpec,
        hdpeSpec: ref.pkg.meta.hdpeSpec,
        trenchDepthMm: ref.pkg.meta.trenchDepthMm || undefined,
        trenchWidthMm: ref.pkg.meta.trenchWidthMm || undefined,
        averageChamberSpacingMeters: avgSpacing,
        jointBoxCount: ref.pkg.nodes.filter((n) => n.isJointBox).length,
        crossingCount: ref.pkg.crossings.length,
        sampleRoadNames: Array.from(
          new Set(ref.pkg.nodes.map((n) => n.roadName).filter(Boolean))
        ).slice(0, 6),
      },
    };

    if (ref.designBlobId) {
      try {
        const stored = await getImmutableReferenceBlob(ref.designBlobId);
        if (stored) {
          payload.mimeType = stored.mimeType;
          const lower = stored.fileName.toLowerCase();
          if (
            stored.mimeType.startsWith('text/') ||
            stored.mimeType.includes('json') ||
            stored.mimeType.includes('svg') ||
            lower.endsWith('.html') ||
            lower.endsWith('.htm') ||
            lower.endsWith('.json') ||
            lower.endsWith('.svg')
          ) {
            const text = await stored.blob.text();
            payload.textExcerpt = text.slice(0, 20000);
          } else if (
            (stored.mimeType === 'application/pdf' || stored.mimeType.startsWith('image/')) &&
            stored.sizeBytes <= MAX_INLINE_BYTES
          ) {
            const buf = await stored.blob.arrayBuffer();
            payload.inlineBase64 = arrayBufferToBase64(buf);
          }
        }
      } catch {
        // Proceed with structured metadata summary if blob cannot be read
      }
    }

    payloads.push(payload);
  }

  return payloads;
}
