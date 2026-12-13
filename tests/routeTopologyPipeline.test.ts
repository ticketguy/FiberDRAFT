/// <reference types="node" />
import assert from "node:assert/strict";
import test from "node:test";
import {
  auditTargetEvidence,
  buildRouteTopologyDataset,
  evaluateRouteTopologyPredictions,
  normalizeRouteEvidence,
  parseRouteTopologyJsonl,
  scoreRouteTopologyExample,
} from "../src/lib/routeTopologyPipeline";

function messageText(content: string | Array<Record<string, unknown>>): string {
  if (typeof content === "string") return content;
  return content.filter((block) => block.type === "text" && typeof block.text === "string")
    .map((block) => String(block.text)).join("\\n");
}

function makeRow(projectId = "route-sample", pairId = projectId + "-full_topology") {
  const prompt = {
    project_id: projectId,
    source_evidence: {
      visio_route_schedules: [{
        drawing: "Route.vsdx",
        text: ["AN0001 TO AN0002", "Market Road", "Scheduled length 4000 m"],
      }],
      geographic_sources: {
        named_site_ids: ["AN0001", "AN0002"],
        alignments: [{
          name: "Market alignment",
          source_file: "Market.kmz",
          endpoint: { aEnd: "AN0001", bEnd: "AN0002" },
        }],
      },
    },
  };
  const target = {
    nodeDesigns: [
      { nodeId: "AN0001", sequence: 1, routeRole: "origin" },
      { nodeId: "AN0002", sequence: 2, routeRole: "destination" },
    ],
    intermediateSites: [],
    routeUpdates: [{
      sequence: 1,
      aEndSiteId: "AN0001",
      bEndSiteId: "AN0002",
      routeName: "Market Road",
      scheduledLengthM: 4000,
      lengthReviewRequired: true,
      geodesicLengthM: 3700,
      lengthDifferenceM: 300,
      roadAlignmentRefs: [{ name: "Market alignment", source_file: "Market.kmz" }],
    }],
    engineeringObservations: [
      "Review scheduled/geographic length difference.",
      "Check schedule ordering against the source alignment.",
    ],
  };
  return {
    messages: [
      { role: "user", content: JSON.stringify(prompt) },
      { role: "assistant", content: JSON.stringify(target) },
    ],
    metadata: { pair_id: pairId, project_id: projectId },
  };
}

function toJsonl(row: unknown) {
  return JSON.stringify(row) + "\n";
}

test("route evidence normalization does not promote dash order to a directed pair", () => {
  const normalized = normalizeRouteEvidence({
    source_evidence: {
      visio_route_schedules: [{ text: ["AN0001 – AN0002"] }],
    },
  });
  const schedule = normalized.visio_schedules[0];
  assert.equal(schedule.explicit_directed_pairs.length, 0);
  assert.equal(schedule.ordered_multi_site_sequences[0].direction_status, "source_text_order_requires_schedule_confirmation");
});

test("target source audit confirms exact schedule and alignment evidence", () => {
  const row = makeRow();
  const prompt = JSON.parse(messageText(row.messages[0].content));
  const target = JSON.parse(messageText(row.messages[1].content));
  const audit = auditTargetEvidence(prompt, target);
  assert.equal(audit.complete, true);
  assert.equal(audit.model_target_fields.routeUpdates[0].directed_pair_present, true);
  assert.equal(audit.model_target_fields.routeUpdates[0].alignment_refs[0].association_exact_for_route, true);
});

test("pipeline preserves splits and separates deterministic QA from the model target", async () => {
  const result = await buildRouteTopologyDataset({
    train: [makeRow("training-project")],
    validation: [makeRow("validation-project")],
    test: [makeRow("heldout-project")],
  });
  assert.equal(result.splits.train.length, 1);
  assert.deepEqual(result.manifest.project_groups.test, ["heldout-project"]);
  assert.equal(result.manifest.project_leakage_prevented, true);
  assert.equal(result.manifest.source_evidence_incomplete_examples, 0);

  const preparedTarget = JSON.parse(messageText(result.splits.train[0].messages[1].content));
  assert.equal(preparedTarget.routeUpdates[0].scheduledLengthM, 4000);
  assert.equal("lengthReviewRequired" in preparedTarget.routeUpdates[0], false);
  assert.equal("geodesicLengthM" in preparedTarget.routeUpdates[0], false);
  assert.equal("lengthDifferenceM" in preparedTarget.routeUpdates[0], false);
  assert.deepEqual(
    preparedTarget.engineeringObservations,
    ["Check schedule ordering against the source alignment."],
  );
  assert.ok(result.splits.train[0].metadata.deterministic_qa_reference);
});

test("pipeline rejects project leakage across existing splits", async () => {
  await assert.rejects(
    () => buildRouteTopologyDataset({
      train: [makeRow("same-project", "same-project-full_topology")],
      validation: [makeRow("same-project", "same-project-segment_1")],
      test: [],
    }),
    /Project leakage/,
  );
});

