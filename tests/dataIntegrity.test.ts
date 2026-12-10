/// <reference types="node" />
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildBaselineFromKmz,
  buildSheetIndex,
  exportPackageToKml,
  haversineMeters,
  parseKmlString,
  polylineLengthMeters,
  SAMPLE_ENUGU_HLD_KML,
} from '../src/lib/kmzParser';
import {
  parseKmlCoordinatesWithDiagnostics,
  validateCoordinateSystem,
  validateWgs84Coordinate,
} from '../src/lib/kmlXmlParser';
import {
  buildSheetSceneGraph,
  getPackageRoutePolylines,
  projectPointOntoRoute,
  validateEngineeringPackage,
  wgs84ToUtm,
} from '../src/lib/utmGeometry';

const DEFAULT_OPTIONS = {
  stage: 'AS-BUILT' as const,
  spacingMeters: 500,
  cableSpec: 'GYFTY 96F G.652D',
  region: 'IMO REGION',
  contractor: 'ICHIEM Nigeria Limited',
};

test('1. Disconnected routes are preserved independently and never concatenated into phantom length or nodes', () => {
  // Two genuinely separate LineStrings ~14 km apart in Imo State (Owerri vs Orlu corridor)
  const disconnectedKml = `<?xml version="1.0" encoding="UTF-8"?>
  <kml xmlns="http://www.opengis.net/kml/2.2">
    <Document>
      <name>DISCONNECTED_TWO_LEGS</name>
      <Folder>
        <name>Sites</name>
        <Placemark><name>IM1001</name><Point><coordinates>7.010000,5.500000,110</coordinates></Point></Placemark>
        <Placemark><name>IM1002</name><Point><coordinates>7.022000,5.500000,115</coordinates></Point></Placemark>
        <Placemark><name>IM2001</name><Point><coordinates>7.140000,5.560000,130</coordinates></Point></Placemark>
        <Placemark><name>IM2002</name><Point><coordinates>7.152000,5.560000,132</coordinates></Point></Placemark>
      </Folder>
      <Folder>
        <name>Route</name>
        <Placemark>
          <name>Corridor A (Owerri)</name>
          <LineString>
            <coordinates>
              7.010000,5.500000,110
              7.016000,5.500000,112
              7.022000,5.500000,115
            </coordinates>
          </LineString>
        </Placemark>
        <Placemark>
          <name>Corridor B (Mbaise)</name>
          <LineString>
            <coordinates>
              7.140000,5.560000,130
              7.146000,5.560000,131
              7.152000,5.560000,132
            </coordinates>
          </LineString>
        </Placemark>
      </Folder>
    </Document>
  </kml>`;

  const parsed = parseKmlString(disconnectedKml, 'disconnected.kml');
  assert.equal(parsed.polylines.length, 2, 'Expected 2 independent LineStrings');
  assert.equal(parsed.disconnectedRouteCount, 1, 'Expected 1 disconnected route gap');
  assert.equal(parsed.polylines[0].connectedToPrevious, true);
  assert.equal(parsed.polylines[1].connectedToPrevious, false);
  assert.ok(
    parsed.polylines[1].gapFromPreviousMeters > 12000,
    `Expected >12km gap, got ${parsed.polylines[1].gapFromPreviousMeters}m`
  );

  const leg1Len = parsed.polylines[0].lengthMeters;
  const leg2Len = parsed.polylines[1].lengthMeters;
  const concatenatedArtificialLen = polylineLengthMeters([
    ...parsed.polylines[0].points,
    ...parsed.polylines[1].points,
  ]);
  assert.equal(parsed.totalLengthMeters, leg1Len + leg2Len);
  assert.ok(
    concatenatedArtificialLen - parsed.totalLengthMeters > 12000,
    'Total length must exclude the >12km inter-route gap'
  );

  const pkg = buildBaselineFromKmz(parsed, DEFAULT_OPTIONS);
  assert.equal(pkg.routeGeometries?.length, 2);
  assert.equal(getPackageRoutePolylines(pkg).length, 2);
  assert.equal(pkg.kmzOriginalLengthMeters, leg1Len + leg2Len);
  assert.equal(pkg.routes.length, 2);
  assert.equal(pkg.routes[1].disconnectedFromPrevious, true);

  // Every sampled handhole must lie directly on its assigned RouteGeometry (zero phantom nodes in the 14km gap!)
  for (const node of pkg.nodes) {
    assert.ok(node.routeGeometryId, `Node ${node.id} must record routeGeometryId`);
    const rg = pkg.routeGeometries!.find((r) => r.id === node.routeGeometryId)!;
    const proj = projectPointOntoRoute(node.lat, node.lon, rg.points);
    assert.ok(
      proj.offsetMeters <= 20,
      `Node ${node.id} drifted ${proj.offsetMeters}m from its assigned route geometry`
    );
  }

  // Strip map sheet groups must NEVER mix disconnected route geometries on the same sheet
  const sheetToRoute = new Map<number, string>();
  for (const node of pkg.nodes) {
    const existing = sheetToRoute.get(node.sheetGroup);
    if (existing) {
      assert.equal(
        existing,
        node.routeGeometryId,
        `Sheet group ${node.sheetGroup} mixed two different route geometries`
      );
    } else {
      sheetToRoute.set(node.sheetGroup, node.routeGeometryId!);
    }
  }

  // Strip scene graphs build cleanly per independent sheet, and match lines do NOT bridge disconnected legs
  const index = buildSheetIndex(pkg);
  const stripSheets = index.filter((s) => s.kind === 'strip-map');
  assert.ok(stripSheets.length >= 2);
  for (const sheet of stripSheets) {
    const graph = buildSheetSceneGraph(pkg, sheet.stripGroupIndex!, sheet.matchIn, sheet.matchOut);
    assert.ok(graph.corridorPoints.length >= 2);
  }

  // Exporting back to KML preserves 2 separate LineStrings (no round-trip concatenation)
  const exportedKml = exportPackageToKml(pkg);
  const reparsed = parseKmlString(exportedKml, 'roundtrip.kml');
  assert.equal(reparsed.polylines.length, 2);
  assert.equal(reparsed.disconnectedRouteCount, 1);

  const report = validateEngineeringPackage(pkg);
  const lengthCheck = report.checks.find((c) => c.id === 'val-length');
  assert.equal(lengthCheck?.status, 'pass', lengthCheck?.message);
});

