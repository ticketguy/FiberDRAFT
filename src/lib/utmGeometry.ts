import JSZip from 'jszip';
import {
  ClippedTracedRoad,
  EngineeringPackage,
  HandholeNode,
  LandmarkCategory,
  RouteGeometry,
  RouteLandmark,
  SceneObject,
  SheetEditState,
  SheetSceneGraph,
  ValidationCheck,
  ValidationReport,
} from '../types/engineering';
import {
  getUtmZone,
  validateCoordinateSystem,
  validateWgs84Coordinate,
} from './kmlXmlParser';
import { haversineMeters, polylineLengthMeters } from './kmzParser';

export interface UtmPoint {
  easting: number;
  northing: number;
  zone: number;
  hemisphere: 'N' | 'S';
}

export interface Pt2D {
  x: number;
  y: number;
}

/**
 * Pure deterministic WGS84 -> UTM projection (Transverse Mercator, WGS84 ellipsoid).
 * Validates WGS84/UTM bounds before computing metric projection.
 * Runs in code only — the AI model never outputs coordinates.
 */
export function wgs84ToUtm(lat: number, lon: number, forcedZone?: number): UtmPoint {
  const issue = validateWgs84Coordinate(lat, lon, {
    requireUtmDomain: true,
    allowNullIsland: false,
  });
  if (issue) {
    throw new Error(`Invalid coordinate for UTM projection [${issue.code}]: ${issue.message}`);
  }
  if (
    forcedZone !== undefined &&
    (!Number.isInteger(forcedZone) || forcedZone < 1 || forcedZone > 60)
  ) {
    throw new Error(`Invalid forced UTM zone: ${String(forcedZone)} (must be integer 1..60).`);
  }

  const a = 6378137.0; // WGS84 semi-major axis
  const f = 1 / 298.257223563;
  const k0 = 0.9996;
  const e2 = f * (2 - f);
  const ep2 = e2 / (1 - e2);

  const zone = forcedZone ?? getUtmZone(lon);
  const lon0 = ((zone - 1) * 6 - 180 + 3) * (Math.PI / 180);

  const phi = (lat * Math.PI) / 180;
  const lam = (lon * Math.PI) / 180;

  const sinPhi = Math.sin(phi);
  const cosPhi = Math.cos(phi);
  const tanPhi = Math.tan(phi);

  const N = a / Math.sqrt(1 - e2 * sinPhi * sinPhi);
  const T = tanPhi * tanPhi;
  const C = ep2 * cosPhi * cosPhi;
  const A = cosPhi * (lam - lon0);

  const M =
    a *
    ((1 - e2 / 4 - (3 * e2 * e2) / 64 - (5 * e2 * e2 * e2) / 256) * phi -
      ((3 * e2) / 8 + (3 * e2 * e2) / 32 + (45 * e2 * e2 * e2) / 1024) * Math.sin(2 * phi) +
      ((15 * e2 * e2) / 256 + (45 * e2 * e2 * e2) / 1024) * Math.sin(4 * phi) -
      ((35 * e2 * e2 * e2) / 3072) * Math.sin(6 * phi));

  const easting =
    k0 *
      N *
      (A +
        ((1 - T + C) * A * A * A) / 6 +
        ((5 - 18 * T + T * T + 72 * C - 58 * ep2) * Math.pow(A, 5)) / 120) +
    500000.0;

  let northing =
    k0 *
    (M +
      N *
        tanPhi *
        ((A * A) / 2 +
          ((5 - T + 9 * C + 4 * C * C) * Math.pow(A, 4)) / 24 +
          ((61 - 58 * T + T * T + 600 * C - 330 * ep2) * Math.pow(A, 6)) / 720));

  const hemisphere: 'N' | 'S' = lat >= 0 ? 'N' : 'S';
  if (lat < 0) northing += 10000000.0;

  return { easting, northing, zone, hemisphere };
}

/**
 * Projects a WGS84 point onto the nearest segment of a WGS84 polyline in UTM space.
 * Returns exact { chainage, side: 'left' | 'right', offsetMeters, projEasting, projNorthing }.
 */
export function projectPointOntoRoute(
  lat: number,
  lon: number,
  polyline: Array<[number, number]>
): {
  chainage: number;
  side: 'left' | 'right';
  offsetMeters: number;
  projEasting: number;
  projNorthing: number;
  utmZone: number;
} {
  if (polyline.length < 2) {
    const u = wgs84ToUtm(lat, lon);
    return {
      chainage: 0,
      side: 'left',
      offsetMeters: 0,
      projEasting: u.easting,
      projNorthing: u.northing,
      utmZone: u.zone,
    };
  }

  const refZone = getUtmZone(polyline[0][1]);
  const utmPoly = polyline.map(([la, lo]) => wgs84ToUtm(la, lo, refZone));
  const pt = wgs84ToUtm(lat, lon, refZone);

  let bestDist = Infinity;
  let bestChainage = 0;
  let bestSide: 'left' | 'right' = 'left';
  let bestProjE = pt.easting;
  let bestProjN = pt.northing;

  let runningChainage = 0;

  for (let i = 1; i < utmPoly.length; i++) {
    const a = utmPoly[i - 1];
    const b = utmPoly[i];
    const dx = b.easting - a.easting;
    const dy = b.northing - a.northing;
    const segLenSq = dx * dx + dy * dy;
    const segLen = Math.sqrt(segLenSq);

    let t = 0;
    if (segLenSq > 1e-6) {
      t = Math.max(0, Math.min(1, ((pt.easting - a.easting) * dx + (pt.northing - a.northing) * dy) / segLenSq));
    }

    const px = a.easting + t * dx;
    const py = a.northing + t * dy;
    const ex = pt.easting - px;
    const ey = pt.northing - py;
    const dist = Math.hypot(ex, ey);

    if (dist < bestDist) {
      bestDist = dist;
      bestChainage = runningChainage + t * segLen;
      bestProjE = px;
      bestProjN = py;
      // 2D cross product in East/North frame: +cross is LEFT of forward travel direction
      const cross = dx * ey - dy * ex;
      bestSide = cross >= 0 ? 'left' : 'right';
    }

    runningChainage += segLen;
  }

  return {
    chainage: Math.round(bestChainage),
    side: bestSide,
    offsetMeters: Math.round(bestDist),
    projEasting: bestProjE,
    projNorthing: bestProjN,
    utmZone: refZone,
  };
}

/**
 * Returns every independent route polyline on an EngineeringPackage without concatenating
 * disconnected routes into an artificial single path.
 */
export function getPackageRoutePolylines(pkg: EngineeringPackage): Array<Array<[number, number]>> {
  if (pkg.routeGeometries && pkg.routeGeometries.length > 0) {
    return pkg.routeGeometries
      .filter((rg) => rg.points.length >= 2)
      .map((rg) => rg.points);
  }
  return pkg.polyline.length >= 2 ? [pkg.polyline] : [];
}

/**
 * Projects a WGS84 point onto the nearest independent RouteGeometry without bridging
 * across disconnected route legs. Uses each leg's own UTM zone for metric projection.
 */
export function projectPointOntoRoutes(
  lat: number,
  lon: number,
  routeGeometries: RouteGeometry[]
): {
  routeGeometryId: string;
  routeIndex: number;
  legChainage: number;
  cumulativeChainage: number;
  side: 'left' | 'right';
  offsetMeters: number;
  utmZone: number;
} {
  if (routeGeometries.length === 0) {
    const u = wgs84ToUtm(lat, lon);
    return {
      routeGeometryId: 'route-geo-1',
      routeIndex: 0,
      legChainage: 0,
      cumulativeChainage: 0,
      side: 'left',
      offsetMeters: 0,
      utmZone: u.zone,
    };
  }

  let best = {
    routeGeometryId: routeGeometries[0].id,
    routeIndex: 0,
    legChainage: 0,
    cumulativeChainage: 0,
    side: 'left' as 'left' | 'right',
    offsetMeters: Infinity,
    utmZone: routeGeometries[0].utmZone,
  };

  let priorLegsLength = 0;
  for (let i = 0; i < routeGeometries.length; i++) {
    const rg = routeGeometries[i];
    if (rg.points.length >= 2) {
      const proj = projectPointOntoRoute(lat, lon, rg.points);
      if (proj.offsetMeters < best.offsetMeters) {
        best = {
          routeGeometryId: rg.id,
          routeIndex: i,
          legChainage: proj.chainage,
          cumulativeChainage: Math.round(priorLegsLength + proj.chainage),
          side: proj.side,
          offsetMeters: proj.offsetMeters,
          utmZone: proj.utmZone,
        };
      }
    }
    priorLegsLength += rg.lengthMeters;
  }

  return best;
}

