import {
  BoqLineItem,
  BoqReport,
  CableCalculatorConfig,
  CableDrumPlan,
  DrumSection,
  EngineeringPackage,
  HandholeNode,
  NetworkTopologyReport,
  NodeCableAllocation,
  OpticalLinkBudget,
  SpacingPresetId,
  SpliceScheduleEntry,
  TopologyJunction,
} from '../types/engineering';
import { haversineMeters } from './kmzParser';
import { projectPointOntoRoute } from './utmGeometry';

/**
 * Standard TIA-598-C 12-color fiber optic identification order.
 */
export const TIA_598_COLORS: ReadonlyArray<{ name: string; hex: string }> = [
  { name: 'Blue', hex: '#2563eb' },
  { name: 'Orange', hex: '#ea580c' },
  { name: 'Green', hex: '#16a34a' },
  { name: 'Brown', hex: '#92400e' },
  { name: 'Slate', hex: '#64748b' },
  { name: 'White', hex: '#f8fafc' },
  { name: 'Red', hex: '#dc2626' },
  { name: 'Black', hex: '#0f172a' },
  { name: 'Yellow', hex: '#eab308' },
  { name: 'Violet', hex: '#7c3aed' },
  { name: 'Rose', hex: '#ec4899' },
  { name: 'Aqua', hex: '#06b6d4' },
];

export interface SpacingPresetOption {
  id: SpacingPresetId;
  label: string;
  shortLabel: string;
  nominalSpanMeters: number;
  effectiveTrenchSpacingMeters: number;
  chamberSlackMeters: number;
  slackEveryNChambers: number;
  description: string;
}

/**
 * Field-calibrated spacing presets matching real OSP practice:
 * - 480m trench spacing represents a 500m cable span (+20m chamber slack/drop)
 * - 450m trench spacing represents a 500m cable span (+50m chamber slack/drop)
 * - 950m trench spacing represents a 1,000m cable span (+50m chamber slack/drop)
 */
export const FIELD_SPACING_PRESETS: ReadonlyArray<SpacingPresetOption> = [
  {
    id: '480_FOR_500',
    label: '480 m trench → 500 m cable span (20 m chamber slack)',
    shortLabel: '480 m (rep. 500 m)',
    nominalSpanMeters: 500,
    effectiveTrenchSpacingMeters: 480,
    chamberSlackMeters: 20,
    slackEveryNChambers: 1,
    description: 'Standard urban/metro duct spacing with 20 m slack loop per chamber.',
  },
  {
    id: '450_FOR_500',
    label: '450 m trench → 500 m cable span (50 m chamber slack)',
    shortLabel: '450 m (rep. 500 m)',
    nominalSpanMeters: 500,
    effectiveTrenchSpacingMeters: 450,
    chamberSlackMeters: 50,
    slackEveryNChambers: 1,
    description: 'High-maintenance metro spacing with 50 m service coil per chamber.',
  },
  {
    id: '950_FOR_1000',
    label: '950 m trench → 1,000 m cable span (50 m chamber slack)',
    shortLabel: '950 m (rep. 1,000 m)',
    nominalSpanMeters: 1000,
    effectiveTrenchSpacingMeters: 950,
    chamberSlackMeters: 50,
    slackEveryNChambers: 1,
    description: 'Highway / long-haul spacing where 950 m trench equals 1,000 m cable.',
  },
];

export const DEFAULT_CABLE_CALCULATOR_CONFIG: CableCalculatorConfig = {
  presetId: '480_FOR_500',
  nominalSpanMeters: 500,
  effectiveTrenchSpacingMeters: 480,
  drumLengthMeters: 3000,
  chamberSlackMeters: 20,
  slackEveryNChambers: 1,
  jointSpliceSlackMeters: 30,
  odfSiteSlackMeters: 30,
  trenchSagPercent: 1.5,
  drumSafetyReserveMeters: 50,
};

export function createConfigFromPreset(
  presetId: SpacingPresetId,
  overrides?: Partial<CableCalculatorConfig>
): CableCalculatorConfig {
  const preset = FIELD_SPACING_PRESETS.find((p) => p.id === presetId);
  if (!preset) {
    return {
      ...DEFAULT_CABLE_CALCULATOR_CONFIG,
      presetId: 'CUSTOM',
      ...overrides,
    };
  }
  return {
    ...DEFAULT_CABLE_CALCULATOR_CONFIG,
    presetId: preset.id,
    nominalSpanMeters: preset.nominalSpanMeters,
    effectiveTrenchSpacingMeters: preset.effectiveTrenchSpacingMeters,
    chamberSlackMeters: preset.chamberSlackMeters,
    slackEveryNChambers: preset.slackEveryNChambers,
    ...overrides,
  };
}

