import assert from "node:assert/strict";
import test from "node:test";
import { OGBAKU_REFERENCE_PACKAGE } from "../src/data/ogbakuProject";
import {
  buildDrawingProcessTrace,
  summariseDrawingProcess,
} from "../src/lib/drawingProcessEngine";
import { validateFullEngineeringTaskContract } from "../src/lib/engineeringTrainingPipeline";
import type { RouteTopologyRow } from "../src/lib/routeTopologyPipeline";

test("builds an ordered seven-layer vector drawing process from a compiled strip map", () => {
  const pkg = OGBAKU_REFERENCE_PACKAGE;
  const sheetGroup = pkg.nodes[0]?.sheetGroup ?? 1;
  const trace = buildDrawingProcessTrace(pkg, sheetGroup, {
    traceId: "test-drawing-process",
    createdAt: "2026-12-13T00:00:00.000Z",
  });

  assert.equal(trace.layers.length, 7);
  assert.deepEqual(trace.layers.map((layer) => layer.order), [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(trace.layers[0].name, "1. Sheet Foundation");
  assert.equal(trace.layers[2].name, "3. Fibre Cable Route");
  assert.equal(trace.layers[6].name, "7. Title Block and Sheet Information");
  assert.equal(trace.operations[0].kind, "draw-sheet-frame");
  assert.ok(trace.operations.some((operation) => operation.kind === "draw-route"));
  assert.ok(trace.operations.some((operation) => operation.kind === "draw-symbol"));
  assert.ok(trace.operations.some((operation) => operation.kind === "draw-label"));
  assert.ok(trace.operations.every((operation, index) => operation.index === index));
  assert.ok(trace.operations.every((operation) =>
    trace.layers.some((layer) => layer.id === operation.layerId && layer.operationIds.includes(operation.id))
  ));
  assert.equal(trace.origin, "compiler_reconstruction");
  assert.equal(trace.approvalStatus, "candidate");
  assert.equal(trace.sourcePackageUpdatedAt, pkg.updatedAt);
});

test("drawing-process training summary contains sequence intent but no exact geometry", () => {
  const pkg = OGBAKU_REFERENCE_PACKAGE;
  const trace = buildDrawingProcessTrace(pkg, pkg.nodes[0]?.sheetGroup ?? 1, {
    traceId: "summary-test",
    createdAt: "2026-12-13T00:00:00.000Z",
  });
  const summary = summariseDrawingProcess(trace, [{
    id: "gesture-1",
    sequence: 4,
    sheetGroup: trace.sheetGroup,
    kind: "place-symbol",
    objectId: "symbol-1",
    objectType: "symbol",
    symbolKind: "handhole",
    toX: 120,
    toY: 240,
    createdAt: "2026-12-13T00:00:00.000Z",
  }]);
  const serialized = JSON.stringify(summary);

  assert.ok(serialized.includes("Fibre Cable Route"));
  assert.ok(serialized.includes("draw-route"));
  assert.ok(serialized.includes("engineerRecordedActions"));
  assert.ok(serialized.includes("place-symbol"));
  assert.ok(serialized.includes("hasPositionChange"));
  assert.ok(!serialized.includes('"points"'));
  assert.ok(!serialized.includes('"toX"'));
  assert.ok(!serialized.includes('"toY"'));
  assert.ok(!serialized.includes('"x"'));
  assert.ok(!serialized.includes('"y"'));
  assert.ok(!serialized.includes('"geometry"'));
});

test("drawing-process model targets accept ordered layers and reject invalid layer references", () => {
  const valid: RouteTopologyRow = {
    messages: [
      { role: "user", content: JSON.stringify({ task_type: "drawing_process_plan" }) },
      { role: "assistant", content: JSON.stringify({
        drawingProcessPlans: [{
          layers: [
            { id: "roads", name: "Roads and Geography", order: 1 },
            { id: "route", name: "Fibre Cable Route", order: 2 },
          ],
          operations: [
            { index: 0, layerId: "roads", kind: "draw-road" },
            { index: 1, layerId: "route", kind: "draw-route" },
          ],
        }],
      }) },
    ],
    metadata: {
      pair_id: "drawing-process-test",
      project_id: "drawing-process-project",
      task_type: "drawing_process_plan",
      source_artifact_ids: ["source-1"],
      target_artifact_ids: ["target-1"],
      source_artifact_roles: ["design_input"],
      target_artifact_roles: ["design_output"],
      target_input_leakage_check: "passed",
      target_artifact_manifest: [{
        artifact_id: "target-1",
        sha256: "target-hash",
        filename: "approved-output.pdf",
      }],
    },
  } as unknown as RouteTopologyRow;

  assert.doesNotThrow(() => validateFullEngineeringTaskContract(valid));
  const invalid = structuredClone(valid);
  const target = JSON.parse((invalid.messages[1].content as string));
  target.drawingProcessPlans[0].operations[1].layerId = "missing-layer";
  invalid.messages[1].content = JSON.stringify(target);
  assert.throws(() => validateFullEngineeringTaskContract(invalid), /unknown layer/i);
});
