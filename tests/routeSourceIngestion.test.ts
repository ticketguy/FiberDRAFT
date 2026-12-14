/// <reference types="node" />
import assert from "node:assert/strict";
import test from "node:test";
import {
  computeScheduledGeographicQa,
  wgs84DistanceMeters,
  wgs84RouteLengthMeters,
} from "../src/lib/routeSourceIngestion";

test("WGS-84 equatorial inverse distance matches the ellipsoidal reference value", () => {
  const distance = wgs84DistanceMeters([0, 0], [1, 0]);
  assert.ok(Math.abs(distance - 111319.490793) < 0.01, "got " + distance);
});

test("WGS-84 route length preserves separate LineString parts", () => {
  const length = wgs84RouteLengthMeters([
    [[0, 0], [1, 0]],
    [[2, 0], [3, 0]],
  ]);
  assert.ok(Math.abs(length - 2 * 111319.490793) < 0.02);
});

test("scheduled-versus-geographic QA does not invent a review tolerance", () => {
  const qa = computeScheduledGeographicQa(120000, [[[0, 0], [1, 0]]]);
  assert.equal(qa.review_tolerance_m, null);
  assert.equal(qa.review_required, null);
  assert.equal(qa.review_status, "threshold_not_configured");
  assert.equal(qa.scheduled_length_m, 120000);
  assert.ok(Number(qa.geodesic_length_m) > 111319 && Number(qa.geodesic_length_m) < 111320);
});

test("configured QA tolerance produces a deterministic review flag", () => {
  const qa = computeScheduledGeographicQa(120000, [[[0, 0], [1, 0]]], 5000);
  assert.equal(qa.review_required, true);
  assert.equal(qa.review_status, "review_required");
  const within = computeScheduledGeographicQa(112000, [[[0, 0], [1, 0]]], 1000);
  assert.equal(within.review_required, false);
  assert.equal(within.review_status, "within_configured_tolerance");
});

test("WGS-84 rejects invalid coordinates and tolerance", () => {
  assert.throws(() => wgs84DistanceMeters([181, 0], [0, 0]), /outside valid ranges/);
  assert.throws(() => computeScheduledGeographicQa(100, [[[0, 0], [1, 0]]], -1), /non-negative/);
});


import {
  buildRouteTopologyPromptEvidence,
  extractSuggestedDirectedPairs,
  ExtractedSourceDocument,
} from "../src/lib/routeSourceIngestion";

function sourceFixture(): ExtractedSourceDocument {
  return {
    id: "source-1",
    name: "Route.vsdx",
    format: "vsdx",
    size_bytes: 100,
    sha256: "a".repeat(64),
    extracted_at: "2026-12-11T12:00:00.000Z",
    schedules: [
      {
        text: "T1001 TO T1002 | Market Road | Length 4000 m",
        page: 1, row_index: 1, shape_id: "4,5,6", source_file: "Route.vsdx", source_format: "vsdx",
      },
      {
        text: "T1002 – T1003 | Second Road | Length 2500 m",
        page: 1, row_index: 2, source_file: "Route.vsdx", source_format: "vsdx",
      },
    ],
    named_site_ids: ["T1001", "T1002"],
    alignments: [{
      id: "alignment-1",
      name: "Market alignment",
      source_file: "Route.kmz",
      source_format: "kmz",
      folder_path: ["Route"],
      length_m: 4000,
      coordinate_parts: [[[0, 0], [1, 0]]],
      start_site_candidates: [{ site_id: "T1001", distance_m: 0 }],
      end_site_candidates: [{ site_id: "T1002", distance_m: 0 }],
      explicit_endpoint_pair: { a_end_site_id: "T1001", b_end_site_id: "T1002" },
    }],
    supporting_text: [{ source_ref: "Route.vsdx#page=1", text: "T1001 TO T1002 | Market Road | Length 4000 m" }],
    warnings: [],
    original_file: {} as File,
  };
}

test("source extraction suggestions only promote explicit TO/arrow route direction", () => {
  const document = sourceFixture();
  const suggestions = extractSuggestedDirectedPairs([document]);
  assert.equal(suggestions.length, 1);
  assert.equal(suggestions[0].a_end_site_id, "T1001");
  assert.equal(suggestions[0].b_end_site_id, "T1002");
  assert.equal(suggestions[0].source_ref, "Route.vsdx#page=1#shape=4,5,6");
});

test("prompt evidence keeps uploaded schedule rows, named alignment provenance and source hashes", () => {
  const document = sourceFixture();
  const prompt = buildRouteTopologyPromptEvidence("route-project", [document], []);
  assert.equal(prompt.project_id, "route-project");
  assert.equal(prompt.source_evidence.visio_route_schedules.length, 2);
  assert.equal(prompt.source_evidence.geographic_sources.alignments[0].name, "Market alignment");
  assert.equal(prompt.source_evidence.geographic_sources.alignments[0].source_file, "Route.kmz");
  assert.deepEqual(prompt.source_evidence.geographic_sources.alignments[0].endpoint, {
    aEnd: "T1001", bEnd: "T1002",
  });
  assert.equal(prompt.source_evidence.source_manifest[0].sha256, "a".repeat(64));
});


import { buildKmzSourceInventory } from "../src/lib/routeSourceIngestion";
import type { ParsedKmzData } from "../src/types/engineering";

