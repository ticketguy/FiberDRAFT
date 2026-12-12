import {
  CoordinatePoint3D,
  CoordinateSystemReport,
  CoordinateValidationIssue,
} from '../types/engineering';

export interface XmlElementNode {
  tag: string;
  localName: string;
  attributes: Record<string, string>;
  children: XmlElementNode[];
  text: string;
}

function unescapeXmlEntities(input: string): string {
  return input
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&amp;/g, '&');
}

function parseAttributes(attrText: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRe = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match: RegExpExecArray | null;
  while ((match = attrRe.exec(attrText)) !== null) {
    attrs[match[1]] = unescapeXmlEntities(match[2] ?? match[3] ?? '');
  }
  return attrs;
}

/**
 * Pure, dependency-free XML parser that runs identically in Browser and Node.js.
 * Preserves full element nesting (Document -> Folder -> Folder -> Placemark -> MultiGeometry),
 * CDATA sections, attributes, and rejects malformed/unclosed XML cleanly.
 */
export function parseXmlDocument(xmlInput: string): XmlElementNode {
  const xml = xmlInput.replace(/^\uFEFF/, '');
  if (!xml.trim()) {
    throw new Error('The KML file is empty and cannot be parsed.');
  }

  const stack: XmlElementNode[] = [];
  const roots: XmlElementNode[] = [];
  let pos = 0;
  const len = xml.length;

  const appendText = (raw: string) => {
    if (!raw || stack.length === 0) return;
    stack[stack.length - 1].text += raw;
  };

  while (pos < len) {
    const lt = xml.indexOf('<', pos);
    if (lt === -1) {
      const trailing = xml.slice(pos);
      if (stack.length > 0) {
        appendText(unescapeXmlEntities(trailing));
      } else if (trailing.trim()) {
        throw new Error('The KML file contains unexpected text outside XML elements.');
      }
      break;
    }

    if (lt > pos) {
      const textChunk = xml.slice(pos, lt);
      if (stack.length > 0) {
        appendText(unescapeXmlEntities(textChunk));
      } else if (textChunk.trim()) {
        throw new Error('The KML file contains unexpected text before the root XML element.');
      }
    }

    // Comment <!-- ... -->
    if (xml.startsWith('<!--', lt)) {
      const end = xml.indexOf('-->', lt + 4);
      if (end === -1) {
        throw new Error('The KML file contains an unclosed XML comment.');
      }
      pos = end + 3;
      continue;
    }

    // CDATA <![CDATA[ ... ]]>
    if (xml.startsWith('<![CDATA[', lt)) {
      const end = xml.indexOf(']]>', lt + 9);
      if (end === -1) {
        throw new Error('The KML file contains an unclosed CDATA section.');
      }
      appendText(xml.slice(lt + 9, end));
      pos = end + 3;
      continue;
    }

    // Processing instruction <? ... ?>
    if (xml.startsWith('<?', lt)) {
      const end = xml.indexOf('?>', lt + 2);
      if (end === -1) {
        throw new Error('The KML file contains an unclosed XML processing instruction.');
      }
      pos = end + 2;
      continue;
    }

    // DOCTYPE or other declaration <! ... >
    if (xml.startsWith('<!', lt)) {
      const end = xml.indexOf('>', lt + 2);
      if (end === -1) {
        throw new Error('The KML file contains an unclosed XML declaration.');
      }
      pos = end + 1;
      continue;
    }

    // Find closing '>' outside quoted attribute values
    let gt = -1;
    let quote: '"' | "'" | null = null;
    for (let i = lt + 1; i < len; i++) {
      const ch = xml[i];
      if (quote) {
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        gt = i;
        break;
      }
    }

    if (gt === -1) {
      throw new Error('The KML file contains a truncated or unclosed XML tag.');
    }

    const inner = xml.slice(lt + 1, gt).trim();
    if (!inner) {
      throw new Error('The KML file contains an empty XML tag.');
    }

    // Closing tag </Tag>
    if (inner.startsWith('/')) {
      const closeTag = inner.slice(1).trim();
      const top = stack.pop();
      if (!top) {
        throw new Error(`The KML file has an unexpected closing tag </${closeTag}>.`);
      }
      if (top.tag !== closeTag) {
        throw new Error(
          `The KML file has mismatched XML tags: expected </${top.tag}> but found </${closeTag}>.`
        );
      }
      pos = gt + 1;
      continue;
    }

    // Self-closing or opening tag
    const selfClosing = inner.endsWith('/');
    const body = selfClosing ? inner.slice(0, -1).trim() : inner;
    const tagMatch = /^([A-Za-z_][\w:.-]*)(?:\s+([\s\S]*))?$/.exec(body);
    if (!tagMatch) {
      throw new Error(`The KML file contains an invalid XML tag: <${inner.slice(0, 40)}>.`);
    }

    const fullTag = tagMatch[1];
    const attrText = tagMatch[2] || '';
    const colonIdx = fullTag.indexOf(':');
    const localName = (colonIdx >= 0 ? fullTag.slice(colonIdx + 1) : fullTag).toLowerCase();

    const node: XmlElementNode = {
      tag: fullTag,
      localName,
      attributes: parseAttributes(attrText),
      children: [],
      text: '',
    };

    if (stack.length > 0) {
      stack[stack.length - 1].children.push(node);
    } else {
      roots.push(node);
    }

    if (!selfClosing) {
      stack.push(node);
    }
    pos = gt + 1;
  }

  if (stack.length > 0) {
    throw new Error(
      `The KML file contains unclosed XML element(s): <${stack[stack.length - 1].tag}>.`
    );
  }

  if (roots.length === 0) {
    throw new Error('The KML file contains no root XML element.');
  }

  return roots[0];
}

