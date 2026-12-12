import { CableDrumPlan, EngineeringPackage } from '../types/engineering';
import { getPackageRoutePolylines, wgs84ToUtm } from './utmGeometry';
import { getUtmZone } from './kmlXmlParser';

function dxfPair(code: number, value: string | number): string {
  return `${code}\n${value}`;
}

function sanitizeDxfText(input: string): string {
  return String(input || '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/[^\x20-\x7E]/g, (ch) => {
      if (ch === '–' || ch === '—') return '-';
      if (ch === 'Ø' || ch === 'ø') return 'DIA ';
      if (ch === '°') return 'deg';
      if (ch === '×') return 'x';
      if (ch === '≥') return '>=';
      return ' ';
    })
    .trim();
}

interface DxfLayerDef {
  name: string;
  color: number; // AutoCAD ACI color index (1=red, 2=yellow, 3=green, 4=cyan, 5=blue, 6=magenta, 7=white/black, 8=gray)
}

const CAD_LAYERS: DxfLayerDef[] = [
  { name: 'ROUTE_FIBER', color: 1 }, // Red
  { name: 'CHAMBERS', color: 5 }, // Blue
  { name: 'JOINT_BOXES', color: 2 }, // Yellow/Amber
  { name: 'SITES', color: 3 }, // Green
  { name: 'ROADS', color: 8 }, // Gray
  { name: 'LANDMARKS', color: 4 }, // Cyan
  { name: 'CROSSINGS', color: 6 }, // Magenta
  { name: 'TITLE_BLOCK', color: 7 }, // White/Black
];

/**
 * Exports an EngineeringPackage to a standards-compliant ASCII AutoCAD DXF (AC1009 / R12)
 * using true metric UTM Easting/Northing coordinates (meters) with distinct CAD layers.
 * Preserves independent RouteGeometries as separate LWPOLYLINE/POLYLINE entities (never concatenates!).
 */