function kmzFixture(): ParsedKmzData {
  return {
    fileName: "Corridor.kmz",
    documentName: "T1001 to T1002 corridor",
    polylines: [{
      id: "route-geo-1",
      name: "T1001 to T1002",
      folderName: "Route",
      folderPath: ["Project", "Route"],
      description: "Primary fibre alignment",
      points: [[5, 7], [5.01, 7.02]],
      originalCoordinates: [{ lat: 5, lon: 7 }, { lat: 5.01, lon: 7.02 }],
      lengthMeters: 2500,
      connectedToPrevious: true,
      gapFromPreviousMeters: 0,
      source: "kmz",
      extendedData: { aEndSiteId: "T1001", bEndSiteId: "T1002" },
    }],
    roads: [{
      id: "road-kmz-1",
      name: "Market Road",
      points: [[5, 7], [5.005, 7.01], [5.01, 7.02]],
      source: "pinned",
      folderPath: ["Project", "Roads"],
      description: "Traced road corridor",
    }],
    crossings: [{
      name: "Market Road crossing",
      description: "Thrust bore",
      lat: 5.006,
      lon: 7.012,
      folderName: "Crossings",
      folderPath: ["Project", "Crossings"],
      lengthMeters: 12,
      method: "thrust-bore",
      sleeve: "Ø110mm PVC 14m",
      extendedData: { status: "surveyed" },
    }],
    placemarks: [
      {
        name: "T1001", description: "Start site", folderName: "Sites", folderPath: ["Project", "Sites"],
        lat: 5, lon: 7, inferredType: "site", assetStatus: "existing",
      },
      {
        name: "MH01", description: "Manhole", folderName: "Manholes", folderPath: ["Project", "Manholes"],
        lat: 5.004, lon: 7.008, inferredType: "manhole", assetStatus: "surveyed",
        extendedData: { chamberType: "MH" },
      },
      {
        name: "Market", description: "Local landmark", folderName: "Landmarks", folderPath: ["Project", "Landmarks"],
        lat: 5.007, lon: 7.014, inferredType: "landmark", assetStatus: "supplied",
      },
      {
        name: "T1002", description: "End site", folderName: "Sites", folderPath: ["Project", "Sites"],
        lat: 5.01, lon: 7.02, inferredType: "site", assetStatus: "existing",
      },
    ],
    folderSummary: { sites: 2, manholes: 1, routes: 1, roads: 1, landmarks: 1, crossings: 1 },
    disconnectedRouteCount: 0,
    parseDiagnostics: [],
    coordinateSystem: { valid: true, utmZones: [32], hemispheres: ["N"], spansMultipleZones: false, issues: [] },
    totalLengthMeters: 2500,
    bounds: { minLat: 5, maxLat: 5.01, minLon: 7, maxLon: 7.02 },
  };
}

test("KMZ source inventory preserves typed assets, traced roads, crossings and route continuity", () => {
  const inventory = buildKmzSourceInventory(kmzFixture());
  assert.equal(inventory.file_name, "Corridor.kmz");
  assert.equal(inventory.folder_summary.manholes, 1);
  assert.equal(inventory.total_length_m, 2500);
  assert.equal(inventory.routes[0].connected_to_previous, true);
  assert.equal(inventory.routes[0].extended_data?.aEndSiteId, "T1001");
  assert.equal(inventory.roads[0].name, "Market Road");
  assert.deepEqual(inventory.roads[0].coordinates_lon_lat[0], { longitude: 7, latitude: 5 });
  assert.equal(inventory.sites.length, 2);
  assert.equal(inventory.manholes[0].name, "MH01");
  assert.equal(inventory.manholes[0].lifecycle_status, "surveyed");
  assert.equal(inventory.landmarks[0].name, "Market");
  assert.equal(inventory.crossings[0].method, "thrust-bore");
  assert.equal(inventory.crossings[0].method_basis, "explicit_in_source");
  assert.equal(inventory.crossings[0].length_basis, "parser_default");
  assert.equal(inventory.crossings[0].sleeve_basis, "parser_default");
  assert.equal(inventory.crossings[0].source_ref, "Corridor.kmz#crossing=1");
});

test("topology prompt evidence includes KMZ inventory summaries and source-linked assets", () => {
  const document = {
    ...sourceFixture(),
    name: "Corridor.kmz",
    format: "kmz" as const,
    kmz_inventory: buildKmzSourceInventory(kmzFixture()),
  };
  const prompt = buildRouteTopologyPromptEvidence("route-project", [document], []);
  const inventory = prompt.source_evidence.geographic_sources.kmz_inventories[0];
  assert.equal(inventory.source_file, "Corridor.kmz");
  assert.equal(inventory.total_length_m, 2500);
  assert.equal(inventory.routes[0].name, "T1001 to T1002");
  assert.equal(inventory.traced_roads[0].name, "Market Road");
  assert.equal(inventory.sites.length, 2);
  assert.equal(inventory.manholes[0].source_ref, "Corridor.kmz#placemark=2");
  assert.equal(inventory.crossings[0].sleeve, "Ø110mm PVC 14m");
  assert.equal(prompt.source_evidence.source_manifest[0].kmz_inventory_summary.coordinate_system_valid, true);
});


test("KMZ inventory flags repeated asset labels without silently merging source records", () => {
  const parsed = kmzFixture();
  const firstMh = parsed.placemarks.find((item) => item.name === "MH01")!;
  parsed.placemarks.push({
    ...firstMh,
    lat: firstMh.lat + 0.001,
    lon: firstMh.lon + 0.001,
  });
  const inventory = buildKmzSourceInventory(parsed);
  assert.equal(inventory.manholes.length, 2);
  assert.equal(inventory.duplicate_asset_groups.length, 1);
  assert.equal(inventory.duplicate_asset_groups[0].normalized_label, "MH01");
  assert.equal(inventory.duplicate_asset_groups[0].coordinate_relation, "different_coordinates");
  assert.equal(inventory.duplicate_asset_groups[0].source_refs.length, 2);
  assert.ok(inventory.duplicate_asset_groups[0].max_separation_m > 100);
});
