import assert from "node:assert/strict";
import test from "node:test";
import type {
  EngineeringPackage,
  EngineeringRuleEvidenceRef,
  FiberAllocationPlan,
  RoadSurfaceSection,
} from "../src/types/engineering";
import {
  buildSurfaceReinstatementBoqItems,
  validateFiberAllocationPlan,
  validateRoadSurfaceSections,
} from "../src/lib/ospDesignEvidence";

const evidence: EngineeringRuleEvidenceRef[] = [{
  artifactId: "artifact-hld-01",
  sourceFile: "Approved_Fiber_Plan.pdf",
  sourceRef: "page 4, splice allocation schedule",
  sha256: "abc123",
}];

function makePackage(): EngineeringPackage {
  return {
    id: "test-package",
    engineeringRuleProfile: { profileId: "rules-v1", version: 1 } as EngineeringPackage["engineeringRuleProfile"],
    routes: [{
      routeId: "R1",
      routeName: "Primary Link",
      routeGeometryId: "G1",
      aEndSiteId: "ODF-A",
      bEndSiteId: "ODF-B",
      lengthMeters: 100,
    }],
    sites: [
      { siteId: "ODF-A", hasOdf: true, role: "A-END", port: "A" },
      { siteId: "ODF-B", hasOdf: true, role: "B-END", port: "B" },
    ],
    nodes: [
      { id: "JB-01", isJointBox: true, routeGeometryId: "G1", jointCode: "JO1" },
    ],
  } as unknown as EngineeringPackage;
}

function makeFibrePlan(): FiberAllocationPlan {
  return {
    version: 1,
    ruleProfileId: "rules-v1",
    ruleProfileVersion: 1,
    fiberCount: 48,
    allocations: [
      {
        id: "alloc-a",
        routeId: "R1",
        routeGeometryId: "G1",
        siteId: "ODF-A",
        role: "ODF_TERMINATION",
        portLabel: "ODF-A / Tray 1",
        fiberRanges: [{ start: 1, end: 48 }],
        sourceEvidence: evidence,
      },
      {
        id: "alloc-b",
        routeId: "R1",
        routeGeometryId: "G1",
        siteId: "ODF-B",
        role: "ODF_TERMINATION",
        portLabel: "ODF-B / Tray 1",
        fiberRanges: [{ start: 1, end: 48 }],
        sourceEvidence: evidence,
      },
    ],
    spliceEvents: [
      {
        id: "splice-a",
        routeId: "R1",
        routeGeometryId: "G1",
        locationId: "ODF-A",
        locationType: "ODF_SITE",
        operation: "ODF_TERMINATION",
        fiberRanges: [{ start: 1, end: 48 }],
        spliceCount: 48,
        sleeveCount: 0,
        pigtailCount: 48,
        sourceEvidence: evidence,
      },
      {
        id: "splice-jb",
        routeId: "R1",
        routeGeometryId: "G1",
        locationId: "JB-01",
        locationType: "JOINT_BOX",
        operation: "JOINT_STRAIGHT",
        fiberRanges: [{ start: 1, end: 48 }],
        spliceCount: 48,
        sleeveCount: 48,
        pigtailCount: 0,
        sourceEvidence: evidence,
      },
      {
        id: "splice-b",
        routeId: "R1",
        routeGeometryId: "G1",
        locationId: "ODF-B",
        locationType: "ODF_SITE",
        operation: "ODF_TERMINATION",
        fiberRanges: [{ start: 1, end: 48 }],
        spliceCount: 48,
        sleeveCount: 0,
        pigtailCount: 48,
        sourceEvidence: evidence,
      },
    ],
    sourceEvidence: evidence,
    status: "engineer_approved",
    approvedBy: "OSP Engineer",
    approvedAt: "2026-12-13T00:00:00.000Z",
    approvalNote: "Approved against the project's fibre allocation and splice schedule.",
  };
}