export function exportPackageToDxf(
  pkg: EngineeringPackage,
  drumPlan?: CableDrumPlan
): string {
  const routePolylines =
    pkg.routeGeometries && pkg.routeGeometries.length > 0
      ? pkg.routeGeometries.map((rg) => ({
          id: rg.id,
          name: rg.name,
          points: rg.points,
          utmZone: rg.utmZone,
        }))
      : getPackageRoutePolylines(pkg).map((pts, idx) => ({
          id: `route-${idx + 1}`,
          name: `${pkg.meta.fibreCode} Leg ${idx + 1}`,
          points: pts,
          utmZone: pts[0] ? getUtmZone(pts[0][1]) : 32,
        }));

  const primaryZone =
    routePolylines[0]?.utmZone ||
    (pkg.nodes[0] ? getUtmZone(pkg.nodes[0].lon) : 32);

  const project = (lat: number, lon: number) => {
    const utm = wgs84ToUtm(lat, lon, primaryZone);
    return { x: Number(utm.easting.toFixed(3)), y: Number(utm.northing.toFixed(3)) };
  };

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const trackBounds = (x: number, y: number) => {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  };

  const entities: string[] = [];

  const addPolyline = (layer: string, pts: Array<{ x: number; y: number }>, closed = false) => {
    if (pts.length < 2) return;
    entities.push(
      dxfPair(0, 'POLYLINE'),
      dxfPair(8, layer),
      dxfPair(66, 1),
      dxfPair(70, closed ? 1 : 0)
    );
    for (const p of pts) {
      trackBounds(p.x, p.y);
      entities.push(
        dxfPair(0, 'VERTEX'),
        dxfPair(8, layer),
        dxfPair(10, p.x),
        dxfPair(20, p.y),
        dxfPair(30, 0)
      );
    }
    entities.push(dxfPair(0, 'SEQEND'), dxfPair(8, layer));
  };

  const addCircle = (layer: string, x: number, y: number, radius: number) => {
    trackBounds(x, y);
    entities.push(
      dxfPair(0, 'CIRCLE'),
      dxfPair(8, layer),
      dxfPair(10, x),
      dxfPair(20, y),
      dxfPair(30, 0),
      dxfPair(40, radius)
    );
  };

  const addText = (layer: string, x: number, y: number, height: number, text: string, rotation = 0) => {
    trackBounds(x, y);
    entities.push(
      dxfPair(0, 'TEXT'),
      dxfPair(8, layer),
      dxfPair(10, x),
      dxfPair(20, y),
      dxfPair(30, 0),
      dxfPair(40, height),
      dxfPair(1, sanitizeDxfText(text)),
      dxfPair(50, rotation)
    );
  };

  // 1. Independent Fiber Route Polylines on ROUTE_FIBER layer
  for (const rg of routePolylines) {
    const utmPts = rg.points.map(([lat, lon]) => project(lat, lon));
    addPolyline('ROUTE_FIBER', utmPts, false);
  }

  // 2. User-Traced Roads on ROADS layer
  for (const road of pkg.tracedRoads || []) {
    if (road.points.length < 2) continue;
    const utmPts = road.points.map(([lat, lon]) => project(lat, lon));
    addPolyline('ROADS', utmPts, false);
    const mid = utmPts[Math.floor(utmPts.length / 2)];
    if (mid && road.name) {
      addText('ROADS', mid.x + 4, mid.y + 4, 8, road.name);
    }
  }

  // 3. Handholes / Manholes & Joint Boxes on CHAMBERS / JOINT_BOXES layers
  const allocByNodeId = new Map(
    (drumPlan?.nodeAllocations || []).map((a) => [a.nodeId, a])
  );
  for (const node of pkg.nodes) {
    const pt = project(node.lat, node.lon);
    const alloc = allocByNodeId.get(node.id);
    const isJoint = node.isJointBox || Boolean(alloc?.isJointBox);
    const layer = isJoint ? 'JOINT_BOXES' : 'CHAMBERS';
    const radius = isJoint ? 6 : 3.5;

    addCircle(layer, pt.x, pt.y, radius);
    if (isJoint) {
      // Double concentric circle for Joint Closure box
      addCircle(layer, pt.x, pt.y, radius * 1.45);
    }

    const slack = alloc?.slackMeters ?? node.slackMeters;
    const labelParts = [
      node.id,
      isJoint ? `[${node.jointCode || alloc?.jointCode || 'JO'}]` : '',
      `CH:${node.cumulativeMeters}m`,
      slack ? `SLK:${slack}m` : '',
    ].filter(Boolean);
    addText(layer, pt.x + radius + 2.5, pt.y + 2, 5.5, labelParts.join(' '));
  }

  // 4. Tower / ODF Sites on SITES layer
  for (const site of pkg.sites) {
    const pt = project(site.lat, site.lon);
    // Triangle tower symbol around site coordinate
    addPolyline(
      'SITES',
      [
        { x: pt.x, y: pt.y + 10 },
        { x: pt.x - 8, y: pt.y - 6 },
        { x: pt.x + 8, y: pt.y - 6 },
      ],
      true
    );
    addText('SITES', pt.x + 11, pt.y + 4, 8, `${site.siteId} (${site.role})`);
  }

  // 5. Crossings (Thrust Boring / Culvert / Drainage) on CROSSINGS layer
  const nodeById = new Map(pkg.nodes.map((n) => [n.id, n]));
  for (const cx of pkg.crossings) {
    const fallbackNode = nodeById.get(cx.afterNodeId);
    const lat = cx.lat ?? fallbackNode?.lat;
    const lon = cx.lon ?? fallbackNode?.lon;
    if (lat === undefined || lon === undefined) continue;
    const pt = project(lat, lon);
    addPolyline(
      'CROSSINGS',
      [
        { x: pt.x - 9, y: pt.y - 9 },
        { x: pt.x + 9, y: pt.y + 9 },
      ],
      false
    );
    addPolyline(
      'CROSSINGS',
      [
        { x: pt.x - 9, y: pt.y + 9 },
        { x: pt.x + 9, y: pt.y - 9 },
      ],
      false
    );
    addText(
      'CROSSINGS',
      pt.x + 10,
      pt.y - 6,
      5.5,
      `${cx.crossingKind || 'CROSSING'} ${cx.boreLengthMeters}m ${cx.pvcSpec}`
    );
  }

  // 6. Confirmed Landmarks on LANDMARKS layer
  for (const lm of pkg.landmarks) {
    if (lm.source === 'suggested' && !lm.confirmed) continue;
    if (lm.lat === undefined || lm.lon === undefined) continue;
    const pt = project(lm.lat, lm.lon);
    addCircle('LANDMARKS', pt.x, pt.y, 2.5);
    addText('LANDMARKS', pt.x + 4, pt.y - 3, 4.5, lm.name);
  }

  // 7. Engineering Title Block Frame in Model Space below corridor bounds
  if (!Number.isFinite(minX)) {
    minX = 0;
    minY = 0;
    maxX = 1000;
    maxY = 500;
  }
  const spanX = Math.max(400, maxX - minX);
  const tbWidth = Math.max(260, Math.min(800, spanX * 0.45));
  const tbHeight = tbWidth * 0.24;
  const tbX = minX;
  const tbY = minY - tbHeight - 35;

  addPolyline(
    'TITLE_BLOCK',
    [
      { x: tbX, y: tbY },
      { x: tbX + tbWidth, y: tbY },
      { x: tbX + tbWidth, y: tbY + tbHeight },
      { x: tbX, y: tbY + tbHeight },
    ],
    true
  );

  const lineH = Math.max(5, tbHeight / 7.5);
  const totalTrench =
    drumPlan?.totalTrenchMeters ??
    pkg.routes.reduce((sum, r) => sum + r.lengthMeters, 0);
  const totalCable =
    drumPlan?.totalCableMeters ??
    pkg.routes.reduce((sum, r) => sum + (r.cableLengthMeters || r.lengthMeters), 0);

  addText('TITLE_BLOCK', tbX + 8, tbY + tbHeight - lineH * 1.4, lineH * 0.9, pkg.meta.projectTitle);
  addText(
    'TITLE_BLOCK',
    tbX + 8,
    tbY + tbHeight - lineH * 2.6,
    lineH * 0.7,
    `CLIENT: ${pkg.meta.clientName || 'CUSTOM'} | CONTRACTOR: ${pkg.meta.contractorName || 'N/A'} | STAGE: ${pkg.meta.stage}`
  );
  addText(
    'TITLE_BLOCK',
    tbX + 8,
    tbY + tbHeight - lineH * 3.8,
    lineH * 0.65,
    `CABLE: ${pkg.meta.cableSpec} | TRENCH: ${totalTrench}m | CABLE: ${totalCable}m | UTM ZONE ${primaryZone}`
  );
  addText(
    'TITLE_BLOCK',
    tbX + 8,
    tbY + tbHeight - lineH * 5.0,
    lineH * 0.6,
    `CHAMBERS: ${pkg.nodes.length} | JOINTS: ${pkg.nodes.filter((n) => n.isJointBox).length} | SITES: ${pkg.sites.length} | DATE: ${pkg.meta.dateLabel}`
  );

  // Assemble full ASCII DXF R12 (AC1009) document
  const layerRecords = CAD_LAYERS.flatMap((l) => [
    dxfPair(0, 'LAYER'),
    dxfPair(2, l.name),
    dxfPair(70, 0),
    dxfPair(62, l.color),
    dxfPair(6, 'CONTINUOUS'),
  ]);

  const lines: string[] = [
    dxfPair(0, 'SECTION'),
    dxfPair(2, 'HEADER'),
    dxfPair(9, '$ACADVER'),
    dxfPair(1, 'AC1009'),
    dxfPair(9, '$INSUNITS'),
    dxfPair(70, 6), // Meters
    dxfPair(9, '$EXTMIN'),
    dxfPair(10, Number(minX.toFixed(3))),
    dxfPair(20, Number(minY.toFixed(3))),
    dxfPair(30, 0),
    dxfPair(9, '$EXTMAX'),
    dxfPair(10, Number(maxX.toFixed(3))),
    dxfPair(20, Number(maxY.toFixed(3))),
    dxfPair(30, 0),
    dxfPair(0, 'ENDSEC'),

    dxfPair(0, 'SECTION'),
    dxfPair(2, 'TABLES'),
    dxfPair(0, 'TABLE'),
    dxfPair(2, 'LAYER'),
    dxfPair(70, CAD_LAYERS.length),
    ...layerRecords,
    dxfPair(0, 'ENDTAB'),
    dxfPair(0, 'ENDSEC'),

    dxfPair(0, 'SECTION'),
    dxfPair(2, 'ENTITIES'),
    ...entities,
    dxfPair(0, 'ENDSEC'),
    dxfPair(0, 'EOF'),
  ];

  return lines.join('\n') + '\n';
}
