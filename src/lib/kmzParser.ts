import JSZip from 'jszip';
import {
  AssetLifecycleStatus,
  CableCalculatorConfig,
  CoordinatePoint3D,
  CoordinateValidationIssue,
  CrossingKind,
  DesignStage,
  EngineeringPackage,
  HandholeNode,
  ParsedKmzCrossing,
  ParsedKmzData,
  RouteGeometry,
  RouteLandmark,
  RouteSegment,
  SheetDescriptor,
  ThrustBoringCrossing,
  TitleBlockStyle,
  TowerSite,
  TracedRoad,
} from '../types/engineering';
import {
  extractExtendedData,
  findDescendants,
  getDirectChild,
  getDirectChildText,
  getUtmZone,
  parseKmlCoordinatesWithDiagnostics,
  parseXmlDocument,
  splitPolylineAcrossUtmZones,
  validateCoordinateSystem,
  validateWgs84Coordinate,
  XmlElementNode,
} from './kmlXmlParser';
import {
  getPackageRoutePolylines,
  inferLandmarkCategoryFromName,
  projectPointOntoRoute,
  projectPointOntoRoutes,
  scoreAndSelectLandmarks,
} from './utmGeometry';
import {
  applyCableDrumPlanToPackage,
  DEFAULT_CABLE_CALCULATOR_CONFIG,
} from './ospEngineering';

/** Haversine distance in meters between two WGS84 lat/lon coordinates. */
export function haversineMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  if (
    !Number.isFinite(lat1) ||
    !Number.isFinite(lon1) ||
    !Number.isFinite(lat2) ||
    !Number.isFinite(lon2)
  ) {
    throw new Error(
      `Invalid non-finite coordinate passed to haversineMeters: (${lat1}, ${lon1}) -> (${lat2}, ${lon2}).`
    );
  }
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function polylineLengthMeters(points: Array<[number, number]>): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += haversineMeters(
      points[i - 1][0],
      points[i - 1][1],
      points[i][0],
      points[i][1]
    );
  }
  return Math.round(total);
}

type KmzFolderRole = 'sites' | 'manholes' | 'route' | 'roads' | 'landmarks' | 'crossings' | 'unknown';

function classifyFolderName(folderName: string): KmzFolderRole {
  const norm = folderName.trim().toLowerCase();
  if (!norm) return 'unknown';
  if (/^sites?\b|towers?|bts|odf/.test(norm)) return 'sites';
  if (/^(manholes?|hh|handholes?|mh|chambers?|manholes?\s*&\s*handholes?)\b/.test(norm)) return 'manholes';
  if (/^(roads?|streets?|highways?|traced\s*roads?)\b/.test(norm)) return 'roads';
  if (/^(landmarks?|pois?|cues?|navigation)\b/.test(norm)) return 'landmarks';
  if (/^(crossings?|thrust[- ]?bor|culverts?|drainage)\b/.test(norm)) return 'crossings';
  if (/^(route|routes|fiber\s*route|fibre\s*route|corridor|path|track|backbone|spurs?|legs?)\b/.test(norm)) return 'route';
  return 'unknown';
}

/** Walks nested folder path from innermost folder outward to determine semantic KMZ role. */
function classifyFolderPath(folderPath: string[]): KmzFolderRole {
  for (let i = folderPath.length - 1; i >= 0; i--) {
    const role = classifyFolderName(folderPath[i]);
    if (role !== 'unknown') return role;
  }
  return 'unknown';
}

/**
 * Determines lifecycle status strictly from explicit KMZ metadata (folder names, description, ExtendedData).
 * Defaults to 'supplied' — NEVER promotes unverified data to 'verified' automatically.
 */