test('2. MultiGeometry splits into independent routes and multi-site branched topology preserves all sites (>6)', () => {
  // 8 sites across a backbone + T-junction spur encoded inside MultiGeometry
  const multiSiteKml = `<?xml version="1.0" encoding="UTF-8"?>
  <kml xmlns="http://www.opengis.net/kml/2.2">
    <Document>
      <name>MULTI_SITE_BRANCH_NETWORK</name>
      <Folder>
        <name>Sites</name>
        <Placemark><name>AN01</name><Point><coordinates>7.0000,6.1000,0</coordinates></Point></Placemark>
        <Placemark><name>AN02</name><Point><coordinates>7.0050,6.1000,0</coordinates></Point></Placemark>
        <Placemark><name>AN03</name><Point><coordinates>7.0100,6.1000,0</coordinates></Point></Placemark>
        <Placemark><name>AN04</name><Point><coordinates>7.0150,6.1000,0</coordinates></Point></Placemark>
        <Placemark><name>AN05</name><Point><coordinates>7.0200,6.1000,0</coordinates></Point></Placemark>
        <Placemark><name>AN06</name><Point><coordinates>7.0250,6.1000,0</coordinates></Point></Placemark>
        <Placemark><name>AN07</name><Point><coordinates>7.0100,6.1050,0</coordinates></Point></Placemark>
        <Placemark><name>AN08</name><Point><coordinates>7.0100,6.1100,0</coordinates></Point></Placemark>
      </Folder>
      <Folder>
        <name>Route</name>
        <Placemark>
          <name>Backbone + Spur</name>
          <MultiGeometry>
            <LineString>
              <coordinates>
                7.0000,6.1000,0
                7.0100,6.1000,0
                7.0250,6.1000,0
              </coordinates>
            </LineString>
            <LineString>
              <coordinates>
                7.0100,6.1000,0
                7.0100,6.1050,0
                7.0100,6.1100,0
              </coordinates>
            </LineString>
          </MultiGeometry>
        </Placemark>
      </Folder>
    </Document>
  </kml>`;

  const parsed = parseKmlString(multiSiteKml, 'multi-site.kml');
  assert.equal(parsed.polylines.length, 2, 'MultiGeometry must preserve 2 independent LineStrings');
  assert.equal(
    parsed.disconnectedRouteCount,
    0,
    'Spur starting at T-junction on Backbone must be recognized as connected'
  );
  assert.equal(parsed.polylines[1].connectedToPrevious, true);

  const pkg = buildBaselineFromKmz(parsed, DEFAULT_OPTIONS);
  assert.equal(pkg.sites.length, 8, 'All 8 sites must be preserved without 6-site truncation');
  const backboneSites = pkg.sites.filter((s) => s.routeGeometryId === 'route-geo-1');
  const spurSites = pkg.sites.filter((s) => s.routeGeometryId === 'route-geo-2');
  assert.ok(backboneSites.length >= 5);
  assert.ok(spurSites.length >= 2);
  assert.ok(pkg.routes.length >= 6, 'Expected multi-site legs across backbone and spur');
});