/** Extracts fiber core count (e.g., 24, 48, 96, 144, 288) from a cable spec string. */
export function parseFiberCount(cableSpec: string): number {
  const match = cableSpec.match(/(\d{1,3})\s*(?:F|C|CORE|FIBRE|FIBER)\b/i);
  if (match) {
    const n = Number(match[1]);
    if (Number.isFinite(n) && n >= 4 && n <= 864) return n;
  }
  return 96;
}

/**
 * Deterministic Cable Length, Chamber Slack & Drum Joint Placement Calculator.
 * Computes exact cable consumption along every independent RouteGeometry:
 * - Physical trench span * (1 + sag%)
 * - Site ODF riser/rack slack at A-End, B-End, and intermediate ODF chambers
 * - Normal chamber maintenance slack coils (every N chambers)
 * - Predicted Joint Box (JO1, JO2, ...) placement at the last feasible chamber
 *   before cumulative cable consumption exceeds `drumLengthMeters - drumSafetyReserveMeters`.
 */
export function calculateCableAndDrumPlan(
  pkg: EngineeringPackage,
  inputConfig?: Partial<CableCalculatorConfig>
): CableDrumPlan {
  const config: CableCalculatorConfig = {
    ...DEFAULT_CABLE_CALCULATOR_CONFIG,
    ...(pkg.cableConfig || {}),
    ...(inputConfig || {}),
  };

  const drumCap = Math.max(500, Math.round(config.drumLengthMeters));
  const reserve = Math.max(0, Math.min(drumCap * 0.25, Math.round(config.drumSafetyReserveMeters)));
  const usableDrumCap = Math.max(400, drumCap - reserve);
  const sagFactor = 1 + Math.max(0, config.trenchSagPercent) / 100;
  const chamberSlack = Math.max(0, Math.round(config.chamberSlackMeters));
  const slackEveryN = Math.max(1, Math.round(config.slackEveryNChambers));
  const jointSlack = Math.max(0, Math.round(config.jointSpliceSlackMeters));
  const halfJointSlack = Math.round(jointSlack / 2);
  const odfSlack = Math.max(0, Math.round(config.odfSiteSlackMeters));

  const siteNodeIds = new Set(
    pkg.sites.filter((s) => s.hasOdf && s.nearNodeId).map((s) => s.nearNodeId!)
  );

  // Partition nodes by independent RouteGeometry so disconnected legs never share one continuous drum pull
  const routeGroups: Array<{ routeGeometryId: string; nodes: HandholeNode[] }> = [];
  if (pkg.routeGeometries && pkg.routeGeometries.length > 0) {
    for (const rg of pkg.routeGeometries) {
      const legNodes = pkg.nodes.filter((n) => n.routeGeometryId === rg.id);
      if (legNodes.length > 0) {
        routeGroups.push({ routeGeometryId: rg.id, nodes: legNodes });
      }
    }
    const assignedIds = new Set(routeGroups.flatMap((g) => g.nodes.map((n) => n.id)));
    const unassigned = pkg.nodes.filter((n) => !assignedIds.has(n.id));
    if (unassigned.length > 0) {
      routeGroups.push({ routeGeometryId: 'route-default', nodes: unassigned });
    }
  } else if (pkg.nodes.length > 0) {
    routeGroups.push({ routeGeometryId: 'route-default', nodes: pkg.nodes });
  }

  const nodeAllocations: NodeCableAllocation[] = [];
  const drums: DrumSection[] = [];
  const warnings: string[] = [];
  const routeCableLengths: Record<string, number> = {};

  let totalTrenchMeters = 0;
  let totalSagAllowanceMeters = 0;
  let totalChamberSlackMeters = 0;
  let totalJointSlackMeters = 0;
  let totalOdfSlackMeters = 0;
  let totalCableMeters = 0;

  let globalDrumNumber = 0;
  let globalJointCounter = 0;

  for (const group of routeGroups) {
    const legNodes = group.nodes;
    if (legNodes.length === 0) continue;

    globalDrumNumber += 1;
    let drumTrench = 0;
    let drumSlack = 0;
    let drumCableUsed = 0;
    let drumStartNodeId = legNodes[0].id;
    let drumStartLabel = siteNodeIds.has(legNodes[0].id)
      ? pkg.sites.find((s) => s.nearNodeId === legNodes[0].id)?.siteId || legNodes[0].id
      : legNodes[0].id;
    let legCableTotal = 0;

    // Pre-compute each node's base trench & non-joint slack so we can look ahead 1 span before committing a joint box
    const baseIntervals = legNodes.map((n, idx) => {
      const trenchInt = Math.max(0, Math.round(n.intervalMeters));
      const withSag = Math.round(trenchInt * sagFactor);
      const isFirst = idx === 0;
      const isLast = idx === legNodes.length - 1;
      const isOdf = isFirst || isLast || siteNodeIds.has(n.id);
      const baseSlack = isOdf
        ? odfSlack
        : idx % slackEveryN === 0
          ? chamberSlack
          : 0;
      return {
        node: n,
        trenchInt,
        withSag,
        sagDelta: Math.max(0, withSag - trenchInt),
        isOdf,
        baseSlack,
      };
    });

    for (let i = 0; i < baseIntervals.length; i++) {
      const cur = baseIntervals[i];
      const next = i < baseIntervals.length - 1 ? baseIntervals[i + 1] : null;
      const isFirst = i === 0;
      const isLast = i === baseIntervals.length - 1;

      // Provisional cable addition for reaching current node
      const incomingWithSag = cur.withSag;
      const provisionalBeforeJoint = drumCableUsed + incomingWithSag + cur.baseSlack;

      // Look ahead: will continuing to the next chamber (plus reserve/joint tail) exceed usable drum capacity?
      const nextStepCost = next ? next.withSag + next.baseSlack + halfJointSlack : 0;
      const mustPlaceJointHere =
        !isFirst &&
        !isLast &&
        (provisionalBeforeJoint + halfJointSlack > usableDrumCap ||
          (next !== null && provisionalBeforeJoint + nextStepCost > usableDrumCap));

      if (cur.withSag + cur.baseSlack > drumCap) {
        warnings.push(
          `Span into ${cur.node.id} (${cur.trenchInt}m trench / ${cur.withSag + cur.baseSlack}m cable) exceeds single ${drumCap}m drum capacity.`
        );
      }

      let slackReason: NodeCableAllocation['slackReason'] = 'NONE';
      let appliedSlack = cur.baseSlack;
      let predictedJoint = false;
      let jointCode: string | undefined;
      let jointSerial: string | undefined;

      if (mustPlaceJointHere) {
        predictedJoint = true;
        globalJointCounter += 1;
        jointCode = `JO${globalJointCounter}`;
        jointSerial = String(globalJointCounter).padStart(3, '0');
        appliedSlack = jointSlack;
        slackReason = 'JOINT_SPLICE';
      } else if (cur.isOdf && appliedSlack > 0) {
        slackReason = 'ODF_SITE';
      } else if (appliedSlack > 0) {
        slackReason = 'MAINTENANCE_COIL';
      }

      // On a Joint Box: half the splice loop terminates the incoming drum, half starts the outgoing drum
      const cableAddedToCurrentDrum = mustPlaceJointHere
        ? incomingWithSag + halfJointSlack
        : incomingWithSag + appliedSlack;

      drumTrench += cur.trenchInt;
      drumSlack += mustPlaceJointHere ? halfJointSlack : appliedSlack;
      drumCableUsed += cableAddedToCurrentDrum;

      const nodeCableInterval = incomingWithSag + appliedSlack;
      totalTrenchMeters += cur.trenchInt;
      totalSagAllowanceMeters += cur.sagDelta;
      if (slackReason === 'JOINT_SPLICE') {
        totalJointSlackMeters += appliedSlack;
      } else if (slackReason === 'ODF_SITE') {
        totalOdfSlackMeters += appliedSlack;
      } else if (slackReason === 'MAINTENANCE_COIL') {
        totalChamberSlackMeters += appliedSlack;
      }
      totalCableMeters += nodeCableInterval;
      legCableTotal += nodeCableInterval;

      const assignedDrumNum = globalDrumNumber;
      const drumRemaining = Math.round(drumCap - drumCableUsed);

      nodeAllocations.push({
        nodeId: cur.node.id,
        routeGeometryId: cur.node.routeGeometryId || group.routeGeometryId,
        trenchIntervalMeters: cur.trenchInt,
        trenchCumulativeMeters: cur.node.cumulativeMeters,
        trenchWithSagMeters: incomingWithSag,
        slackMeters: appliedSlack,
        slackReason,
        cableIntervalMeters: nodeCableInterval,
        cableCumulativeMeters: totalCableMeters,
        drumNumber: assignedDrumNum,
        drumCumulativeMeters: Math.round(drumCableUsed),
        drumRemainingMeters: drumRemaining,
        isJointBox: predictedJoint,
        predictedJointBox: predictedJoint,
        jointCode,
        jointSerial,
        isNearOdfSite: cur.isOdf,
      });

      if (mustPlaceJointHere) {
        // Close out current drum at this Joint Box
        const utilPct = Number(((drumCableUsed / drumCap) * 100).toFixed(1));
        drums.push({
          drumNumber: assignedDrumNum,
          routeGeometryId: group.routeGeometryId,
          startLabel: drumStartLabel,
          endLabel: `${cur.node.id} (${jointCode})`,
          startNodeId: drumStartNodeId,
          endNodeId: cur.node.id,
          jointCodeAtEnd: jointCode,
          trenchLengthMeters: Math.round(drumTrench),
          slackMeters: Math.round(drumSlack),
          cableUsedMeters: Math.round(drumCableUsed),
          drumCapacityMeters: drumCap,
          spareTailMeters: Math.max(0, Math.round(drumCap - drumCableUsed)),
          utilizationPercent: utilPct,
          exceedsDrumCapacity: drumCableUsed > drumCap,
        });

        // Start next drum from this Joint Box with the outgoing half of the splice slack
        globalDrumNumber += 1;
        drumTrench = 0;
        drumSlack = jointSlack - halfJointSlack;
        drumCableUsed = jointSlack - halfJointSlack;
        drumStartNodeId = cur.node.id;
        drumStartLabel = `${cur.node.id} (${jointCode})`;
      } else if (isLast) {
        const endSite = pkg.sites.find((s) => s.nearNodeId === cur.node.id);
        const endLabel = endSite ? `${endSite.siteId} (${cur.node.id})` : cur.node.id;
        const utilPct = Number(((drumCableUsed / drumCap) * 100).toFixed(1));
        drums.push({
          drumNumber: assignedDrumNum,
          routeGeometryId: group.routeGeometryId,
          startLabel: drumStartLabel,
          endLabel,
          startNodeId: drumStartNodeId,
          endNodeId: cur.node.id,
          trenchLengthMeters: Math.round(drumTrench),
          slackMeters: Math.round(drumSlack),
          cableUsedMeters: Math.round(drumCableUsed),
          drumCapacityMeters: drumCap,
          spareTailMeters: Math.max(0, Math.round(drumCap - drumCableUsed)),
          utilizationPercent: utilPct,
          exceedsDrumCapacity: drumCableUsed > drumCap,
        });
      }
    }

    routeCableLengths[group.routeGeometryId] = Math.round(legCableTotal);
  }

  const slackOverheadPercent =
    totalTrenchMeters > 0
      ? Number((((totalCableMeters - totalTrenchMeters) / totalTrenchMeters) * 100).toFixed(1))
      : 0;

  return {
    config,
    totalTrenchMeters: Math.round(totalTrenchMeters),
    totalSagAllowanceMeters: Math.round(totalSagAllowanceMeters),
    totalChamberSlackMeters: Math.round(totalChamberSlackMeters),
    totalJointSlackMeters: Math.round(totalJointSlackMeters),
    totalOdfSlackMeters: Math.round(totalOdfSlackMeters),
    totalCableMeters: Math.round(totalCableMeters),
    slackOverheadPercent,
    drumsRequired: drums.length,
    predictedJointCount: globalJointCounter,
    drums,
    nodeAllocations,
    routeCableLengths,
    warnings,
  };
}