/** Perpendicular distance from point p to line segment a-b. */
function perpendicularDist(p: Pt2D, a: Pt2D, b: Pt2D): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-9) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Classic Douglas-Peucker polyline simplification preserving corners. */
export function douglasPeucker(points: Pt2D[], epsilon: number): Pt2D[] {
  if (points.length <= 2) return points;
  let maxDist = 0;
  let maxIdx = 0;
  const first = points[0];
  const last = points[points.length - 1];

  for (let i = 1; i < points.length - 1; i++) {
    const d = perpendicularDist(points[i], first, last);
    if (d > maxDist) {
      maxDist = d;
      maxIdx = i;
    }
  }

  if (maxDist > epsilon) {
    const left = douglasPeucker(points.slice(0, maxIdx + 1), epsilon);
    const right = douglasPeucker(points.slice(maxIdx), epsilon);
    return [...left.slice(0, -1), ...right];
  }
  return [first, last];
}

/**
 * Simplifies a sheet polyline via Douglas-Peucker so it stays within ~6–10 vertices
 * while preserving genuine corners and bends.
 */
export function simplifyRouteForSheet(points: Pt2D[], targetMin = 6, targetMax = 10): Pt2D[] {
  if (points.length <= targetMax) return points;

  // Binary search / progressive epsilon in UTM meters
  let lo = 0.5;
  let hi = 250;
  let best = points;

  for (let iter = 0; iter < 14; iter++) {
    const mid = (lo + hi) / 2;
    const candidate = douglasPeucker(points, mid);
    best = candidate;
    if (candidate.length > targetMax) {
      lo = mid;
    } else if (candidate.length < targetMin) {
      hi = mid;
    } else {
      return candidate;
    }
  }

  return best.length >= 2 ? best : [points[0], points[points.length - 1]];
}

/** Category scoring weights for deterministic navigation-cue landmark selection. */
const CATEGORY_WEIGHT: Record<LandmarkCategory, number> = {
  junction: 38,
  market: 36,
  station: 34, // filling station
  church: 32,
  school: 30,
  government: 30,
  bus_stop: 28,
  bank: 26,
  hotel: 24,
  farm: 14,
  commercial: 12,
  building: 8,
};

const TINY_SHOP_PATTERN =
  /\b(kiosk|provision|barber|salon|tailor|pos\s*shop|phone\s*repair|mini\s*shop|stall|boutique)\b/i;

export function inferLandmarkCategoryFromName(name: string, types?: string[]): LandmarkCategory {
  const lower = `${name} ${(types || []).join(' ')}`.toLowerCase();
  if (/junction|roundabout|crossroad|intersection|expressway|flyover/.test(lower)) return 'junction';
  if (/market|plaza|shopping/.test(lower)) return 'market';
  if (/filling|fuel|petrol|oil|gas|nnpc|total|mobil|conoil|oando|sobaz|energy/.test(lower))
    return 'station';
  if (/church|cathedral|parish|chapel|mosque|kingdom hall|salvation army|anglican|catholic/.test(lower))
    return 'church';
  if (/school|college|univ|polytechnic|academy|primary|secondary|seminary/.test(lower))
    return 'school';
  if (/govt|government|judiciary|secretariat|dispensary|hospital|clinic|police|lga|palace|town hall|ministry/.test(lower))
    return 'government';
  if (/bus\s*stop|motor\s*park|park|transit|terminal/.test(lower)) return 'bus_stop';
  if (/bank|microfinance|zenith|gtb|first\s*bank|access\s*bank|uba/.test(lower)) return 'bank';
  if (/hotel|suites|lodge|resort|guest\s*house|inn/.test(lower)) return 'hotel';
  if (/farm|agro|poultry/.test(lower)) return 'farm';
  return 'commercial';
}

/**
 * Deterministic landmark scorer + selector following the field-navigation spec:
 * - Candidates within 80 m of the route (user-pinned landmarks always kept unless deleted!)
 * - Prefer junctions, markets, churches, filling stations, schools, hotels, bus stops, banks, gov buildings
 * - Prefer landmarks near an HH or near a road change
 * - Reject tiny shops, duplicate names, and unnamed features
 * - Spacing: max ~5 per sheet, minimum 40 m apart along route on the sheet
 */
export function scoreAndSelectLandmarks(
  candidates: RouteLandmark[],
  nodes: HandholeNode[],
  polylineOrRoutes: Array<[number, number]> | RouteGeometry[]
): RouteLandmark[] {
  const isRouteGeometries =
    polylineOrRoutes.length > 0 &&
    typeof polylineOrRoutes[0] === 'object' &&
    !Array.isArray(polylineOrRoutes[0]);
  const routeGeometries = isRouteGeometries ? (polylineOrRoutes as RouteGeometry[]) : null;
  const polyline = isRouteGeometries ? [] : (polylineOrRoutes as Array<[number, number]>);

  const seenNames = new Set<string>();
  const roadChangeChainages: number[] = [];

  for (let i = 1; i < nodes.length; i++) {
    if (
      nodes[i].roadName.trim().toLowerCase() !==
      nodes[i - 1].roadName.trim().toLowerCase()
    ) {
      roadChangeChainages.push(nodes[i].cumulativeMeters);
    }
  }

  const scored: Array<RouteLandmark & { _score: number; _sheetGroup: number }> = [];

  for (const lm of candidates) {
    const cleanName = (lm.name || '').trim();
    if (!cleanName || cleanName.toLowerCase() === 'unnamed') continue;

    const normName = cleanName.toLowerCase().replace(/\s+/g, ' ');
    if (seenNames.has(normName)) continue;

    const source = lm.source || 'pinned';
    const isPinnedOrUser = source === 'pinned' || source === 'user-edit';

    // Avoid tiny shops for suggested candidates
    if (!isPinnedOrUser && TINY_SHOP_PATTERN.test(cleanName)) continue;

    let chainage = lm.chainage;
    let offsetMeters = lm.offsetMeters;
    let side = lm.side;
    let routeGeometryId = lm.routeGeometryId;

    if (typeof lm.lat === 'number' && typeof lm.lon === 'number') {
      if (routeGeometries && routeGeometries.length > 0) {
        const proj = projectPointOntoRoutes(lm.lat, lm.lon, routeGeometries);
        chainage = proj.cumulativeChainage;
        offsetMeters = proj.offsetMeters;
        side = proj.side;
        routeGeometryId = proj.routeGeometryId;
      } else if (polyline.length >= 2) {
        const proj = projectPointOntoRoute(lm.lat, lm.lon, polyline);
        chainage = proj.chainage;
        offsetMeters = proj.offsetMeters;
        side = proj.side;
      }
    }

    // Distance filter: 80m corridor rule for suggested places (pinned ground truth always honored!)
    if (!isPinnedOrUser && typeof offsetMeters === 'number' && offsetMeters > 80) {
      continue;
    }

    // Find closest HH node
    let nearestNode = nodes.find((n) => n.id === lm.nearNodeId);
    let distToNearestHh = Infinity;
    if (typeof lm.lat === 'number' && typeof lm.lon === 'number') {
      for (const n of nodes) {
        const d = haversineMeters(lm.lat, lm.lon, n.lat, n.lon);
        if (d < distToNearestHh) {
          distToNearestHh = d;
          nearestNode = n;
        }
      }
    } else if (nearestNode) {
      distToNearestHh = 20;
      if (chainage === undefined) chainage = nearestNode.cumulativeMeters;
    }

    if (!nearestNode && nodes.length > 0) {
      nearestNode = nodes[0];
    }

    const category = lm.category || inferLandmarkCategoryFromName(cleanName);
    let score = CATEGORY_WEIGHT[category] ?? 12;

    if (isPinnedOrUser) score += 50; // Ground truth priority
    if (distToNearestHh <= 60) score += 18;
    else if (distToNearestHh <= 120) score += 10;

    if (
      chainage !== undefined &&
      roadChangeChainages.some((rc) => Math.abs(rc - chainage!) <= 100)
    ) {
      score += 20;
    }
    if (typeof offsetMeters === 'number') {
      score += Math.max(0, Math.round((80 - Math.min(80, offsetMeters)) / 8));
    }

    seenNames.add(normName);
    scored.push({
      ...lm,
      name: cleanName,
      category,
      nearNodeId: nearestNode?.id || lm.nearNodeId,
      side,
      chainage: chainage ?? nearestNode?.cumulativeMeters ?? 0,
      offsetMeters: offsetMeters ?? 18,
      routeGeometryId: routeGeometryId ?? nearestNode?.routeGeometryId,
      source,
      confirmed: lm.confirmed ?? isPinnedOrUser,
      score,
      _score: score,
      _sheetGroup: nearestNode?.sheetGroup ?? 1,
    });
  }

  // Group by sheetGroup and apply per-sheet spacing (min 40m apart, max ~5/sheet; pinned always retained)
  const bySheet = new Map<number, typeof scored>();
  for (const item of scored) {
    const list = bySheet.get(item._sheetGroup) || [];
    list.push(item);
    bySheet.set(item._sheetGroup, list);
  }

  const finalLandmarks: RouteLandmark[] = [];
  for (const [, list] of bySheet.entries()) {
    list.sort((a, b) => b._score - a._score);
    const chosen: typeof scored = [];
    for (const item of list) {
      const isGroundTruth = item.source === 'pinned' || item.source === 'user-edit';
      if (isGroundTruth) {
        chosen.push(item);
        continue;
      }
      if (chosen.length >= 5) continue;
      const tooClose = chosen.some(
        (c) => Math.abs((c.chainage ?? 0) - (item.chainage ?? 0)) < 40
      );
      if (!tooClose) {
        chosen.push(item);
      }
    }
    for (const c of chosen) {
      const { _score: _s, _sheetGroup: _g, ...clean } = c;
      finalLandmarks.push(clean);
    }
  }

  return finalLandmarks;
}