test('3. Nested KMZ folder hierarchy, ExtendedData, descriptions, and original 3D coordinates are preserved', () => {
  const nestedKml = `<?xml version="1.0" encoding="UTF-8"?>
  <kml xmlns="http://www.opengis.net/kml/2.2">
    <Document>
      <name>HIERARCHY_TEST</name>
      <Folder>
        <name>Imo Phase 2</name>
        <Folder>
          <name>Surveyed</name>
          <Folder>
            <name>Sites</name>
            <Placemark>
              <name>Hub Alpha &amp; ODF</name>
              <description><![CDATA[Primary ODF hub surveyed Q1]]></description>
              <ExtendedData>
                <Data name="siteClass"><value>Hub-ODF</value></Data>
              </ExtendedData>
              <Point><coordinates>7.010000,5.510000,142.5</coordinates></Point>
            </Placemark>
            <Placemark>
              <name>Tower Beta</name>
              <description>B-End tower</description>
              <Point><coordinates>7.020000,5.510000,148.2</coordinates></Point>
            </Placemark>
          </Folder>
          <Folder>
            <name>Manholes</name>
            <Placemark>
              <name>MH-SURV-01</name>
              <description>Surveyed chamber near junction</description>
              <ExtendedData>
                <Data name="chamberSpec"><value>900x900 Precast</value></Data>
              </ExtendedData>
              <Point><coordinates>7.011000,5.510000,143.0</coordinates></Point>
            </Placemark>
            <Placemark>
              <name>MH-SURV-02</name>
              <description>Field-verified chamber</description>
              <ExtendedData>
                <Data name="verification"><value>field-verified</value></Data>
              </ExtendedData>
              <Point><coordinates>7.019000,5.510000,147.8</coordinates></Point>
            </Placemark>
          </Folder>
        </Folder>
        <Folder>
          <name>Route</name>
          <Placemark>
            <name>Main Trench</name>
            <description>Proposed duct path</description>
            <LineString>
              <coordinates>
                7.010000,5.510000,142.5
                7.015000,5.510000,145.0
                7.020000,5.510000,148.2
              </coordinates>
            </LineString>
          </Placemark>
        </Folder>
      </Folder>
    </Document>
  </kml>`;

  const parsed = parseKmlString(nestedKml, 'hierarchy.kml');
  assert.equal(parsed.folderSummary.sites, 2);
  assert.equal(parsed.folderSummary.manholes, 2);

  const hubPm = parsed.placemarks.find((p) => p.name === 'Hub Alpha & ODF');
  assert.ok(hubPm);
  assert.deepEqual(hubPm.folderPath, ['Imo Phase 2', 'Surveyed', 'Sites']);
  assert.equal(hubPm.alt, 142.5);
  assert.equal(hubPm.extendedData?.siteClass, 'Hub-ODF');
  assert.equal(hubPm.description, 'Primary ODF hub surveyed Q1');

  const pkg = buildBaselineFromKmz(parsed, DEFAULT_OPTIONS);
  assert.equal(pkg.sites[0].originalName, 'Hub Alpha & ODF');
  assert.deepEqual(pkg.sites[0].folderPath, ['Imo Phase 2', 'Surveyed', 'Sites']);
  assert.equal(pkg.sites[0].originalCoordinates?.alt, 142.5);
  assert.equal(pkg.sites[0].extendedData?.siteClass, 'Hub-ODF');

  assert.equal(pkg.nodes.length, 2);
  assert.equal(pkg.nodes[0].originalName, 'MH-SURV-01');
  assert.equal(pkg.nodes[0].assetStatus, 'surveyed');
  assert.equal(pkg.nodes[0].verified, false, 'Surveyed manhole without verified tag must remain verified=false');
  assert.equal(pkg.nodes[0].isAutoGenerated, false);
  assert.equal(pkg.nodes[0].extendedData?.chamberSpec, '900x900 Precast');

  assert.equal(pkg.nodes[1].originalName, 'MH-SURV-02');
  assert.equal(pkg.nodes[1].assetStatus, 'verified');
  assert.equal(pkg.nodes[1].verified, true, 'Explicitly field-verified KMZ manhole may be marked verified=true');
  assert.equal(pkg.nodes[1].isAutoGenerated, false);
});