/**
 * Applies the deterministic Cable & Drum Plan to an EngineeringPackage:
 * - Updates every node's joint box assignment (`JO1..JOn`), `slackMeters`, `cableIntervalMeters`,
 *   `cableCumulativeMeters`, `drumNumber`, and `slackReason`.
 * - Updates each RouteSegment's `cableLengthMeters` from the exact calculated cable consumption.
 * - Preserves `verified: false` on proposed / auto-generated chambers!
 */
export function applyCableDrumPlanToPackage(
  pkg: EngineeringPackage,
  inputConfig?: Partial<CableCalculatorConfig>
): { pkg: EngineeringPackage; plan: CableDrumPlan } {
  const plan = calculateCableAndDrumPlan(pkg, inputConfig);
  const allocMap = new Map<string, NodeCableAllocation>();
  for (const a of plan.nodeAllocations) {
    allocMap.set(a.nodeId, a);
  }

  const prefix = pkg.meta.nodePrefix || 'HH';
  const updatedNodes: HandholeNode[] = pkg.nodes.map((n) => {
    const a = allocMap.get(n.id);
    if (!a) return n;
    return {
      ...n,
      isJointBox: a.isJointBox,
      jointCode: a.isJointBox ? a.jointCode : undefined,
      jointSerial: a.isJointBox ? a.jointSerial : undefined,
      nodeType: a.isJointBox
        ? 'JOINT_BOX'
        : prefix.toUpperCase().startsWith('MH')
          ? 'MANHOLE'
          : 'HANDHOLE',
      slackMeters: a.slackMeters,
      slackReason: a.slackReason,
      cableIntervalMeters: a.cableIntervalMeters,
      cableCumulativeMeters: a.cableCumulativeMeters,
      drumNumber: a.drumNumber,
      // Strict data-integrity rule: never auto-verify proposed or auto-generated chambers
      verified: n.isAutoGenerated || n.assetStatus === 'proposed' ? false : n.verified,
    };
  });

  // Allocate route cable lengths proportionally across RouteSegments belonging to each RouteGeometry
  const routeGeoTrenchTotals = new Map<string, number>();
  for (const r of pkg.routes) {
    const key = r.routeGeometryId || 'route-default';
    routeGeoTrenchTotals.set(key, (routeGeoTrenchTotals.get(key) || 0) + Math.max(1, r.lengthMeters));
  }

  const updatedRoutes = pkg.routes.map((r) => {
    const key = r.routeGeometryId || 'route-default';
    const geoCable = plan.routeCableLengths[key];
    const geoTrench = routeGeoTrenchTotals.get(key) || r.lengthMeters || 1;
    const computedCable =
      geoCable !== undefined
        ? Math.round((r.lengthMeters / geoTrench) * geoCable)
        : Math.round(r.lengthMeters * (1 + plan.slackOverheadPercent / 100));
    return {
      ...r,
      cableLengthMeters: Math.max(r.lengthMeters, computedCable),
    };
  });

  const nextPkg: EngineeringPackage = {
    ...pkg,
    cableConfig: plan.config,
    nodes: updatedNodes,
    routes: updatedRoutes,
    updatedAt: new Date().toISOString(),
  };

  return { pkg: nextPkg, plan };
}

