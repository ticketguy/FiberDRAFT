/// <reference types="node" />
import assert from "node:assert/strict";
import test from "node:test";
import { File } from "node:buffer";
import { OGBAKU_REFERENCE_PACKAGE } from "../src/data/ogbakuProject";
import {
  getArtifactRole,
  getDesignTargetDocuments,
  getModelInputDocuments,
  validateFullWorkflowArtifactRoles,
} from "../src/lib/trainingDataContract";
import {
  buildFullEngineeringTaskRows,
  FULL_ENGINEERING_TASKS,
  validateFullEngineeringTaskContract,
} from "../src/lib/engineeringTrainingPipeline";
import type { ExtractedSourceDocument } from "../src/lib/routeSourceIngestion";

function messageText(content: string | Array<Record<string, unknown>>): string {
  if (typeof content === "string") return content;
  return content.filter((block) => block.type === "text" && typeof block.text === "string")
    .map((block) => String(block.text)).join("\\n");
}

function sourceDocument(
  id: string,
  name: string,
  artifactRole: NonNullable<ExtractedSourceDocument["artifactRole"]>,
): ExtractedSourceDocument {
  return {
    id,
    artifactRole,
    name,
    format: name.toLowerCase().endsWith(".kmz") ? "kmz" : "vsdx",
    size_bytes: 4,
    sha256: "sha-" + id,
    extracted_at: "2026-12-13T00:00:00.000Z",
    page_count: 1,
    schedules: [],
    named_site_ids: [],
    alignments: [],
    supporting_text: [],
    warnings: [],
    original_file: new File(["data"], name) as unknown as globalThis.File,
  };
}

test("artifact roles fail closed and separate model inputs from design targets", () => {
  const input = sourceDocument("in-1", "Ogbaku_HLD.kmz", "design_input");
  const output = sourceDocument("out-1", "Ogbaku_AsBuilt.vsdx", "design_output");
  const rendered = sourceDocument("pdf-1", "Ogbaku_AsBuilt.pdf", "rendered_verification");
  const unassigned = sourceDocument("unknown-1", "unknown.kml", "unassigned");

  assert.equal(getArtifactRole({ artifactRole: undefined }), "unassigned");
  assert.deepEqual(getModelInputDocuments([input, output, rendered, unassigned]).map((doc) => doc.id), ["in-1"]);
  assert.deepEqual(getDesignTargetDocuments([input, output, rendered]).map((doc) => doc.id), ["out-1"]);

  const invalid = validateFullWorkflowArtifactRoles([input, output, rendered, unassigned]);
  assert.ok(invalid.errors.some((message) => message.includes("Assign an explicit artifact role")));

  const missingDesignInput = validateFullWorkflowArtifactRoles([output, rendered, unassigned]);
  assert.ok(missingDesignInput.errors.some((message) => message.includes("HLD/design-input")));
});

