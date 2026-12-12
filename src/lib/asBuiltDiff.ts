import {
  AssetLifecycleStatus,
  EngineeringPackage,
  ParsedKmzData,
  RouteGeometry,
  SurveyDiffItem,
  SurveyDiffReport,
} from '../types/engineering';
import { haversineMeters } from './kmzParser';
import { getPackageRoutePolylines, projectPointOntoRoutes } from './utmGeometry';

/**
 * Compares a post-installation / field-survey KMZ/KML against an existing design package (HLD/LLD).
 * Matches surveyed chambers to design chambers by nearest spatial proximity (within maxMatchMeters)
 * or matching ID, classifying every node as MATCHED, SHIFTED, ADDED_IN_SURVEY, or MISSING_IN_SURVEY.
 */
export function compareDesignToSurveyKmz(
  designPkg: EngineeringPackage,
  surveyKmz: ParsedKmzData,
  options?: {
    shiftToleranceMeters?: number;
    maxMatchMeters?: number;
  }
): SurveyDiffReport {
  const shiftTolerance = options?.shiftToleranceMeters ?? 5;
  const maxMatchMeters = options?.maxMatchMeters ?? 120;

  const surveyChambers = surveyKmz.placemarks.filter(
    (p) => p.inferredType === 'manhole'
  );

  const designRoutes: RouteGeometry[] =
    designPkg.routeGeometries && designPkg.routeGeometries.length > 0
      ? designPkg.routeGeometries
      : getPackageRoutePolylines(designPkg).map((pts, idx) => ({
          id: `route-fallback-${idx + 1}`,
          name: `Route ${idx + 1}`,
          folderPath: [],
          points: pts,
          originalCoordinates: pts.map(([lat, lon]) => ({ lat, lon })),
          lengthMeters: 0,
          utmZone: 32,
          hemisphere: 'N' as const,
          connectedToPrevious: idx === 0,
          gapFromPreviousMeters: 0,
          assetStatus: 'supplied' as const,
          source: 'kmz' as const,
        }));

  const usedSurveyIndices = new Set<number>();
  const items: SurveyDiffItem[] = [];

  let matchedCount = 0;
  let shiftedCount = 0;
  let missingCount = 0;
  let maxShiftMeters = 0;

  for (const designNode of designPkg.nodes) {
    let bestIdx = -1;
    let bestDist = Infinity;

    for (let i = 0; i < surveyChambers.length; i++) {
      if (usedSurveyIndices.has(i)) continue;
      const sc = surveyChambers[i];
      const dist = haversineMeters(designNode.lat, designNode.lon, sc.lat, sc.lon);

      // Prefer exact name/ID match within reasonable proximity
      const exactNameMatch =
        sc.name.trim().toUpperCase() === designNode.id.trim().toUpperCase() ||
        (designNode.originalName &&
          sc.name.trim().toUpperCase() === designNode.originalName.trim().toUpperCase());

      if (exactNameMatch && dist <= maxMatchMeters * 2) {
        bestIdx = i;
        bestDist = dist;
        break;
      }

      if (dist < bestDist && dist <= maxMatchMeters) {
        bestDist = dist;
        bestIdx = i;
      }
    }

    if (bestIdx === -1) {
      missingCount += 1;
      items.push({
        id: `diff-missing-${designNode.id}`,
        status: 'MISSING_IN_SURVEY',
        designNodeId: designNode.id,
        designLat: designNode.lat,
        designLon: designNode.lon,
        note: `Planned chamber ${designNode.id} was not found within ${maxMatchMeters}m in the field survey KMZ.`,
      });
      continue;
    }

    usedSurveyIndices.add(bestIdx);
    const sc = surveyChambers[bestIdx];
    const shiftMeters = Number(bestDist.toFixed(1));
    if (shiftMeters > maxShiftMeters) maxShiftMeters = shiftMeters;

    let chainageDeltaMeters: number | undefined;
    try {
      const proj = projectPointOntoRoutes(sc.lat, sc.lon, designRoutes);
      chainageDeltaMeters = Math.round(proj.cumulativeChainage - designNode.cumulativeMeters);
    } catch {
      chainageDeltaMeters = undefined;
    }

    const isShifted = shiftMeters > shiftTolerance;
    if (isShifted) {
      shiftedCount += 1;
    } else {
      matchedCount += 1;
    }

    items.push({
      id: `diff-match-${designNode.id}`,
      status: isShifted ? 'SHIFTED' : 'MATCHED',
      designNodeId: designNode.id,
      surveyName: sc.name,
      designLat: designNode.lat,
      designLon: designNode.lon,
      surveyLat: Number(sc.lat.toFixed(6)),
      surveyLon: Number(sc.lon.toFixed(6)),
      shiftMeters,
      chainageDeltaMeters,
      note: isShifted
        ? `As-built position shifted by ${shiftMeters}m from planned ${designNode.id} (tolerance ${shiftTolerance}m).`
        : `Field GPS matches planned ${designNode.id} within ${shiftMeters}m.`,
    });
  }

  let addedCount = 0;
  surveyChambers.forEach((sc, idx) => {
    if (usedSurveyIndices.has(idx)) return;
    addedCount += 1;
    items.push({
      id: `diff-added-${idx + 1}`,
      status: 'ADDED_IN_SURVEY',
      surveyName: sc.name,
      surveyLat: Number(sc.lat.toFixed(6)),
      surveyLon: Number(sc.lon.toFixed(6)),
      note: `New field chamber "${sc.name}" present in survey KMZ but not in LLD.`,
    });
  });

  const designLengthMeters =
    designPkg.kmzOriginalLengthMeters ??
    designPkg.routes.reduce((sum, r) => sum + r.lengthMeters, 0);
  const surveyLengthMeters = surveyKmz.totalLengthMeters;

  return {
    surveyFileName: surveyKmz.fileName,
    comparedAt: new Date().toISOString(),
    designLengthMeters,
    surveyLengthMeters,
    lengthDeltaMeters: Math.round(surveyLengthMeters - designLengthMeters),
    matchedCount,
    shiftedCount,
    addedCount,
    missingCount,
    maxShiftMeters: Number(maxShiftMeters.toFixed(1)),
    items,
  };
}

