import assert from "node:assert/strict";
import test from "node:test";
import { buildBaselineFromKmz, parseKmlString } from "../src/lib/kmzParser";
import { splitPolylineAcrossUtmZones } from "../src/lib/kmlXmlParser";
import {
  calculateCableAndDrumPlan,
  buildNetworkTopologyAndLossBudget,
  generateBoqReport,
  parseFiberCount,
} from "../src/lib/ospEngineering";
import { validateEngineeringRuleProfile } from "../src/lib/engineeringRuleProfiles";

function multiLegKml(): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>Two independent fibre alignments</name>
    <Folder><name>Sites</name>
      <Placemark><name>POP-A</name><Point><coordinates>7.000,5.500,0</coordinates></Point></Placemark>
      <Placemark><name>POP-B</name><Point><coordinates>7.010,5.500,0</coordinates></Point></Placemark>
      <Placemark><name>POP-C</name><Point><coordinates>7.050,5.500,0</coordinates></Point></Placemark>
      <Placemark><name>POP-D</name><Point><coordinates>7.060,5.500,0</coordinates></Point></Placemark>
    </Folder>
    <Folder><name>Route</name>
      <Placemark><name>North Leg</name><LineString><coordinates>7.000,5.500,0 7.010,5.500,0</coordinates></LineString></Placemark>
      <Placemark><name>South Leg</name><LineString><coordinates>7.050,5.500,0 7.060,5.500,0</coordinates></LineString></Placemark>
    </Folder>
  </Document>
</kml>`;
}

test("KMZ intake preserves independent routes and does not invent construction or cable quantities", () => {
  const parsed = parseKmlString(multiLegKml(), "independent-routes.kml");
  const pkg = buildBaselineFromKmz(parsed, {
    stage: "LLD",
    cableSpec: "",
    region: "Test region",
    contractor: "Test contractor",
    projectTitle: "Two independent links",
  });

  assert.equal(pkg.routeGeometries?.length, 2);
  assert.equal(pkg.nodes.length, 0, "No chambers should be created from a route line alone.");
  assert.ok(pkg.routeGeometries?.every((geometry) => geometry.points.length === 2));
  assert.ok(pkg.routes.every((route) => route.cableLengthMeters === undefined));
  assert.equal(pkg.meta.trenchDepthMm, 0);
  assert.equal(pkg.meta.trenchWidthMm, 0);
  assert.equal(pkg.meta.hdpeSpec, "");
  assert.ok(pkg.engineeringRuleProfile);
  assert.equal(validateEngineeringRuleProfile(pkg.engineeringRuleProfile).valid, false);
  assert.ok(pkg.qaIssues.some((issue) => issue.id === "qa-missing-engineering-rule-profile"));
});

test("Cable, optical and BoQ calculations fail closed without an approved rule profile", () => {
  const parsed = parseKmlString(multiLegKml(), "independent-routes.kml");
  const pkg = buildBaselineFromKmz(parsed, {
    stage: "LLD",
    cableSpec: "",
    region: "Test region",
    contractor: "Test contractor",
    projectTitle: "Two independent links",
  });

  assert.throws(() => calculateCableAndDrumPlan(pkg), /calculations are blocked/i);
  assert.throws(() => buildNetworkTopologyAndLossBudget(pkg), /calculations are blocked/i);
  assert.throws(() => generateBoqReport(pkg), /calculations are blocked/i);
});

test("Unknown fibre count is not silently replaced by a default", () => {
  assert.equal(parseFiberCount("single mode optical cable"), null);
  assert.equal(parseFiberCount("GYFTY 96F G.652D"), 96);
  assert.equal(parseFiberCount("864 core fibre cable"), 864);
  assert.equal(parseFiberCount("999F cable"), null);
});

test("UTM meridian splitting keeps a corridor crossing 6E in separate zones", () => {
  const segments = splitPolylineAcrossUtmZones([
    [6.25, 5.95],
    [6.25, 6.05],
  ]);
  assert.equal(segments.length, 2);
  assert.equal(segments[0].utmZone, 31);
  assert.equal(segments[1].utmZone, 32);
  const end = segments[0].points[segments[0].points.length - 1];
  const start = segments[1].points[0];
  assert.ok(Math.abs(end[0] - 6.25) < 1e-6);
  assert.ok(end[1] < 6 && end[1] > 5.9999);
  assert.ok(start[1] > 6 && start[1] < 6.0001);
});
