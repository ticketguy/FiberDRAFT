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