export function getDirectChild(
  node: XmlElementNode,
  localName: string
): XmlElementNode | undefined {
  const target = localName.toLowerCase();
  return node.children.find((c) => c.localName === target);
}

export function getDirectChildText(node: XmlElementNode, localName: string): string {
  return getDirectChild(node, localName)?.text.trim() || '';
}

export function findDescendants(node: XmlElementNode, localName: string): XmlElementNode[] {
  const target = localName.toLowerCase();
  const matches: XmlElementNode[] = [];
  const visit = (cur: XmlElementNode) => {
    for (const child of cur.children) {
      if (child.localName === target) {
        matches.push(child);
      }
      visit(child);
    }
  };
  visit(node);
  return matches;
}

/** Extracts `<ExtendedData>` key-value pairs from `<Data name="..."><value>` and `<SimpleData name="...">`. */
export function extractExtendedData(placemarkNode: XmlElementNode): Record<string, string> | undefined {
  const ext = getDirectChild(placemarkNode, 'extendeddata');
  if (!ext) return undefined;

  const record: Record<string, string> = {};
  for (const dataEl of findDescendants(ext, 'data')) {
    const key = dataEl.attributes.name?.trim();
    if (!key) continue;
    const val = getDirectChildText(dataEl, 'value');
    record[key] = val;
  }
  for (const simpleEl of findDescendants(ext, 'simpledata')) {
    const key = simpleEl.attributes.name?.trim();
    if (!key) continue;
    record[key] = simpleEl.text.trim();
  }

  return Object.keys(record).length > 0 ? record : undefined;
}

/** Deterministic UTM zone calculation (1..60) with safe handling at +180°. */
export function getUtmZone(lon: number): number {
  const clamped = lon === 180 ? 179.999999 : lon;
  return Math.min(60, Math.max(1, Math.floor((clamped + 180) / 6) + 1));
}

export interface UtmZoneSubSegment {
  utmZone: number;
  hemisphere: 'N' | 'S';
  points: Array<[number, number]>;
}

/**
 * Splits a continuous [lat, lon] polyline wherever consecutive vertices cross a 6° UTM zone meridian
 * (e.g. 6.0°E in Nigeria between Zone 31N and Zone 32N), inserting an interpolated vertex cleanly
 * on each side of the meridian so each sub-segment projects inside its true native UTM zone.
 */
export function splitPolylineAcrossUtmZones(
  points: Array<[number, number]>
): UtmZoneSubSegment[] {
  if (points.length === 0) return [];
  if (points.length === 1) {
    return [
      {
        utmZone: getUtmZone(points[0][1]),
        hemisphere: points[0][0] >= 0 ? 'N' : 'S',
        points: [[points[0][0], points[0][1]]],
      },
    ];
  }

  const segments: UtmZoneSubSegment[] = [];
  let curZone = getUtmZone(points[0][1]);
  let curHem: 'N' | 'S' = points[0][0] >= 0 ? 'N' : 'S';
  let curPts: Array<[number, number]> = [[points[0][0], points[0][1]]];

  const EPS = 1e-6;

  for (let i = 1; i < points.length; i++) {
    let [lat1, lon1] = points[i - 1];
    const [lat2, lon2] = points[i];
    let z1 = getUtmZone(lon1);
    const z2 = getUtmZone(lon2);

    if (z1 === z2) {
      curPts.push([lat2, lon2]);
      continue;
    }

    // Walk across each intermediate 6° meridian boundary in order
    const step = z2 > z1 ? 1 : -1;
    while (z1 !== z2) {
      const boundaryLon = step > 0 ? (z1 - 30) * 6 : (z1 - 31) * 6;
      const denom = lon2 - lon1;
      const t = Math.abs(denom) > 1e-12 ? Math.max(0, Math.min(1, (boundaryLon - lon1) / denom)) : 0.5;
      const crossLat = lat1 + (lat2 - lat1) * t;

      // Close current zone segment just inside its meridian edge
      const exitLon = step > 0 ? boundaryLon - EPS : boundaryLon + EPS;
      curPts.push([crossLat, exitLon]);
      segments.push({
        utmZone: curZone,
        hemisphere: curHem,
        points: curPts,
      });

      // Begin next zone segment just past the meridian edge
      z1 += step;
      curZone = z1;
      curHem = crossLat >= 0 ? 'N' : 'S';
      const entryLon = step > 0 ? boundaryLon + EPS : boundaryLon - EPS;
      curPts = [[crossLat, entryLon]];
      lat1 = crossLat;
      lon1 = entryLon;
    }

    curPts.push([lat2, lon2]);
  }

  if (curPts.length > 0) {
    segments.push({
      utmZone: curZone,
      hemisphere: curHem,
      points: curPts,
    });
  }

  return segments;
}