/**
 * Builds deterministic Branch/Ring Network Topology, TIA-598 Fiber Core Allocation & Splice Schedule,
 * and ITU-T G.652D Optical Link Loss Budgets (1310nm & 1550nm).
 */
export function buildNetworkTopologyAndLossBudget(
  pkg: EngineeringPackage,
  existingPlan?: CableDrumPlan
): NetworkTopologyReport {
  const plan = existingPlan || calculateCableAndDrumPlan(pkg);
  const fiberCount = parseFiberCount(pkg.meta.cableSpec);
  const tubeCount = Math.max(1, Math.ceil(fiberCount / 12));

  const routeGeos = pkg.routeGeometries || [];
  const junctions: TopologyJunction[] = [];

  // 1. Detect junctions, T-branches, ring closures, or disconnected legs between RouteGeometries
  for (let i = 0; i < routeGeos.length; i++) {
    const a = routeGeos[i];
    if (a.points.length < 2) continue;

    // Self-closing ring check
    const loopGap = haversineMeters(
      a.points[0][0],
      a.points[0][1],
      a.points[a.points.length - 1][0],
      a.points[a.points.length - 1][1]
    );
    if (a.lengthMeters > 300 && loopGap <= 60) {
      junctions.push({
        id: `junc-ring-${i + 1}`,
        kind: 'RING_CLOSURE',
        fromRouteId: a.id,
        fromRouteName: a.name,
        toRouteId: a.id,
        toRouteName: a.name,
        lat: a.points[0][0],
        lon: a.points[0][1],
        gapMeters: Math.round(loopGap),
      });
    }

    for (let j = i + 1; j < routeGeos.length; j++) {
      const b = routeGeos[j];
      if (b.points.length < 2) continue;

      const bEndpoints = [b.points[0], b.points[b.points.length - 1]];
      let bestGap = Infinity;
      let bestLat = b.points[0][0];
      let bestLon = b.points[0][1];
      let isEndToEnd = false;

      for (const ep of bEndpoints) {
        const dStart = haversineMeters(ep[0], ep[1], a.points[0][0], a.points[0][1]);
        const dEnd = haversineMeters(
          ep[0],
          ep[1],
          a.points[a.points.length - 1][0],
          a.points[a.points.length - 1][1]
        );
        const minEp = Math.min(dStart, dEnd);
        if (minEp < bestGap) {
          bestGap = minEp;
          bestLat = ep[0];
          bestLon = ep[1];
          isEndToEnd = minEp <= 50;
        }
        try {
          const proj = projectPointOntoRoute(ep[0], ep[1], a.points);
          if (proj.offsetMeters < bestGap) {
            bestGap = proj.offsetMeters;
            bestLat = ep[0];
            bestLon = ep[1];
            isEndToEnd = false;
          }
        } catch {
          // Cross-zone fallback handled by endpoint Haversine
        }
      }

      const nearestNode = pkg.nodes.reduce<HandholeNode | undefined>((best, cand) => {
        const d = haversineMeters(bestLat, bestLon, cand.lat, cand.lon);
        if (!best) return cand;
        const bestD = haversineMeters(bestLat, bestLon, best.lat, best.lon);
        return d < bestD ? cand : best;
      }, undefined);

      junctions.push({
        id: `junc-${i + 1}-${j + 1}`,
        kind: bestGap <= 50 ? (isEndToEnd ? 'END_TO_END' : 'T_BRANCH') : 'DISCONNECTED',
        fromRouteId: a.id,
        fromRouteName: a.name,
        toRouteId: b.id,
        toRouteName: b.name,
        lat: Number(bestLat.toFixed(6)),
        lon: Number(bestLon.toFixed(6)),
        gapMeters: Math.round(bestGap),
        nearestNodeId: nearestNode?.id,
      });
    }
  }

  let topologyType: NetworkTopologyReport['topologyType'] = 'LINEAR';
  if (junctions.some((j) => j.kind === 'RING_CLOSURE')) {
    topologyType = 'RING';
  } else if (junctions.some((j) => j.kind === 'T_BRANCH')) {
    topologyType = 'BRANCHED_TREE';
  } else if (routeGeos.length > 1) {
    topologyType = 'MULTI_SEGMENT';
  }

  // 2. Build TIA-598 Fiber Core Allocation & Splice Schedule
  const spliceSchedule: SpliceScheduleEntry[] = [];
  const dropFibersPerSite = Math.min(12, Math.max(4, Math.floor(fiberCount / Math.max(2, pkg.sites.length))));

  pkg.sites.forEach((site, idx) => {
    const tubeIdx = idx % tubeCount;
    const tubeColor = TIA_598_COLORS[tubeIdx % TIA_598_COLORS.length].name;
    const fiberStart = tubeIdx * 12 + 1;
    const fiberEnd = Math.min(fiberCount, fiberStart + dropFibersPerSite - 1);
    const startColor = TIA_598_COLORS[(fiberStart - 1) % 12].name;
    const endColor = TIA_598_COLORS[(fiberEnd - 1) % 12].name;

    spliceSchedule.push({
      locationId: site.siteId,
      locationType: 'ODF_SITE',
      label: `${site.siteId} (${site.role} · ODF Port ${site.port})`,
      tubeNumber: tubeIdx + 1,
      tubeColor,
      fiberStart,
      fiberEnd,
      fiberColorRange: `${startColor}–${endColor}`,
      action: site.role === 'INTERMEDIATE' ? 'BRANCH_DROP' : 'TERMINATE_ODF',
      spliceCount: fiberEnd - fiberStart + 1,
    });
  });

  const jointNodes = pkg.nodes.filter((n) => n.isJointBox);
  jointNodes.forEach((jn) => {
    spliceSchedule.push({
      locationId: jn.id,
      locationType: 'JOINT_BOX',
      label: `${jn.id} · ${jn.jointCode || 'JO'} (${jn.roadName})`,
      tubeNumber: 1,
      tubeColor: `Tubes 1–${tubeCount}`,
      fiberStart: 1,
      fiberEnd: fiberCount,
      fiberColorRange: 'All Cores (1:1 Straight)',
      action: 'STRAIGHT_SPLICE',
      spliceCount: fiberCount,
    });
  });

  // 3. Optical Link Loss Budget (ITU-T G.652D: 0.35 dB/km @ 1310nm, 0.22 dB/km @ 1550nm)
  const ATTEN_1310 = 0.35;
  const ATTEN_1550 = 0.22;
  const SPLICE_LOSS_DB = 0.05;
  const CONNECTOR_LOSS_DB = 0.3;
  const SAFETY_MARGIN_DB = 1.5;

  const totalRouteTrench = Math.max(
    1,
    pkg.routes.reduce((sum, r) => sum + Math.max(1, r.lengthMeters), 0)
  );

  const linkBudgets: OpticalLinkBudget[] = pkg.routes.map((r) => {
    const legJoints = pkg.nodes.filter(
      (n) =>
        n.isJointBox &&
        (!r.routeGeometryId || !n.routeGeometryId || n.routeGeometryId === r.routeGeometryId)
    ).length;
    const proportionalJoints =
      pkg.routes.length > 1 && !r.routeGeometryId
        ? Math.max(0, Math.round((r.lengthMeters / totalRouteTrench) * jointNodes.length))
        : legJoints;

    const cableMeters =
      r.cableLengthMeters && r.cableLengthMeters >= r.lengthMeters
        ? r.cableLengthMeters
        : Math.round(r.lengthMeters * (1 + plan.slackOverheadPercent / 100));
    const cableKm = cableMeters / 1000;
    const connectorPairs = 2; // A-End ODF + B-End ODF

    const fiberLoss1310 = Number((cableKm * ATTEN_1310).toFixed(2));
    const fiberLoss1550 = Number((cableKm * ATTEN_1550).toFixed(2));
    // Fusion splices: 1 at each Joint Box + 2 pigtail splices at ODF ends
    const spliceLoss = Number(((proportionalJoints + 2) * SPLICE_LOSS_DB).toFixed(2));
    const connectorLoss = Number((connectorPairs * CONNECTOR_LOSS_DB).toFixed(2));

    const total1310 = Number((fiberLoss1310 + spliceLoss + connectorLoss + SAFETY_MARGIN_DB).toFixed(2));
    const total1550 = Number((fiberLoss1550 + spliceLoss + connectorLoss + SAFETY_MARGIN_DB).toFixed(2));

    return {
      routeId: r.routeId,
      routeName: r.routeName,
      aEndSiteId: r.aEndSiteId,
      bEndSiteId: r.bEndSiteId,
      fiberCount,
      trenchMeters: r.lengthMeters,
      cableMeters,
      jointCount: proportionalJoints,
      connectorPairs,
      loss1310Db: total1310,
      loss1550Db: total1550,
      fiberLoss1310Db: fiberLoss1310,
      fiberLoss1550Db: fiberLoss1550,
      spliceLossDb: spliceLoss,
      connectorLossDb: connectorLoss,
      safetyMarginDb: SAFETY_MARGIN_DB,
      status: total1310 <= 22 && total1550 <= 18 ? 'PASS' : 'REVIEW',
    };
  });

  return {
    topologyType,
    fiberCount,
    tubeCount,
    junctions,
    spliceSchedule,
    linkBudgets,
  };
}

