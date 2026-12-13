/// <reference types="node" />
import assert from 'node:assert/strict';
import test from 'node:test';
import { buildBaselineFromKmz, parseKmlString } from '../src/lib/kmzParser';
import { splitPolylineAcrossUtmZones } from '../src/lib/kmlXmlParser';
import {
  applyCableDrumPlanToPackage,
  buildNetworkTopologyAndLossBudget,
  calculateCableAndDrumPlan,
  createConfigFromPreset,
  exportBoqToCsv,
  generateBoqReport,
} from '../src/lib/ospEngineering';
import { exportPackageToDxf } from '../src/lib/dxfExporter';
import {
  applySurveyDiffToPackage,
  compareDesignToSurveyKmz,
  promoteNodeVerificationStatus,
} from '../src/lib/asBuiltDiff';

function makeLongCorridorKml(pointsCount = 14): string {
  // ~6.2 km straight east-west corridor in Nigeria (approx 500m per 0.0045 deg lon near lat 6.45)
  const coords = Array.from({ length: pointsCount }, (_, idx) => {
    const lon = 3.35 + idx * 0.00435;
    return `${lon.toFixed(6)},6.450000,0`;
  }).join(' ');

  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>Victoria Island Metro Backbone</name>
    <Folder>
      <name>Sites</name>
      <Placemark><name>VI-POP-A</name><Point><coordinates>3.350000,6.450000,0</coordinates></Point></Placemark>
      <Placemark><name>LEKKI-POP-B</name><Point><coordinates>${(3.35 + (pointsCount - 1) * 0.00435).toFixed(6)},6.450000,0</coordinates></Point></Placemark>
    </Folder>
    <Folder>
      <name>Route</name>
      <Placemark>
        <name>Lekki-Epe Backbone</name>
        <LineString><coordinates>${coords}</coordinates></LineString>
      </Placemark>
    </Folder>
    <Folder>
      <name>Roads</name>
      <Placemark>
        <name>Lekki-Epe Expressway</name>
        <LineString><coordinates>${coords}</coordinates></LineString>
      </Placemark>
    </Folder>
    <Folder>
      <name>Crossings</name>
      <Placemark>
        <name>Admiralty Way Thrustbore</name>
        <description>18m thrust-bore sleeve: Ø110mm PVC 20m</description>
        <Point><coordinates>3.371750,6.450000,0</coordinates></Point>
      </Placemark>
    </Folder>
  </Document>
</kml>`;
}

test('1. Custom project profiles contain zero hardcoded MTN/Bayobab/ICHIEM settings and honor 480m/450m/950m spacing presets', () => {
  const kmz = parseKmlString(makeLongCorridorKml(14), 'vi_backbone.kml');
  const cfg480 = createConfigFromPreset('480_FOR_500', { drumLengthMeters: 3000 });
  assert.equal(cfg480.effectiveTrenchSpacingMeters, 480);
  assert.equal(cfg480.nominalSpanMeters, 500);
  assert.equal(cfg480.chamberSlackMeters, 20);

  const cfg450 = createConfigFromPreset('450_FOR_500');
  assert.equal(cfg450.effectiveTrenchSpacingMeters, 450);
  assert.equal(cfg450.nominalSpanMeters, 500);
  assert.equal(cfg450.chamberSlackMeters, 50);

  const cfg950 = createConfigFromPreset('950_FOR_1000');
  assert.equal(cfg950.effectiveTrenchSpacingMeters, 950);
  assert.equal(cfg950.nominalSpanMeters, 1000);
  assert.equal(cfg950.chamberSlackMeters, 50);

  const pkg = buildBaselineFromKmz(kmz, {
    stage: 'LLD',
    spacingMeters: 480,
    cableSpec: 'GYFTY 96F G.652D',
    region: 'Lagos Metro',
    contractor: 'Apex Fiber Works',
    projectTitle: 'VI-LEKKI METRO RING',
    clientName: 'MetroTel Fiber Ltd',
    partnerName: 'Apex Fiber Works',
    titleBlockStyle: 'CUSTOM',
    nodePrefix: 'CH-',
    cableConfig: cfg480,
  });

  assert.equal(pkg.meta.titleBlockStyle, 'CUSTOM');
  assert.equal(pkg.meta.clientName, 'MetroTel Fiber Ltd');
  assert.equal(pkg.meta.contractorName, 'Apex Fiber Works');
  assert.ok(pkg.nodes[0].id.startsWith('CH-'), 'Expected custom chamber prefix CH-');

  const metaJson = JSON.stringify(pkg.meta);
  assert.ok(!/MTN|BAYOBAB|ICHIEM/i.test(metaJson), 'Custom project must never inject fixed MTN/Bayobab/ICHIEM strings');
});

test('2. Deterministic Cable, Slack & Drum Joint Calculator predicts joint boxes before drum cutoff and preserves unverified status', () => {
  const kmz = parseKmlString(makeLongCorridorKml(14), 'vi_backbone.kml');
  const pkg = buildBaselineFromKmz(kmz, {
    stage: 'AS-BUILT',
    spacingMeters: 480,
    cableSpec: 'GYFTY 96F G.652D',
    region: 'Lagos',
    contractor: 'Apex Fiber Works',
    titleBlockStyle: 'CUSTOM',
    nodePrefix: 'HH',
    cableConfig: createConfigFromPreset('480_FOR_500', { drumLengthMeters: 2000 }),
  });

  const plan = calculateCableAndDrumPlan(pkg, {
    ...createConfigFromPreset('480_FOR_500'),
    drumLengthMeters: 2000,
    jointSpliceSlackMeters: 30,
    odfSiteSlackMeters: 30,
    drumSafetyReserveMeters: 50,
  });

  assert.ok(plan.totalCableMeters > plan.totalTrenchMeters, 'Total cable must exceed trench length');
  assert.ok(plan.drumsRequired >= 3, `Expected >=3 drums of 2000m for ~6.2km route, got ${plan.drumsRequired}`);
  assert.equal(plan.predictedJointCount, plan.drumsRequired - 1, 'Each drum boundary on a continuous leg requires a Joint Box');

  for (const drum of plan.drums) {
    assert.ok(
      drum.cableUsedMeters <= drum.drumCapacityMeters,
      `Drum ${drum.drumNumber} exceeded capacity (${drum.cableUsedMeters}m > ${drum.drumCapacityMeters}m)`
    );
  }

  const applied = applyCableDrumPlanToPackage(pkg, plan.config);
  const jointNodes = applied.pkg.nodes.filter((n) => n.isJointBox);
  assert.equal(jointNodes.length, plan.predictedJointCount);
  assert.equal(jointNodes[0].jointCode, 'JO1');
  assert.ok(
    applied.pkg.nodes.every((n) => n.verified === false),
    'Auto-sampled nodes must remain verified: false even after drum calculation in AS-BUILT stage'
  );
  assert.ok(
    applied.pkg.routes.every((r) => (r.cableLengthMeters || 0) >= r.lengthMeters),
    'Applied route cableLengthMeters must be >= trench lengthMeters'
  );
});

test('3. Topology, TIA-598 Splice Schedule, Optical Loss Budget (1310/1550nm) & BoQ CSV export', () => {
  const kmz = parseKmlString(makeLongCorridorKml(12), 'metro.kml');
  const pkg = buildBaselineFromKmz(kmz, {
    stage: 'LLD',
    spacingMeters: 480,
    cableSpec: 'GYFTY 144F G.652D',
    region: 'Abuja',
    contractor: 'ClearPath OSP',
    titleBlockStyle: 'CUSTOM',
  });

  const plan = calculateCableAndDrumPlan(pkg);
  const topo = buildNetworkTopologyAndLossBudget(pkg, plan);
  assert.equal(topo.fiberCount, 144);
  assert.equal(topo.tubeCount, 12);
  assert.ok(topo.spliceSchedule.length >= 2, 'Expected ODF site terminations in splice schedule');
  assert.equal(topo.linkBudgets.length, pkg.routes.length);

  const budget = topo.linkBudgets[0];
  assert.ok(budget.loss1310Db > budget.loss1550Db, '1310nm attenuation must exceed 1550nm attenuation');
  assert.equal(budget.status, 'PASS');

  const boq = generateBoqReport(pkg, plan);
  const cableItem = boq.items.find((i) => i.itemCode === 'OSP-CAB-01');
  assert.equal(cableItem?.quantity, plan.totalCableMeters);
  const csv = exportBoqToCsv(boq);
  assert.ok(csv.startsWith('Item Code,Category,Description,Specification,Unit,Quantity,Notes'));
  assert.ok(csv.includes('OSP-CAB-01'));
});

test('4. Native AutoCAD DXF export emits valid metric UTM entities with separate polylines for disconnected routes', () => {
  const multiLegKml = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>Split Legs</name>
    <Folder>
      <name>Route</name>
      <Placemark>
        <name>North Leg</name>
        <LineString><coordinates>7.000,5.500,0 7.010,5.500,0</coordinates></LineString>
      </Placemark>
      <Placemark>
        <name>South Leg</name>
        <LineString><coordinates>7.050,5.500,0 7.060,5.500,0</coordinates></LineString>
      </Placemark>
    </Folder>
  </Document>
</kml>`;

  const kmz = parseKmlString(multiLegKml, 'split.kml');
  const pkg = buildBaselineFromKmz(kmz, {
    stage: 'LLD',
    spacingMeters: 480,
    cableSpec: 'GYFTY 48F G.652D',
    region: 'Owerri',
    contractor: 'FieldTech',
    titleBlockStyle: 'CUSTOM',
  });

  const dxf = exportPackageToDxf(pkg, calculateCableAndDrumPlan(pkg));
  assert.ok(dxf.includes('SECTION\n2\nHEADER'));
  assert.ok(dxf.includes('SECTION\n2\nTABLES'));
  assert.ok(dxf.includes('SECTION\n2\nENTITIES'));
  assert.ok(dxf.trim().endsWith('EOF'));
  assert.ok(dxf.includes('ROUTE_FIBER'));
  assert.ok(dxf.includes('CHAMBERS'));
  assert.ok(dxf.includes('SITES'));
  assert.ok(dxf.includes('TITLE_BLOCK'));

  // Disconnected legs must produce two separate ROUTE_FIBER POLYLINE entities
  const routePolylineCount = (dxf.match(/0\nPOLYLINE\n8\nROUTE_FIBER/g) || []).length;
  assert.equal(routePolylineCount, 2, 'Expected 2 independent ROUTE_FIBER polylines in DXF');
});