/** Computes unit normal vector perpendicular to polyline at index i */
function getNormalAt(pts: Pt2D[], idx: number): Pt2D {
  const prev = pts[Math.max(0, idx - 1)];
  const next = pts[Math.min(pts.length - 1, idx + 1)];
  const dx = next.x - prev.x;
  const dy = next.y - prev.y;
  const len = Math.hypot(dx, dy) || 1;
  return { x: -dy / len, y: dx / len };
}

/** Iterative collision-avoidance placement for circular HH/MH callout bubbles (r = 60) */
function placeBubblesWithoutOverlap(
  nodePositions: Pt2D[],
  corridorPoints: Pt2D[]
): Array<{ bx: number; by: number }> {
  const bubbleR = 60;
  const minDist = bubbleR * 2 + 20;

  const bubbles = nodePositions.map((pt, idx) => {
    const prev = nodePositions[Math.max(0, idx - 1)];
    const next = nodePositions[Math.min(nodePositions.length - 1, idx + 1)];
    let dx = next.x - prev.x;
    let dy = next.y - prev.y;
    if (Math.hypot(dx, dy) < 1) {
      dx = corridorPoints[corridorPoints.length - 1].x - corridorPoints[0].x || 1;
      dy = corridorPoints[corridorPoints.length - 1].y - corridorPoints[0].y || 0;
    }
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    // Alternate above (-1) and below (+1) the left-to-right route, pushing farther when below so road deck stays crisp
    const side = idx % 2 === 0 ? -1 : 1;
    const dist = side > 0 ? 148 : 126;
    return {
      bx: pt.x + nx * side * dist,
      by: pt.y + ny * side * dist,
    };
  });

  // Sample road centerline points (offset +30px below fiber corridor) so bubbles stay off the asphalt deck
  const roadSamples: Pt2D[] = corridorPoints.map((p, i) => {
    const n = getNormalAt(corridorPoints, i);
    return { x: p.x + n.x * 30, y: p.y + n.y * 30 };
  });

  for (let iter = 0; iter < 30; iter++) {
    for (let i = 0; i < bubbles.length; i++) {
      // Bubble-to-bubble repulsion
      for (let j = i + 1; j < bubbles.length; j++) {
        const dx = bubbles[j].bx - bubbles[i].bx;
        const dy = bubbles[j].by - bubbles[i].by;
        const dist = Math.hypot(dx, dy) || 0.01;
        if (dist < minDist) {
          const push = (minDist - dist) * 0.54;
          const ux = dx / dist;
          const uy = dy / dist;
          bubbles[i].bx -= ux * push;
          bubbles[i].by -= uy * push;
          bubbles[j].bx += ux * push;
          bubbles[j].by += uy * push;
        }
      }

      // Repel from manhole anchors on the fiber line
      for (const nPt of nodePositions) {
        const dx = bubbles[i].bx - nPt.x;
        const dy = bubbles[i].by - nPt.y;
        const dist = Math.hypot(dx, dy) || 0.01;
        if (dist < 104) {
          const push = (104 - dist) * 0.62;
          bubbles[i].bx += (dx / dist) * push;
          bubbles[i].by += (dy / dist) * push;
        }
      }

      // Repel from road deck samples so street labels remain legible
      for (const rPt of roadSamples) {
        const dx = bubbles[i].bx - rPt.x;
        const dy = bubbles[i].by - rPt.y;
        const dist = Math.hypot(dx, dy) || 0.01;
        if (dist < 88) {
          const push = (88 - dist) * 0.5;
          bubbles[i].bx += (dx / dist) * push;
          bubbles[i].by += (dy / dist) * push;
        }
      }

      // Clamp to safe drawing viewport above bottom insets & title block
      bubbles[i].bx = Math.max(115, Math.min(1265, bubbles[i].bx));
      bubbles[i].by = Math.max(120, Math.min(648, bubbles[i].by));

      // Keep top-right North Compass & Pipe Occupation Inset clear
      if (bubbles[i].bx > 1130 && bubbles[i].by < 225) {
        bubbles[i].by = 235;
      }
      // Keep top-left metadata & gap-flag header clear
      if (bubbles[i].bx < 520 && bubbles[i].by < 142) {
        bubbles[i].by = 148;
      }
    }
  }

  return bubbles.map((b) => ({ bx: Math.round(b.bx), by: Math.round(b.by) }));
}

/**
 * Deterministic UTM -> Douglas-Peucker -> Left-to-Right Rotated Sheet Scene Graph Compiler.
 * Merges persistent `pkg.sceneEdits[stripGroupIndex]` so user edits (`source: 'user-edit'`)
 * are NEVER overwritten when regenerating the drawing!
 */