test("full-workflow capture creates planning-only candidates and never places design outputs in prompts", () => {
  const input = sourceDocument("input-artifact-01", "Ogbaku_HLD.kmz", "design_input");
  input.named_site_ids = ["IM0301", "T4243", "T4275"];
  input.alignments = [{
    id: "alignment-01",
    name: "Ogbaku Link 1",
    source_file: input.name,
    source_format: "kmz",
    folder_path: ["Ogbaku"],
    length_m: 10000,
    coordinate_parts: [[[6.95, 5.52], [6.96, 5.53]]],
    start_site_candidates: [],
    end_site_candidates: [],
  }];
  const output = sourceDocument("target-artifact-01", "Ogbaku_Approved_AsBuilt.vsdx", "design_output");
  const rendered = sourceDocument("rendered-artifact-01", "Ogbaku_Approved_AsBuilt.pdf", "rendered_verification");

  const built = buildFullEngineeringTaskRows({
    projectId: "ogbaku-v2",
    projectName: "Ogbaku FTTS",
    split: "train",
    reviewer: "OSP Engineer",
    approvedAt: "2026-12-13T00:00:00.000Z",
    package: OGBAKU_REFERENCE_PACKAGE,
    sourceDocuments: [input, output, rendered],
    manualEvidence: [],
  });

  assert.deepEqual(Object.keys(built.taskCounts).sort(), [...FULL_ENGINEERING_TASKS].sort());
  assert.equal(built.rows.length, 4);
  assert.ok(built.rows.every((row) => row.metadata.approval_status === "candidate"));
  assert.ok(built.rows.every((row) => row.metadata.source_evidence_complete === false));
  assert.ok(built.rows.every((row) => row.metadata.reviewed_task_scope === false));

  for (const row of built.rows) {
    const prompt = messageText(row.messages[0].content);
    const target = JSON.parse(messageText(row.messages[1].content));
    assert.ok(prompt.includes("Ogbaku_HLD.kmz"));
    assert.ok(!prompt.includes("Ogbaku_Approved_AsBuilt.vsdx"));
    assert.ok(!prompt.includes("Ogbaku_Approved_AsBuilt.pdf"));
    assert.ok(!prompt.includes("target-artifact-01"));
    assert.ok(!prompt.includes("rendered-artifact-01"));
    assert.deepEqual(row.metadata.source_artifact_ids, ["input-artifact-01"]);
    assert.deepEqual(row.metadata.target_artifact_ids, ["target-artifact-01"]);
    assert.equal(row.metadata.target_input_leakage_check, "passed");
    assert.doesNotThrow(() => validateFullEngineeringTaskContract(row));
    assert.ok(!JSON.stringify(target).match(/"(lat|lon|latitude|longitude|polyline|coordinates|geometry|lengthMeters|intervalMeters|cumulativeMeters|totalCableMeters|loss1310Db|loss1550Db|quantity)"\s*:/i));
  }

  assert.equal(built.rows.some((row) => [
    "cable_drum_plan",
    "network_topology_analysis",
    "boq_generation",
    "engineering_qa",
  ].includes(String(row.metadata.task_type))), false);
});

test("full-workflow capture rejects unassigned or missing input/output artifact roles", () => {
  const unassigned = sourceDocument("unknown-1", "route.kmz", "unassigned");
  const output = sourceDocument("out-1", "design.vsdx", "design_output");
  const input = sourceDocument("in-1", "brief.kml", "design_input");

  assert.throws(
    () => buildFullEngineeringTaskRows({
      projectId: "invalid-project",
      projectName: "Invalid project",
      split: "train",
      reviewer: "Engineer",
      approvedAt: "",
      package: OGBAKU_REFERENCE_PACKAGE,
      sourceDocuments: [unassigned, output],
      manualEvidence: [],
    }),
    /Assign an explicit artifact role/,
  );
  assert.throws(
    () => buildFullEngineeringTaskRows({
      projectId: "missing-output",
      projectName: "Missing output",
      split: "train",
      reviewer: "Engineer",
      approvedAt: "",
      package: OGBAKU_REFERENCE_PACKAGE,
      sourceDocuments: [input],
      manualEvidence: [],
    }),
    /approved LLD\/As-Built drawing/,
  );
});

test("planning target validation rejects empty placeholder targets and deterministic calculation fields", () => {
  const input = sourceDocument("in-1", "HLD.kmz", "design_input");
  const output = sourceDocument("out-1", "AsBuilt.vsdx", "design_output");
  const built = buildFullEngineeringTaskRows({
    projectId: "validation-project",
    projectName: "Validation project",
    split: "train",
    reviewer: "Engineer",
    approvedAt: "",
    package: OGBAKU_REFERENCE_PACKAGE,
    sourceDocuments: [input, output],
    manualEvidence: [],
  });

  const routeRow = built.rows.find((row) => row.metadata.task_type === "route_topology_plan")!;
  const badRouteRow = structuredClone(routeRow);
  badRouteRow.messages[1].content = JSON.stringify({ routes: [] });
  assert.throws(() => validateFullEngineeringTaskContract(badRouteRow), /non-empty array/);

  const calculationRow = structuredClone(routeRow);
  const badTarget = JSON.parse(messageText(calculationRow.messages[1].content));
  badTarget.totalCableMeters = 12345;
  calculationRow.messages[1].content = JSON.stringify(badTarget);
  assert.throws(() => validateFullEngineeringTaskContract(calculationRow), /deterministic geometry\/calculation field/);
});