/**
 * Applies matched/shifted field survey GPS coordinates to the EngineeringPackage while
 * preserving the original LLD coordinates in `originalCoordinates` and marking updated nodes
 * strictly as `assetStatus: 'surveyed'` (NEVER auto-verifying to `verified: true`).
 */
export function applySurveyDiffToPackage(
  designPkg: EngineeringPackage,
  report: SurveyDiffReport
): EngineeringPackage {
  const diffByNodeId = new Map(
    report.items
      .filter((item) => item.designNodeId && (item.status === 'MATCHED' || item.status === 'SHIFTED'))
      .map((item) => [item.designNodeId!, item])
  );

  const now = new Date().toISOString();

  const updatedNodes = designPkg.nodes.map((node) => {
    const diff = diffByNodeId.get(node.id);
    if (!diff || diff.surveyLat === undefined || diff.surveyLon === undefined) {
      return node;
    }

    const fromStatus: AssetLifecycleStatus = node.assetStatus || 'proposed';
    const history = [
      ...(node.verificationHistory || []),
      {
        timestamp: now,
        fromStatus,
        toStatus: 'surveyed' as const,
        note: `Survey GPS applied from ${report.surveyFileName} (shift ${diff.shiftMeters ?? 0}m).`,
      },
    ];

    return {
      ...node,
      originalCoordinates: node.originalCoordinates || { lat: node.lat, lon: node.lon },
      lat: diff.surveyLat,
      lon: diff.surveyLon,
      assetStatus: 'surveyed' as const,
      isAutoGenerated: false,
      verified: false, // Requires explicit engineer verification step!
      verificationHistory: history,
    };
  });

  return {
    ...designPkg,
    nodes: updatedNodes,
    updatedAt: now,
  };
}

/**
 * Explicitly transitions a single chamber through the audited engineering lifecycle:
 * Proposed -> Surveyed -> Installed -> Verified.
 * Preserves full audit trail in `node.verificationHistory` and only sets `verified = true`
 * when explicitly promoted to `'verified'`.
 */
export function promoteNodeVerificationStatus(
  pkg: EngineeringPackage,
  nodeId: string,
  nextStatus: AssetLifecycleStatus,
  note?: string
): EngineeringPackage {
  const now = new Date().toISOString();

  const updatedNodes = pkg.nodes.map((node) => {
    if (node.id !== nodeId) return node;
    const fromStatus: AssetLifecycleStatus = node.verified
      ? 'verified'
      : node.assetStatus || (node.isAutoGenerated ? 'proposed' : 'supplied');

    if (fromStatus === nextStatus) return node;

    return {
      ...node,
      assetStatus: nextStatus,
      verified: nextStatus === 'verified',
      isAutoGenerated: nextStatus === 'proposed' ? node.isAutoGenerated : false,
      verificationHistory: [
        ...(node.verificationHistory || []),
        {
          timestamp: now,
          fromStatus,
          toStatus: nextStatus,
          note: note?.trim() || `Status updated from ${fromStatus} to ${nextStatus}.`,
        },
      ],
    };
  });

  return {
    ...pkg,
    nodes: updatedNodes,
    updatedAt: now,
  };
}