export function buildSheetSceneGraph(
  pkg: EngineeringPackage,
  stripGroupIndex: number,
  matchIn?: string,
  matchOut?: string
): SheetSceneGraph {
  const groupNodes = pkg.nodes.filter((n) => n.sheetGroup === stripGroupIndex);
  const firstNodeGlobalIdx = pkg.nodes.findIndex((n) => n.id === groupNodes[0]?.id);
  const lastNodeGlobalIdx = pkg.nodes.findIndex(
    (n) => n.id === groupNodes[groupNodes.length - 1]?.id
  );
  const prevNode = firstNodeGlobalIdx > 0 ? pkg.nodes[firstNodeGlobalIdx - 1] : undefined;
  const nextNode =
    lastNodeGlobalIdx >= 0 && lastNodeGlobalIdx < pkg.nodes.length - 1
      ? pkg.nodes[lastNodeGlobalIdx + 1]
      : undefined;

  if (groupNodes.length === 0) {
    return {
      sheetGroup: stripGroupIndex,
      utmZone: 32,
      rotationDeg: 0,
      northRotationDeg: 0,
      corridorPoints: [
        { x: 220, y: 390 },
        { x: 1120, y: 390 },
      ],
      simplifiedVertexCount: 2,
      tracedRoads: [],
      objects: [],
      entryPt: { x: 220, y: 390 },
      exitPt: { x: 1120, y: 390 },
      entryAngleDeg: 0,
      exitAngleDeg: 0,
      matchIn,
      matchOut,
      sheetLengthMeters: 0,
      sheetStartChainage: 0,
      sheetEndChainage: 0,
      landmarkGapWarning: true,
    };
  }

  const groupRouteId = groupNodes[0].routeGeometryId;
  const matchingRouteGeometry = groupRouteId
    ? pkg.routeGeometries?.find((rg) => rg.id === groupRouteId)
    : undefined;
  const sameRoutePrev =
    prevNode && (!groupRouteId || prevNode.routeGeometryId === groupRouteId)
      ? prevNode
      : undefined;
  const sameRouteNext =
    nextNode && (!groupRouteId || nextNode.routeGeometryId === groupRouteId)
      ? nextNode
      : undefined;

  const refZone = matchingRouteGeometry?.utmZone ?? getUtmZone(groupNodes[0].lon);
  const fullPolyline =
    matchingRouteGeometry && matchingRouteGeometry.points.length >= 2
      ? matchingRouteGeometry.points
      : pkg.polyline.length >= 2
        ? pkg.polyline
        : groupNodes.map((n) => [n.lat, n.lon] as [number, number]);
  const fullUtm = fullPolyline.map(([lat, lon]) => wgs84ToUtm(lat, lon, refZone));

  const findNearestUtmIdx = (lat: number, lon: number) => {
    const u = wgs84ToUtm(lat, lon, refZone);
    let bestIdx = 0;
    let bestD = Infinity;
    for (let i = 0; i < fullUtm.length; i++) {
      const d = Math.hypot(fullUtm[i].easting - u.easting, fullUtm[i].northing - u.northing);
      if (d < bestD) {
        bestD = d;
        bestIdx = i;
      }
    }
    return bestIdx;
  };

  const firstIdx = findNearestUtmIdx(groupNodes[0].lat, groupNodes[0].lon);
  const lastIdx = findNearestUtmIdx(
    groupNodes[groupNodes.length - 1].lat,
    groupNodes[groupNodes.length - 1].lon
  );

  let sliceUtm: UtmPoint[] = [];
  if (fullUtm.length >= 2) {
    const lo = Math.min(firstIdx, lastIdx);
    const hi = Math.max(firstIdx, lastIdx);
    sliceUtm = fullUtm.slice(lo, hi + 1);
    if (firstIdx > lastIdx) sliceUtm.reverse();
  }
  if (sliceUtm.length < 2) {
    sliceUtm = groupNodes.map((n) => wgs84ToUtm(n.lat, n.lon, refZone));
  }

  const origin = wgs84ToUtm(groupNodes[0].lat, groupNodes[0].lon, refZone);
  // SVG local meters: +x East, -y North (so screen-up = North before rotation)
  const toLocal = (u: UtmPoint): Pt2D => ({
    x: u.easting - origin.easting,
    y: -(u.northing - origin.northing),
  });

  const localNodes = groupNodes.map((n) => toLocal(wgs84ToUtm(n.lat, n.lon, refZone)));
  let localPoly = sliceUtm.map(toLocal);

  if (localNodes.length === 1) {
    const prevL = sameRoutePrev
      ? toLocal(wgs84ToUtm(sameRoutePrev.lat, sameRoutePrev.lon, refZone))
      : { x: -220, y: 0 };
    const nextL = sameRouteNext
      ? toLocal(wgs84ToUtm(sameRouteNext.lat, sameRouteNext.lon, refZone))
      : { x: 220, y: 0 };
    const dx = nextL.x - prevL.x || 1;
    const dy = nextL.y - prevL.y || 0;
    const len = Math.hypot(dx, dy) || 1;
    localPoly = [
      { x: -(dx / len) * 240, y: -(dy / len) * 240 },
      { x: 0, y: 0 },
      { x: (dx / len) * 240, y: (dy / len) * 240 },
    ];
  }

  // Douglas-Peucker simplify to ~6-10 vertices per sheet while preserving real corners
  const simplifiedLocalPoly = simplifyRouteForSheet(localPoly, 6, 10);

  // Rotate EVERY strip sheet so the route chord runs cleanly LEFT-TO-RIGHT (0°)
  const startV = simplifiedLocalPoly[0];
  const endV = simplifiedLocalPoly[simplifiedLocalPoly.length - 1];
  const rawAngleRad = Math.atan2(endV.y - startV.y, endV.x - startV.x);
  const sheetRotateRad = -rawAngleRad; // brings start->end onto +x (left-to-right!)
  const sheetRotateDeg = (sheetRotateRad * 180) / Math.PI;
  const cosR = Math.cos(sheetRotateRad);
  const sinR = Math.sin(sheetRotateRad);

  const rotatePt = (p: Pt2D): Pt2D => ({
    x: p.x * cosR - p.y * sinR,
    y: p.x * sinR + p.y * cosR,
  });

  const rotNodes = localNodes.map(rotatePt);
  const rotPoly = simplifiedLocalPoly.map(rotatePt);
  const allPts = [...rotNodes, ...rotPoly];

  const minX = Math.min(...allPts.map((p) => p.x));
  const maxX = Math.max(...allPts.map((p) => p.x));
  const minY = Math.min(...allPts.map((p) => p.y));
  const maxY = Math.max(...allPts.map((p) => p.y));

  const spanX = Math.max(maxX - minX, 90);
  const spanY = Math.max(maxY - minY, 60);

  // Safe CAD viewport frame (1400x990) keeping bottom insets & title block clear
  const boxX = 215;
  const boxY = 235;
  const boxW = 945;
  const boxH = 310;

  const scale = Math.min(boxW / spanX, boxH / spanY);
  const contentW = spanX * scale;
  const contentH = spanY * scale;
  const offsetX = boxX + (boxW - contentW) / 2;
  const offsetY = boxY + (boxH - contentH) / 2;

  const mapPt = (p: Pt2D): Pt2D => ({
    x: Math.round(offsetX + (p.x - minX) * scale),
    y: Math.round(offsetY + (p.y - minY) * scale),
  });

  const nodePositions = rotNodes.map(mapPt);
  const mappedPoly = rotPoly.map(mapPt);

  // Entry & exit tangent extensions for perpendicular match lines A, B, C...
  const p0 = mappedPoly[0] || nodePositions[0];
  const p1 = mappedPoly[1] || nodePositions[nodePositions.length - 1] || { x: p0.x + 1, y: p0.y };
  const inDx = p0.x - p1.x;
  const inDy = p0.y - p1.y;
  const inLen = Math.hypot(inDx, inDy) || 1;
  const entryPt: Pt2D = {
    x: Math.round(Math.min(1265, Math.max(110, p0.x + (inDx / inLen) * 74))),
    y: Math.round(Math.min(640, Math.max(120, p0.y + (inDy / inLen) * 74))),
  };

  const pEnd = mappedPoly[mappedPoly.length - 1] || nodePositions[nodePositions.length - 1];
  const pPrev = mappedPoly[mappedPoly.length - 2] || p0;
  const outDx = pEnd.x - pPrev.x;
  const outDy = pEnd.y - pPrev.y;
  const outLen = Math.hypot(outDx, outDy) || 1;
  const exitPt: Pt2D = {
    x: Math.round(Math.min(1265, Math.max(110, pEnd.x + (outDx / outLen) * 74))),
    y: Math.round(Math.min(640, Math.max(120, pEnd.y + (outDy / outLen) * 74))),
  };

  const corridorPoints = [entryPt, ...mappedPoly, exitPt];

  const entryAngleDeg =
    (Math.atan2(
      (corridorPoints[1]?.y ?? exitPt.y) - entryPt.y,
      (corridorPoints[1]?.x ?? exitPt.x) - entryPt.x
    ) *
      180) /
    Math.PI;
  const exitAngleDeg =
    (Math.atan2(
      exitPt.y - (corridorPoints[corridorPoints.length - 2]?.y ?? entryPt.y),
      exitPt.x - (corridorPoints[corridorPoints.length - 2]?.x ?? entryPt.x)
    ) *
      180) /
    Math.PI;

  // Clip & simplify user-traced "Roads" within ~100m of this sheet's UTM route slice
  const clippedTracedRoads: ClippedTracedRoad[] = [];
  for (const road of pkg.tracedRoads || []) {
    if (road.points.length < 2) continue;
    const roadLocal = road.points.map(([la, lo]) => toLocal(wgs84ToUtm(la, lo, refZone)));
    // Keep vertices within 140m of any vertex on this sheet's localPoly (100m buffer + vertex slack)
    const keptLocal = roadLocal.filter((rp) => {
      for (let i = 0; i < localPoly.length - 1; i++) {
        if (perpendicularDist(rp, localPoly[i], localPoly[i + 1]) <= 140) return true;
      }
      return false;
    });
    if (keptLocal.length < 2) continue;
    const simplified = simplifyRouteForSheet(keptLocal, 2, 10);
    const mapped = simplified.map((pt) => mapPt(rotatePt(pt)));
    const midIdx = Math.floor(mapped.length / 2);
    const a = mapped[Math.max(0, midIdx - 1)] || mapped[0];
    const b = mapped[Math.min(mapped.length - 1, midIdx + 1)] || mapped[mapped.length - 1];
    let ang = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
    if (ang < -90 || ang > 90) ang += 180;
    clippedTracedRoads.push({
      id: road.id,
      name: road.name,
      points: mapped,
      labelPos: { x: Math.round((a.x + b.x) / 2), y: Math.round((a.y + b.y) / 2) - 8 },
      labelAngle: Math.round(ang),
      source: road.source,
    });
  }

  // Merge user-drawn custom roads from persisted sceneEdits (never overwritten!)
  const edits: SheetEditState | undefined = pkg.sceneEdits?.[stripGroupIndex];
  if (edits?.addedRoads?.length) {
    for (const cr of edits.addedRoads) {
      if (cr.points.length < 2) continue;
      const midIdx = Math.floor(cr.points.length / 2);
      const a = cr.points[Math.max(0, midIdx - 1)] || cr.points[0];
      const b = cr.points[Math.min(cr.points.length - 1, midIdx + 1)] || cr.points[cr.points.length - 1];
      let ang = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
      if (ang < -90 || ang > 90) ang += 180;
      clippedTracedRoads.push({
        id: cr.id,
        name: cr.label,
        points: cr.points,
        labelPos: { x: Math.round((a.x + b.x) / 2), y: Math.round((a.y + b.y) / 2) - 8 },
        labelAngle: Math.round(ang),
        source: 'user-edit',
      });
    }
  }

  const posById = new Map<string, Pt2D>();
  groupNodes.forEach((n, idx) => {
    if (nodePositions[idx]) posById.set(n.id, nodePositions[idx]);
  });

  const bubbleAnchors = placeBubblesWithoutOverlap(nodePositions, corridorPoints);
  const groupNodeIds = new Set(groupNodes.map((n) => n.id));
  const sheetSites = pkg.sites.filter((s) => s.nearNodeId && groupNodeIds.has(s.nearNodeId));
  const sheetCrossings = pkg.crossings.filter((c) => groupNodeIds.has(c.afterNodeId));
  const sheetLandmarks = pkg.landmarks.filter((l) => groupNodeIds.has(l.nearNodeId));

  const objects: SceneObject[] = [];

  // 1. Handholes / Joint Boxes (with draggable callout bubble positions)
  groupNodes.forEach((node, idx) => {
    const pt = nodePositions[idx];
    const bubble = bubbleAnchors[idx];
    if (!pt || !bubble) return;
    objects.push({
      id: `node:${node.id}`,
      type: node.isJointBox ? 'joint-box' : 'handhole',
      x: bubble.bx,
      y: bubble.by,
      anchorX: pt.x,
      anchorY: pt.y,
      rotation: 0,
      label: node.printedLabel || node.id,
      chainage: node.cumulativeMeters,
      source: 'pinned',
      meta: {
        nodeId: node.id,
        printedLabel: node.printedLabel,
        intervalMeters: node.intervalMeters,
        cumulativeMeters: node.cumulativeMeters,
        lat: node.lat,
        lon: node.lon,
        isJointBox: node.isJointBox,
        jointCode: node.jointCode,
        jointSerial: node.jointSerial,
        roadName: node.roadName,
      },
    });
  });

  // 2. Tower Sites
  sheetSites.forEach((site) => {
    const anchorNode = groupNodes.find((n) => n.id === site.nearNodeId) || groupNodes[0];
    const anchor = posById.get(site.nearNodeId || '') || nodePositions[0] || entryPt;
    const sx = Math.min(1110, Math.max(185, anchor.x + (anchor.x > 700 ? -125 : 95)));
    const sy = Math.max(145, Math.min(585, anchor.y - 96));
    objects.push({
      id: `site:${site.siteId}`,
      type: 'site',
      x: sx,
      y: sy,
      anchorX: anchor.x,
      anchorY: anchor.y,
      rotation: 0,
      label: site.siteId,
      chainage: anchorNode?.cumulativeMeters ?? 0,
      source: 'pinned',
      meta: {
        siteId: site.siteId,
        lat: site.lat,
        lon: site.lon,
        port: site.port,
        role: site.role,
      },
    });
  });

  // 3. Crossings
  sheetCrossings.forEach((cx, idx) => {
    const anchor = posById.get(cx.afterNodeId);
    if (!anchor) return;
    const nextIdx = groupNodes.findIndex((n) => n.id === cx.afterNodeId) + 1;
    const nextPt = nodePositions[nextIdx] || exitPt;
    const midX = Math.round((anchor.x + nextPt.x) / 2);
    const midY = Math.round((anchor.y + nextPt.y) / 2);
    const tx = Math.max(130, Math.min(1140, midX + (idx % 2 === 0 ? 48 : -118)));
    const ty = Math.max(115, Math.min(640, midY + (idx % 2 === 0 ? -56 : 62)));
    const afterNode = groupNodes.find((n) => n.id === cx.afterNodeId);

    objects.push({
      id: `crossing:${cx.id}`,
      type: 'crossing',
      x: tx,
      y: ty,
      anchorX: midX,
      anchorY: midY,
      rotation: 0,
      label: cx.roadCrossingLabel || 'Road Crossing',
      chainage: afterNode?.cumulativeMeters ?? 0,
      source: cx.source || 'pinned',
      meta: {
        crossingId: cx.id,
        boreLengthMeters: cx.boreLengthMeters,
        pvcSpec: cx.pvcSpec,
        hdpeSpec: cx.hdpeSpec,
        crossingKind: cx.crossingKind || 'THRUSTBORING',
        method: cx.method || 'thrust-bore',
        sleeve: cx.sleeve || cx.pvcSpec,
      },
    });
  });

  // 4. Navigation-Cue Landmarks (drawn on TRUE left/right side pushed out to readable offset + leader line)
  sheetLandmarks.forEach((lm, idx) => {
    let anchor = posById.get(lm.nearNodeId);
    let anchorNormal = { x: 0, y: -1 };
    if (typeof lm.lat === 'number' && typeof lm.lon === 'number') {
      const lmLocal = toLocal(wgs84ToUtm(lm.lat, lm.lon, refZone));
      const lmRot = rotatePt(lmLocal);
      const mapped = mapPt(lmRot);
      // Project onto nearest point on corridorPoints for clean leader-line anchor
      let bestDist = Infinity;
      let bestAnchor = anchor || corridorPoints[1] || { x: 500, y: 390 };
      let bestNorm = { x: 0, y: -1 };
      for (let i = 0; i < corridorPoints.length - 1; i++) {
        const a = corridorPoints[i];
        const b = corridorPoints[i + 1];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const lsq = dx * dx + dy * dy || 1;
        const t = Math.max(0, Math.min(1, ((mapped.x - a.x) * dx + (mapped.y - a.y) * dy) / lsq));
        const px = a.x + t * dx;
        const py = a.y + t * dy;
        const d = Math.hypot(mapped.x - px, mapped.y - py);
        if (d < bestDist) {
          bestDist = d;
          bestAnchor = { x: Math.round(px), y: Math.round(py) };
          bestNorm = getNormalAt(corridorPoints, i);
        }
      }
      anchor = bestAnchor;
      anchorNormal = bestNorm;
    } else if (anchor) {
      const nIdx = groupNodes.findIndex((n) => n.id === lm.nearNodeId);
      anchorNormal = getNormalAt(corridorPoints, Math.min(Math.max(1, nIdx + 1), corridorPoints.length - 1));
    }

    if (!anchor) return;

    // For a left-to-right route (+x), screen UP (-y) is LEFT side, screen DOWN (+y) is RIGHT side!
    // Check anchorNormal.y sign so 'left' is consistently upper side of route and 'right' is lower side.
    const rawSideSign = lm.side === 'left' ? -1 : 1;
    const ny = anchorNormal.y === 0 ? rawSideSign : Math.sign(anchorNormal.y) * rawSideSign;
    const nx = anchorNormal.y === 0 ? 0 : anchorNormal.x * (ny / anchorNormal.y);
    // Push out to ~68-104px (equivalent to ~1.5-2cm on an A3 sheet) to keep road edge & bubbles clear
    const pushDist = 72 + (idx % 2) * 30;
    const lx = Math.round(Math.min(1195, Math.max(165, anchor.x + nx * pushDist + ((idx % 3) - 1) * 24)));
    const ly = Math.round(Math.min(655, Math.max(105, anchor.y + ny * pushDist)));

    const anchorNode = groupNodes.find((n) => n.id === lm.nearNodeId);
    objects.push({
      id: `landmark:${lm.id}`,
      type: 'landmark',
      x: lx,
      y: ly,
      anchorX: anchor.x,
      anchorY: anchor.y,
      rotation: 0,
      label: lm.name,
      chainage: lm.chainage ?? anchorNode?.cumulativeMeters ?? 0,
      side: lm.side,
      offset: lm.offsetMeters ?? 20,
      source: lm.source || 'pinned',
      category: lm.category,
      confirmed: lm.confirmed ?? (lm.source !== 'suggested'),
      meta: {
        landmarkId: lm.id,
        placeId: lm.placeId,
        score: lm.score,
      },
    });
  });

  // 5. Apply persistent user edits (`source: 'user-edit'`) — NEVER overwritten on regeneration!
  const deletedSet = new Set(edits?.deletedIds || []);
  const mergedObjects: SceneObject[] = [];

  for (const obj of objects) {
    if (deletedSet.has(obj.id)) continue;
    const override = edits?.overrides?.[obj.id];
    if (override) {
      mergedObjects.push({
        ...obj,
        ...override,
        source: 'user-edit',
      });
    } else {
      mergedObjects.push(obj);
    }
  }

  // Append user-added landmarks / symbols from Asset Library
  if (edits?.addedObjects?.length) {
    for (const added of edits.addedObjects) {
      if (!deletedSet.has(added.id)) {
        const override = edits.overrides?.[added.id];
        mergedObjects.push(override ? { ...added, ...override, source: 'user-edit' } : added);
      }
    }
  }

  // Compute sheet chainage span & 300m landmark gap warning
  const sheetStartChainage = groupNodes[0].cumulativeMeters - groupNodes[0].intervalMeters;
  const sheetEndChainage = groupNodes[groupNodes.length - 1].cumulativeMeters;
  const sheetLengthMeters = Math.max(0, sheetEndChainage - Math.max(0, sheetStartChainage));
  const confirmedLandmarksOnSheet = mergedObjects.filter(
    (o) => (o.type === 'landmark' || o.type === 'symbol') && o.confirmed !== false
  );
  const landmarkGapWarning = confirmedLandmarksOnSheet.length === 0 && sheetLengthMeters >= 300;

  return {
    sheetGroup: stripGroupIndex,
    utmZone: refZone,
    rotationDeg: Math.round(sheetRotateDeg),
    northRotationDeg: Math.round(sheetRotateDeg),
    corridorPoints,
    simplifiedVertexCount: simplifiedLocalPoly.length,
    tracedRoads: clippedTracedRoads,
    objects: mergedObjects,
    entryPt,
    exitPt,
    entryAngleDeg,
    exitAngleDeg,
    matchIn,
    matchOut,
    sheetLengthMeters,
    sheetStartChainage: Math.max(0, sheetStartChainage),
    sheetEndChainage,
    landmarkGapWarning,
  };
}