test('5. 6-degree UTM meridian splitting cleanly divides Nigeria 6E corridor across Zone 31N and Zone 32N', () => {
  const crossMeridianPts: Array<[number, number]> = [
    [6.25, 5.95], // Zone 31N
    [6.25, 6.05], // Zone 32N
  ];
  const segments = splitPolylineAcrossUtmZones(crossMeridianPts);
  assert.equal(segments.length, 2);
  assert.equal(segments[0].utmZone, 31);
  assert.equal(segments[1].utmZone, 32);
  // Boundary vertices lie right on either side of 6.0°E at lat 6.25
  const seg1End = segments[0].points[segments[0].points.length - 1];
  const seg2Start = segments[1].points[0];
  assert.ok(Math.abs(seg1End[0] - 6.25) < 1e-6);
  assert.ok(seg1End[1] < 6.0 && seg1End[1] > 5.9999);
  assert.ok(seg2Start[1] > 6.0 && seg2Start[1] < 6.0001);
});

test('6. Field Survey -> As-Built Diff detects shifts and audited chamber verification preserves lifecycle trail', () => {
  const designKmz = parseKmlString(makeLongCorridorKml(6), 'lld.kml');
  const designPkg = buildBaselineFromKmz(designKmz, {
    stage: 'LLD',
    spacingMeters: 480,
    cableSpec: 'GYFTY 96F G.652D',
    region: 'Lagos',
    contractor: 'Apex Fiber Works',
    titleBlockStyle: 'CUSTOM',
  });

  const n1 = designPkg.nodes[0];
  const n2 = designPkg.nodes[1];

  // Build survey KML: n1 matched closely (~1m), n2 shifted ~22m north, plus 1 extra survey chamber
  const surveyKml = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>Field Survey</name>
    <Folder>
      <name>Manholes</name>
      <Placemark><name>${n1.id}</name><Point><coordinates>${n1.lon},${(n1.lat + 0.000008).toFixed(6)},0</coordinates></Point></Placemark>
      <Placemark><name>${n2.id}</name><Point><coordinates>${n2.lon},${(n2.lat + 0.00020).toFixed(6)},0</coordinates></Point></Placemark>
      <Placemark><name>HH-EXTRA-99</name><Point><coordinates>3.360000,6.452500,0</coordinates></Point></Placemark>
    </Folder>
    <Folder>
      <name>Route</name>
      <Placemark><name>Surveyed Track</name><LineString><coordinates>${designPkg.polyline.map(([lat, lon]) => `${lon},${lat},0`).join(' ')}</coordinates></LineString></Placemark>
    </Folder>
  </Document>
</kml>`;

  const surveyKmz = parseKmlString(surveyKml, 'survey.kml');
  const diff = compareDesignToSurveyKmz(designPkg, surveyKmz, { shiftToleranceMeters: 5 });

  assert.equal(diff.matchedCount, 1);
  assert.equal(diff.shiftedCount, 1);
  assert.equal(diff.addedCount, 1);
  assert.ok(diff.maxShiftMeters >= 15, `Expected shifted chamber >15m, got ${diff.maxShiftMeters}m`);

  const surveyedPkg = applySurveyDiffToPackage(designPkg, diff);
  const updatedN2 = surveyedPkg.nodes.find((n) => n.id === n2.id)!;
  assert.equal(updatedN2.assetStatus, 'surveyed');
  assert.equal(updatedN2.verified, false, 'Applying survey GPS must never auto-verify');
  assert.equal(updatedN2.originalCoordinates?.lat, n2.lat, 'Original LLD coordinate must be preserved');

  // Explicit engineer promotion: surveyed -> verified
  const verifiedPkg = promoteNodeVerificationStatus(
    surveyedPkg,
    n2.id,
    'verified',
    'Verified on site with RTK GPS photo'
  );
  const verifiedN2 = verifiedPkg.nodes.find((n) => n.id === n2.id)!;
  assert.equal(verifiedN2.verified, true);
  assert.equal(verifiedN2.assetStatus, 'verified');
  assert.ok((verifiedN2.verificationHistory?.length || 0) >= 2);
});

test('7. Flexible calculator supports arbitrary drum length, manual joint placement, custom per-chamber slack, and rich 8-section BoQ', () => {
  const kmz = parseKmlString(makeLongCorridorKml(10), 'custom_flex.kml');
  const pkg = buildBaselineFromKmz(kmz, {
    stage: 'LLD',
    spacingMeters: 480,
    cableSpec: 'GYFTY 96F G.652D',
    region: 'Enugu',
    contractor: 'FlexNet Engineering',
    titleBlockStyle: 'CUSTOM',
  });

  const targetJointNode = pkg.nodes[3].id;
  const customSlackNode = pkg.nodes[1].id;
  const plan = calculateCableAndDrumPlan(pkg, {
    presetId: 'CUSTOM',
    effectiveTrenchSpacingMeters: 375,
    nominalSpanMeters: 400,
    drumLengthMeters: 2500, // Custom non-fixed drum length
    chamberSlackMeters: 15,
    slackEveryNChambers: 1,
    jointSpliceSlackMeters: 40,
    odfSiteSlackMeters: 25,
    trenchSagPercent: 2.5,
    drumSafetyReserveMeters: 35,
    jointPlacementMode: 'manual',
    manualJointNodeIds: [targetJointNode],
    customNodeSlacks: { [customSlackNode]: 65 },
  });

  assert.equal(plan.config.drumLengthMeters, 2500);
  assert.equal(plan.predictedJointCount, 1);
  const jointAlloc = plan.nodeAllocations.find((a) => a.nodeId === targetJointNode)!;
  assert.equal(jointAlloc.isJointBox, true);
  const customSlackAlloc = plan.nodeAllocations.find((a) => a.nodeId === customSlackNode)!;
  assert.equal(customSlackAlloc.slackMeters, 65);

  const enrichedPkg = {
    ...pkg,
    boqCurrency: 'USD',
    boqOverrides: {
      'OSP-CAB-01': { quantity: plan.totalCableMeters + 100, unitRate: 2.5 },
    },
    customBoqItems: [
      {
        itemCode: 'OSP-CUS-01',
        category: 'CUSTOM' as const,
        description: 'Rock Trenching & Pneumatic Breaking',
        specification: 'Hard laterite rock corridor',
        unit: 'm',
        quantity: 250,
        unitRate: 18,
        notes: 'Field observation from globe',
        isCustom: true,
      },
    ],
  };

  const boq = generateBoqReport(enrichedPkg, plan);
  assert.ok(boq.items.length >= 20, `Expected rich telecom BoQ (>=20 items), got ${boq.items.length}`);
  assert.ok(boq.categorySummary.length >= 8, `Expected >=8 BoQ sections, got ${boq.categorySummary.length}`);
  assert.equal(boq.currency, 'USD');
  const cabItem = boq.items.find((i) => i.itemCode === 'OSP-CAB-01')!;
  assert.equal(cabItem.quantity, plan.totalCableMeters + 100);
  assert.equal(cabItem.isModified, true);
  const customItem = boq.items.find((i) => i.itemCode === 'OSP-CUS-01')!;
  assert.equal(customItem.totalCost, 4500);
  assert.ok(boq.estimatedTotalCost > 4500);
});

