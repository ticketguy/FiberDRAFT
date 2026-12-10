import JSZip from 'jszip';
import {
  CrossingKind,
  DesignStage,
  EngineeringPackage,
  HandholeNode,
  ParsedKmzCrossing,
  ParsedKmzData,
  RouteLandmark,
  SheetDescriptor,
  ThrustBoringCrossing,
  TowerSite,
  TracedRoad,
} from '../types/engineering';
import {
  inferLandmarkCategoryFromName,
  projectPointOntoRoute,
  scoreAndSelectLandmarks,
} from './utmGeometry';

/** Haversine distance in meters between two WGS84 lat/lon coordinates. */
export function haversineMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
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

function parseKmlCoordinates(coordText: string): Array<[number, number]> {
  const result: Array<[number, number]> = [];
  const tokens = coordText
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  for (const token of tokens) {
    const parts = token.split(',').map(Number);
    if (parts.length >= 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
      // KML stores lon,lat[,alt]
      const lon = parts[0];
      const lat = parts[1];
      if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
        result.push([lat, lon]);
      }
    }
  }
  return result;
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
  if (/^(route|fiber\s*route|fibre\s*route|corridor|path|track)\b/.test(norm)) return 'route';
  return 'unknown';
}

function getParentFolderName(el: Element): string {
  let cur: Node | null = el.parentNode;
  while (cur) {
    if (cur.nodeType === 1 && (cur as Element).tagName.toLowerCase().endsWith('folder')) {
      const folderEl = cur as Element;
      for (const child of Array.from(folderEl.children)) {
        if (child.tagName.toLowerCase().endsWith('name')) {
          return child.textContent?.trim() || '';
        }
      }
    }
    cur = cur.parentNode;
  }
  return '';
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
 * Parses a KML string strictly respecting KMZ Folder Schema:
 * Sites, Manholes (or HH), Route, Roads, Landmarks, Crossings.
 */
export function parseKmlString(kmlText: string, fileName: string): ParsedKmzData {
  const parser = new DOMParser();
  const doc = parser.parseFromString(kmlText, 'text/xml');
  const parseError = doc.querySelector('parsererror');
  if (parseError) {
    throw new Error('The KML file contains invalid XML and could not be parsed.');
  }

  const docName =
    doc.querySelector('Document > name')?.textContent?.trim() ||
    fileName.replace(/\.(kmz|kml)$/i, '');

  const placemarks = Array.from(doc.getElementsByTagName('Placemark'));
  const polylines: ParsedKmzData['polylines'] = [];
  const roads: TracedRoad[] = [];
  const crossings: ParsedKmzCrossing[] = [];
  const extractedPoints: ParsedKmzData['placemarks'] = [];

  for (const pm of placemarks) {
    const name = pm.getElementsByTagName('name')[0]?.textContent?.trim() || '';
    const description = pm.getElementsByTagName('description')[0]?.textContent?.trim() || '';
    const folderName = getParentFolderName(pm);
    const folderRole = classifyFolderName(folderName);

    const lineStrings = Array.from(pm.getElementsByTagName('LineString'));
    for (const ls of lineStrings) {
      const coordEl = ls.getElementsByTagName('coordinates')[0];
      if (!coordEl?.textContent) continue;
      const pts = parseKmlCoordinates(coordEl.textContent);
      if (pts.length < 2) continue;

      if (folderRole === 'roads') {
        if (name) {
          roads.push({
            id: `road-kmz-${roads.length + 1}`,
            name,
            points: pts,
            source: 'pinned',
          });
        }
      } else {
        polylines.push({
          name: name || docName,
          folderName: folderName || undefined,
          points: pts,
          lengthMeters: polylineLengthMeters(pts),
        });
      }
    }

    const pointEls = Array.from(pm.getElementsByTagName('Point'));
    for (const ptEl of pointEls) {
      const coordEl = ptEl.getElementsByTagName('coordinates')[0];
      if (!coordEl?.textContent) continue;
      const pts = parseKmlCoordinates(coordEl.textContent);
      if (pts.length < 1) continue;

      const inferredType = inferPlacemarkType(name || 'Unnamed', folderRole);
      if (inferredType === 'crossing') {
        const meta = parseCrossingMetadata(name || 'Crossing', description);
        crossings.push({
          name: name || 'Road Crossing',
          description,
          lat: pts[0][0],
          lon: pts[0][1],
          lengthMeters: meta.lengthMeters,
          method: meta.method,
          sleeve: meta.sleeve,
        });
      } else {
        extractedPoints.push({
          name: name || 'Unnamed',
          description,
          folderName: folderName || undefined,
          lat: pts[0][0],
          lon: pts[0][1],
          inferredType,
        });
      }
    }
  }

  if (polylines.length === 0 && extractedPoints.length < 2) {
    throw new Error('No fiber route LineStrings or site coordinates were found in this KMZ/KML.');
  }

  // If no explicit Route LineString exists, synthesize route track from ordered sites/manholes
  if (polylines.length === 0 && extractedPoints.length >= 2) {
    const routePts = extractedPoints
      .filter((p) => p.inferredType === 'site' || p.inferredType === 'manhole')
      .map((p) => [p.lat, p.lon] as [number, number]);
    const pts =
      routePts.length >= 2
        ? routePts
        : extractedPoints.map((p) => [p.lat, p.lon] as [number, number]);
    polylines.push({
      name: docName,
      points: pts,
      lengthMeters: polylineLengthMeters(pts),
    });
  }

  const allPts: Array<[number, number]> = [
    ...polylines.flatMap((pl) => pl.points),
    ...roads.flatMap((r) => r.points),
    ...extractedPoints.map((p) => [p.lat, p.lon] as [number, number]),
  ];

  const lats = allPts.map((p) => p[0]);
  const lons = allPts.map((p) => p[1]);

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
 * Samples evenly spaced handholes along a GPS polyline when an HLD KMZ only contains a path
 * or fewer manholes than required by spacing rules.
 */
export function sampleNodesAlongPolyline(
  polyline: Array<[number, number]>,
  spacingMeters: number,
  jointEveryMeters: number,
  defaultRoadName: string,
  nodePrefix: 'HH' | 'MH' | 'EO-' | 'JE-' = 'HH',
  tracedRoads: TracedRoad[] = []
): HandholeNode[] {
  if (polyline.length < 2) return [];
  const nodes: HandholeNode[] = [];
  let cumulative = 0;
  let nextSampleAt = Math.min(35, Math.max(15, Math.round(spacingMeters * 0.08)));
  let lastNodeCum = 0;
  let lastJointCum = 0;
  let jointIdx = 0;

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

  const pushNode = (lat: number, lon: number, cum: number) => {
    const idx = nodes.length + 1;
    const interval = idx === 1 ? Math.max(15, Math.round(cum)) : Math.max(10, Math.round(cum - lastNodeCum));
    const isJoint = cum - lastJointCum >= jointEveryMeters && idx > 2;
    if (isJoint) {
      jointIdx += 1;
      lastJointCum = cum;
    }
    nodes.push({
      id: `${nodePrefix}${String(idx).padStart(2, '0')}`,
      intervalMeters: interval,
      cumulativeMeters: Math.round(cum),
      lat: Number(lat.toFixed(6)),
      lon: Number(lon.toFixed(6)),
      isJointBox: isJoint,
      jointCode: isJoint ? `JO${jointIdx}` : undefined,
      jointSerial: isJoint ? String(idx).padStart(3, '0') : undefined,
      roadName: resolveRoadName(lat, lon),
      sheetGroup: Math.floor((idx - 1) / 3) + 1,
      nodeType: isJoint ? 'JOINT_BOX' : nodePrefix === 'MH' ? 'MANHOLE' : 'HANDHOLE',
      verified: false,
    });
    lastNodeCum = cum;
  };

  for (let i = 1; i < polyline.length; i++) {
    const [lat1, lon1] = polyline[i - 1];
    const [lat2, lon2] = polyline[i];
    const segLen = haversineMeters(lat1, lon1, lat2, lon2);
    if (segLen <= 0.1) continue;

    while (cumulative + segLen >= nextSampleAt) {
      const ratio = (nextSampleAt - cumulative) / segLen;
      const lat = lat1 + (lat2 - lat1) * ratio;
      const lon = lon1 + (lon2 - lon1) * ratio;
      pushNode(lat, lon, nextSampleAt);
      nextSampleAt += spacingMeters;
    }
    cumulative += segLen;
  }

  const endPt = polyline[polyline.length - 1];
  if (cumulative - lastNodeCum >= 15 || nodes.length === 0) {
    pushNode(endPt[0], endPt[1], cumulative);
  }

  return nodes;
}

/**
 * Builds a clean, deterministic EngineeringPackage baseline from a parsed KMZ.
 * Strictly honors KMZ folder ground truth (Sites, Manholes, Route, Roads, Landmarks, Crossings)
 * and NEVER invents road or landmark names.
 */
export function buildBaselineFromKmz(
  kmz: ParsedKmzData,
  options: {
    stage: DesignStage;
    spacingMeters: number;
    cableSpec: string;
    region: string;
    contractor: string;
    titleBlockStyle?: 'MTN_BAYOBAB' | 'BAYOBAB_ICHIEM';
    draftingStyle?: 'VECTOR_URBAN' | 'HIGHWAY_LONGHAUL';
    nodePrefix?: 'HH' | 'MH' | 'EO-' | 'JE-';
    distributionStyle?: 'INLINE' | 'STACKED_WITH_LENGTHS';
  }
): EngineeringPackage {
  const mergedPolyline = kmz.polylines.flatMap((pl) => pl.points);
  const totalMeters = polylineLengthMeters(mergedPolyline);
  const prefix = options.nodePrefix || 'HH';
  const titleBlockStyle = options.titleBlockStyle || 'BAYOBAB_ICHIEM';
  const draftingStyle = options.draftingStyle || 'VECTOR_URBAN';
  const distributionStyle =
    options.distributionStyle ||
    (draftingStyle === 'HIGHWAY_LONGHAUL' ? 'STACKED_WITH_LENGTHS' : 'INLINE');

  const sitePlacemarks = kmz.placemarks.filter((p) => p.inferredType === 'site');
  const mhPlacemarks = kmz.placemarks.filter((p) => p.inferredType === 'manhole');
  const lmPlacemarks = kmz.placemarks.filter((p) => p.inferredType === 'landmark');

  const startPt = mergedPolyline[0];
  const endPt = mergedPolyline[mergedPolyline.length - 1];

  const defaultRoadLabel =
    kmz.roads[0]?.name || kmz.polylines[0]?.name || 'Unnamed Corridor (Add in KMZ Roads)';

  const sites: TowerSite[] =
    sitePlacemarks.length >= 2
      ? sitePlacemarks.slice(0, 6).map((s, idx, arr) => ({
          siteId: s.name.replace(/\s+/g, '').slice(0, 10).toUpperCase(),
          port: String.fromCharCode(65 + idx),
          lat: Number(s.lat.toFixed(6)),
          lon: Number(s.lon.toFixed(6)),
          role: idx === 0 ? 'A-END' : idx === arr.length - 1 ? 'B-END' : 'INTERMEDIATE',
          hasOdf: true,
        }))
      : [
          {
            siteId: 'SITE-A',
            port: 'A',
            lat: Number(startPt[0].toFixed(6)),
            lon: Number(startPt[1].toFixed(6)),
            role: 'A-END',
            hasOdf: true,
          },
          {
            siteId: 'SITE-B',
            port: 'B',
            lat: Number(endPt[0].toFixed(6)),
            lon: Number(endPt[1].toFixed(6)),
            role: 'B-END',
            hasOdf: true,
          },
        ];

  let nodes: HandholeNode[] = [];
  if (mhPlacemarks.length >= 3) {
    // Project each user-pinned manhole onto the route to get exact UTM chainage!
    const projected = mhPlacemarks
      .map((m) => ({
        pm: m,
        proj: projectPointOntoRoute(m.lat, m.lon, mergedPolyline),
      }))
      .sort((a, b) => a.proj.chainage - b.proj.chainage);

    let lastChainage = 0;
    let lastJoint = 0;
    let jointCount = 0;

    nodes = projected.map(({ pm: m, proj }, idx) => {
      const cum = Math.max(idx === 0 ? 15 : lastChainage + 10, proj.chainage);
      const dist = idx === 0 ? cum : Math.max(10, cum - lastChainage);
      lastChainage = cum;

      const isJoint = cum - lastJoint >= 2500 && idx > 1;
      if (isJoint) {
        jointCount += 1;
        lastJoint = cum;
      }

      // Match road name from traced KMZ Roads folder if within 120m
      let roadName = defaultRoadLabel;
      let bestRoadDist = 120;
      for (const r of kmz.roads) {
        if (r.points.length < 2) continue;
        const rProj = projectPointOntoRoute(m.lat, m.lon, r.points);
        if (rProj.offsetMeters < bestRoadDist) {
          bestRoadDist = rProj.offsetMeters;
          roadName = r.name;
        }
      }

      return {
        id: `${prefix}${String(idx + 1).padStart(2, '0')}`,
        intervalMeters: dist,
        cumulativeMeters: cum,
        lat: Number(m.lat.toFixed(6)),
        lon: Number(m.lon.toFixed(6)),
        isJointBox: isJoint,
        jointCode: isJoint ? `JO${jointCount}` : undefined,
        jointSerial: isJoint ? String(idx + 1).padStart(3, '0') : undefined,
        roadName,
        sheetGroup: Math.floor(idx / 3) + 1,
        nodeType: isJoint ? 'JOINT_BOX' : prefix === 'MH' ? 'MANHOLE' : 'HANDHOLE',
        verified: options.stage === 'AS-BUILT',
      };
    });
  } else {
    nodes = sampleNodesAlongPolyline(
      mergedPolyline,
      options.spacingMeters,
      2500,
      defaultRoadLabel,
      prefix,
      kmz.roads
    ).map((n) => ({ ...n, verified: options.stage === 'AS-BUILT' }));
  }

  // Attach sites to closest handholes
  sites.forEach((s) => {
    let bestId = nodes[0]?.id;
    let bestDist = Infinity;
    for (const n of nodes) {
      const d = haversineMeters(s.lat, s.lon, n.lat, n.lon);
      if (d < bestDist) {
        bestDist = d;
        bestId = n.id;
      }
    }
    s.nearNodeId = bestId;
  });

  // Project user-pinned KMZ Landmarks strictly onto route in UTM space (source: 'pinned')
  const rawPinnedLandmarks: RouteLandmark[] = lmPlacemarks
    .filter((lm) => lm.name && lm.name.trim() && lm.name.toLowerCase() !== 'unnamed')
    .map((lm, idx) => {
      const proj = projectPointOntoRoute(lm.lat, lm.lon, mergedPolyline);
      let bestId = nodes[0]?.id || `${prefix}01`;
      let bestDist = Infinity;
      for (const n of nodes) {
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
        chainage: proj.chainage,
        offsetMeters: proj.offsetMeters,
        source: 'pinned' as const,
        confirmed: true,
      };
    });

  const landmarks = scoreAndSelectLandmarks(rawPinnedLandmarks, nodes, mergedPolyline);

  // Map user-pinned KMZ Crossings folder items to nearest preceding node
  const crossings: ThrustBoringCrossing[] = kmz.crossings.map((cx, idx) => {
    const proj = projectPointOntoRoute(cx.lat, cx.lon, mergedPolyline);
    let afterNode = nodes[0];
    for (const n of nodes) {
      if (n.cumulativeMeters <= proj.chainage) {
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
    };
  });

  // Compute exact route segment lengths matching totalMeters so validation stays within 2%
  const routes = [];
  if (sites.length === 2) {
    routes.push({
      id: 'route-1',
      routeId: `${sites[0].siteId}–${sites[1].siteId}`,
      routeName: `${kmz.documentName} Leg 1`,
      aEndSiteId: sites[0].siteId,
      aEndLat: sites[0].lat,
      aEndLon: sites[0].lon,
      bEndSiteId: sites[1].siteId,
      bEndLat: sites[1].lat,
      bEndLon: sites[1].lon,
      lengthMeters: totalMeters,
      cableLengthMeters: Math.round(totalMeters * 1.11),
      cableType: options.cableSpec,
    });
  } else {
    const siteChainages = sites.map((s) =>
      projectPointOntoRoute(s.lat, s.lon, mergedPolyline).chainage
    );
    for (let i = 0; i < sites.length - 1; i++) {
      const a = sites[i];
      const b = sites[i + 1];
      const segLen = Math.max(
        50,
        Math.round(Math.abs((siteChainages[i + 1] ?? totalMeters) - (siteChainages[i] ?? 0)))
      );
      routes.push({
        id: `route-${i + 1}`,
        routeId: `${a.siteId}–${b.siteId}`,
        routeName: `${kmz.documentName} Leg ${i + 1}`,
        aEndSiteId: a.siteId,
        aEndLat: a.lat,
        aEndLon: a.lon,
        bEndSiteId: b.siteId,
        bEndLat: b.lat,
        bEndLon: b.lon,
        lengthMeters: segLen,
        cableLengthMeters: Math.round(segLen * 1.11),
        cableType: options.cableSpec,
      });
    }
  }

  return {
    id: `kmz-${Date.now()}`,
    sourceFileName: kmz.fileName,
    updatedAt: new Date().toISOString(),
    kmzOriginalLengthMeters: totalMeters,
    tracedRoads: kmz.roads,
    sceneEdits: {},
    meta: {
      projectTitle: `${kmz.documentName.toUpperCase()} FTTS PROJECT`,
      stage: options.stage,
      region: options.region.toUpperCase(),
      fibreCode: sites.map((s) => s.siteId).join(' – '),
      clientName: titleBlockStyle === 'BAYOBAB_ICHIEM' ? 'BAYOBAB NIGERIA' : 'MTN NIGERIA',
      partnerName:
        titleBlockStyle === 'BAYOBAB_ICHIEM' ? 'ICHIEM NIGERIA LIMITED' : 'BAYOBAB NIGERIA',
      contractorName: options.contractor,
      drawnBy: options.contractor.split(' ')[0].toUpperCase(),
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
    polyline: mergedPolyline,
    qaIssues: [],
  };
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
    const first = groupNodes[0]?.id || `HH${idx + 1}`;
    const last = groupNodes[groupNodes.length - 1]?.id || first;
    const matchIn = idx > 0 ? String.fromCharCode(65 + idx - 1) : undefined;
    const matchOut = idx < stripGroups.length - 1 ? String.fromCharCode(65 + idx) : undefined;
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
  const lineCoords = pkg.polyline.map(([lat, lon]) => `${lon},${lat},0`).join(' ');

  const sitePlacemarks = pkg.sites
    .map(
      (s) => `    <Placemark>
      <name>${esc(s.siteId)}</name>
      <description>${esc(s.role)} Site (Port ${esc(s.port)}) — ${esc(pkg.meta.cableSpec)}</description>
      <Point><coordinates>${s.lon},${s.lat},0</coordinates></Point>
    </Placemark>`
    )
    .join('\n');

  const nodePlacemarks = pkg.nodes
    .map(
      (n) => `    <Placemark>
      <name>${esc(n.id)}${n.jointCode ? ` (${esc(n.jointCode)})` : ''}</name>
      <description>Interval: ${n.intervalMeters}m | Cumulative: ${n.cumulativeMeters}m | Road: ${esc(n.roadName)}</description>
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
      <Placemark>
        <name>${esc(pkg.meta.fibreCode)}</name>
        <styleUrl>#fiberRoute</styleUrl>
        <LineString><tessellate>1</tessellate><coordinates>${lineCoords}</coordinates></LineString>
      </Placemark>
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
