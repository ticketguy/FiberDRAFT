import {
  BoqCategory,
  BoqCategorySummary,
  BoqLineItem,
  BoqReport,
  CableCalculatorConfig,
  CableDrumPlan,
  DrumSection,
  EngineeringPackage,
  HandholeNode,
  TowerSite,
  NetworkTopologyReport,
  NodeCableAllocation,
  OpticalLinkBudget,
  SpliceScheduleEntry,
  TopologyJunction,
  EngineeringCalculationProvenance,
} from '../types/engineering';
import { requireApprovedEngineeringRuleProfile } from './engineeringRuleProfiles';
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

/** Extracts fiber core count (e.g., 24, 48, 96, 144, 288) from a cable spec string. */
export function parseFiberCount(cableSpec: string): number | null {
  const match = cableSpec.match(/(\d{1,3})\s*(?:F|C|CORE|FIBRE|FIBER)\b/i);
  if (!match) return null;
  const n = Number(match[1]);
  return Number.isFinite(n) && n >= 4 && n <= 864 ? n : null;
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
export function calculateCableAndDrumPlan(pkg: EngineeringPackage): CableDrumPlan {
  const rules = requireApprovedEngineeringRuleProfile(pkg.engineeringRuleProfile);
  const profile = pkg.engineeringRuleProfile!;
  const modeParameter = profile.parameters.cable.jointPlacementMode;
  const jointMode = modeParameter.value;
  if (jointMode !== 'auto' && jointMode !== 'manual') {
    throw new Error('Approved rule profile must specify an approved joint placement mode.');
  }
  if (pkg.nodes.length === 0) {
    throw new Error('Cable/drum planning requires reviewed route assets. Importing a KMZ alone does not establish handhole/joint locations.');
  }
  if (!pkg.routeGeometries?.length) {
    throw new Error('Cable/drum planning requires explicit independent route geometries. A KMZ route alone does not establish cable intervals.');
  }
  if (!pkg.routes.length) throw new Error('Cable/drum planning requires route schedule records.');
  for (const route of pkg.routes) {
    if (!route.routeGeometryId || !pkg.routeGeometries.some((geometry) => geometry.id === route.routeGeometryId)) {
      throw new Error('Route schedule ' + route.routeId + ' is not linked to an explicit route geometry.');
    }
    if (!Number.isFinite(route.lengthMeters) || route.lengthMeters <= 0) {
      throw new Error('Route schedule ' + route.routeId + ' requires a positive measured length.');
    }
  }
  const geometryIds = new Set<string>();
  for (const geometry of pkg.routeGeometries) {
    if (!geometry.id || geometryIds.has(geometry.id)) {
      throw new Error('Every route geometry must have a unique, non-empty ID.');
    }
    geometryIds.add(geometry.id);
    if (!Number.isFinite(geometry.lengthMeters) || geometry.lengthMeters <= 0 || geometry.points.length < 2) {
      throw new Error('Route geometry ' + geometry.id + ' has no valid measured length or coordinate sequence.');
    }
  }
  if (pkg.nodes.some((node) => !Number.isFinite(node.intervalMeters) || node.intervalMeters < 0)) {
    throw new Error('Cable/drum planning requires finite, non-negative source or approved node intervals.');
  }
  for (const node of pkg.nodes) {
    if (!node.routeGeometryId || !geometryIds.has(node.routeGeometryId)) {
      throw new Error('Chamber ' + node.id + ' is not assigned to a valid independent route geometry.');
    }
    if (!Number.isFinite(node.legChainageMeters) || node.legChainageMeters! < 0) {
      throw new Error('Chamber ' + node.id + ' requires a measured, non-negative route chainage.');
    }
  }

  const config: CableCalculatorConfig = {
    presetId: 'CUSTOM',
    nominalSpanMeters: rules.cable.nominalSpanMeters,
    effectiveTrenchSpacingMeters: rules.cable.effectiveTrenchSpacingMeters,
    drumLengthMeters: rules.cable.drumLengthMeters,
    chamberSlackMeters: rules.cable.chamberSlackMeters,
    slackEveryNChambers: rules.cable.slackEveryNChambers,
    jointSpliceSlackMeters: rules.cable.jointSpliceSlackMeters,
    odfSiteSlackMeters: rules.cable.odfSiteSlackMeters,
    trenchSagPercent: rules.cable.trenchSagPercent,
    drumSafetyReserveMeters: rules.cable.drumSafetyReserveMeters,
    jointPlacementMode: jointMode,
  };

  const drumCap = Math.round(config.drumLengthMeters);
  const reserve = Math.round(config.drumSafetyReserveMeters);
  if (reserve >= drumCap) throw new Error('Approved drum safety reserve must be smaller than the approved drum length.');
  const usableDrumCap = drumCap - reserve;
  const sagFactor = 1 + config.trenchSagPercent / 100;
  const chamberSlack = Math.round(config.chamberSlackMeters);
  const slackEveryN = Math.round(config.slackEveryNChambers);
  const jointSlack = Math.round(config.jointSpliceSlackMeters);
  const halfJointSlack = Math.round(jointSlack / 2);
  const odfSlack = Math.round(config.odfSiteSlackMeters);
  const manualJointSet = new Set<string>();
  if (jointMode === 'manual') {
    const decision = pkg.manualJointPlacementDecision;
    if (
      !decision ||
      decision.status !== 'engineer_approved' ||
      !decision.approvedBy?.trim() ||
      !decision.approvedAt?.trim() ||
      !decision.note?.trim() ||
      !Array.isArray(decision.nodeIds) ||
      decision.nodeIds.length === 0
    ) {
      throw new Error('Manual joint placement requires a separately engineer-approved list of chamber IDs and an approval note.');
    }
    for (const nodeId of decision.nodeIds) manualJointSet.add(nodeId);
    const knownNodeIds = new Set(pkg.nodes.map((node) => node.id));
    const unknownManualJoints = [...manualJointSet].filter((nodeId) => !knownNodeIds.has(nodeId));
    if (unknownManualJoints.length) {
      throw new Error('Manual joint placement references unknown chamber IDs: ' + unknownManualJoints.join(', '));
    }
  }

  const odfSites = pkg.sites.filter((site) => site.hasOdf);
  const unresolvedOdfSites = odfSites.filter((site) =>
    !site.nearNodeId || !pkg.nodes.some((node) => node.id === site.nearNodeId)
  );
  if (unresolvedOdfSites.length) {
    throw new Error('ODF sites need explicit chamber associations before slack calculation: ' +
      unresolvedOdfSites.map((site) => site.siteId).join(', '));
  }
  const siteNodeIds = new Set(odfSites.map((site) => site.nearNodeId!));

  // Partition nodes by independent RouteGeometry so disconnected legs never share one continuous drum pull
  const routeGroups: Array<{ routeGeometryId: string; nodes: HandholeNode[] }> = [];
  for (const geometry of pkg.routeGeometries) {
    const legNodes = pkg.nodes
      .filter((node) => node.routeGeometryId === geometry.id)
      .sort((a, b) => a.legChainageMeters! - b.legChainageMeters!);
    if (legNodes.length < 2) {
      throw new Error('Route geometry ' + geometry.id + ' requires at least two reviewed chamber/site nodes before cable/drum planning.');
    }
    for (let index = 1; index < legNodes.length; index++) {
      if (legNodes[index].legChainageMeters! <= legNodes[index - 1].legChainageMeters!) {
        throw new Error('Chamber chainage must strictly increase on route geometry ' + geometry.id + '.');
      }
    }
    routeGroups.push({ routeGeometryId: geometry.id, nodes: legNodes });
  }
  if (!routeGroups.length) throw new Error('No route geometry has a reviewed chamber/site sequence.');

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
      const derivedInterval = idx === 0
        ? n.legChainageMeters!
        : n.legChainageMeters! - legNodes[idx - 1].legChainageMeters!;
      if (derivedInterval < 0 || !Number.isFinite(derivedInterval)) {
        throw new Error('Invalid derived interval at chamber ' + n.id + '.');
      }
      const trenchInt = Math.round(derivedInterval);
      const withSag = Math.round(trenchInt * sagFactor);
      const isFirst = idx === 0;
      const isLast = idx === legNodes.length - 1;
      // ODF slack applies only where the approved package explicitly associates an ODF site.
      const isOdf = siteNodeIds.has(n.id);
      const hasCustomSlack = false;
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
        hasCustomSlack,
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
      const autoNeedsJoint =
        !isFirst &&
        !isLast &&
        (provisionalBeforeJoint + halfJointSlack > usableDrumCap ||
          (next !== null && provisionalBeforeJoint + nextStepCost > usableDrumCap));

      const mustPlaceJointHere = jointMode === 'manual'
        ? !isFirst && !isLast && manualJointSet.has(cur.node.id)
        : !isFirst && !isLast && (autoNeedsJoint || cur.node.isJointBox);

      if (cur.withSag + cur.baseSlack > drumCap) {
        throw new Error(
          'The cable span into ' + cur.node.id + ' requires ' + (cur.withSag + cur.baseSlack) +
          'm and exceeds the approved ' + drumCap + 'm drum capacity. Add a reviewed chamber/joint or revise the approved construction plan.'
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
        if (drumCableUsed > drumCap) {
          throw new Error('Drum ' + assignedDrumNum + ' exceeds its approved capacity by ' + (drumCableUsed - drumCap) + 'm.');
        }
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
        if (drumCableUsed > drumCap) {
          throw new Error('Final cable drum exceeds its approved capacity by ' + (drumCableUsed - drumCap) + 'm.');
        }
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

  const provenance: EngineeringCalculationProvenance = {
    ruleProfileId: profile.profileId,
    ruleProfileVersion: profile.version,
    algorithmId: 'fibredraft.cable-drum-plan',
    algorithmVersion: '2.0.0',
    inputPackageId: pkg.id,
    inputRevisionLabel: pkg.revisionLabel,
    acceptedRuleProfile: true,
  };
  return {
    config,
    provenance,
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
  pkg: EngineeringPackage
): { pkg: EngineeringPackage; plan: CableDrumPlan } {
  const plan = calculateCableAndDrumPlan(pkg);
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

  // Route-segment cable quantities must reconcile to an explicit independent geometry.
  const routeGeoTrenchTotals = new Map<string, number>();
  for (const route of pkg.routes) {
    if (!route.routeGeometryId || !pkg.routeGeometries?.some((geometry) => geometry.id === route.routeGeometryId)) {
      throw new Error("Route segment " + route.id + " is not associated with an explicit route geometry.");
    }
    if (!Number.isFinite(route.lengthMeters) || route.lengthMeters <= 0) {
      throw new Error("Route segment " + route.id + " has no positive measured route length.");
    }
    const key = route.routeGeometryId;
    routeGeoTrenchTotals.set(key, (routeGeoTrenchTotals.get(key) ?? 0) + route.lengthMeters);
  }

  const updatedRoutes = pkg.routes.map((route) => {
    const key = route.routeGeometryId!;
    const geoCable = plan.routeCableLengths[key];
    const geoTrench = routeGeoTrenchTotals.get(key);
    if (geoCable === undefined || geoTrench === undefined || geoTrench <= 0) {
      throw new Error("No cable/drum result is available for route geometry " + key + ".");
    }
    const computedCable = Math.round((route.lengthMeters / geoTrench) * geoCable);
    if (computedCable < route.lengthMeters) {
      throw new Error("Calculated cable length is shorter than measured trench length for route segment " + route.id + ".");
    }
    return {
      ...route,
      cableLengthMeters: computedCable,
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
  const rules = requireApprovedEngineeringRuleProfile(pkg.engineeringRuleProfile);
  const profile = pkg.engineeringRuleProfile!;
  const plan = existingPlan || calculateCableAndDrumPlan(pkg);
  const fiberCount = rules.construction.fiberCount;
  if (pkg.sites.length === 0) throw new Error('Optical topology analysis requires explicit ODF/site records.');
  if (rules.optical.minimumFibersPerSiteDrop > rules.optical.maximumFibersPerSiteDrop) {
    throw new Error('Rule profile minimum fibre drop cannot exceed maximum fibre drop.');
  }
  if (pkg.routes.length === 0) throw new Error('Optical topology analysis requires approved route records.');
  const siteById = new Map(pkg.sites.map((site) => [site.siteId, site]));
  for (const route of pkg.routes) {
    if (!route.routeGeometryId || !pkg.routeGeometries?.some((geometry) => geometry.id === route.routeGeometryId)) {
      throw new Error('Route ' + route.routeId + ' has no explicit route geometry association.');
    }
    if (!Number.isFinite(route.lengthMeters) || route.lengthMeters <= 0) {
      throw new Error('Route ' + route.routeId + ' has no positive measured length.');
    }
    const aSite = siteById.get(route.aEndSiteId);
    const bSite = siteById.get(route.bEndSiteId);
    if (!aSite || !bSite || !aSite.hasOdf || !bSite.hasOdf) {
      throw new Error('Route ' + route.routeId + ' requires explicit A-end and B-end ODF/site associations.');
    }
  }
  const tubeCount = Math.ceil(fiberCount / rules.optical.fibersPerTube);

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
    if (loopGap <= rules.optical.ringClosureToleranceMeters) {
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
          isEndToEnd = minEp <= rules.optical.routeConnectionToleranceMeters;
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
        kind: bestGap <= rules.optical.routeConnectionToleranceMeters ? (isEndToEnd ? 'END_TO_END' : 'T_BRANCH') : 'DISCONNECTED',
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
  const odfSites = pkg.sites.filter((site) => site.hasOdf);
  if (odfSites.length === 0 || odfSites.length > fiberCount) {
    throw new Error('The number of explicitly designated ODF sites must be between one and the approved fibre count.');
  }
  if (rules.optical.minimumFibersPerSiteDrop > fiberCount ||
      rules.optical.maximumFibersPerSiteDrop > fiberCount) {
    throw new Error('Approved site-drop fibre allocation exceeds the available fibre count.');
  }
  const baseFibersPerSite = Math.floor(fiberCount / odfSites.length);
  const remainingFibers = fiberCount % odfSites.length;
  const assignedRanges: Array<{ site: TowerSite; fiberStart: number; fiberEnd: number }> = [];
  let nextFiber = 1;
  for (let index = 0; index < odfSites.length; index++) {
    const siteFiberCount = baseFibersPerSite + (index < remainingFibers ? 1 : 0);
    if (siteFiberCount < rules.optical.minimumFibersPerSiteDrop ||
        siteFiberCount > rules.optical.maximumFibersPerSiteDrop) {
      throw new Error(
        'The approved fibre drop limits cannot distribute ' + fiberCount +
        ' fibres across ' + odfSites.length + ' ODF sites. Revise the site plan or approved drop limits.'
      );
    }
    assignedRanges.push({
      site: odfSites[index],
      fiberStart: nextFiber,
      fiberEnd: nextFiber + siteFiberCount - 1,
    });
    nextFiber += siteFiberCount;
  }
  if (nextFiber !== fiberCount + 1) {
    throw new Error('The ODF fibre allocation did not account for every approved fibre core.');
  }

  for (const { site, fiberStart, fiberEnd } of assignedRanges) {
    let cursor = fiberStart;
    while (cursor <= fiberEnd) {
      const tubeIndex = Math.floor((cursor - 1) / rules.optical.fibersPerTube);
      const tubeStart = tubeIndex * rules.optical.fibersPerTube + 1;
      const tubeEnd = Math.min(fiberCount, (tubeIndex + 1) * rules.optical.fibersPerTube);
      const rangeEnd = Math.min(fiberEnd, tubeEnd);
      const startColor = TIA_598_COLORS[(cursor - tubeStart) % TIA_598_COLORS.length].name;
      const endColor = TIA_598_COLORS[(rangeEnd - tubeStart) % TIA_598_COLORS.length].name;
      spliceSchedule.push({
        locationId: site.siteId,
        locationType: 'ODF_SITE',
        label: `${site.siteId} (${site.role} · ODF Port ${site.port})`,
        tubeNumber: tubeIndex + 1,
        tubeColor: TIA_598_COLORS[tubeIndex % TIA_598_COLORS.length].name,
        fiberStart: cursor,
        fiberEnd: rangeEnd,
        fiberColorRange: `${startColor}–${endColor}`,
        action: site.role === 'INTERMEDIATE' ? 'BRANCH_DROP' : 'TERMINATE_ODF',
        spliceCount: rangeEnd - cursor + 1,
      });
      cursor = rangeEnd + 1;
    }
  }

  const jointNodeIds = new Set([
    ...pkg.nodes.filter((node) => node.isJointBox).map((node) => node.id),
    ...plan.nodeAllocations.filter((allocation) => allocation.isJointBox).map((allocation) => allocation.nodeId),
  ]);
  const jointNodes = pkg.nodes.filter((node) => jointNodeIds.has(node.id));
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

  // 3. Optical link budgets use only the approved project profile.
  const routeGeometryTrenchTotals = new Map<string, number>();
  for (const route of pkg.routes) {
    const geometryId = route.routeGeometryId!;
    routeGeometryTrenchTotals.set(
      geometryId,
      (routeGeometryTrenchTotals.get(geometryId) ?? 0) + route.lengthMeters
    );
  }

  const linkBudgets: OpticalLinkBudget[] = pkg.routes.map((r) => {
    const legJoints = pkg.nodes.filter(
      (node) => node.isJointBox && node.routeGeometryId === r.routeGeometryId
    ).length;
    const geometryCableMeters = plan.routeCableLengths[r.routeGeometryId!];
    const geometryTrenchMeters = routeGeometryTrenchTotals.get(r.routeGeometryId!);
    if (geometryCableMeters === undefined || geometryTrenchMeters === undefined || geometryTrenchMeters <= 0) {
      throw new Error('Optical budget cannot resolve deterministic cable allocation for route ' + r.routeId + '.');
    }
    const cableMeters = Math.round(geometryCableMeters * (r.lengthMeters / geometryTrenchMeters));
    if (!Number.isFinite(cableMeters) || cableMeters < r.lengthMeters) {
      throw new Error('Deterministic cable allocation is inconsistent with measured route length for route ' + r.routeId + '.');
    }
    const cableKm = cableMeters / 1000;
    const connectorPairs = rules.optical.connectorPairsPerLink;

    const fiberLoss1310 = Number((cableKm * rules.optical.attenuation1310DbPerKm).toFixed(2));
    const fiberLoss1550 = Number((cableKm * rules.optical.attenuation1550DbPerKm).toFixed(2));
    const spliceCount = legJoints + rules.optical.endpointOdfSplicesPerLink;
    const spliceLoss = Number((spliceCount * rules.optical.spliceLossDb).toFixed(2));
    const connectorLoss = Number((connectorPairs * rules.optical.connectorLossDb).toFixed(2));

    const total1310 = Number((fiberLoss1310 + spliceLoss + connectorLoss + rules.optical.safetyMarginDb).toFixed(2));
    const total1550 = Number((fiberLoss1550 + spliceLoss + connectorLoss + rules.optical.safetyMarginDb).toFixed(2));

    return {
      routeId: r.routeId,
      routeName: r.routeName,
      aEndSiteId: r.aEndSiteId,
      bEndSiteId: r.bEndSiteId,
      fiberCount,
      trenchMeters: r.lengthMeters,
      cableMeters,
      jointCount: legJoints,
      connectorPairs,
      loss1310Db: total1310,
      loss1550Db: total1550,
      fiberLoss1310Db: fiberLoss1310,
      fiberLoss1550Db: fiberLoss1550,
      spliceLossDb: spliceLoss,
      connectorLossDb: connectorLoss,
      safetyMarginDb: rules.optical.safetyMarginDb,
      status: total1310 <= rules.optical.maximumLoss1310Db && total1550 <= rules.optical.maximumLoss1550Db ? 'PASS' : 'REVIEW',
    };
  });

  const provenance: EngineeringCalculationProvenance = {
    ruleProfileId: profile.profileId,
    ruleProfileVersion: profile.version,
    algorithmId: 'fibredraft.network-optical-budget',
    algorithmVersion: '2.0.0',
    inputPackageId: pkg.id,
    inputRevisionLabel: pkg.revisionLabel,
    acceptedRuleProfile: true,
  };
  return {
    topologyType,
    provenance,
    fiberCount,
    tubeCount,
    junctions,
    spliceSchedule,
    linkBudgets,
  };
}

export const BOQ_CATEGORY_LABELS: Record<BoqCategory, string> = {
  PRELIMINARIES: '01. Survey, Permits & Preliminaries',
  CIVIL: '02. Civil Works & Trenching',
  DUCTS: '03. HDPE Ducts & Sub-Duct Hardware',
  CHAMBERS: '04. Handholes, Manholes & Joint Chambers',
  CROSSINGS: '05. Road, Culvert & Special Crossings',
  CABLE: '06. Optical Fiber Cable & Blowing',
  SPLICING: '07. Splicing, Closures & ODF Termination',
  TERMINATION: '07. Splicing, Closures & ODF Termination',
  TESTING: '08. Testing, Commissioning & As-Built',
  CUSTOM: '09. Project-Specific Custom Items',
};

/**
 * Generates a rich, deterministic 8-section Telecom OSP Bill of Quantities (BoQ / Material Take-Off)
 * from the EngineeringPackage, live CableDrumPlan, and any engineer BoQ overrides or custom line items.
 */
export function generateBoqReport(
  pkg: EngineeringPackage,
  existingPlan?: CableDrumPlan
): BoqReport {
  const rules = requireApprovedEngineeringRuleProfile(pkg.engineeringRuleProfile);
  const profile = pkg.engineeringRuleProfile!;
  const plan = existingPlan || calculateCableAndDrumPlan(pkg);
  const fiberCount = rules.construction.fiberCount;

  const jointBoxCount = Math.max(
    pkg.nodes.filter((n) => n.isJointBox).length,
    plan.predictedJointCount
  );
  const totalChambers = pkg.nodes.length;
  const standardChamberCount = totalChambers - jointBoxCount;
  const odfSiteCount = pkg.sites.filter((s) => s.hasOdf).length;
  if (standardChamberCount < 0) throw new Error('Joint-box count cannot exceed the total chamber count.');
  if (odfSiteCount === 0) throw new Error('BoQ generation requires explicit ODF/site records; no site count will be invented.');
  if (!pkg.meta.hdpeSpec.trim()) throw new Error('BoQ generation requires the approved HDPE product specification.');

  const thrustBoreCrossings = pkg.crossings.filter(
    (c) => c.method !== 'open-cut' && c.crossingKind !== 'CULVERT' && c.crossingKind !== 'DRAINAGE'
  );
  const openCutCrossings = pkg.crossings.filter(
    (c) => c.method === 'open-cut' || c.crossingKind === 'CULVERT' || c.crossingKind === 'DRAINAGE'
  );

  const missingCrossingLengths = pkg.crossings.filter((crossing) =>
    !Number.isFinite(crossing.boreLengthMeters) || crossing.boreLengthMeters <= 0
  );
  if (missingCrossingLengths.length) {
    throw new Error('BoQ generation is blocked until every crossing has a measured or engineer-approved length: ' +
      missingCrossingLengths.map((crossing) => crossing.id).join(', '));
  }
  const thrustBoreMeters = thrustBoreCrossings.reduce((sum, crossing) => sum + crossing.boreLengthMeters, 0);
  const openCutMeters = openCutCrossings.reduce((sum, crossing) => sum + crossing.boreLengthMeters, 0);
  const totalCrossingMeters = thrustBoreMeters + openCutMeters;

  const hdpeDuctCount = rules.construction.hdpeDuctCount;
  const totalHdpeMeters = Math.round(plan.totalTrenchMeters * hdpeDuctCount * (1 + rules.boq.hdpeAllowancePercent / 100));
  const ductCouplers = Math.max(
    rules.boq.minimumDuctCouplers,
    Math.ceil(totalHdpeMeters / rules.boq.ductCouplerSpacingMeters)
  );
  const ductEndSeals = totalChambers * hdpeDuctCount * rules.boq.ductEntriesPerChamber;
  const routeMarkers = Math.max(
    rules.boq.minimumRouteMarkers,
    Math.ceil(plan.totalTrenchMeters / rules.boq.routeMarkerSpacingMeters) +
      pkg.crossings.length * rules.boq.routeMarkersPerCrossing
  );
  const softTrenchMeters = Math.max(0, plan.totalTrenchMeters - totalCrossingMeters);
  const reinstatementRatio = pkg.meta.draftingStyle === 'VECTOR_URBAN'
    ? rules.boq.urbanReinstatementRatio
    : rules.boq.highwayReinstatementRatio;
  const asphaltConcreteReinstatementMeters = Math.round(
    totalCrossingMeters + softTrenchMeters * reinstatementRatio
  );
  const sandBeddingM3 = Number(
    ((plan.totalTrenchMeters * (rules.construction.trenchWidthMm / 1000) * rules.boq.sandBeddingDepthMeters)).toFixed(1)
  );
  const slackStorageBrackets = plan.nodeAllocations.filter((allocation) => allocation.slackMeters > 0).length;
  const pigtailsPerSite = Math.min(fiberCount, rules.boq.maximumPigtailsPerSite);
  const totalFusionSplices = jointBoxCount * fiberCount + odfSiteCount * pigtailsPerSite;
  const spliceSleeves = Math.ceil(totalFusionSplices * (1 + rules.boq.spliceSleeveAllowancePercent / 100));
  const patchCordsAndPigtails = odfSiteCount * pigtailsPerSite;
  const routeKm = Number((plan.totalTrenchMeters / 1000).toFixed(2));
  const globeNoteCount = pkg.globeNotes?.length || 0;

  const baseItems: BoqLineItem[] = [
    // 01. PRELIMINARIES
    {
      itemCode: 'OSP-PRE-01',
      category: 'PRELIMINARIES',
      description: 'Physical Route Survey, Pegging & Utility Scanning',
      specification: 'RTK GPS corridor stakeout & existing utility locating',
      unit: 'km',
      quantity: routeKm,
      notes: `${pkg.routes.length} route segment(s)${globeNoteCount > 0 ? ` · ${globeNoteCount} field globe observation note(s) logged` : ''}.`,
    },
    {
      itemCode: 'OSP-PRE-02',
      category: 'PRELIMINARIES',
      description: 'Right-of-Way (ROW) Permits, Wayleave & Traffic Management',
      specification: 'Safety cones, reflective barriers, flagmen & municipal permits',
      unit: 'lot',
      quantity: 1,
      notes: `${pkg.meta.region} corridor safety & statutory compliance.`,
    },
    {
      itemCode: 'OSP-PRE-03',
      category: 'PRELIMINARIES',
      description: 'Engineering Design Drawings (HLD / LLD / Redline As-Built)',
      specification: `${pkg.meta.stage} CAD Package + KML/DXF/PDF Submission`,
      unit: 'set',
      quantity: 1,
      notes: 'Complete cover, SLD, strip maps, crossing profiles & coordinate schedules.',
    },

    // 02. CIVIL WORKS & TRENCHING
    {
      itemCode: 'OSP-CIV-01',
      category: 'CIVIL',
      description: 'Standard Trench Excavation, Bedding & Backfill',
      specification: `${rules.construction.trenchWidthMm}mm W × ≥${rules.construction.trenchDepthMm}mm D`,
      unit: 'm',
      quantity: plan.totalTrenchMeters,
      notes: 'Sum of independent verified/proposed route geometries (excludes disconnected gaps).',
    },
    {
      itemCode: 'OSP-CIV-02',
      category: 'CIVIL',
      description: 'Asphalt / Concrete Surface Saw-Cutting & Permanent Reinstatement',
      specification: 'Surface reinstatement to the approved project / authority specification',
      unit: 'm',
      quantity: asphaltConcreteReinstatementMeters,
      notes: 'Driveways, urban kerb sections, and open-cut crossing reinstatement.',
    },
    {
      itemCode: 'OSP-CIV-03',
      category: 'CIVIL',
      description: 'Imported Clean River Sand Bedding & Compaction',
      specification: 'Sand bedding and duct surround to the approved project construction specification',
      unit: 'm³',
      quantity: sandBeddingM3,
      notes: `Calculated using the approved ${rules.construction.trenchWidthMm}mm trench width and ${rules.boq.sandBeddingDepthMeters}m bedding depth along ${plan.totalTrenchMeters.toLocaleString()}m.`,
    },
    {
      itemCode: 'OSP-CIV-04',
      category: 'CIVIL',
      description: 'Underground Fiber Optic Warning Tape',
      specification: 'Detectable underground warning tape per approved project specification',
      unit: 'm',
      quantity: plan.totalTrenchMeters,
      notes: 'Continuous warning strip along entire excavated trench corridor.',
    },
    {
      itemCode: 'OSP-CIV-05',
      category: 'CIVIL',
      description: 'Concrete Route Marker Posts & Electronic Marker Balls',
      specification: `Stamped fibre route markers every ${rules.boq.routeMarkerSpacingMeters}m + crossing points`,
      unit: 'nos',
      quantity: routeMarkers,
      notes: `Includes markers at all ${pkg.crossings.length} crossing(s) and major route bends.`,
    },

    // 03. DUCTS & SUB-DUCT HARDWARE
    {
      itemCode: 'OSP-DCT-01',
      category: 'DUCTS',
      description: 'HDPE Sub-Duct Supply & Installation',
      specification: pkg.meta.hdpeSpec,
      unit: 'm',
      quantity: totalHdpeMeters,
      notes: `${hdpeDuctCount} parallel sub-duct(s) along ${plan.totalTrenchMeters.toLocaleString()}m trench (+${rules.boq.hdpeAllowancePercent}% allowance).`,
    },
    {
      itemCode: 'OSP-DCT-02',
      category: 'DUCTS',
      description: 'High-Pressure Air-Tight HDPE Duct Couplers',
      specification: 'Compression / push-fit couplers matching the approved sub-duct specification',
      unit: 'nos',
      quantity: ductCouplers,
      notes: `One coupler per ${rules.boq.ductCouplerSpacingMeters}m of HDPE duct.`,
    },
    {
      itemCode: 'OSP-DCT-03',
      category: 'DUCTS',
      description: 'Watertight Duct End-Plugs & Simplex Cable Duct Seals',
      specification: 'Gas/water-tight mechanical duct seals at chamber entries',
      unit: 'nos',
      quantity: ductEndSeals,
      notes: `${hdpeDuctCount} ducts × ${rules.boq.ductEntriesPerChamber} entries across ${totalChambers} chamber(s).`,
    },
    {
      itemCode: 'OSP-DCT-04',
      category: 'DUCTS',
      description: 'Pre-Installed Polypropylene Draw Rope / Pull Cord',
      specification: 'Braided draw rope in occupied and spare sub-ducts per approved specification',
      unit: 'm',
      quantity: totalHdpeMeters,
      notes: 'For cable hauling and future spare-duct utilization.',
    },

    // 04. CHAMBERS & MANHOLES
    {
      itemCode: 'OSP-CHM-01',
      category: 'CHAMBERS',
      description: 'Standard Handhole / Inspection Chamber (Precast Concrete + Heavy Cover)',
      specification: `${pkg.meta.nodePrefix || 'Chamber'} series; frame and cover class per approved project specification`,
      unit: 'nos',
      quantity: standardChamberCount,
      notes: `Configured spacing ${plan.config.effectiveTrenchSpacingMeters}m · ${plan.config.chamberSlackMeters}m coil every ${plan.config.slackEveryNChambers} chamber(s).`,
    },
    {
      itemCode: 'OSP-CHM-02',
      category: 'CHAMBERS',
      description: 'Heavy-Duty Splice / Joint Manhole Chamber',
      specification: `Reinforced joint chamber with ${plan.config.jointSpliceSlackMeters}m splice loop capacity`,
      unit: 'nos',
      quantity: jointBoxCount,
      notes: `${plan.config.jointPlacementMode === 'manual' ? 'Engineer-selected' : 'Drum-boundary'} joint locations (JO1..JO${Math.max(1, jointBoxCount)}).`,
    },
    {
      itemCode: 'OSP-CHM-03',
      category: 'CHAMBERS',
      description: 'Chamber Concrete Collar Apron, Sump & Permanent ID Stenciling',
      specification: 'Concrete surround apron and engraved chamber tag per approved project specification',
      unit: 'nos',
      quantity: totalChambers,
      notes: `Covers all ${totalChambers} handholes and joint chambers.`,
    },

    // 05. CROSSINGS (Dynamic)
    ...(thrustBoreCrossings.length > 0
      ? [
          {
            itemCode: 'OSP-CRS-01',
            category: 'CROSSINGS' as BoqCategory,
            description: 'Horizontal Directional Drilling / Thrust Boring + protective sleeve',
            specification: 'Protective sleeve and cover depth per approved crossing detail',
            unit: 'm',
            quantity: thrustBoreMeters,
            notes: `${thrustBoreCrossings.length} thrust-bore road crossing(s).`,
          },
        ]
      : []),
    ...(openCutCrossings.length > 0
      ? [
          {
            itemCode: 'OSP-CRS-02',
            category: 'CROSSINGS' as BoqCategory,
            description: 'Culvert / Bridge / Drainage Protection with approved protective sleeve and support',
            specification: 'Protective sleeve, supports and encasement per approved crossing detail',
            unit: 'm',
            quantity: openCutMeters,
            notes: `${openCutCrossings.length} culvert/drainage/open-cut crossing(s).`,
          },
        ]
      : []),

    // 06. OPTICAL FIBER CABLE & BLOWING
    {
      itemCode: 'OSP-CAB-01',
      category: 'CABLE',
      description: 'Single-Mode Optical Fiber Cable (Supply)',
      specification: `${pkg.meta.cableSpec} (${rules.cable.drumLengthMeters.toLocaleString()}m drum)`,
      unit: 'm',
      quantity: plan.totalCableMeters,
      notes: `Trench ${plan.totalTrenchMeters.toLocaleString()}m + ${plan.slackOverheadPercent}% sag & chamber/joint/ODF slack across ${plan.drumsRequired} drum(s).`,
    },
    {
      itemCode: 'OSP-CAB-02',
      category: 'CABLE',
      description: 'Optical Fiber Cable Drums Required',
      specification: `${rules.cable.drumLengthMeters.toLocaleString()}m Drum Length`,
      unit: 'drums',
      quantity: plan.drumsRequired,
      notes: `Safety reserve buffer ${plan.config.drumSafetyReserveMeters}m/drum.`,
    },
    {
      itemCode: 'OSP-CAB-03',
      category: 'CABLE',
      description: 'Fiber Cable Air-Blowing / Hauling, Lubrication & Chamber Coiling',
      specification: 'Pneumatic jetting / tension-monitored pulling + cable tags',
      unit: 'm',
      quantity: plan.totalCableMeters,
      notes: 'Full installation labor along duct network.',
    },
    {
      itemCode: 'OSP-CAB-04',
      category: 'CABLE',
      description: 'Chamber Slack Storage Brackets & Fiber Identification Tags',
      specification: 'Hot-dip galvanized wall brackets + weatherproof cable tags',
      unit: 'sets',
      quantity: slackStorageBrackets,
      notes: 'Installed in all chambers carrying service loops or joint coils.',
    },

    // 07. SPLICING, CLOSURES & ODF TERMINATION
    {
      itemCode: 'OSP-SPL-01',
      category: 'SPLICING',
      description: 'IP68 Dome Optical Fiber Splice Closure (with Trays & Sealing Kit)',
      specification: `${fiberCount}F Capacity Mechanical / Heat-Shrink Dome Closure`,
      unit: 'nos',
      quantity: jointBoxCount,
      notes: 'One IP68 dome closure per Joint Box.',
    },
    {
      itemCode: 'OSP-SPL-02',
      category: 'SPLICING',
      description: 'Optical Core Fusion Splicing (Joint Boxes + ODF Pigtails)',
      specification: `Low-loss core-alignment fusion splicing (≤${rules.optical.spliceLossDb} dB/splice)`,
      unit: 'splices',
      quantity: totalFusionSplices,
      notes: `${jointBoxCount} joint(s) × ${fiberCount}F + ${odfSiteCount} ODF sites with up to ${rules.boq.maximumPigtailsPerSite} pigtails/site.`,
    },
    {
      itemCode: 'OSP-SPL-03',
      category: 'SPLICING',
      description: 'Heat-Shrink Fusion Splice Protection Sleeves',
      specification: '60mm steel-rod reinforced clear heat-shrink sleeves',
      unit: 'nos',
      quantity: spliceSleeves,
      notes: `Includes ${rules.boq.spliceSleeveAllowancePercent}% field allowance.`,
    },
    {
      itemCode: 'OSP-TRM-01',
      category: 'TERMINATION',
      description: 'Optical Distribution Frame (ODF) Panel with LC/SC Adapter Bulkheads',
      specification: `${fiberCount}F 19" Rack-Mount ODF Drawer + Cable Management`,
      unit: 'nos',
      quantity: odfSiteCount,
      notes: `${rules.cable.odfSiteSlackMeters}m ODF rack/riser slack budgeted per site.`,
    },
    {
      itemCode: 'OSP-TRM-02',
      category: 'TERMINATION',
      description: 'Single-Mode Pigtails & Duplex Patch Cords (LC/UPC or SC/APC)',
      specification: 'G.652D 2m color-coded TIA-598 pigtails & 3m patch cords',
      unit: 'nos',
      quantity: patchCordsAndPigtails,
      notes: `Allocated across ${odfSiteCount} tower/POP ODF site(s).`,
    },

    // 08. TESTING & COMMISSIONING
    {
      itemCode: 'OSP-TST-01',
      category: 'TESTING',
      description: 'End-to-End Bi-Directional OTDR & OPM/OLS Acceptance Testing',
      specification: '1310nm & 1550nm Trace Certification (.sor + PDF Report)',
      unit: 'cores',
      quantity: fiberCount * Math.max(1, pkg.routes.length),
      notes: 'All terminated and spliced cores tested in both directions.',
    },
    {
      itemCode: 'OSP-TST-02',
      category: 'TESTING',
      description: 'HDPE Sub-Duct Mandrel & Air-Pressure Integrity Test',
      specification: '85% ID mandrel pass + 6-bar pressure hold certification',
      unit: 'm',
      quantity: totalHdpeMeters,
      notes: 'Verified prior to cable blowing.',
    },
  ];

  // Apply engineer inline overrides (quantities, unit rates, specs, notes)
  const overrides = pkg.boqOverrides || {};
  const mergedBase: BoqLineItem[] = baseItems.map((item) => {
    const ov = overrides[item.itemCode];
    if (!ov) {
      return {
        ...item,
        unitRate: item.unitRate ?? 0,
        totalCost: Number(((item.unitRate ?? 0) * item.quantity).toFixed(2)),
      };
    }
    const quantity =
      typeof ov.quantity === 'number' && Number.isFinite(ov.quantity)
        ? Math.max(0, ov.quantity)
        : item.quantity;
    const unitRate =
      typeof ov.unitRate === 'number' && Number.isFinite(ov.unitRate)
        ? Math.max(0, ov.unitRate)
        : item.unitRate ?? 0;
    return {
      ...item,
      description: ov.description ?? item.description,
      specification: ov.specification ?? item.specification,
      unit: ov.unit ?? item.unit,
      notes: ov.notes ?? item.notes,
      quantity,
      unitRate,
      totalCost: Number((quantity * unitRate).toFixed(2)),
      isModified: true,
    };
  });

  // Append engineer custom project line items
  const customItems: BoqLineItem[] = (pkg.customBoqItems || []).map((ci) => {
    const qty = Math.max(0, Number(ci.quantity) || 0);
    const rate = Math.max(0, Number(ci.unitRate) || 0);
    return {
      ...ci,
      quantity: qty,
      unitRate: rate,
      totalCost: Number((qty * rate).toFixed(2)),
      isCustom: true,
    };
  });

  const allItems = [...mergedBase, ...customItems];

  // Compute category subtotals
  const catMap = new Map<BoqCategory, BoqCategorySummary>();
  let estimatedTotalCost = 0;
  for (const item of allItems) {
    const cost = item.totalCost || 0;
    estimatedTotalCost += cost;
    const existing = catMap.get(item.category);
    if (existing) {
      existing.itemCount += 1;
      existing.subtotalCost = Number((existing.subtotalCost + cost).toFixed(2));
    } else {
      catMap.set(item.category, {
        category: item.category,
        label: BOQ_CATEGORY_LABELS[item.category] || item.category,
        itemCount: 1,
        subtotalCost: Number(cost.toFixed(2)),
      });
    }
  }

  const provenance: EngineeringCalculationProvenance = {
    ruleProfileId: profile.profileId,
    ruleProfileVersion: profile.version,
    algorithmId: 'fibredraft.boq-material-takeoff',
    algorithmVersion: '2.0.0',
    inputPackageId: pkg.id,
    inputRevisionLabel: pkg.revisionLabel,
    acceptedRuleProfile: true,
  };
  return {
    provenance,
    projectTitle: pkg.meta.projectTitle,
    stage: pkg.meta.stage,
    generatedAt: new Date().toISOString(),
    totalTrenchMeters: plan.totalTrenchMeters,
    totalCableMeters: plan.totalCableMeters,
    drumsRequired: plan.drumsRequired,
    currency: pkg.boqCurrency || 'NGN',
    estimatedTotalCost: Number(estimatedTotalCost.toFixed(2)),
    categorySummary: Array.from(catMap.values()),
    items: allItems,
  };
}

/** Exports a BoQ report to RFC-4180 CSV for Excel / procurement workflows. */
export function exportBoqToCsv(boq: BoqReport): string {
  const esc = (val: string | number) => {
    const s = String(val ?? '');
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const header = [
    'Item Code',
    'Category',
    'Description',
    'Specification',
    'Unit',
    'Quantity',
    'Notes',
    `Unit Rate (${boq.currency || 'NGN'})`,
    `Total Cost (${boq.currency || 'NGN'})`,
  ];
  const rows = boq.items.map((item) => [
    item.itemCode,
    item.category,
    item.description,
    item.specification,
    item.unit,
    item.quantity,
    item.notes,
    item.unitRate ?? 0,
    item.totalCost ?? 0,
  ]);
  return [header, ...rows].map((row) => row.map(esc).join(',')).join('\n');
}