test('4. Malformed coordinates and invalid XML are detected cleanly with diagnostics', () => {
  // Invalid XML throws explicitly
  assert.throws(
    () => parseKmlString('<kml><Document><Placemark></kml>', 'broken.kml'),
    /mismatched XML tags/i
  );
  assert.throws(
    () => parseKmlString('<html><body>not kml</body></html>', 'not-kml.kml'),
    /Invalid KML root element/i
  );

  // Coordinate parser reports malformed tokens, out-of-range lat/lon, polar UTM bounds, null-island, and duplicates
  const coordResult = parseKmlCoordinatesWithDiagnostics(
    'not,valid 7.01,5.50,10 7.01,5.50,10 0,0,0 190.5,5.50,0 7.02,86.5,0 7.02,5.51,badAlt',
    { featureName: 'Diagnostic Route' }
  );
  assert.equal(coordResult.points.length, 2, 'Only the 2 valid unique coordinates should survive');
  const codes = new Set(coordResult.diagnostics.map((d) => d.code));
  assert.ok(codes.has('NON_FINITE_COORDINATE'));
  assert.ok(codes.has('DUPLICATE_CONSECUTIVE_VERTEX'));
  assert.ok(codes.has('NULL_ISLAND_COORDINATE'));
  assert.ok(codes.has('OUT_OF_WGS84_BOUNDS'));
  assert.ok(codes.has('OUT_OF_UTM_DOMAIN'));
  assert.ok(codes.has('MALFORMED_ALTITUDE'));

  // Degenerate single-point LineString is flagged in KML diagnostics while valid route still parses
  const mixedKml = `<?xml version="1.0" encoding="UTF-8"?>
  <kml xmlns="http://www.opengis.net/kml/2.2">
    <Document>
      <name>MIXED_VALIDITY</name>
      <Folder>
        <name>Route</name>
        <Placemark>
          <name>Broken Single-Point Line</name>
          <LineString><coordinates>7.01,5.50,0</coordinates></LineString>
        </Placemark>
        <Placemark>
          <name>Valid Line</name>
          <LineString><coordinates>7.01,5.50,0 7.02,5.50,0</coordinates></LineString>
        </Placemark>
      </Folder>
    </Document>
  </kml>`;
  const parsed = parseKmlString(mixedKml, 'mixed.kml');
  assert.equal(parsed.polylines.length, 1);
  assert.ok(parsed.parseDiagnostics.some((d) => d.code === 'DEGENERATE_LINESTRING'));
});