/**
 * Validates a single WGS84 coordinate before any projection or metric calculation.
 * Checks finiteness, WGS84 latitude/longitude bounds, UTM latitude domain [-80, 84],
 * and null-island (0, 0) guard.
 */
export function validateWgs84Coordinate(
  lat: number,
  lon: number,
  options?: {
    requireUtmDomain?: boolean;
    allowNullIsland?: boolean;
    featureName?: string;
    folderPath?: string[];
    rawToken?: string;
  }
): CoordinateValidationIssue | null {
  const requireUtmDomain = options?.requireUtmDomain ?? true;
  const allowNullIsland = options?.allowNullIsland ?? false;

  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    return {
      severity: 'error',
      code: 'NON_FINITE_COORDINATE',
      message: `Non-finite coordinate encountered (lat=${String(lat)}, lon=${String(lon)}).`,
      featureName: options?.featureName,
      folderPath: options?.folderPath,
      rawToken: options?.rawToken,
    };
  }

  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) {
    return {
      severity: 'error',
      code: 'OUT_OF_WGS84_BOUNDS',
      message: `Coordinate (${lat}, ${lon}) is outside valid WGS84 bounds (lat [-90, 90], lon [-180, 180]).`,
      featureName: options?.featureName,
      folderPath: options?.folderPath,
      rawToken: options?.rawToken,
    };
  }

  if (requireUtmDomain && (lat < -80 || lat > 84)) {
    return {
      severity: 'error',
      code: 'OUT_OF_UTM_DOMAIN',
      message: `Coordinate latitude ${lat} is outside valid UTM projection domain [-80°, +84°].`,
      featureName: options?.featureName,
      folderPath: options?.folderPath,
      rawToken: options?.rawToken,
    };
  }

  if (!allowNullIsland && Math.abs(lat) < 1e-6 && Math.abs(lon) < 1e-6) {
    return {
      severity: 'error',
      code: 'NULL_ISLAND_COORDINATE',
      message: `Suspicious null-island coordinate (0, 0) rejected before metric calculation.`,
      featureName: options?.featureName,
      folderPath: options?.folderPath,
      rawToken: options?.rawToken,
    };
  }

  return null;
}

/**
 * Validates an entire dataset's coordinate system prior to UTM metric calculations:
 * - Every point is valid WGS84 & inside UTM latitude domain [-80, 84]
 * - Rejects null-island (0, 0) placeholders
 * - Detects multi-UTM-zone corridors and mixed Northern/Southern hemisphere spans
 */