function makeSurfaceSection(): RoadSurfaceSection {
  return {
    id: "surface-1",
    routeId: "R1",
    routeGeometryId: "G1",
    ruleProfileId: "rules-v1",
    ruleProfileVersion: 1,
    chainageStartMeters: 0,
    chainageEndMeters: 100,
    surfaceType: "asphalt",
    reinstatementWidthMm: 300,
    specification: "Authority-approved asphalt reinstatement detail A-01",
    status: "engineer_approved",
    sourceEvidence: evidence,
    approvedBy: "OSP Engineer",
    approvedAt: "2026-12-13T00:00:00.000Z",
    approvalNote: "Width and surface classification checked against survey.",
  };
}

test("accepts explicit, non-default fibre allocations and splice events for each route/site", () => {
  const pkg = makePackage();
  const plan = makeFibrePlan();
  assert.deepEqual(validateFiberAllocationPlan(pkg, plan, 48), []);
});

test("invalidates fibre allocations when the approved rule profile revision changes", () => {
  const pkg = makePackage();
  pkg.engineeringRuleProfile = { profileId: "rules-v2", version: 2 } as EngineeringPackage["engineeringRuleProfile"];
  const errors = validateFiberAllocationPlan(pkg, makeFibrePlan(), 48);
  assert.ok(errors.some((error) => error.includes("different engineering rule-profile revision")));
});

test("rejects fibre allocations attached to a different route geometry", () => {
  const pkg = makePackage();
  const plan = makeFibrePlan();
  plan.allocations[0].routeGeometryId = "G-OLD";
  const errors = validateFiberAllocationPlan(pkg, plan, 48);
  assert.ok(errors.some((error) => error.includes("current geometry")));
});

test("rejects ODF splice events that use cores not allocated to that specific site", () => {
  const pkg = makePackage();
  const plan = makeFibrePlan();
  plan.allocations.find((row) => row.siteId === "ODF-A")!.fiberRanges = [{ start: 1, end: 24 }];
  plan.spliceEvents.find((event) => event.id === "splice-a")!.fiberRanges = [{ start: 25, end: 48 }];
  plan.spliceEvents.find((event) => event.id === "splice-a")!.spliceCount = 24;
  const errors = validateFiberAllocationPlan(pkg, plan, 48);
  assert.ok(errors.some((error) => error.includes("not allocated to this specific ODF site")));
});

test("rejects splice events on chambers that are not joint boxes", () => {
  const pkg = makePackage();
  pkg.nodes[0].isJointBox = false;
  const errors = validateFiberAllocationPlan(pkg, makeFibrePlan(), 48);
  assert.ok(errors.some((error) => error.includes("not approved as a joint box")));
});

test("requires approved surface sections to match the route geometry and cover all chainage", () => {
  const pkg = makePackage();
  assert.deepEqual(validateRoadSurfaceSections(pkg, [makeSurfaceSection()]), []);
  const section = makeSurfaceSection();
  section.routeGeometryId = "G-OLD";
  assert.ok(validateRoadSurfaceSections(pkg, [section]).some((error) => error.includes("current geometry")));
});

test("rejects gaps and overlaps in road-surface chainage coverage", () => {
  const pkg = makePackage();
  const first = makeSurfaceSection();
  first.chainageEndMeters = 40;
  const second = makeSurfaceSection();
  second.id = "surface-2";
  second.chainageStartMeters = 45;
  assert.ok(validateRoadSurfaceSections(pkg, [first, second]).some((error) => error.includes("gap")));

  second.chainageStartMeters = 35;
  assert.ok(validateRoadSurfaceSections(pkg, [first, second]).some((error) => error.includes("overlap")));
});

test("calculates reinstatement area from approved surface length and width and retains evidence refs", () => {
  const rows = buildSurfaceReinstatementBoqItems([makeSurfaceSection()]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].unit, "m²");
  assert.equal(rows[0].quantity, 30);
  assert.deepEqual(rows[0].sourceArtifactRefs, ["artifact-hld-01"]);
});