/**
 * Strict Validation Gate (Fail Loudly — Do Not Guess):
 * 1. Route length vs KMZ polyline length within 2%
 * 2. HH numbering continuous with zero duplicates across all sheets
 * 3. Every HH has chainage and valid coordinates
 * 4. Every landmark has a source and non-empty name
 * 5. Reports every strip sheet with no landmark within 300m of the route
 */
export function validateEngineeringPackage(pkg: EngineeringPackage): ValidationReport {
  const checks: ValidationCheck[] = [];

  // 0. Coordinate Reference System & Source Coordinate Integrity
  const allCoordSamples: Array<{ lat: number; lon: number; featureName?: string }> = [];
  const routePolylines = getPackageRoutePolylines(pkg);
  routePolylines.forEach((pts, idx) => {
    pts.forEach(([lat, lon]) => {
      allCoordSamples.push({ lat, lon, featureName: pkg.routeGeometries?.[idx]?.name || `Route ${idx + 1}` });
    });
  });
  pkg.sites.forEach((s) => allCoordSamples.push({ lat: s.lat, lon: s.lon, featureName: s.siteId }));
  pkg.nodes.forEach((n) => allCoordSamples.push({ lat: n.lat, lon: n.lon, featureName: n.id }));

  const crsReport = validateCoordinateSystem(allCoordSamples);
  const parseErrors = (pkg.parseDiagnostics || []).filter((d) => d.severity === 'error');
  const crsErrors = crsReport.issues.filter((i) => i.severity === 'error');
  const crsWarnings = crsReport.issues.filter((i) => i.severity === 'warning');

  if (crsErrors.length > 0 || parseErrors.length > 0) {
    checks.push({
      id: 'val-crs',
      rule: 'Coordinate System & WGS84/UTM Integrity',
      status: 'fail',
      message: `${crsErrors.length + parseErrors.length} coordinate validation error(s): ${(crsErrors[0] || parseErrors[0]).message}`,
      sheetRef: 'Sheet 1',
      sheetNumber: 1,
    });
  } else if (crsWarnings.length > 0) {
    checks.push({
      id: 'val-crs',
      rule: 'Coordinate System & WGS84/UTM Integrity',
      status: 'warn',
      message: `UTM Zone(s) ${crsReport.utmZones.join(', ')}${crsReport.hemispheres.join('/')}: ${crsWarnings[0].message}`,
      sheetRef: 'Sheet 3',
      sheetNumber: 3,
    });
  } else {
    checks.push({
      id: 'val-crs',
      rule: 'Coordinate System & WGS84/UTM Integrity',
      status: 'pass',
      message: `All ${allCoordSamples.length} coordinates validated within UTM Zone ${crsReport.utmZones.join(', ')}${crsReport.hemispheres.join('/')}.`,
      sheetRef: 'Sheet 3',
      sheetNumber: 3,
    });
  }

  // 1. Route length vs independent KMZ route geometries within 2% (never concatenating disconnected legs)
  const independentGeomsLength =
    pkg.routeGeometries && pkg.routeGeometries.length > 0
      ? pkg.routeGeometries.reduce((sum, rg) => sum + rg.lengthMeters, 0)
      : pkg.polyline.length >= 2
        ? polylineLengthMeters(pkg.polyline)
        : 0;
  const kmzLengthMeters = pkg.kmzOriginalLengthMeters ?? independentGeomsLength;
  const routeLengthMeters =
    pkg.nodes[pkg.nodes.length - 1]?.cumulativeMeters ||
    pkg.routes.reduce((s, r) => s + r.lengthMeters, 0);
  const lengthDriftPercent =
    kmzLengthMeters > 0
      ? Number(((Math.abs(routeLengthMeters - kmzLengthMeters) / kmzLengthMeters) * 100).toFixed(2))
      : 0;

  if (kmzLengthMeters === 0) {
    checks.push({
      id: 'val-length',
      rule: 'KMZ Route Length Tolerance (≤ 2%)',
      status: 'warn',
      message: 'No KMZ polyline coordinates loaded to compare against route table length.',
      sheetRef: 'Sheet 1',
      sheetNumber: 1,
    });
  } else if (lengthDriftPercent <= 2) {
    checks.push({
      id: 'val-length',
      rule: 'KMZ Route Length Tolerance (≤ 2%)',
      status: 'pass',
      message: `Route length (${routeLengthMeters.toLocaleString()}m) matches independent KMZ route geometry (${kmzLengthMeters.toLocaleString()}m) within ${lengthDriftPercent}%.`,
      sheetRef: 'Sheet 1',
      sheetNumber: 1,
    });
  } else {
    checks.push({
      id: 'val-length',
      rule: 'KMZ Route Length Tolerance (≤ 2%)',
      status: 'fail',
      message: `Route length drift is ${lengthDriftPercent}% (table: ${routeLengthMeters.toLocaleString()}m vs KMZ route geometry: ${kmzLengthMeters.toLocaleString()}m — exceeds 2% threshold).`,
      sheetRef: 'Sheet 1',
      sheetNumber: 1,
    });
  }

  // 1b. Disconnected Route Topology Check
  if (pkg.routeGeometries && pkg.routeGeometries.length > 1) {
    const disconnectedLegs = pkg.routeGeometries.filter(
      (rg, idx) => idx > 0 && !rg.connectedToPrevious
    );
    if (disconnectedLegs.length > 0) {
      checks.push({
        id: 'val-route-topology',
        rule: 'Independent Route Topology Preservation',
        status: 'warn',
        message: `${pkg.routeGeometries.length} separate route geometries preserved (${disconnectedLegs.length} disconnected leg${disconnectedLegs.length === 1 ? '' : 's'} kept independent — not artificially joined).`,
        sheetRef: 'Sheet 3',
        sheetNumber: 3,
      });
    } else {
      checks.push({
        id: 'val-route-topology',
        rule: 'Independent Route Topology Preservation',
        status: 'pass',
        message: `All ${pkg.routeGeometries.length} route geometries preserved with continuous junction topology.`,
        sheetRef: 'Sheet 3',
        sheetNumber: 3,
      });
    }
  }

  // 1c. Asset Lifecycle & Verification Integrity (Proposed / Auto-Generated Assets Must NEVER Be Verified)
  const falselyVerifiedNodes = pkg.nodes.filter(
    (n) => n.verified && (n.isAutoGenerated || n.assetStatus === 'proposed')
  );
  const autoProposedCount = pkg.nodes.filter(
    (n) => n.isAutoGenerated || n.assetStatus === 'proposed'
  ).length;

  if (falselyVerifiedNodes.length > 0) {
    checks.push({
      id: 'val-verification-integrity',
      rule: 'Proposed vs Verified Asset Integrity',
      status: 'fail',
      message: `${falselyVerifiedNodes.length} automatically proposed handhole(s) (${falselyVerifiedNodes.slice(0, 4).map((n) => n.id).join(', ')}) are falsely marked as physically verified.`,
      sheetRef: 'Strip Maps',
    });
  } else if (pkg.meta.stage === 'AS-BUILT' && autoProposedCount > 0) {
    checks.push({
      id: 'val-verification-integrity',
      rule: 'Proposed vs Verified Asset Integrity',
      status: 'warn',
      message: `${autoProposedCount} auto-proposed handhole(s) remain unverified in AS-BUILT stage pending physical field survey confirmation.`,
      sheetRef: 'Strip Maps',
    });
  } else {
    checks.push({
      id: 'val-verification-integrity',
      rule: 'Proposed vs Verified Asset Integrity',
      status: 'pass',
      message: `Asset provenance intact: zero proposed/auto-generated assets are marked physically verified.`,
    });
  }

  // 2. HH numbering continuous with zero duplicates across sheets
  const seenLabels = new Set<string>();
  const duplicateLabels: string[] = [];
  const sequenceBreaks: string[] = [];

  pkg.nodes.forEach((n, idx) => {
    const label = (n.printedLabel || n.id).trim();
    if (seenLabels.has(label)) {
      duplicateLabels.push(label);
    }
    seenLabels.add(label);

    const numMatch = label.match(/(\d+)$/);
    if (numMatch) {
      const num = parseInt(numMatch[1], 10);
      if (num !== idx + 1) {
        sequenceBreaks.push(`${label} at pos ${idx + 1}`);
      }
    }
  });

  if (pkg.nodes.length === 0) {
    checks.push({
      id: 'val-hh-seq',
      rule: 'Continuous HH Numbering (Zero Duplicates)',
      status: 'warn',
      message: 'No reviewed chamber/handhole records were supplied. Numbering cannot yet be assessed.',
      sheetRef: 'Strip Maps',
    });
  } else if (duplicateLabels.length === 0 && sequenceBreaks.length === 0) {
    checks.push({
      id: 'val-hh-seq',
      rule: 'Continuous HH Numbering (Zero Duplicates)',
      status: 'pass',
      message: `All ${pkg.nodes.length} handholes are continuously numbered with zero duplicates.`,
    });
  } else {
    checks.push({
      id: 'val-hh-seq',
      rule: 'Continuous HH Numbering (Zero Duplicates)',
      status: 'fail',
      message:
        duplicateLabels.length > 0
          ? `Duplicate HH labels detected: ${Array.from(new Set(duplicateLabels)).join(', ')}.`
          : `Non-continuous HH numbering: ${sequenceBreaks.slice(0, 4).join(', ')}.`,
      sheetRef: 'Strip Maps',
    });
  }

  // 3. Every HH has chainage and valid coordinates
  const badNodes = pkg.nodes.filter(
    (n) =>
      !Number.isFinite(n.lat) ||
      !Number.isFinite(n.lon) ||
      (n.lat === 0 && n.lon === 0) ||
      !Number.isFinite(n.cumulativeMeters) ||
      n.cumulativeMeters < 0
  );
  const staleChainageNodes = pkg.nodes.filter(
    (n, i) => i > 0 && n.cumulativeMeters <= pkg.nodes[i - 1].cumulativeMeters
  );

  if (pkg.nodes.length === 0) {
    checks.push({
      id: 'val-hh-coords',
      rule: 'HH Chainage & GPS Coordinates',
      status: 'warn',
      message: 'No reviewed chamber/handhole records were supplied. Asset coordinates and chainage are not yet assessable.',
      sheetRef: 'Strip Maps',
    });
  } else if (badNodes.length === 0 && staleChainageNodes.length === 0) {
    checks.push({
      id: 'val-hh-coords',
      rule: 'HH Chainage & GPS Coordinates',
      status: 'pass',
      message: `Every HH (${pkg.nodes.length}/${pkg.nodes.length}) has monotonically increasing chainage and valid WGS84 coordinates.`,
    });
  } else {
    checks.push({
      id: 'val-hh-coords',
      rule: 'HH Chainage & GPS Coordinates',
      status: 'fail',
      message:
        badNodes.length > 0
          ? `Missing coordinates or chainage on: ${badNodes.map((n) => n.id).join(', ')}.`
          : `Stale / non-increasing chainage at: ${staleChainageNodes.map((n) => n.id).join(', ')}.`,
      sheetRef: staleChainageNodes[0] ? `Sheet ${4 + staleChainageNodes[0].sheetGroup}` : 'Strip Maps',
      sheetNumber: staleChainageNodes[0] ? 4 + staleChainageNodes[0].sheetGroup : undefined,
    });
  }

  // 4. Every landmark has a source and non-empty name
  const invalidLandmarks = pkg.landmarks.filter(
    (l) => !l.name || !l.name.trim() || !['pinned', 'suggested', 'user-edit'].includes(l.source || 'pinned')
  );
  const unconfirmedCount = pkg.landmarks.filter((l) => l.source === 'suggested' && !l.confirmed).length;

  if (invalidLandmarks.length === 0) {
    checks.push({
      id: 'val-lm-provenance',
      rule: 'Landmark Provenance & Naming',
      status: unconfirmedCount > 0 ? 'warn' : 'pass',
      message:
        unconfirmedCount > 0
          ? `${pkg.landmarks.length} landmarks have valid sources; ${unconfirmedCount} Google Places suggestion(s) awaiting user confirmation.`
          : `All ${pkg.landmarks.length} landmarks have verified data provenance and non-empty names.`,
    });
  } else {
    checks.push({
      id: 'val-lm-provenance',
      rule: 'Landmark Provenance & Naming',
      status: 'fail',
      message: `${invalidLandmarks.length} landmark(s) missing valid name or source provenance.`,
    });
  }

  // 5. Report every strip sheet with NO landmark within 300m of the route
  const stripGroups = Array.from(new Set(pkg.nodes.map((n) => n.sheetGroup))).sort((a, b) => a - b);
  const sheetsMissingLandmarks: number[] = [];

  for (const grp of stripGroups) {
    const grpNodes = pkg.nodes.filter((n) => n.sheetGroup === grp);
    const grpNodeIds = new Set(grpNodes.map((n) => n.id));
    const edits = pkg.sceneEdits?.[grp];
    const deletedSet = new Set(edits?.deletedIds || []);

    const activeLandmarks = pkg.landmarks.filter(
      (l) =>
        grpNodeIds.has(l.nearNodeId) &&
        !deletedSet.has(`landmark:${l.id}`) &&
        (l.offsetMeters === undefined || l.offsetMeters <= 300)
    );
    const userAddedLandmarks = (edits?.addedObjects || []).filter(
      (o) => (o.type === 'landmark' || o.type === 'symbol') && !deletedSet.has(o.id)
    );

    if (activeLandmarks.length === 0 && userAddedLandmarks.length === 0) {
      const sheetNo = 4 + grp;
      sheetsMissingLandmarks.push(sheetNo);
    }
  }

  if (sheetsMissingLandmarks.length === 0) {
    checks.push({
      id: 'val-lm-coverage',
      rule: 'Navigation Cue Coverage (≤ 300m)',
      status: 'pass',
      message: `Every strip sheet (${stripGroups.length}/${stripGroups.length}) has at least one navigation landmark within 300m.`,
    });
  } else {
    checks.push({
      id: 'val-lm-coverage',
      rule: 'Navigation Cue Coverage (≤ 300m)',
      status: 'warn',
      message: `No landmark within 300m on Sheet(s): ${sheetsMissingLandmarks.join(', ')}. Pin in KMZ, scan Google Places, or add manually in Edit Mode.`,
      sheetRef: `Sheet ${sheetsMissingLandmarks[0]}`,
      sheetNumber: sheetsMissingLandmarks[0],
    });
  }

  const failCount = checks.filter((c) => c.status === 'fail').length;
  const warnCount = checks.filter((c) => c.status === 'warn').length;
  const passCount = checks.filter((c) => c.status === 'pass').length;

  return {
    passed: failCount === 0,
    failCount,
    warnCount,
    passCount,
    kmzLengthMeters,
    routeLengthMeters,
    lengthDriftPercent,
    sheetsMissingLandmarks,
    checks,
  };
}