test("pipeline rejects structurally invalid ordered targets", async () => {
  const invalid = makeRow();
  const target = JSON.parse(messageText(invalid.messages[1].content));
  target.nodeDesigns[1].sequence = 3;
  invalid.messages[1].content = JSON.stringify(target);
  await assert.rejects(
    () => buildRouteTopologyDataset({ train: [invalid], validation: [], test: [] }),
    /Engineering target validation failed/,
  );
});

test("engineering evaluator passes a structurally exact prediction and checks held-out source support", async () => {
  const testRow = makeRow("heldout-project");
  const built = await buildRouteTopologyDataset({ train: [], validation: [], test: [testRow] });
  const gold = JSON.parse(messageText(built.splits.test[0].messages[1].content));
  const result = scoreRouteTopologyExample(gold, gold);
  assert.equal(result.model_prediction_pass, true);

  const evaluation = await evaluateRouteTopologyPredictions(
    built.splits.test,
    [{ pair_id: "heldout-project-full_topology", prediction: gold }],
  );
  assert.equal(evaluation.summary.engineering_pass_count, 1);
  assert.equal(evaluation.summary.source_evidence_complete_count, 1);
});

test("JSONL parser reports invalid lines and requires message arrays", () => {
  assert.equal(parseRouteTopologyJsonl(toJsonl(makeRow()), "train").length, 1);
  assert.throws(() => parseRouteTopologyJsonl("{bad json}\n", "train"), /line 1: invalid JSON/);
  assert.throws(() => parseRouteTopologyJsonl('{"metadata":{}}\n', "train"), /messages/);
});


test("engineer-reviewed schedule and alignment overlays resolve source ambiguity with provenance", () => {
  const prompt = {
    project_id: "reviewed-project",
    source_evidence: {
      visio_route_schedules: [{
        drawing: "Route.pdf",
        source_format: "pdf",
        schedule_rows: [{ text: "T1001 – T1002 | Market Road | 4000 m", page: 2, row_index: 4 }],
      }],
      geographic_sources: {
        named_site_ids: ["T1001", "T1002"],
        alignments: [{
          name: "Market alignment",
          source_file: "Route.kmz",
          endpoint_candidates: { start: ["T1001"], end: ["T1002"] },
        }],
      },
    },
    reviewed_schedule_associations: [{
      source_ref: "Route.pdf#page=2#row=4",
      source_file: "Route.pdf",
      a_end_site_id: "T1001",
      b_end_site_id: "T1002",
      review_status: "approved",
      reviewer: "OSP Engineer",
      reviewed_at: "2026-12-11T12:00:00.000Z",
      review_note: "Order confirmed against the printed Visio route schedule.",
    }],
    reviewed_alignment_associations: [{
      alignment: "Market alignment",
      source_file: "Route.kmz",
      endpoint: { aEnd: "T1001", bEnd: "T1002" },
      review_status: "approved",
      reviewer: "OSP Engineer",
      reviewed_at: "2026-12-11T12:01:00.000Z",
      review_note: "Alignment inspected against the route drawing.",
    }],
  };
  const target = {
    nodeDesigns: [
      { nodeId: "T1001", sequence: 1, routeRole: "origin" },
      { nodeId: "T1002", sequence: 2, routeRole: "destination" },
    ],
    intermediateSites: [],
    routeUpdates: [{
      sequence: 1,
      aEndSiteId: "T1001",
      bEndSiteId: "T1002",
      routeName: "Market Road",
      scheduledLengthM: 4000,
      roadAlignmentRefs: [{ name: "Market alignment", source_file: "Route.kmz" }],
    }],
  };
  const audit = auditTargetEvidence(prompt, target);
  assert.equal(audit.complete, true, JSON.stringify(audit));
  assert.equal(audit.model_target_fields.routeUpdates[0].directed_pair_present, true);
  assert.equal(
    audit.model_target_fields.routeUpdates[0].alignment_refs[0].association_status,
    "engineer_reviewed_pair_matches_route",
  );
});

test("reviewed schedule overlay without reviewer identity is not accepted as direction evidence", () => {
  const prompt = {
    source_evidence: { visio_route_schedules: [{ text: ["T1001 – T1002", "Market Road", "4000"] }] },
    reviewed_schedule_associations: [{
      source_ref: "Route.pdf#page=2#row=4",
      source_file: "Route.pdf",
      a_end_site_id: "T1001",
      b_end_site_id: "T1002",
      review_status: "approved",
      reviewer: "",
      reviewed_at: "2026-12-11T12:00:00.000Z",
      review_note: "No reviewer.",
    }],
  };
  const target = {
    nodeDesigns: [
      { nodeId: "T1001", sequence: 1, routeRole: "origin" },
      { nodeId: "T1002", sequence: 2, routeRole: "destination" },
    ],
    intermediateSites: [],
    routeUpdates: [{
      sequence: 1,
      aEndSiteId: "T1001",
      bEndSiteId: "T1002",
      routeName: "Market Road",
      scheduledLengthM: 4000,
      roadAlignmentRefs: [{ name: "Market alignment", source_file: "Route.kmz" }],
    }],
  };
  const audit = auditTargetEvidence(prompt, target);
  assert.equal(audit.model_target_fields.routeUpdates[0].directed_pair_present, false);
});