test('5. Coordinate system validation runs before UTM metric calculations and flags cross-zone spans', () => {
  assert.throws(() => wgs84ToUtm(Number.NaN, 7.0), /NON_FINITE_COORDINATE/);
  assert.throws(() => wgs84ToUtm(0, 0), /NULL_ISLAND_COORDINATE/);
  assert.throws(() => wgs84ToUtm(85.2, 7.0), /OUT_OF_UTM_DOMAIN/);
  assert.throws(() => wgs84ToUtm(6.4, 181.5), /OUT_OF_WGS84_BOUNDS/);
  assert.throws(() => wgs84ToUtm(6.4, 7.0, 61), /Invalid forced UTM zone/);

  assert.equal(validateWgs84Coordinate(5.55, 6.95), null);

  // Adjacent UTM zone crossing in Nigeria (6°E separates UTM 31N and 32N) -> valid with warning
  const adjacentCrossZone = validateCoordinateSystem([
    { lat: 6.2, lon: 5.95, featureName: 'West Side' },
    { lat: 6.2, lon: 6.08, featureName: 'East Side' },
  ]);
  assert.equal(adjacentCrossZone.valid, true);
  assert.equal(adjacentCrossZone.spansMultipleZones, true);
  assert.deepEqual(adjacentCrossZone.utmZones, [31, 32]);
  assert.ok(adjacentCrossZone.issues.some((i) => i.code === 'MULTI_UTM_ZONE_SPAN'));

  // Non-adjacent UTM zones (e.g. Zone 31N and Zone 35N) -> invalid for single metric projection
  const nonAdjacentZones = validateCoordinateSystem([
    { lat: 6.2, lon: 3.4, featureName: 'Lagos' },
    { lat: 6.2, lon: 28.0, featureName: 'Far East' },
  ]);
  assert.equal(nonAdjacentZones.valid, false);
  assert.ok(nonAdjacentZones.issues.some((i) => i.code === 'NON_ADJACENT_UTM_ZONES'));

  // buildBaselineFromKmz refuses to run metric calculations when coordinateSystem is invalid
  const invalidZoneKml = `<?xml version="1.0" encoding="UTF-8"?>
  <kml xmlns="http://www.opengis.net/kml/2.2">
    <Document>
      <name>INVALID_ZONE_SPAN</name>
      <Folder>
        <name>Route</name>
        <Placemark>
          <name>Leg Lagos</name>
          <LineString><coordinates>3.35,6.50,0 3.37,6.50,0</coordinates></LineString>
        </Placemark>
        <Placemark>
          <name>Leg Far East</name>
          <LineString><coordinates>28.35,6.50,0 28.37,6.50,0</coordinates></LineString>
        </Placemark>
      </Folder>
    </Document>
  </kml>`;
  const parsedBadZone = parseKmlString(invalidZoneKml, 'bad-zone.kml');
  assert.equal(parsedBadZone.coordinateSystem.valid, false);
  assert.throws(
    () => buildBaselineFromKmz(parsedBadZone, DEFAULT_OPTIONS),
    /Coordinate system validation failed/i
  );
});

test('6. Auto-generated handholes are NEVER marked physically verified (even in AS-BUILT stage) and validation catches tampering', () => {
  const parsed = parseKmlString(SAMPLE_ENUGU_HLD_KML, 'Enugu_Cluster_4_HLD.kml');
  const pkg = buildBaselineFromKmz(parsed, {
    ...DEFAULT_OPTIONS,
    stage: 'AS-BUILT', // Even in AS-BUILT, auto-sampled nodes MUST NEVER be verified!
  });

  assert.ok(pkg.nodes.length >= 6);
  for (const node of pkg.nodes) {
    assert.equal(node.isAutoGenerated, true, `${node.id} should be marked isAutoGenerated=true`);
    assert.equal(node.assetStatus, 'proposed', `${node.id} should have assetStatus='proposed'`);
    assert.equal(
      node.verified,
      false,
      `${node.id} MUST NOT be marked verified=true when auto-generated`
    );
  }

  // Validation passes with warning (unverified proposed assets in AS-BUILT), zero hard failures
  const cleanReport = validateEngineeringPackage(pkg);
  assert.equal(cleanReport.passed, true, JSON.stringify(cleanReport.checks));
  const verCheck = cleanReport.checks.find((c) => c.id === 'val-verification-integrity');
  assert.equal(verCheck?.status, 'warn');

  // Tampering a proposed/auto-generated node to verified: true MUST fail validation loudly
  const tampered = {
    ...pkg,
    nodes: pkg.nodes.map((n, idx) => (idx === 0 ? { ...n, verified: true } : n)),
  };
  const tamperedReport = validateEngineeringPackage(tampered);
  assert.equal(tamperedReport.passed, false);
  const tamperedCheck = tamperedReport.checks.find((c) => c.id === 'val-verification-integrity');
  assert.equal(tamperedCheck?.status, 'fail');
});

