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
