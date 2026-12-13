import assert from "node:assert/strict";
import test from "node:test";
import type { EngineeringRuleParameter, EngineeringRuleProfile } from "../src/types/engineering";
import {
  createEmptyEngineeringRuleProfile,
  requireApprovedEngineeringRuleProfile,
  validateEngineeringRuleProfile,
} from "../src/lib/engineeringRuleProfiles";

function approvedFixture(): EngineeringRuleProfile {
  const profile = createEmptyEngineeringRuleProfile({
    profileId: "test-project-rules",
    name: "Test-only OSP rule profile",
    region: "TEST REGION",
    stage: "LLD",
    createdBy: "Test Fixture",
    createdAt: "2026-12-13T00:00:00.000Z",
  });

  const values: Record<string, number> = {
    trenchWidthMm: 300,
    trenchDepthMm: 900,
    hdpeDuctCount: 3,
    fiberCount: 96,
    nominalSpanMeters: 500,
    effectiveTrenchSpacingMeters: 480,
    drumLengthMeters: 4000,
    chamberSlackMeters: 20,
    slackEveryNChambers: 1,
    jointSpliceSlackMeters: 30,
    odfSiteSlackMeters: 30,
    trenchSagPercent: 1,
    drumSafetyReserveMeters: 50,
    attenuation1310DbPerKm: 0.35,
    attenuation1550DbPerKm: 0.22,
    spliceLossDb: 0.05,
    connectorLossDb: 0.3,
    connectorPairsPerLink: 2,
    safetyMarginDb: 1.5,
    maximumLoss1310Db: 22,
    maximumLoss1550Db: 18,
    fibersPerTube: 12,
    minimumFibersPerSiteDrop: 4,
    maximumFibersPerSiteDrop: 12,
    endpointOdfSplicesPerLink: 2,
    routeConnectionToleranceMeters: 50,
    ringClosureToleranceMeters: 60,
    hdpeAllowancePercent: 2,
    ductCouplerSpacingMeters: 100,
    minimumDuctCouplers: 1,
    ductEntriesPerChamber: 2,
    routeMarkerSpacingMeters: 200,
    routeMarkersPerCrossing: 2,
    minimumRouteMarkers: 2,
    urbanReinstatementRatio: 0.15,
    highwayReinstatementRatio: 0.04,
    sandBeddingDepthMeters: 0.25,
    spliceSleeveAllowancePercent: 10,
    maximumPigtailsPerSite: 24,
  };

  for (const group of ["construction", "cable", "optical", "boq"] as const) {
    for (const [key, parameter] of Object.entries(profile.parameters[group])) {
      if (key === "jointPlacementMode") continue;
      const numeric = parameter as EngineeringRuleParameter<number>;
      numeric.value = values[key];
      numeric.status = "engineer_approved";
      numeric.approvedBy = "Test Fixture";
      numeric.approvedAt = "2026-12-13T00:00:00.000Z";
      numeric.note = "Synthetic unit-test value only; not an operator standard.";
    }
  }

  profile.parameters.cable.jointPlacementMode = {
    value: "auto",
    unit: "mode",
    status: "engineer_approved",
    sourceEvidence: [],
    approvedBy: "Test Fixture",
    approvedAt: "2026-12-13T00:00:00.000Z",
    note: "Synthetic unit-test mode only.",
  };

  return profile;
}

test("engineering rule profile gate", async (t) => {
  await t.test("blocks calculations when no project profile exists", () => {
    assert.equal(validateEngineeringRuleProfile(null).valid, false);
    assert.throws(() => requireApprovedEngineeringRuleProfile(null), /calculations are blocked/i);
  });

  await t.test("accepts a complete profile with every parameter approved", () => {
    const profile = approvedFixture();
    assert.deepEqual(validateEngineeringRuleProfile(profile), { valid: true, issues: [] });
    const resolved = requireApprovedEngineeringRuleProfile(profile);
    assert.equal(resolved.construction.fiberCount, 96);
    assert.equal(resolved.optical.attenuation1310DbPerKm, 0.35);
  });

  await t.test("rejects a candidate value even when a numeric value is present", () => {
    const profile = approvedFixture();
    profile.parameters.optical.attenuation1310DbPerKm.status = "candidate_unapproved";
    assert.equal(validateEngineeringRuleProfile(profile).valid, false);
    assert.throws(() => requireApprovedEngineeringRuleProfile(profile), /not approved/i);
  });

  await t.test("requires provenance for source-explicit values", () => {
    const profile = approvedFixture();
    profile.parameters.optical.spliceLossDb.status = "source_explicit";
    profile.parameters.optical.spliceLossDb.sourceEvidence = [];
    assert.equal(validateEngineeringRuleProfile(profile).issues.some((issue) =>
      issue.parameterPath === "optical.spliceLossDb" && issue.message.includes("source reference")
    ), true);
  });

  await t.test("rejects impossible and inconsistent numeric parameters", () => {
    const profile = approvedFixture();
    profile.parameters.construction.trenchDepthMm.value = -10;
    profile.parameters.optical.minimumFibersPerSiteDrop.value = 20;
    profile.parameters.optical.maximumFibersPerSiteDrop.value = 12;
    profile.parameters.cable.drumSafetyReserveMeters.value = 4000;
    const result = validateEngineeringRuleProfile(profile);
    assert.equal(result.valid, false);
    assert.equal(result.issues.some((issue) => issue.parameterPath === "construction.trenchDepthMm"), true);
    assert.equal(result.issues.some((issue) => issue.parameterPath === "optical.minimumFibersPerSiteDrop"), true);
    assert.equal(result.issues.some((issue) => issue.parameterPath === "cable.drumSafetyReserveMeters"), true);
  });

  await t.test("requires an approved manual-placement decision mode", () => {
    const profile = approvedFixture();
    profile.parameters.cable.jointPlacementMode.value = null;
    profile.parameters.cable.jointPlacementMode.status = "missing";
    assert.equal(validateEngineeringRuleProfile(profile).valid, false);
  });
});