test('7. Deterministic chainage calculations stay accurate and validate within 2% tolerance', () => {
  const parsed = parseKmlString(SAMPLE_ENUGU_HLD_KML, 'Enugu_Cluster_4_HLD.kml');
  const pkg = buildBaselineFromKmz(parsed, {
    ...DEFAULT_OPTIONS,
    stage: 'LLD',
    spacingMeters: 500,
  });

  // Chainage strictly increases and matches exact route length within 2%
  let prevCum = -1;
  for (const n of pkg.nodes) {
    assert.ok(n.cumulativeMeters > prevCum, `Chainage must strictly increase at ${n.id}`);
    assert.ok(n.intervalMeters > 0, `Interval must be positive at ${n.id}`);
    prevCum = n.cumulativeMeters;
  }

  const expectedLength = polylineLengthMeters(parsed.polylines[0].points);
  const finalCum = pkg.nodes[pkg.nodes.length - 1].cumulativeMeters;
  const driftPct = (Math.abs(finalCum - expectedLength) / expectedLength) * 100;
  assert.ok(driftPct <= 2, `Expected <=2% chainage drift, got ${driftPct.toFixed(2)}%`);

  // Verify Haversine sanity check (~1111m per 0.01° latitude)
  const degLatMeters = haversineMeters(6.0, 7.0, 6.01, 7.0);
  assert.ok(degLatMeters > 1105 && degLatMeters < 1120, `Unexpected 0.01° lat distance: ${degLatMeters}m`);

  // Deliberately drifting chainage by +15% must fail validation gate
  const driftedPkg = {
    ...pkg,
    nodes: pkg.nodes.map((n, idx) =>
      idx === pkg.nodes.length - 1 ? { ...n, cumulativeMeters: Math.round(n.cumulativeMeters * 1.15) } : n
    ),
  };
  const driftedReport = validateEngineeringPackage(driftedPkg);
  assert.equal(driftedReport.passed, false);
  assert.equal(driftedReport.checks.find((c) => c.id === 'val-length')?.status, 'fail');
});

test('8. Existing Ogbaku and 9-project reference corpus remain backwards compatible with CRS and verification checks', async () => {
  const { OGBAKU_REFERENCE_PACKAGE } = await import('../src/data/ogbakuProject');
  const { REFERENCE_BLUEPRINTS } = await import('../src/data/referenceCorpus');

  const ogbakuReport = validateEngineeringPackage(OGBAKU_REFERENCE_PACKAGE);
  const ogbakuCrs = ogbakuReport.checks.find((c) => c.id === 'val-crs');
  const ogbakuVer = ogbakuReport.checks.find((c) => c.id === 'val-verification-integrity');
  assert.equal(ogbakuCrs?.status, 'pass', ogbakuCrs?.message);
  assert.equal(ogbakuVer?.status, 'pass', ogbakuVer?.message);

  const loadables = REFERENCE_BLUEPRINTS.filter((bp) => Boolean(bp.loadablePackage));
  assert.ok(loadables.length >= 4);
  for (const bp of loadables) {
    const report = validateEngineeringPackage(bp.loadablePackage!);
    const crs = report.checks.find((c) => c.id === 'val-crs');
    const ver = report.checks.find((c) => c.id === 'val-verification-integrity');
    assert.ok(
      crs?.status === 'pass' || crs?.status === 'warn',
      `${bp.name} failed CRS check: ${crs?.message}`
    );
    assert.equal(ver?.status, 'pass', `${bp.name} failed verification integrity: ${ver?.message}`);
  }
});