/**
 * Exports all strip-map Scene Graphs into a single canonical JSON document.
 */
export function exportPackageSceneGraphJson(pkg: EngineeringPackage): string {
  const stripGroups = Array.from(new Set(pkg.nodes.map((n) => n.sheetGroup))).sort((a, b) => a - b);
  const sheets = stripGroups.map((grp, idx) => {
    const matchIn = idx > 0 ? String.fromCharCode(65 + idx - 1) : undefined;
    const matchOut = idx < stripGroups.length - 1 ? String.fromCharCode(65 + idx) : undefined;
    return buildSheetSceneGraph(pkg, grp, matchIn, matchOut);
  });

  return JSON.stringify(
    {
      schema: 'fibredraft-scene-graph-v1',
      exportedAt: new Date().toISOString(),
      project: pkg.meta,
      validation: validateEngineeringPackage(pkg),
      sheets,
    },
    null,
    2
  );
}

/**
 * Generates a real OpenXML Microsoft Visio (.vsdx) ZIP package directly from the
 * deterministic Scene Graph JSON (one Visio page per strip-map sheet, A3 landscape 16.54" x 11.69").
 */
export async function exportPackageToVsdx(pkg: EngineeringPackage): Promise<Blob> {
  const zip = new JSZip();
  const stripGroups = Array.from(new Set(pkg.nodes.map((n) => n.sheetGroup))).sort((a, b) => a - b);
  const graphs = stripGroups.map((grp, idx) => {
    const matchIn = idx > 0 ? String.fromCharCode(65 + idx - 1) : undefined;
    const matchOut = idx < stripGroups.length - 1 ? String.fromCharCode(65 + idx) : undefined;
    return buildSheetSceneGraph(pkg, grp, matchIn, matchOut);
  });

  // A3 landscape in Visio inches (origin bottom-left!)
  const pageW = 16.535;
  const pageH = 11.693;
  const toVisioX = (x: number) => ((x / 1400) * pageW).toFixed(4);
  const toVisioY = (y: number) => (((990 - y) / 990) * pageH).toFixed(4);
  const esc = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  const pageOverrides = graphs
    .map(
      (_, i) =>
        `  <Override PartName="/visio/pages/page${i + 1}.xml" ContentType="application/vnd.ms-visio.page+xml"/>`
    )
    .join('\n');

  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/visio/document.xml" ContentType="application/vnd.ms-visio.drawing.main+xml"/>
  <Override PartName="/visio/pages/pages.xml" ContentType="application/vnd.ms-visio.pages+xml"/>
${pageOverrides}
</Types>`
  );

  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.microsoft.com/visio/2010/relationships/document" Target="visio/document.xml"/>
</Relationships>`
  );

  zip.file(
    'visio/_rels/document.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.microsoft.com/visio/2010/relationships/pages" Target="pages/pages.xml"/>
</Relationships>`
  );

  zip.file(
    'visio/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<VisioDocument xmlns="http://schemas.microsoft.com/office/visio/2012/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <DocumentProperties>
    <Title>${esc(pkg.meta.projectTitle)} — ${esc(pkg.meta.fibreCode)}</Title>
    <Creator>FibreDraft AI</Creator>
  </DocumentProperties>
</VisioDocument>`
  );

  const pageEntries = graphs
    .map(
      (g, i) => `  <Page ID="${i}" Name="Strip-${g.sheetGroup}" NameU="Strip-${g.sheetGroup}">
    <PageSheet>
      <Cell N="PageWidth" V="${pageW}"/>
      <Cell N="PageHeight" V="${pageH}"/>
    </PageSheet>
    <Rel r:id="rId${i + 1}"/>
  </Page>`
    )
    .join('\n');

  const pageRels = graphs
    .map(
      (_, i) =>
        `  <Relationship Id="rId${i + 1}" Type="http://schemas.microsoft.com/visio/2010/relationships/page" Target="page${i + 1}.xml"/>`
    )
    .join('\n');

  zip.file(
    'visio/pages/pages.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Pages xmlns="http://schemas.microsoft.com/office/visio/2012/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
${pageEntries}
</Pages>`
  );

  zip.file(
    'visio/pages/_rels/pages.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
${pageRels}
</Relationships>`
  );

  graphs.forEach((g, pageIdx) => {
    let shapeId = 1;
    const shapesXml: string[] = [];

    // Fiber route polyline segments
    for (let i = 1; i < g.corridorPoints.length; i++) {
      const a = g.corridorPoints[i - 1];
      const b = g.corridorPoints[i];
      const x1 = Number(toVisioX(a.x));
      const y1 = Number(toVisioY(a.y));
      const x2 = Number(toVisioX(b.x));
      const y2 = Number(toVisioY(b.y));
      shapesXml.push(`    <Shape ID="${shapeId++}" Type="Shape" NameU="FiberSeg${i}">
      <Cell N="BeginX" V="${x1}"/>
      <Cell N="BeginY" V="${y1}"/>
      <Cell N="EndX" V="${x2}"/>
      <Cell N="EndY" V="${y2}"/>
      <Cell N="LineColor" V="#DC2626"/>
      <Cell N="LineWeight" V="0.04"/>
      <Section N="Geometry" IX="0">
        <Row T="MoveTo" IX="1"><Cell N="X" V="0"/><Cell N="Y" V="0"/></Row>
        <Row T="LineTo" IX="2"><Cell N="X" V="${(x2 - x1).toFixed(4)}"/><Cell N="Y" V="${(y2 - y1).toFixed(4)}"/></Row>
      </Section>
    </Shape>`);
    }

    // Scene Objects (Handholes, Joint Boxes, Sites, Landmarks, Crossings, Symbols)
    for (const obj of g.objects) {
      const cx = toVisioX(obj.x);
      const cy = toVisioY(obj.y);
      const w = obj.type === 'landmark' ? '1.8' : obj.type === 'site' ? '1.5' : '1.15';
      const h = obj.type === 'landmark' ? '0.42' : obj.type === 'site' ? '0.85' : '0.9';
      const lineColor =
        obj.type === 'joint-box'
          ? '#D97706'
          : obj.type === 'site'
            ? '#DC2626'
            : obj.type === 'landmark'
              ? '#0F766E'
              : '#1D4ED8';

      shapesXml.push(`    <Shape ID="${shapeId++}" Type="Shape" NameU="${esc(obj.id)}">
      <Cell N="PinX" V="${cx}"/>
      <Cell N="PinY" V="${cy}"/>
      <Cell N="Width" V="${w}"/>
      <Cell N="Height" V="${h}"/>
      <Cell N="LineColor" V="${lineColor}"/>
      <Cell N="FillForegnd" V="#FFFFFF"/>
      <Text>${esc(obj.label)}${obj.chainage ? ` (${obj.chainage}m)` : ''}</Text>
    </Shape>`);
    }

    zip.file(
      `visio/pages/page${pageIdx + 1}.xml`,
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<PageContents xmlns="http://schemas.microsoft.com/office/visio/2012/main">
  <Shapes>
${shapesXml.join('\n')}
  </Shapes>
</PageContents>`
    );
  });

  return zip.generateAsync({ type: 'blob', mimeType: 'application/vnd.ms-visio.drawing' });
}