export function validateCoordinateSystem(
  points: Array<{
    lat: number;
    lon: number;
    featureName?: string;
    folderPath?: string[];
  }>
): CoordinateSystemReport {
  const issues: CoordinateValidationIssue[] = [];
  const zones = new Set<number>();
  const hemispheres = new Set<'N' | 'S'>();

  if (points.length === 0) {
    issues.push({
      severity: 'error',
      code: 'EMPTY_COORDINATE_SET',
      message: 'No valid coordinates supplied to establish a coordinate reference system.',
    });
    return {
      valid: false,
      utmZones: [],
      hemispheres: [],
      spansMultipleZones: false,
      issues,
    };
  }

  for (const pt of points) {
    const issue = validateWgs84Coordinate(pt.lat, pt.lon, {
      requireUtmDomain: true,
      allowNullIsland: false,
      featureName: pt.featureName,
      folderPath: pt.folderPath,
    });
    if (issue) {
      issues.push(issue);
      continue;
    }
    zones.add(getUtmZone(pt.lon));
    hemispheres.add(pt.lat >= 0 ? 'N' : 'S');
  }

  const sortedZones = Array.from(zones).sort((a, b) => a - b);
  const sortedHemispheres = Array.from(hemispheres).sort() as Array<'N' | 'S'>;
  const spansMultipleZones = sortedZones.length > 1;

  if (sortedZones.length > 2) {
    issues.push({
      severity: 'error',
      code: 'EXCESSIVE_UTM_ZONE_SPAN',
      message: `Dataset spans ${sortedZones.length} UTM zones (${sortedZones.join(', ')}); single-zone UTM projection would distort metric distances.`,
    });
  } else if (sortedZones.length === 2) {
    const zoneDiff = sortedZones[1] - sortedZones[0];
    if (zoneDiff > 1) {
      issues.push({
        severity: 'error',
        code: 'NON_ADJACENT_UTM_ZONES',
        message: `Dataset spans non-adjacent UTM zones (${sortedZones.join(', ')}); verify disconnected coordinates before metric projection.`,
      });
    } else {
      issues.push({
        severity: 'warning',
        code: 'MULTI_UTM_ZONE_SPAN',
        message: `Corridor crosses UTM zone boundary (Zones ${sortedZones.join(' & ')}); per-leg zone projection is enforced.`,
      });
    }
  }

  if (sortedHemispheres.length > 1) {
    issues.push({
      severity: 'warning',
      code: 'MIXED_HEMISPHERE',
      message: 'Coordinates span both Northern and Southern hemispheres; verify equator crossing projection.',
    });
  }

  const hasError = issues.some((i) => i.severity === 'error');

  return {
    valid: !hasError && sortedZones.length > 0,
    utmZones: sortedZones,
    hemispheres: sortedHemispheres,
    spansMultipleZones,
    issues,
  };
}

/**
 * Parses a KML `<coordinates>` string (`lon,lat[,alt]`), returning validated `[lat, lon]` pairs,
 * exact original 3D coordinates (including altitude), and structured parse diagnostics for any
 * malformed, out-of-range, null-island, or duplicate consecutive tokens.
 */
export function parseKmlCoordinatesWithDiagnostics(
  coordText: string,
  context?: { featureName?: string; folderPath?: string[] }
): {
  points: Array<[number, number]>;
  originalCoordinates: CoordinatePoint3D[];
  diagnostics: CoordinateValidationIssue[];
} {
  const points: Array<[number, number]> = [];
  const originalCoordinates: CoordinatePoint3D[] = [];
  const diagnostics: CoordinateValidationIssue[] = [];

  const tokens = coordText
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  if (tokens.length === 0) {
    diagnostics.push({
      severity: 'warning',
      code: 'EMPTY_COORDINATES_ELEMENT',
      message: `Empty <coordinates> element in "${context?.featureName || 'Unnamed feature'}".`,
      featureName: context?.featureName,
      folderPath: context?.folderPath,
    });
    return { points, originalCoordinates, diagnostics };
  }

  for (const token of tokens) {
    const rawParts = token.split(',');
    if (rawParts.length < 2 || rawParts.length > 3) {
      diagnostics.push({
        severity: 'error',
        code: 'MALFORMED_COORDINATE_TOKEN',
        message: `Malformed KML coordinate token "${token}" (expected lon,lat[,alt]).`,
        featureName: context?.featureName,
        folderPath: context?.folderPath,
        rawToken: token,
      });
      continue;
    }

    const lon = Number(rawParts[0]);
    const lat = Number(rawParts[1]);
    const alt =
      rawParts.length === 3 && rawParts[2].trim() !== '' ? Number(rawParts[2]) : undefined;

    if (alt !== undefined && !Number.isFinite(alt)) {
      diagnostics.push({
        severity: 'warning',
        code: 'MALFORMED_ALTITUDE',
        message: `Non-finite altitude in coordinate token "${token}"; ignoring altitude.`,
        featureName: context?.featureName,
        folderPath: context?.folderPath,
        rawToken: token,
      });
    }

    const issue = validateWgs84Coordinate(lat, lon, {
      requireUtmDomain: true,
      allowNullIsland: false,
      featureName: context?.featureName,
      folderPath: context?.folderPath,
      rawToken: token,
    });

    if (issue) {
      diagnostics.push(issue);
      continue;
    }

    // Deduplicate consecutive identical vertices so zero-length segments never corrupt normals
    const prev = points[points.length - 1];
    if (prev && Math.abs(prev[0] - lat) < 1e-8 && Math.abs(prev[1] - lon) < 1e-8) {
      diagnostics.push({
        severity: 'warning',
        code: 'DUPLICATE_CONSECUTIVE_VERTEX',
        message: `Skipped consecutive duplicate vertex (${lat}, ${lon}) in "${context?.featureName || 'Unnamed feature'}".`,
        featureName: context?.featureName,
        folderPath: context?.folderPath,
        rawToken: token,
      });
      continue;
    }

    points.push([lat, lon]);
    originalCoordinates.push({
      lat,
      lon,
      alt: alt !== undefined && Number.isFinite(alt) ? alt : undefined,
    });
  }

  return { points, originalCoordinates, diagnostics };
}