function inferAssetLifecycleStatus(
  folderPath: string[],
  description: string,
  extendedData?: Record<string, string>
): AssetLifecycleStatus {
  const statusHint = [
    extendedData?.status,
    extendedData?.assetStatus,
    extendedData?.lifecycle,
    extendedData?.verification,
    ...folderPath,
    description,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  if (/\b(field[- ]?verified|physically[- ]?verified|as[- ]?built[- ]?verified|verified\s*[:=]\s*true)\b/.test(statusHint)) {
    return 'verified';
  }
  if (/\binstalled\b/.test(statusHint)) return 'installed';
  if (/\bsurveyed\b/.test(statusHint)) return 'surveyed';
  if (/\bexisting\b/.test(statusHint)) return 'existing';
  if (/\b(proposed|planned)\b/.test(statusHint)) return 'proposed';
  return 'supplied';
}

function inferPlacemarkType(
  name: string,
  folderRole: KmzFolderRole
): 'site' | 'manhole' | 'landmark' | 'crossing' {
  if (folderRole === 'sites') return 'site';
  if (folderRole === 'manholes') return 'manhole';
  if (folderRole === 'landmarks') return 'landmark';
  if (folderRole === 'crossings') return 'crossing';

  const upper = name.toUpperCase();
  if (
    /^(MH|HH|EO-|JE-)\s*[-_]?\d+/i.test(upper) ||
    upper.includes('MANHOLE') ||
    upper.includes('HANDHOLE') ||
    upper.includes('JOINT') ||
    /^JO\d+/i.test(upper)
  ) {
    return 'manhole';
  }
  if (
    /^(T\d{3,5}|IM\d{3,5}|AB\d{3,5}|LG\d{3,5}|EN\d{3,5}|RV\d{3,5}|AN\d{3,5}|DL\d{3,5}|SITE)/i.test(upper) ||
    upper.includes('TOWER') ||
    upper.includes('BTS') ||
    upper.includes('ODF') ||
    upper.includes('EXCHANGE')
  ) {
    return 'site';
  }
  if (/CROSSING|THRUST|BORE|CULVERT|DRAINAGE/.test(upper)) {
    return 'crossing';
  }
  return 'landmark';
}

function parseCrossingMetadata(name: string, description: string): {
  lengthMeters: number;
  method: 'thrust-bore' | 'open-cut';
  sleeve: string;
} {
  const combined = `${name} ${description}`;
  const lenMatch = combined.match(/(\d+(?:\.\d+)?)\s*m\b/i);
  const lengthMeters = lenMatch ? Math.max(2, Math.round(Number(lenMatch[1]))) : 12;
  const isOpenCut = /open[- ]?cut|culvert|drainage/i.test(combined);
  const method: 'thrust-bore' | 'open-cut' = isOpenCut ? 'open-cut' : 'thrust-bore';

  const sleeveMatch = combined.match(
    /(?:sleeve\s*[:=]\s*([^;\n|]+)|((?:Ø|ø)?\d+\s*mm\s*(?:PVC|GI|HDPE)[^;\n,|]*))/i
  );
  const sleeve =
    sleeveMatch?.[1]?.trim() ||
    sleeveMatch?.[2]?.trim() ||
    (isOpenCut ? `Ø110mm GI Pipe ${lengthMeters + 2}m` : `Ø110mm PVC ${lengthMeters + 2}m`);

  return { lengthMeters, method, sleeve };
}

/**
 * Computes minimum distance (in meters) from either endpoint of `candidatePts` to any vertex or segment
 * of all previously parsed route polylines. Used to accurately detect connected branches/junctions vs
 * disconnected route geometries without ever concatenating them.
 */
function minDistanceToPriorRoutesMeters(
  candidatePts: Array<[number, number]>,
  priorPolylines: Array<Array<[number, number]>>
): number {
  if (priorPolylines.length === 0 || candidatePts.length === 0) return 0;
  const endpoints = [candidatePts[0], candidatePts[candidatePts.length - 1]];
  let minDist = Infinity;

  for (const prior of priorPolylines) {
    if (prior.length < 2) continue;
    for (const ep of endpoints) {
      // Fast check against vertices first; also project onto prior polyline when within same hemisphere/region
      for (const v of prior) {
        const d = haversineMeters(ep[0], ep[1], v[0], v[1]);
        if (d < minDist) minDist = d;
      }
      // If reasonably close (< 5km), check exact perpendicular projection onto segments (catches T-junctions mid-segment)
      const coarseDist = haversineMeters(ep[0], ep[1], prior[0][0], prior[0][1]);
      if (coarseDist < 200000) {
        try {
          const proj = projectPointOntoRoute(ep[0], ep[1], prior);
          if (proj.offsetMeters < minDist) {
            minDist = proj.offsetMeters;
          }
        } catch {
          // Cross-domain projection fallback handled by vertex Haversine above
        }
      }
    }
  }

  return Number.isFinite(minDist) ? Math.round(minDist) : 0;
}

/**
 * Unpacks a real .kmz archive (ZIP containing doc.kml) or parses a raw .kml text file.
 */
export async function parseKmzOrKmlFile(file: File): Promise<ParsedKmzData> {
  const lower = file.name.toLowerCase();
  let kmlText = '';

  if (lower.endsWith('.kmz')) {
    const buffer = await file.arrayBuffer();
    const zip = await JSZip.loadAsync(buffer);
    const kmlEntry =
      zip.file('doc.kml') ||
      Object.values(zip.files).find((f) => !f.dir && f.name.toLowerCase().endsWith('.kml'));
    if (!kmlEntry) {
      throw new Error('No .kml route file found inside this .kmz archive.');
    }
    kmlText = await kmlEntry.async('text');
  } else if (lower.endsWith('.kml') || lower.endsWith('.xml')) {
    kmlText = await file.text();
  } else {
    throw new Error('Please upload a valid Google Earth .kmz or .kml file.');
  }

  return parseKmlString(kmlText, file.name);
}

/**
 * Parses a KML string strictly respecting nested KMZ Folder Schema:
 * Sites, Manholes (or HH), Route, Roads, Landmarks, Crossings.
 * Runs deterministically in both Browser and Node.js without DOMParser.
 * Preserves every independent LineString (including inside MultiGeometry) without concatenation,
 * full folder hierarchy, ExtendedData, original 3D coordinates, and coordinate diagnostics.
 */
export function parseKmlString(kmlText: string, fileName: string): ParsedKmzData {
  const root = parseXmlDocument(kmlText);
  if (root.localName !== 'kml' && root.localName !== 'document') {
    throw new Error(
      `Invalid KML root element <${root.tag}>. Expected a valid KML <kml> document.`
    );
  }

  const documentNode =
    root.localName === 'document' ? root : getDirectChild(root, 'document') || root;
  const docName =
    getDirectChildText(documentNode, 'name') || fileName.replace(/\.(kmz|kml)$/i, '');

  const polylines: ParsedKmzData['polylines'] = [];
  const roads: TracedRoad[] = [];
  const crossings: ParsedKmzCrossing[] = [];
  const extractedPoints: ParsedKmzData['placemarks'] = [];
  const parseDiagnostics: CoordinateValidationIssue[] = [];

  const DISCONNECTED_GAP_THRESHOLD_METERS = 50;

  const visitContainer = (node: XmlElementNode, folderPath: string[]) => {
    for (const child of node.children) {
      if (child.localName === 'folder') {
        const folderName = getDirectChildText(child, 'name') || 'Unnamed Folder';
        visitContainer(child, [...folderPath, folderName]);
        continue;
      }

      if (child.localName === 'document') {
        visitContainer(child, folderPath);
        continue;
      }

      if (child.localName !== 'placemark') continue;

      const name = getDirectChildText(child, 'name') || '';
      const description = getDirectChildText(child, 'description') || '';
      const extendedData = extractExtendedData(child);
      const folderName = folderPath[folderPath.length - 1] || undefined;
      const folderRole = classifyFolderPath(folderPath);
      const assetStatus = inferAssetLifecycleStatus(folderPath, description, extendedData);

      // Extract EVERY LineString (direct child or nested inside MultiGeometry) independently
      const lineStrings = findDescendants(child, 'linestring');
      lineStrings.forEach((ls, lsIdx) => {
        const coordEl = getDirectChild(ls, 'coordinates');
        const featureName =
          lineStrings.length > 1
            ? `${name || docName} (Part ${lsIdx + 1})`
            : name || docName;

        if (!coordEl || !coordEl.text.trim()) {
          parseDiagnostics.push({
            severity: 'warning',
            code: 'EMPTY_LINESTRING',
            message: `LineString "${featureName}" has no <coordinates> text and was skipped.`,
            featureName,
            folderPath,
          });
          return;
        }

        const parsed = parseKmlCoordinatesWithDiagnostics(coordEl.text, {
          featureName,
          folderPath,
        });
        parseDiagnostics.push(...parsed.diagnostics);

        if (parsed.points.length < 2) {
          parseDiagnostics.push({
            severity: 'error',
            code: 'DEGENERATE_LINESTRING',
            message: `LineString "${featureName}" has fewer than 2 valid vertices (${parsed.points.length}) and cannot form a route geometry.`,
            featureName,
            folderPath,
          });
          return;
        }

        if (folderRole === 'roads') {
          if (name) {
            roads.push({
              id: `road-kmz-${roads.length + 1}`,
              name: lineStrings.length > 1 ? `${name} (${lsIdx + 1})` : name,
              points: parsed.points,
              source: 'pinned',
              folderPath: [...folderPath],
              description: description || undefined,
              originalCoordinates: parsed.originalCoordinates,
            });
          }
        } else {
          const gapFromPreviousMeters =
            polylines.length === 0
              ? 0
              : minDistanceToPriorRoutesMeters(
                  parsed.points,
                  polylines.map((p) => p.points)
                );
          const connectedToPrevious =
            polylines.length === 0 || gapFromPreviousMeters <= DISCONNECTED_GAP_THRESHOLD_METERS;

          const utmSplits = splitPolylineAcrossUtmZones(parsed.points);
          if (utmSplits.length > 1) {
            parseDiagnostics.push({
              severity: 'warning',
              code: 'UTM_MERIDIAN_SPLIT',
              message: `Route "${featureName}" crosses a 6° UTM meridian (${utmSplits.map((s) => `${s.utmZone}${s.hemisphere}`).join(' -> ')}); zone-split geometry prepared for metric projection.`,
              featureName,
              folderPath,
            });
          }

          polylines.push({
            id: `route-geo-${polylines.length + 1}`,
            name: featureName,
            folderName,
            folderPath: [...folderPath],
            description: description || undefined,
            points: parsed.points,
            originalCoordinates: parsed.originalCoordinates,
            lengthMeters: polylineLengthMeters(parsed.points),
            connectedToPrevious,
            gapFromPreviousMeters,
            source: 'kmz',
            extendedData,
          });
        }
      });

      // Extract EVERY Point (direct child or nested inside MultiGeometry)
      const pointEls = findDescendants(child, 'point');
      pointEls.forEach((ptEl, ptIdx) => {
        const coordEl = getDirectChild(ptEl, 'coordinates');
        const featureName =
          pointEls.length > 1
            ? `${name || 'Unnamed'} (${ptIdx + 1})`
            : name || 'Unnamed';

        if (!coordEl || !coordEl.text.trim()) {
          parseDiagnostics.push({
            severity: 'warning',
            code: 'EMPTY_POINT',
            message: `Point placemark "${featureName}" has no <coordinates> text and was skipped.`,
            featureName,
            folderPath,
          });
          return;
        }

        const parsed = parseKmlCoordinatesWithDiagnostics(coordEl.text, {
          featureName,
          folderPath,
        });
        parseDiagnostics.push(...parsed.diagnostics);

        if (parsed.points.length < 1) return;

        const [lat, lon] = parsed.points[0];
        const alt = parsed.originalCoordinates[0]?.alt;
        const inferredType = inferPlacemarkType(featureName, folderRole);

        if (inferredType === 'crossing') {
          const meta = parseCrossingMetadata(featureName, description);
          crossings.push({
            name: name || 'Road Crossing',
            description,
            lat,
            lon,
            alt,
            folderName,
            folderPath: [...folderPath],
            lengthMeters: meta.lengthMeters,
            method: meta.method,
            sleeve: meta.sleeve,
            extendedData,
          });
        } else {
          extractedPoints.push({
            name: featureName,
            description,
            folderName,
            folderPath: [...folderPath],
            lat,
            lon,
            alt,
            inferredType,
            assetStatus,
            extendedData,
          });
        }
      });
    }
  };

  visitContainer(documentNode, []);

  if (polylines.length === 0 && extractedPoints.length < 2) {
    throw new Error('No valid fiber route LineStrings or site coordinates were found in this KMZ/KML.');
  }

  // If no explicit Route LineString exists, synthesize a proposed track from ordered sites/manholes
  if (polylines.length === 0 && extractedPoints.length >= 2) {
    const routeSourcePts = extractedPoints.filter(
      (p) => p.inferredType === 'site' || p.inferredType === 'manhole'
    );
    const chosen = routeSourcePts.length >= 2 ? routeSourcePts : extractedPoints;
    const pts = chosen.map((p) => [p.lat, p.lon] as [number, number]);
    const orig: CoordinatePoint3D[] = chosen.map((p) => ({
      lat: p.lat,
      lon: p.lon,
      alt: p.alt,
    }));

    polylines.push({
      id: 'route-geo-1',
      name: docName,
      folderPath: [],
      points: pts,
      originalCoordinates: orig,
      lengthMeters: polylineLengthMeters(pts),
      connectedToPrevious: true,
      gapFromPreviousMeters: 0,
      source: 'synthesized',
    });

    parseDiagnostics.push({
      severity: 'warning',
      code: 'SYNTHESIZED_ROUTE_FROM_POINTS',
      message:
        'No explicit <LineString> route found in KMZ; synthesized preliminary corridor from ordered point placemarks.',
    });
  }

  const allCoordSamples: Array<{
    lat: number;
    lon: number;
    featureName?: string;
    folderPath?: string[];
  }> = [
    ...polylines.flatMap((pl) =>
      pl.points.map(([lat, lon]) => ({
        lat,
        lon,
        featureName: pl.name,
        folderPath: pl.folderPath,
      }))
    ),
    ...roads.flatMap((r) =>
      r.points.map(([lat, lon]) => ({
        lat,
        lon,
        featureName: r.name,
        folderPath: r.folderPath,
      }))
    ),
    ...extractedPoints.map((p) => ({
      lat: p.lat,
      lon: p.lon,
      featureName: p.name,
      folderPath: p.folderPath,
    })),
    ...crossings.map((c) => ({
      lat: c.lat,
      lon: c.lon,
      featureName: c.name,
      folderPath: c.folderPath,
    })),
  ];

  const coordinateSystem = validateCoordinateSystem(allCoordSamples);

  const lats = allCoordSamples.map((p) => p.lat);
  const lons = allCoordSamples.map((p) => p.lon);
  const disconnectedRouteCount = polylines.filter(
    (p, idx) => idx > 0 && !p.connectedToPrevious
  ).length;

  return {
    fileName,
    documentName: docName,
    polylines,
    roads,
    crossings,
    placemarks: extractedPoints,
    folderSummary: {
      sites: extractedPoints.filter((p) => p.inferredType === 'site').length,
      manholes: extractedPoints.filter((p) => p.inferredType === 'manhole').length,
      routes: polylines.length,
      roads: roads.length,
      landmarks: extractedPoints.filter((p) => p.inferredType === 'landmark').length,
      crossings: crossings.length,
    },
    disconnectedRouteCount,
    parseDiagnostics,
    coordinateSystem,
    totalLengthMeters: polylines.reduce((sum, p) => sum + p.lengthMeters, 0),
    bounds: {
      minLat: Math.min(...lats),
      maxLat: Math.max(...lats),
      minLon: Math.min(...lons),
      maxLon: Math.max(...lons),
    },
  };
}

/**
 * Samples evenly spaced PROPOSED handholes along a single continuous GPS polyline.
 * Automatically generated handholes are ALWAYS marked `verified: false`, `assetStatus: 'proposed'`,
 * and `isAutoGenerated: true` — NEVER physically verified!
 */
export function sampleNodesAlongPolyline(
  polyline: Array<[number, number]>,
  spacingMeters: number,
  jointEveryMeters: number,
  defaultRoadName: string,
  nodePrefix: string = 'HH',
  tracedRoads: TracedRoad[] = [],
  samplingOptions?: {
    routeGeometryId?: string;
    startIndex?: number;
    startCumulativeMeters?: number;
    startSheetGroup?: number;
    startJointIndex?: number;
  }
): HandholeNode[] {
  if (polyline.length < 2) return [];
  const startIndex = samplingOptions?.startIndex ?? 1;
  const startCumulativeMeters = samplingOptions?.startCumulativeMeters ?? 0;
  const startSheetGroup = samplingOptions?.startSheetGroup ?? 1;
  const routeGeometryId = samplingOptions?.routeGeometryId;

  const nodes: HandholeNode[] = [];
  let legCumulative = 0;
  let nextSampleAt = Math.min(35, Math.max(15, Math.round(spacingMeters * 0.08)));
  let lastLegNodeCum = 0;
  let lastJointCum = 0;
  let jointIdx = samplingOptions?.startJointIndex ?? 0;

  // Resolve real road name ONLY from user-traced KMZ Roads folder (never invent!)
  const resolveRoadName = (lat: number, lon: number): string => {
    let bestRoad = defaultRoadName;
    let bestDist = 120; // must be within 120m of a traced road
    for (const r of tracedRoads) {
      if (r.points.length < 2) continue;
      const proj = projectPointOntoRoute(lat, lon, r.points);
      if (proj.offsetMeters < bestDist) {
        bestDist = proj.offsetMeters;
        bestRoad = r.name;
      }
    }
    return bestRoad;
  };

  const pushNode = (lat: number, lon: number, legCum: number) => {
    const localIdx = nodes.length;
    const globalIdx = startIndex + localIdx;
    const interval =
      localIdx === 0
        ? Math.max(15, Math.round(legCum))
        : Math.max(10, Math.round(legCum - lastLegNodeCum));
    const isJoint = legCum - lastJointCum >= jointEveryMeters && localIdx >= 2;
    if (isJoint) {
      jointIdx += 1;
      lastJointCum = legCum;
    }

    const roundedLegCum = Math.round(legCum);
    nodes.push({
      id: `${nodePrefix}${String(globalIdx).padStart(2, '0')}`,
      intervalMeters: interval,
      cumulativeMeters: Math.round(startCumulativeMeters + roundedLegCum),
      legChainageMeters: roundedLegCum,
      lat: Number(lat.toFixed(6)),
      lon: Number(lon.toFixed(6)),
      isJointBox: isJoint,
      jointCode: isJoint ? `JO${jointIdx}` : undefined,
      jointSerial: isJoint ? String(globalIdx).padStart(3, '0') : undefined,
      roadName: resolveRoadName(lat, lon),
      sheetGroup: startSheetGroup + Math.floor(localIdx / 3),
      nodeType: isJoint ? 'JOINT_BOX' : nodePrefix === 'MH' ? 'MANHOLE' : 'HANDHOLE',
      verified: false, // Auto-sampled nodes MUST NEVER be marked physically verified
      assetStatus: 'proposed',
      isAutoGenerated: true,
      routeGeometryId,
    });
    lastLegNodeCum = legCum;
  };

  for (let i = 1; i < polyline.length; i++) {
    const [lat1, lon1] = polyline[i - 1];
    const [lat2, lon2] = polyline[i];
    const segLen = haversineMeters(lat1, lon1, lat2, lon2);
    if (segLen <= 0.1) continue;

    while (legCumulative + segLen >= nextSampleAt) {
      const ratio = (nextSampleAt - legCumulative) / segLen;
      const lat = lat1 + (lat2 - lat1) * ratio;
      const lon = lon1 + (lon2 - lon1) * ratio;
      pushNode(lat, lon, nextSampleAt);
      nextSampleAt += spacingMeters;
    }
    legCumulative += segLen;
  }

  const endPt = polyline[polyline.length - 1];
  if (legCumulative - lastLegNodeCum >= 15 || nodes.length === 0) {
    pushNode(endPt[0], endPt[1], legCumulative);
  }

  return nodes;
}

/**
 * Builds a clean, deterministic EngineeringPackage baseline from a parsed KMZ.
 * - Preserves independent RouteGeometries (NEVER concatenates disconnected LineStrings)
 * - Validates coordinate system prior to UTM calculations
 * - Preserves full KMZ folder hierarchy, metadata, and original coordinates
 * - Separates supplied infrastructure from automatically proposed assets
 * - NEVER marks automatically proposed handholes as physically verified
 */
export function buildBaselineFromKmz(
  kmz: ParsedKmzData,
  options: {
    stage: DesignStage;
    spacingMeters: number;
    cableSpec: string;
    region: string;
    contractor: string;
    projectTitle?: string;
    clientName?: string;
    partnerName?: string;
    drawnBy?: string;
    titleBlockStyle?: TitleBlockStyle;
    draftingStyle?: 'VECTOR_URBAN' | 'HIGHWAY_LONGHAUL';
    nodePrefix?: string;
    distributionStyle?: 'INLINE' | 'STACKED_WITH_LENGTHS';
    cableConfig?: Partial<CableCalculatorConfig>;
  }
): EngineeringPackage {
  if (kmz.polylines.length === 0) {
    throw new Error('Cannot build engineering package: KMZ contains no valid route geometries.');
  }

  // Validate coordinate system before running any UTM metric projections
  const crsCheck =
    kmz.coordinateSystem ||
    validateCoordinateSystem(
      kmz.polylines.flatMap((pl) =>
        pl.points.map(([lat, lon]) => ({ lat, lon, featureName: pl.name }))
      )
    );
  if (!crsCheck.valid) {
    const firstErr = crsCheck.issues.find((i) => i.severity === 'error');
    throw new Error(
      `Coordinate system validation failed before metric calculation: ${firstErr?.message || 'Invalid WGS84/UTM coordinates.'}`
    );
  }

  const prefix = (options.nodePrefix || 'HH').trim() || 'HH';
  const titleBlockStyle: TitleBlockStyle = options.titleBlockStyle || 'CUSTOM';
  const draftingStyle = options.draftingStyle || 'VECTOR_URBAN';
  const distributionStyle =
    options.distributionStyle ||
    (draftingStyle === 'HIGHWAY_LONGHAUL' ? 'STACKED_WITH_LENGTHS' : 'INLINE');
  const effectiveSpacing =
    options.cableConfig?.effectiveTrenchSpacingMeters ||
    options.spacingMeters ||
    DEFAULT_CABLE_CALCULATOR_CONFIG.effectiveTrenchSpacingMeters;

  // Build authoritative independent RouteGeometries (NEVER flatMap / concatenate!)
  const routeGeometries: RouteGeometry[] = kmz.polylines.map((pl, idx) => {
    const firstPt = pl.points[0];
    const issue = validateWgs84Coordinate(firstPt[0], firstPt[1], { requireUtmDomain: true });
    if (issue) {
      throw new Error(`Invalid route vertex in "${pl.name}": ${issue.message}`);
    }
    const legLength = polylineLengthMeters(pl.points);
    return {
      id: pl.id || `route-geo-${idx + 1}`,
      name: pl.name,
      folderPath: pl.folderPath || (pl.folderName ? [pl.folderName] : []),
      description: pl.description,
      points: pl.points,
      originalCoordinates:
        pl.originalCoordinates || pl.points.map(([lat, lon]) => ({ lat, lon })),
      lengthMeters: legLength,
      utmZone: getUtmZone(firstPt[1]),
      hemisphere: firstPt[0] >= 0 ? 'N' : 'S',
      connectedToPrevious: idx === 0 ? true : pl.connectedToPrevious,
      gapFromPreviousMeters: idx === 0 ? 0 : pl.gapFromPreviousMeters,
      assetStatus: pl.source === 'synthesized' ? 'proposed' : 'supplied',
      source: pl.source || 'kmz',
      extendedData: pl.extendedData,
    };
  });

  // Authoritative total length = sum of independent route lengths (ZERO phantom gap distances!)
  const totalMeters = routeGeometries.reduce((sum, rg) => sum + rg.lengthMeters, 0);

  const sitePlacemarks = kmz.placemarks.filter((p) => p.inferredType === 'site');
  const mhPlacemarks = kmz.placemarks.filter((p) => p.inferredType === 'manhole');
  const lmPlacemarks = kmz.placemarks.filter((p) => p.inferredType === 'landmark');

  const defaultRoadLabel =
    kmz.roads[0]?.name || routeGeometries[0]?.name || 'Unnamed Corridor (Add in KMZ Roads)';

  const resolveRoadName = (lat: number, lon: number, fallback: string): string => {
    let bestRoad = fallback;
    let bestDist = 120;
    for (const r of kmz.roads) {
      if (r.points.length < 2) continue;
      const rProj = projectPointOntoRoute(lat, lon, r.points);
      if (rProj.offsetMeters < bestDist) {
        bestDist = rProj.offsetMeters;
        bestRoad = r.name;
      }
    }
    return bestRoad;
  };

  // Preserve ALL supplied sites (no arbitrary 6-site cap!) and attach each to its true RouteGeometry
  const sites: TowerSite[] = [];
  if (sitePlacemarks.length >= 2) {
    const projectedSites = sitePlacemarks.map((s) => ({
      pm: s,
      proj: projectPointOntoRoutes(s.lat, s.lon, routeGeometries),
    }));
    // Order sites by route geometry index, then by chainage along that route geometry
    projectedSites.sort((a, b) =>
      a.proj.routeIndex !== b.proj.routeIndex
        ? a.proj.routeIndex - b.proj.routeIndex
        : a.proj.legChainage - b.proj.legChainage
    );

    const usedSiteIds = new Set<string>();
    projectedSites.forEach(({ pm: s, proj }, idx, arr) => {
      const baseCode =
        s.name
          .replace(/[^A-Za-z0-9_-]+/g, '')
          .slice(0, 12)
          .toUpperCase() || `SITE-${idx + 1}`;
      let siteId = baseCode;
      let suffix = 2;
      while (usedSiteIds.has(siteId)) {
        siteId = `${baseCode.slice(0, 9)}-${suffix++}`;
      }
      usedSiteIds.add(siteId);

      sites.push({
        siteId,
        port: idx < 26 ? String.fromCharCode(65 + idx) : `P${idx + 1}`,
        lat: Number(s.lat.toFixed(6)),
        lon: Number(s.lon.toFixed(6)),
        role: idx === 0 ? 'A-END' : idx === arr.length - 1 ? 'B-END' : 'INTERMEDIATE',
        hasOdf: true,
        routeGeometryId: proj.routeGeometryId,
        assetStatus: s.assetStatus || 'supplied',
        isAutoGenerated: false,
        originalName: s.name,
        folderPath: s.folderPath,
        description: s.description || undefined,
        originalCoordinates: { lat: s.lat, lon: s.lon, alt: s.alt },
        extendedData: s.extendedData,
      });
    });
  } else {
    // Synthesize proposed endpoint placeholders per independent route geometry
    let portIdx = 0;
    routeGeometries.forEach((rg, rgIdx) => {
      const aPt = rg.points[0];
      const bPt = rg.points[rg.points.length - 1];
      const prefixLabel = routeGeometries.length > 1 ? `L${rgIdx + 1}-` : '';
      sites.push({
        siteId: `${prefixLabel}SITE-A`,
        port: portIdx < 26 ? String.fromCharCode(65 + portIdx++) : `P${portIdx++}`,
        lat: Number(aPt[0].toFixed(6)),
        lon: Number(aPt[1].toFixed(6)),
        role: rgIdx === 0 ? 'A-END' : 'INTERMEDIATE',
        hasOdf: true,
        routeGeometryId: rg.id,
        assetStatus: 'proposed',
        isAutoGenerated: true,
      });
      sites.push({
        siteId: `${prefixLabel}SITE-B`,
        port: portIdx < 26 ? String.fromCharCode(65 + portIdx++) : `P${portIdx++}`,
        lat: Number(bPt[0].toFixed(6)),
        lon: Number(bPt[1].toFixed(6)),
        role: rgIdx === routeGeometries.length - 1 ? 'B-END' : 'INTERMEDIATE',
        hasOdf: true,
        routeGeometryId: rg.id,
        assetStatus: 'proposed',
        isAutoGenerated: true,
      });
    });
  }

  // Group supplied manholes strictly by their nearest independent RouteGeometry
  const suppliedByRoute = new Map<
    string,
    Array<{
      pm: ParsedKmzData['placemarks'][number];
      legChainage: number;
      offsetMeters: number;
    }>
  >();
  for (const rg of routeGeometries) {
    suppliedByRoute.set(rg.id, []);
  }
  for (const m of mhPlacemarks) {
    const proj = projectPointOntoRoutes(m.lat, m.lon, routeGeometries);
    suppliedByRoute.get(proj.routeGeometryId)?.push({
      pm: m,
      legChainage: proj.legChainage,
      offsetMeters: proj.offsetMeters,
    });
  }

  // Build handholes per independent RouteGeometry (NEVER bridging disconnected routes!)
  const nodes: HandholeNode[] = [];
  let runningCumulativeBase = 0;
  let nextSheetGroup = 1;
  let globalJointCount = 0;

  for (const rg of routeGeometries) {
    const suppliedOnLeg = (suppliedByRoute.get(rg.id) || []).sort(
      (a, b) => a.legChainage - b.legChainage
    );
    const legFallbackRoad = kmz.roads[0]?.name || rg.name || defaultRoadLabel;

    if (suppliedOnLeg.length >= 2 || (suppliedOnLeg.length === 1 && rg.lengthMeters <= options.spacingMeters * 1.5)) {
      let lastLegChainage = 0;
      let lastJointLegChainage = 0;

      suppliedOnLeg.forEach(({ pm: m, legChainage }, localIdx) => {
        const clampedLegCum = Math.max(
          localIdx === 0 ? Math.min(15, Math.max(0, legChainage)) : lastLegChainage + 10,
          Math.min(rg.lengthMeters, legChainage)
        );
        const interval =
          localIdx === 0 ? Math.max(10, Math.round(clampedLegCum)) : Math.max(10, Math.round(clampedLegCum - lastLegChainage));
        lastLegChainage = clampedLegCum;

        const isJoint = clampedLegCum - lastJointLegChainage >= 2500 && localIdx > 1;
        if (isJoint) {
          globalJointCount += 1;
          lastJointLegChainage = clampedLegCum;
        }

        const globalIdx = nodes.length + 1;
        const assetStatus = m.assetStatus || 'supplied';
        // Only mark verified if explicitly tagged verified in KMZ metadata!
        const isPhysicallyVerified = assetStatus === 'verified';

        nodes.push({
          id: `${prefix}${String(globalIdx).padStart(2, '0')}`,
          intervalMeters: interval,
          cumulativeMeters: Math.round(runningCumulativeBase + clampedLegCum),
          legChainageMeters: Math.round(clampedLegCum),
          lat: Number(m.lat.toFixed(6)),
          lon: Number(m.lon.toFixed(6)),
          isJointBox: isJoint,
          jointCode: isJoint ? `JO${globalJointCount}` : undefined,
          jointSerial: isJoint ? String(globalIdx).padStart(3, '0') : undefined,
          roadName: resolveRoadName(m.lat, m.lon, legFallbackRoad),
          sheetGroup: nextSheetGroup + Math.floor(localIdx / 3),
          nodeType: isJoint ? 'JOINT_BOX' : prefix === 'MH' ? 'MANHOLE' : 'HANDHOLE',
          verified: isPhysicallyVerified,
          assetStatus,
          isAutoGenerated: false,
          routeGeometryId: rg.id,
          originalName: m.name,
          folderPath: m.folderPath,
          description: m.description || undefined,
          originalCoordinates: { lat: m.lat, lon: m.lon, alt: m.alt },
          extendedData: m.extendedData,
        });
      });

      const legGroupsUsed = Math.max(1, Math.ceil(suppliedOnLeg.length / 3));
      nextSheetGroup += legGroupsUsed;
    } else {
      // Auto-sample proposed handholes along this single RouteGeometry ONLY.
      // CRITICAL RULE: Auto-generated handholes are NEVER marked verified: true (even in AS-BUILT stage)!
      const sampled = sampleNodesAlongPolyline(
        rg.points,
        effectiveSpacing,
        options.cableConfig?.drumLengthMeters || DEFAULT_CABLE_CALCULATOR_CONFIG.drumLengthMeters,
        legFallbackRoad,
        prefix,
        kmz.roads,
        {
          routeGeometryId: rg.id,
          startIndex: nodes.length + 1,
          startCumulativeMeters: runningCumulativeBase,
          startSheetGroup: nextSheetGroup,
          startJointIndex: globalJointCount,
        }
      );

      for (const n of sampled) {
        if (n.isJointBox) globalJointCount += 1;
        nodes.push({
          ...n,
          verified: false,
          assetStatus: 'proposed',
          isAutoGenerated: true,
          routeGeometryId: rg.id,
        });
      }

      const legGroupsUsed = Math.max(1, Math.ceil(sampled.length / 3));
      nextSheetGroup += legGroupsUsed;
    }

    runningCumulativeBase += rg.lengthMeters;
  }

  // Attach each site to its closest handhole (preferring handholes on the same RouteGeometry)
  sites.forEach((s) => {
    const candidateNodes = nodes.filter((n) => n.routeGeometryId === s.routeGeometryId);
    const pool = candidateNodes.length > 0 ? candidateNodes : nodes;
    let bestId = pool[0]?.id;
    let bestDist = Infinity;
    for (const n of pool) {
      const d = haversineMeters(s.lat, s.lon, n.lat, n.lon);
      if (d < bestDist) {
        bestDist = d;
        bestId = n.id;
      }
    }
    s.nearNodeId = bestId;
  });

  // Project user-pinned KMZ Landmarks strictly onto independent RouteGeometries
  const rawPinnedLandmarks: RouteLandmark[] = lmPlacemarks
    .filter((lm) => lm.name && lm.name.trim() && lm.name.toLowerCase() !== 'unnamed')
    .map((lm, idx) => {
      const proj = projectPointOntoRoutes(lm.lat, lm.lon, routeGeometries);
      const legNodes = nodes.filter((n) => n.routeGeometryId === proj.routeGeometryId);
      const pool = legNodes.length > 0 ? legNodes : nodes;
      let bestId = pool[0]?.id || `${prefix}01`;
      let bestDist = Infinity;
      for (const n of pool) {
        const d = haversineMeters(lm.lat, lm.lon, n.lat, n.lon);
        if (d < bestDist) {
          bestDist = d;
          bestId = n.id;
        }
      }
      return {
        id: `lm-pinned-${idx + 1}`,
        name: lm.name.trim(),
        category: inferLandmarkCategoryFromName(`${lm.name} ${lm.description}`),
        nearNodeId: bestId,
        side: proj.side,
        lat: Number(lm.lat.toFixed(6)),
        lon: Number(lm.lon.toFixed(6)),
        chainage: proj.cumulativeChainage,
        offsetMeters: proj.offsetMeters,
        source: 'pinned' as const,
        confirmed: true,
        assetStatus: lm.assetStatus || 'supplied',
        routeGeometryId: proj.routeGeometryId,
        folderPath: lm.folderPath,
        description: lm.description || undefined,
        originalCoordinates: { lat: lm.lat, lon: lm.lon, alt: lm.alt },
        extendedData: lm.extendedData,
      };
    });

  const landmarks = scoreAndSelectLandmarks(rawPinnedLandmarks, nodes, routeGeometries);

  // Map user-pinned KMZ Crossings strictly onto their nearest RouteGeometry
  const crossings: ThrustBoringCrossing[] = kmz.crossings.map((cx, idx) => {
    const proj = projectPointOntoRoutes(cx.lat, cx.lon, routeGeometries);
    const legNodes = nodes.filter((n) => n.routeGeometryId === proj.routeGeometryId);
    const pool = legNodes.length > 0 ? legNodes : nodes;
    let afterNode = pool[0];
    for (const n of pool) {
      if ((n.legChainageMeters ?? n.cumulativeMeters) <= proj.legChainage) {
        afterNode = n;
      }
    }
    const crossingKind: CrossingKind =
      cx.method === 'open-cut'
        ? /culvert/i.test(cx.name + cx.description)
          ? 'CULVERT'
          : 'DRAINAGE'
        : draftingStyle === 'HIGHWAY_LONGHAUL'
          ? 'ROAD_CROSSING'
          : 'THRUSTBORING';

    return {
      id: `cx-kmz-${idx + 1}`,
      afterNodeId: afterNode?.id || nodes[0]?.id || `${prefix}01`,
      boreLengthMeters: cx.lengthMeters,
      pvcSpec: cx.sleeve,
      roadCrossingLabel: cx.name,
      crossingKind,
      method: cx.method,
      sleeve: cx.sleeve,
      lat: Number(cx.lat.toFixed(6)),
      lon: Number(cx.lon.toFixed(6)),
      source: 'pinned',
      assetStatus: 'supplied',
      routeGeometryId: proj.routeGeometryId,
      folderPath: cx.folderPath,
      description: cx.description || undefined,
      originalCoordinates: { lat: cx.lat, lon: cx.lon, alt: cx.alt },
      extendedData: cx.extendedData,
    };
  });

  // Build RouteSegment records per independent RouteGeometry (preserving multi-site & disconnected-leg topology)
  const routes: RouteSegment[] = [];
  routeGeometries.forEach((rg, rgIdx) => {
    const legSites = sites
      .filter((s) => s.routeGeometryId === rg.id)
      .map((s) => ({
        site: s,
        legChainage: projectPointOntoRoute(s.lat, s.lon, rg.points).chainage,
      }))
      .sort((a, b) => a.legChainage - b.legChainage);

    if (legSites.length >= 2) {
      // Split this RouteGeometry cleanly between consecutive sites along the leg
      for (let i = 0; i < legSites.length - 1; i++) {
        const a = legSites[i];
        const b = legSites[i + 1];
        const segLen =
          legSites.length === 2
            ? rg.lengthMeters
            : Math.max(
                10,
                Math.round(
                  i === legSites.length - 2
                    ? Math.max(b.legChainage - a.legChainage, rg.lengthMeters - a.legChainage)
                    : Math.abs(b.legChainage - a.legChainage)
                )
              );

        routes.push({
          id: `route-${routes.length + 1}`,
          routeId: `${a.site.siteId}–${b.site.siteId}`,
          routeName:
            legSites.length === 2
              ? rg.name || `${kmz.documentName} Leg ${rgIdx + 1}`
              : `${rg.name || kmz.documentName} Seg ${i + 1}`,
          aEndSiteId: a.site.siteId,
          aEndLat: a.site.lat,
          aEndLon: a.site.lon,
          bEndSiteId: b.site.siteId,
          bEndLat: b.site.lat,
          bEndLon: b.site.lon,
          lengthMeters: segLen,
          cableLengthMeters: Math.round(segLen * 1.11),
          cableType: options.cableSpec,
          routeGeometryId: rg.id,
          assetStatus: rg.assetStatus,
          disconnectedFromPrevious: i === 0 && rgIdx > 0 ? !rg.connectedToPrevious : false,
          gapFromPreviousMeters: i === 0 && rgIdx > 0 ? rg.gapFromPreviousMeters : 0,
        });
      }
    } else {
      const startPt = rg.points[0];
      const endPt = rg.points[rg.points.length - 1];
      const aId = legSites[0]?.site.siteId || `L${rgIdx + 1}-START`;
      const bId = `L${rgIdx + 1}-END`;
      routes.push({
        id: `route-${routes.length + 1}`,
        routeId: `${aId}–${bId}`,
        routeName: rg.name || `${kmz.documentName} Leg ${rgIdx + 1}`,
        aEndSiteId: aId,
        aEndLat: Number(startPt[0].toFixed(6)),
        aEndLon: Number(startPt[1].toFixed(6)),
        bEndSiteId: bId,
        bEndLat: Number(endPt[0].toFixed(6)),
        bEndLon: Number(endPt[1].toFixed(6)),
        lengthMeters: rg.lengthMeters,
        cableLengthMeters: Math.round(rg.lengthMeters * 1.11),
        cableType: options.cableSpec,
        routeGeometryId: rg.id,
        assetStatus: rg.assetStatus,
        disconnectedFromPrevious: rgIdx > 0 ? !rg.connectedToPrevious : false,
        gapFromPreviousMeters: rgIdx > 0 ? rg.gapFromPreviousMeters : 0,
      });
    }
  });

  const resolvedClient =
    options.clientName?.trim() ||
    (titleBlockStyle === 'BAYOBAB_ICHIEM'
      ? 'BAYOBAB NIGERIA'
      : titleBlockStyle === 'MTN_BAYOBAB'
        ? 'MTN NIGERIA'
        : 'CLIENT');
  const resolvedPartner =
    options.partnerName?.trim() ||
    (titleBlockStyle === 'BAYOBAB_ICHIEM'
      ? 'ICHIEM NIGERIA LIMITED'
      : titleBlockStyle === 'MTN_BAYOBAB'
        ? 'BAYOBAB NIGERIA'
        : options.contractor?.trim() || 'ENGINEERING CONTRACTOR');
  const resolvedContractor = options.contractor?.trim() || resolvedPartner;
  const resolvedDrawnBy =
    options.drawnBy?.trim() || resolvedContractor.split(/\s+/)[0].toUpperCase() || 'ENG';

  const rawPackage: EngineeringPackage = {
    id: `kmz-${Date.now()}`,
    sourceFileName: kmz.fileName,
    updatedAt: new Date().toISOString(),
    kmzOriginalLengthMeters: totalMeters,
    routeGeometries,
    parseDiagnostics: kmz.parseDiagnostics,
    coordinateSystem: crsCheck,
    tracedRoads: kmz.roads,
    sceneEdits: {},
    meta: {
      projectTitle:
        options.projectTitle?.trim() || `${kmz.documentName.toUpperCase()} FIBER PROJECT`,
      stage: options.stage,
      region: (options.region || 'PROJECT CORRIDOR').toUpperCase(),
      fibreCode: sites.map((s) => s.siteId).join(' – '),
      clientName: resolvedClient,
      partnerName: resolvedPartner,
      contractorName: resolvedContractor,
      drawnBy: resolvedDrawnBy,
      checkedBy: '',
      approvedByClient: '',
      approvedByPartner: '',
      dateLabel: new Date()
        .toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
        .toUpperCase(),
      cableSpec: options.cableSpec,
      trenchDepthMm: 900,
      trenchWidthMm: 300,
      hdpeSpec: '3X Ø40mm HDPE pipe',
      titleBlockStyle,
      draftingStyle,
      nodePrefix: prefix,
      distributionStyle,
    },
    routes,
    sites,
    nodes,
    crossings,
    landmarks,
    // Primary continuous polyline only (NEVER concatenated across disconnected route geometries)
    polyline: routeGeometries[0]?.points || [],
    qaIssues: [],
  };

  // Run deterministic cable length, chamber slack & drum joint placement calculation immediately
  const { pkg: engineeredPkg } = applyCableDrumPlanToPackage(rawPackage, {
    ...DEFAULT_CABLE_CALCULATOR_CONFIG,
    effectiveTrenchSpacingMeters: effectiveSpacing,
    ...(options.cableConfig || {}),
  });

  return engineeredPkg;
}

/** Computes the dynamic ordered sheet index for any EngineeringPackage (1..N). */
export function buildSheetIndex(pkg: EngineeringPackage): SheetDescriptor[] {
  const stripGroups = Array.from(new Set(pkg.nodes.map((n) => n.sheetGroup))).sort(
    (a, b) => a - b
  );
  const totalSheets = 4 + stripGroups.length + 1;
  const descriptors: SheetDescriptor[] = [
    {
      sheetNumber: 1,
      totalSheets,
      kind: 'cover',
      title: 'Cover Sheet & Route Summary',
      subtitle: `${pkg.meta.fibreCode} · ${pkg.routes.length} Route Leg${pkg.routes.length === 1 ? '' : 's'}`,
    },
    {
      sheetNumber: 2,
      totalSheets,
      kind: 'legend',
      title: 'OSP Engineering Legend',
      subtitle: '64 Standard Fiber & Civil Symbols',
    },
    {
      sheetNumber: 3,
      totalSheets,
      kind: 'hld-map',
      title: 'HLD Route Overview Map',
      subtitle: `${pkg.meta.region} Satellite Corridor`,
    },
    {
      sheetNumber: 4,
      totalSheets,
      kind: 'distribution',
      title: 'Cable Distribution Schematic',
      subtitle: `${pkg.meta.cableSpec} · ${pkg.sites.length} Sites`,
    },
  ];

  stripGroups.forEach((group, idx) => {
    const groupNodes = pkg.nodes.filter((n) => n.sheetGroup === group);
    const prevGroupNodes =
      idx > 0 ? pkg.nodes.filter((n) => n.sheetGroup === stripGroups[idx - 1]) : [];
    const nextGroupNodes =
      idx < stripGroups.length - 1
        ? pkg.nodes.filter((n) => n.sheetGroup === stripGroups[idx + 1])
        : [];
    const first = groupNodes[0]?.id || `HH${idx + 1}`;
    const last = groupNodes[groupNodes.length - 1]?.id || first;
    const sameRouteAsPrev =
      idx > 0 &&
      (!groupNodes[0]?.routeGeometryId ||
        groupNodes[0]?.routeGeometryId === prevGroupNodes[0]?.routeGeometryId);
    const sameRouteAsNext =
      idx < stripGroups.length - 1 &&
      (!groupNodes[0]?.routeGeometryId ||
        groupNodes[0]?.routeGeometryId === nextGroupNodes[0]?.routeGeometryId);
    const matchIn = sameRouteAsPrev ? String.fromCharCode(65 + idx - 1) : undefined;
    const matchOut = sameRouteAsNext ? String.fromCharCode(65 + idx) : undefined;
    descriptors.push({
      sheetNumber: 5 + idx,
      totalSheets,
      kind: 'strip-map',
      title: `Strip Map ${idx + 1}`,
      subtitle: `${first}–${last} · ${groupNodes[0]?.roadName || 'Corridor'}`,
      stripGroupIndex: group,
      matchIn,
      matchOut,
    });
  });

  descriptors.push({
    sheetNumber: totalSheets,
    totalSheets,
    kind: 'sld',
    title: 'Straight-Line Diagram (SLD)',
    subtitle: `${pkg.sites.length} Sites · ${pkg.nodes.length} Manholes`,
  });

  return descriptors;
}

/** Generates a standards-compliant Google Earth .kml export following the 6-folder KMZ schema. */
export function exportPackageToKml(pkg: EngineeringPackage): string {
  const esc = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  // Export every independent RouteGeometry as its own Placemark<LineString> (never concatenating!)
  const routePlacemarks =
    pkg.routeGeometries && pkg.routeGeometries.length > 0
      ? pkg.routeGeometries
          .map(
            (rg) => `      <Placemark>
        <name>${esc(rg.name)}</name>
        <description>Status: ${esc(rg.assetStatus)} | Length: ${rg.lengthMeters}m | UTM Zone ${rg.utmZone}${rg.hemisphere}</description>
        <styleUrl>#fiberRoute</styleUrl>
        <LineString><tessellate>1</tessellate><coordinates>${rg.points.map(([lat, lon]) => `${lon},${lat},0`).join(' ')}</coordinates></LineString>
      </Placemark>`
          )
          .join('\n')
      : getPackageRoutePolylines(pkg)
          .map(
            (pts, idx) => `      <Placemark>
        <name>${esc(pkg.meta.fibreCode)}${idx > 0 ? ` Leg ${idx + 1}` : ''}</name>
        <styleUrl>#fiberRoute</styleUrl>
        <LineString><tessellate>1</tessellate><coordinates>${pts.map(([lat, lon]) => `${lon},${lat},0`).join(' ')}</coordinates></LineString>
      </Placemark>`
          )
          .join('\n');

  const sitePlacemarks = pkg.sites
    .map(
      (s) => `    <Placemark>
      <name>${esc(s.siteId)}</name>
      <description>${esc(s.role)} Site (Port ${esc(s.port)}) | Status: ${esc(s.assetStatus || 'supplied')} — ${esc(pkg.meta.cableSpec)}</description>
      <Point><coordinates>${s.lon},${s.lat},0</coordinates></Point>
    </Placemark>`
    )
    .join('\n');

  const nodePlacemarks = pkg.nodes
    .map(
      (n) => `    <Placemark>
      <name>${esc(n.id)}${n.jointCode ? ` (${esc(n.jointCode)})` : ''}</name>
      <description>Interval: ${n.intervalMeters}m | Cumulative: ${n.cumulativeMeters}m | Road: ${esc(n.roadName)} | Status: ${esc(n.assetStatus || (n.verified ? 'verified' : 'proposed'))}</description>
      <Point><coordinates>${n.lon},${n.lat},0</coordinates></Point>
    </Placemark>`
    )
    .join('\n');

  const roadPlacemarks = (pkg.tracedRoads || [])
    .map(
      (r) => `    <Placemark>
      <name>${esc(r.name)}</name>
      <LineString><tessellate>1</tessellate><coordinates>${r.points.map(([la, lo]) => `${lo},${la},0`).join(' ')}</coordinates></LineString>
    </Placemark>`
    )
    .join('\n');

  // Only export pinned / user-confirmed landmarks with valid coordinates (never unconfirmed Google Places suggestions)
  const landmarkPlacemarks = pkg.landmarks
    .filter((l) => l.source !== 'suggested' && typeof l.lat === 'number' && typeof l.lon === 'number')
    .map(
      (l) => `    <Placemark>
      <name>${esc(l.name)}</name>
      <description>Category: ${esc(l.category)} | Side: ${esc(l.side)} | Source: ${esc(l.source || 'pinned')}</description>
      <Point><coordinates>${l.lon},${l.lat},0</coordinates></Point>
    </Placemark>`
    )
    .join('\n');

  const crossingPlacemarks = pkg.crossings
    .filter((c) => typeof c.lat === 'number' && typeof c.lon === 'number')
    .map(
      (c) => `    <Placemark>
      <name>${esc(c.roadCrossingLabel || 'Road Crossing')}</name>
      <description>length: ${c.boreLengthMeters}m | method: ${esc(c.method || 'thrust-bore')} | sleeve: ${esc(c.sleeve || c.pvcSpec)}</description>
      <Point><coordinates>${c.lon},${c.lat},0</coordinates></Point>
    </Placemark>`
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>${esc(pkg.meta.projectTitle)} — ${esc(pkg.meta.fibreCode)} (${esc(pkg.meta.stage)})</name>
    <Style id="fiberRoute">
      <LineStyle><color>ff00ffff</color><width>4</width></LineStyle>
    </Style>
    <Folder>
      <name>Route</name>
${routePlacemarks}
    </Folder>
    <Folder>
      <name>Sites</name>
${sitePlacemarks}
    </Folder>
    <Folder>
      <name>Manholes</name>
${nodePlacemarks}
    </Folder>
    <Folder>
      <name>Roads</name>
${roadPlacemarks}
    </Folder>
    <Folder>
      <name>Landmarks</name>
${landmarkPlacemarks}
    </Folder>
    <Folder>
      <name>Crossings</name>
${crossingPlacemarks}
    </Folder>
  </Document>
</kml>`;
}

/**
 * Built-in sample HLD KML following the exact 6-folder KMZ schema:
 * Sites, Manholes, Route, Roads, Landmarks, Crossings.
 */
export const SAMPLE_ENUGU_HLD_KML = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>ENUGU_CLUSTER_4_HLD_EN0412_T5108</name>
    <Folder>
      <name>Sites</name>
      <Placemark>
        <name>EN0412</name>
        <description>A-End Hub Site ODF</description>
        <Point><coordinates>7.495080,6.441320,0</coordinates></Point>
      </Placemark>
      <Placemark>
        <name>T5102</name>
        <description>Intermediate Tower Site</description>
        <Point><coordinates>7.516240,6.453810,0</coordinates></Point>
      </Placemark>
      <Placemark>
        <name>T5108</name>
        <description>B-End Tower Site</description>
        <Point><coordinates>7.542110,6.469450,0</coordinates></Point>
      </Placemark>
    </Folder>
    <Folder>
      <name>Route</name>
      <Placemark>
        <name>EN0412-T5108 Fiber Backbone</name>
        <LineString>
          <coordinates>
            7.495080,6.441320,0
            7.498600,6.443500,0
            7.502400,6.445900,0
            7.506100,6.448100,0
            7.510500,6.450600,0
            7.516240,6.453810,0
            7.521000,6.456500,0
            7.526200,6.459600,0
            7.531800,6.462900,0
            7.537200,6.466100,0
            7.542110,6.469450,0
          </coordinates>
        </LineString>
      </Placemark>
    </Folder>
    <Folder>
      <name>Roads</name>
      <Placemark>
        <name>Enugu-Abakaliki Expy</name>
        <LineString>
          <coordinates>
            7.494800,6.441150,0
            7.502400,6.445900,0
            7.516240,6.453810,0
            7.531800,6.462900,0
            7.542300,6.469600,0
          </coordinates>
        </LineString>
      </Placemark>
      <Placemark>
        <name>New Haven Link Rd</name>
        <LineString>
          <coordinates>
            7.503800,6.447200,0
            7.504400,6.446100,0
          </coordinates>
        </LineString>
      </Placemark>
    </Folder>
    <Folder>
      <name>Landmarks</name>
      <Placemark>
        <name>New Haven Market</name>
        <description>type: market</description>
        <Point><coordinates>7.504100,6.447180,0</coordinates></Point>
      </Placemark>
      <Placemark>
        <name>NNPC Filling Station Abakpa</name>
        <description>type: station</description>
        <Point><coordinates>7.511200,6.450500,0</coordinates></Point>
      </Placemark>
      <Placemark>
        <name>St. Joseph Catholic Church</name>
        <description>type: church</description>
        <Point><coordinates>7.520800,6.456900,0</coordinates></Point>
      </Placemark>
      <Placemark>
        <name>Emene Industrial Junction</name>
        <description>type: junction</description>
        <Point><coordinates>7.531600,6.463100,0</coordinates></Point>
      </Placemark>
    </Folder>
    <Folder>
      <name>Crossings</name>
      <Placemark>
        <name>New Haven Junction Thrust-Bore</name>
        <description>14m thrust-bore sleeve: Ø110mm PVC 16m</description>
        <Point><coordinates>7.504200,6.446950,0</coordinates></Point>
      </Placemark>
      <Placemark>
        <name>Emene Drainage Culvert</name>
        <description>10m open-cut sleeve: Ø110mm GI Pipe 12m</description>
        <Point><coordinates>7.526200,6.459600,0</coordinates></Point>
      </Placemark>
    </Folder>
  </Document>
</kml>`;
