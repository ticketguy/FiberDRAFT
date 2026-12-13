/// <reference types="node" />
import assert from "node:assert/strict";
import test from "node:test";
import { OGBAKU_REFERENCE_PACKAGE } from "../src/data/ogbakuProject";
import { buildFullEngineeringTaskRows } from "../src/lib/engineeringTrainingPipeline";
import type { ExtractedSourceDocument, KmzSourceInventory } from "../src/lib/routeSourceIngestion";

const kmzInventory: KmzSourceInventory = {
  document_name: "T1001 to T1002",
  file_name: "T1001_T1002.kmz",
  folder_summary: { sites: 2, manholes: 1, routes: 1, roads: 1, landmarks: 1, crossings: 1 },
  total_length_m: 2400,
  disconnected_route_count: 0,
  bounds: { minLat: 5, maxLat: 5.02, minLon: 7, maxLon: 7.03 },
  coordinate_system: { valid: true, utmZones: [32], hemispheres: ["N"], spansMultipleZones: false, issues: [] },
  parse_diagnostics: [],
  routes: [{
    id: "route-geo-1",
    source_ref: "T1001_T1002.kmz#route=1",
    name: "T1001 to T1002 alignment",
    folder_path: ["Project", "Route"],
    length_m: 2400,
    vertex_count: 40,
    start: { latitude: 5, longitude: 7 },
    end: { latitude: 5.02, longitude: 7.03 },
    connected_to_previous: true,
    gap_from_previous_m: 0,
    geometry_source: "kmz",
  }],
  roads: [{
    id: "road-kmz-1",
    source_ref: "T1001_T1002.kmz#road=1",
    name: "Market Road",
    folder_path: ["Project", "Roads"],
    vertex_count: 25,
    coordinates_lon_lat: [
      { longitude: 7, latitude: 5 },
      { longitude: 7.03, latitude: 5.02 },
    ],
  }],
  sites: [{
    id: "kmz-site-1",
    source_ref: "T1001_T1002.kmz#placemark=1",
    asset_type: "site",
    name: "T1001",
    folder_path: ["Project", "Sites"],
    latitude: 5,
    longitude: 7,
    lifecycle_status: "existing",
  }],
  manholes: [{
    id: "kmz-manhole-2",
    source_ref: "T1001_T1002.kmz#placemark=2",
    asset_type: "manhole",
    name: "MH01",
    folder_path: ["Project", "Manholes"],
    latitude: 5.01,
    longitude: 7.015,
    lifecycle_status: "surveyed",
    extended_data: { chamberType: "MH" },
  }],
  landmarks: [{
    id: "kmz-landmark-3",
    source_ref: "T1001_T1002.kmz#placemark=3",
    asset_type: "landmark",
    name: "Abba Market",
    folder_path: ["Project", "Landmarks"],
    latitude: 5.015,
    longitude: 7.02,
    lifecycle_status: "supplied",
  }],
  duplicate_asset_groups: [],
  crossings: [{
    id: "kmz-crossing-1",
    source_ref: "T1001_T1002.kmz#crossing=1",
    name: "Market Road crossing",
    description: "Thrust bore",
    folder_path: ["Project", "Crossings"],
    latitude: 5.016,
    longitude: 7.021,
    length_m: 12,
    method: "thrust-bore",
    sleeve: "Ø110mm PVC 14m",
    method_basis: "explicit_in_source",
    length_basis: "explicit_in_source",
    sleeve_basis: "explicit_in_source",
    extended_data: { status: "surveyed" },
  }],
};

function sourceDocument(
  id: string,
  name: string,
  artifactRole: "design_input" | "design_output",
  format: "kmz" | "pdf",
): ExtractedSourceDocument {
  return {
    id,
    artifactRole,
    name,
    format,
    size_bytes: 128,
    sha256: id.padEnd(64, "a").slice(0, 64),
    extracted_at: "2026-12-13T00:00:00.000Z",
    schedules: [],
    named_site_ids: ["T1001", "T1002"],
    alignments: [{
      id: "T1001_T1002.kmz::0::T1001 to T1002 alignment",
      name: "T1001 to T1002 alignment",
      source_file: "T1001_T1002.kmz",
      source_format: "kmz",
      folder_path: ["Project", "Route"],
      length_m: 2400,
      coordinate_parts: [[[7, 5], [7.01, 5.01], [7.03, 5.02]]],
      start_coordinate: [5, 7],
      end_coordinate: [5.02, 7.03],
      start_site_candidates: [{ site_id: "T1001", distance_m: 0 }],
      end_site_candidates: [{ site_id: "T1002", distance_m: 0 }],
      explicit_endpoint_pair: { a_end_site_id: "T1001", b_end_site_id: "T1002" },
    }],
    kmz_inventory: format === "kmz" ? kmzInventory : undefined,
    supporting_text: [],
    warnings: [],
    original_file: {} as File,
  };
}

test("full engineering task capture receives native KMZ assets without sending full traced-road vertices", () => {
  const inputDocument = sourceDocument("input-kmz", "T1001_T1002.kmz", "design_input", "kmz");
  const outputDocument = sourceDocument("target-pdf", "Approved_AsBuilt.pdf", "design_output", "pdf");

  const result = buildFullEngineeringTaskRows({
    projectId: "native-kmz-project",
    projectName: "Native KMZ Project",
    split: "train",
    reviewer: "Engineer",
    approvedAt: "2026-12-13T00:00:00.000Z",
    package: OGBAKU_REFERENCE_PACKAGE,
    sourceDocuments: [inputDocument, outputDocument],
    manualEvidence: [],
  });

  assert.ok(result.rows.length >= 4);
  for (const row of result.rows) {
    const promptMessage = row.messages.find((message) => message.role === "user")?.content;
    assert.equal(typeof promptMessage, "string");
    const prompt = JSON.parse(String(promptMessage));
    assert.equal(prompt.input.source_kmz_inventories.length, 1);
    const inventory = prompt.input.source_kmz_inventories[0].inventory;
    assert.equal(inventory.routes[0].name, "T1001 to T1002 alignment");
    assert.equal(inventory.sites[0].name, "T1001");
    assert.equal(inventory.manholes[0].name, "MH01");
    assert.equal(inventory.landmarks[0].name, "Abba Market");
    assert.equal(inventory.crossings[0].method, "thrust-bore");
    assert.equal(inventory.traced_roads[0].name, "Market Road");
    assert.equal("coordinates_lon_lat" in inventory.traced_roads[0], false);
  }

  const profilePrompt = JSON.parse(String(result.rows[0].messages.find((message) => message.role === "user")?.content));
  assert.match(profilePrompt.response_format, /native KMZ\/KML route geometries/);
  assert.match(profilePrompt.response_format, /never reconstruct or replace source geometry from screenshots/);
});