/**
 * Generates a deterministic Bill of Quantities (BoQ / Material Take-Off) from the
 * EngineeringPackage and CableDrumPlan.
 */
export function generateBoqReport(
  pkg: EngineeringPackage,
  existingPlan?: CableDrumPlan
): BoqReport {
  const plan = existingPlan || calculateCableAndDrumPlan(pkg);
  const fiberCount = parseFiberCount(pkg.meta.cableSpec);

  const jointBoxCount = Math.max(
    pkg.nodes.filter((n) => n.isJointBox).length,
    plan.predictedJointCount
  );
  const standardChamberCount = Math.max(0, pkg.nodes.length - jointBoxCount);
  const odfSiteCount = pkg.sites.filter((s) => s.hasOdf).length;

  const thrustBoreCrossings = pkg.crossings.filter(
    (c) => c.method !== 'open-cut' && c.crossingKind !== 'CULVERT' && c.crossingKind !== 'DRAINAGE'
  );
  const openCutCrossings = pkg.crossings.filter(
    (c) => c.method === 'open-cut' || c.crossingKind === 'CULVERT' || c.crossingKind === 'DRAINAGE'
  );

  const thrustBoreMeters = thrustBoreCrossings.reduce((s, c) => s + (c.boreLengthMeters || 12), 0);
  const openCutMeters = openCutCrossings.reduce((s, c) => s + (c.boreLengthMeters || 10), 0);

  // Extract duct multiplier from hdpeSpec (e.g. "3X Ø40mm HDPE pipe" -> 3)
  const ductMultMatch = pkg.meta.hdpeSpec.match(/(\d+)\s*[xX×]/);
  const hdpeDuctCount = ductMultMatch ? Math.max(1, Number(ductMultMatch[1])) : 3;
  const totalHdpeMeters = Math.round(plan.totalTrenchMeters * hdpeDuctCount);

  const items: BoqLineItem[] = [
    {
      itemCode: 'OSP-CAB-01',
      category: 'CABLE',
      description: 'Single-Mode Optical Fiber Cable (Supply & Blowing/Pulling)',
      specification: `${pkg.meta.cableSpec} (${plan.config.drumLengthMeters}m standard drum)`,
      unit: 'm',
      quantity: plan.totalCableMeters,
      notes: `Trench ${plan.totalTrenchMeters.toLocaleString()}m + ${plan.slackOverheadPercent}% sag & chamber/joint/ODF slack across ${plan.drumsRequired} drum(s).`,
    },
    {
      itemCode: 'OSP-CAB-02',
      category: 'CABLE',
      description: 'Cable Drums Required',
      specification: `${plan.config.drumLengthMeters}m Drum Length`,
      unit: 'drums',
      quantity: plan.drumsRequired,
      notes: `Reserve buffer ${plan.config.drumSafetyReserveMeters}m/drum.`,
    },
    {
      itemCode: 'OSP-CIV-01',
      category: 'CIVIL',
      description: 'Standard Trench Excavation, Bedding & Backfill',
      specification: `${pkg.meta.trenchWidthMm}mm W × ≥${pkg.meta.trenchDepthMm}mm D`,
      unit: 'm',
      quantity: plan.totalTrenchMeters,
      notes: 'Sum of independent verified/proposed route geometries (excludes disconnected gaps).',
    },
    {
      itemCode: 'OSP-CIV-02',
      category: 'CIVIL',
      description: 'HDPE Sub-Duct Supply & Installation',
      specification: pkg.meta.hdpeSpec,
      unit: 'm',
      quantity: totalHdpeMeters,
      notes: `${hdpeDuctCount} parallel sub-ducts along ${plan.totalTrenchMeters.toLocaleString()}m trench.`,
    },
    {
      itemCode: 'OSP-CIV-03',
      category: 'CIVIL',
      description: 'Underground Fiber Optic Warning Tape',
      specification: 'Yellow/Red Detectable Tape (300mm depth)',
      unit: 'm',
      quantity: plan.totalTrenchMeters,
      notes: 'Continuous along entire excavated trench corridor.',
    },
    {
      itemCode: 'OSP-CHM-01',
      category: 'CHAMBERS',
      description: 'Standard Handhole / Inspection Chamber (Precast Concrete + Cover)',
      specification: `${pkg.meta.nodePrefix || 'HH'} series (${plan.config.effectiveTrenchSpacingMeters}m eff. spacing rep. ${plan.config.nominalSpanMeters}m)`,
      unit: 'nos',
      quantity: standardChamberCount,
      notes: `${plan.config.chamberSlackMeters}m maintenance coil every ${plan.config.slackEveryNChambers} chamber(s).`,
    },
    {
      itemCode: 'OSP-CHM-02',
      category: 'CHAMBERS',
      description: 'Splice / Joint Manhole Chamber',
      specification: `Heavy-duty chamber with ${plan.config.jointSpliceSlackMeters}m splice loop`,
      unit: 'nos',
      quantity: jointBoxCount,
      notes: 'Placed at deterministic drum-length splice boundaries (JO1..JOn).',
    },
    {
      itemCode: 'OSP-CHM-03',
      category: 'CHAMBERS',
      description: 'IP68 Dome Optical Fiber Splice Closure (with Trays & Heat Shrinks)',
      specification: `${fiberCount}F Capacity Dome Joint Closure`,
      unit: 'nos',
      quantity: jointBoxCount,
      notes: 'One closure per Joint Box.',
    },
  ];

  if (thrustBoreCrossings.length > 0) {
    items.push({
      itemCode: 'OSP-CRS-01',
      category: 'CROSSINGS',
      description: 'Horizontal Directional Drilling / Thrust Boring + Ø110mm PVC/Steel Sleeve',
      specification: '1500mm cover depth road crossing',
      unit: 'm',
      quantity: thrustBoreMeters,
      notes: `${thrustBoreCrossings.length} road crossing(s).`,
    });
  }

  if (openCutCrossings.length > 0) {
    items.push({
      itemCode: 'OSP-CRS-02',
      category: 'CROSSINGS',
      description: 'Culvert / Drainage Crossing Protection (Ø110mm GI Pipe + Concrete Encasement)',
      specification: 'Galvanized Iron Sleeve + Steel Saddle Clamps',
      unit: 'm',
      quantity: openCutMeters,
      notes: `${openCutCrossings.length} culvert/drainage crossing(s).`,
    });
  }

  items.push(
    {
      itemCode: 'OSP-TRM-01',
      category: 'TERMINATION',
      description: 'Optical Distribution Frame (ODF) Panel with LC/SC Adapters & Pigtails',
      specification: `${fiberCount}F Rack-Mount ODF`,
      unit: 'nos',
      quantity: odfSiteCount,
      notes: `${plan.config.odfSiteSlackMeters}m ODF rack/riser slack budgeted per site.`,
    },
    {
      itemCode: 'OSP-TRM-02',
      category: 'TERMINATION',
      description: 'End-to-End Bi-Directional OTDR Testing & As-Built Documentation',
      specification: '1310nm & 1550nm Trace Certification',
      unit: 'cores',
      quantity: fiberCount * Math.max(1, pkg.routes.length),
      notes: 'All terminated and spliced cores tested per route leg.',
    }
  );

  return {
    projectTitle: pkg.meta.projectTitle,
    stage: pkg.meta.stage,
    generatedAt: new Date().toISOString(),
    totalTrenchMeters: plan.totalTrenchMeters,
    totalCableMeters: plan.totalCableMeters,
    drumsRequired: plan.drumsRequired,
    items,
  };
}

/** Exports a BoQ report to RFC-4180 CSV for Excel / procurement workflows. */
export function exportBoqToCsv(boq: BoqReport): string {
  const esc = (val: string | number) => {
    const s = String(val ?? '');
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const header = ['Item Code', 'Category', 'Description', 'Specification', 'Unit', 'Quantity', 'Notes'];
  const rows = boq.items.map((item) => [
    item.itemCode,
    item.category,
    item.description,
    item.specification,
    item.unit,
    item.quantity,
    item.notes,
  ]);
  return [header, ...rows].map((row) => row.map(esc).join(',')).join('\n');
}
