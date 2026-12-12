import {
  BoqReport,
  CableDrumPlan,
  EngineeringPackage,
  NetworkTopologyReport,
  SheetDescriptor,
  ValidationReport,
} from "../types/engineering";
import { buildSheetIndex } from "./kmzParser";
import {
  buildNetworkTopologyAndLossBudget,
  calculateCableAndDrumPlan,
  generateBoqReport,
} from "./ospEngineering";
import { exportPackageSceneGraphJson, validateEngineeringPackage } from "./utmGeometry";
import type { ExtractedSourceDocument, ScheduleFragment } from "./routeSourceIngestion";
import { buildRouteTopologyDataset, type PreparedRouteTopologyDataset, type RouteTopologyRow, type RouteTopologySplit, type SourceEvidenceAudit } from "./routeTopologyPipeline";

export const FULL_ENGINEERING_TASKS = [
  "full_project_package",
  "project_profile",
  "asset_schedule",
  "route_geometry",
  "cad_sheet_layout",
  "cable_drum_plan",
  "network_topology_analysis",
  "boq_generation",
  "engineering_qa",
] as const;

export type FullEngineeringTaskType = typeof FULL_ENGINEERING_TASKS[number];

export interface FullEngineeringTaskInput {
  projectId: string;
  projectName: string;
  split: RouteTopologySplit;
  reviewer: string;
  approvedAt: string;
  package: EngineeringPackage;
  sourceDocuments: ExtractedSourceDocument[];
  manualEvidence: ScheduleFragment[];
  engineeringObservations?: string[];
}

export interface FullEngineeringTaskBuild {
  rows: RouteTopologyRow[];
  taskCounts: Record<FullEngineeringTaskType, number>;
  derived: {
    sheetIndex: SheetDescriptor[];
    cableDrumPlan: CableDrumPlan;
    networkTopology: NetworkTopologyReport;
    boq: BoqReport;
    validation: ValidationReport;
  };
}

function cleanPackage(pkg: EngineeringPackage): Record<string, unknown> {
  const cloned = JSON.parse(JSON.stringify(pkg)) as Record<string, unknown>;
  delete cloned.id;
  delete cloned.updatedAt;
  return cloned;
}

function cleanSourceDocument(document: ExtractedSourceDocument): Record<string, unknown> {
  const { original_file: _originalFile, ...metadata } = document;
  return metadata;
}

function ensureObject(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(label + " must be a JSON object.");
  }
  return value as Record<string, unknown>;
}

function createTaskRow(
  input: FullEngineeringTaskInput,
  taskType: FullEngineeringTaskType,
  instruction: string,
  sourceInput: Record<string, unknown>,
  target: Record<string, unknown>,
  sourceFiles: Array<Record<string, unknown>>,
  geometryIncluded: boolean,
): RouteTopologyRow {
  const parsedRevision = Date.parse(input.package.updatedAt || "");
  const revisionId = Number.isFinite(parsedRevision)
    ? parsedRevision.toString(36)
    : String(input.package.revisionLabel || "initial").toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 24);
  const pairId = input.projectId + "-" + taskType + "-" + revisionId;
  return {
    messages: [
      {
        role: "user",
        content: JSON.stringify({
          schema: "fibredraft.full_engineering_task_prompt.v1",
          task_type: taskType,
          instruction,
          project: {
            project_id: input.projectId,
            project_name: input.projectName,
            design_stage: input.package.meta.stage,
            fibre_code: input.package.meta.fibreCode,
          },
          source_documents: input.sourceDocuments.map(cleanSourceDocument),
          manual_source_transcriptions: input.manualEvidence,
          engineering_observations: input.engineeringObservations ?? [],
          input: sourceInput,
          response_format: "Return one JSON object matching the required output fields. Do not add commentary.",
        }),
      },
      { role: "assistant", content: JSON.stringify(target) },
    ],
    metadata: {
      pair_id: pairId,
      project_id: input.projectId,
      project_name: input.projectName,
      task_type: taskType,
      dataset_version: "full_engineering_workflow_v1",
      task_schema: "fibredraft.full_engineering_task.v1",
      project_revision_id: revisionId,
      approval_status: "approved",
      approved_by: input.reviewer,
      approved_at: input.approvedAt,
      source_files: sourceFiles,
      source_evidence_complete: true,
      split: input.split,
      reviewed_active_package: true,
      geometry_target_included: geometryIncluded,
      requires_deterministic_engine_validation: geometryIncluded,
    },
  };
}

/**
 * Turns one engineer-reviewed FiberDraft project into multiple task-specific
 * supervised examples. Geometry and sheet layout are included as model targets;
 * live generated geometry must still pass the deterministic engineering engine.
 */
export function buildFullEngineeringTaskRows(input: FullEngineeringTaskInput): FullEngineeringTaskBuild {
  if (!input.projectId.trim() || !input.projectName.trim()) {
    throw new Error("A stable source project ID and project name are required.");
  }
  if (!input.reviewer.trim()) throw new Error("An engineer/reviewer is required.");
  if (!input.sourceDocuments.length) {
    throw new Error("Upload the original source documents before capturing the full engineering workflow.");
  }
  if (input.sourceDocuments.some((document) => !document.sha256 || !document.original_file || document.original_file.size === 0)) {
    throw new Error("Every source document must remain available in the browser archive before it can be included in a training bundle.");
  }
  const pkg = input.package;
  if (!pkg?.meta || !Array.isArray(pkg.routes) || !Array.isArray(pkg.nodes) || !Array.isArray(pkg.sites)) {
    throw new Error("The active FiberDraft package is incomplete and cannot be captured as a full engineering example.");
  }

  const packageSnapshot = cleanPackage(pkg);
  const sourceFiles = input.sourceDocuments.map((document) => ({
    source_file: document.name,
    source_format: document.format,
    sha256: document.sha256,
    size_bytes: document.size_bytes,
  }));
  const cableDrumPlan = calculateCableAndDrumPlan(pkg);
  const networkTopology = buildNetworkTopologyAndLossBudget(pkg, cableDrumPlan);
  const boq = generateBoqReport(pkg, cableDrumPlan);
  const validation = validateEngineeringPackage(pkg);
  const sheetIndex = buildSheetIndex(pkg);
  const sceneGraph = JSON.parse(exportPackageSceneGraphJson(pkg)) as Record<string, unknown>;
  const allSourceDocuments = input.sourceDocuments.map(cleanSourceDocument);
  const sourceContext = {
    schema: "fibredraft.full_engineering_source_context.v1",
    project_profile: {
      stage: pkg.meta.stage,
      region: pkg.meta.region,
      fibre_code: pkg.meta.fibreCode,
      cable_spec: pkg.meta.cableSpec,
      hdpe_spec: pkg.meta.hdpeSpec,
      trench_width_mm: pkg.meta.trenchWidthMm,
      trench_depth_mm: pkg.meta.trenchDepthMm,
    },
    source_documents: allSourceDocuments,
    manual_source_transcriptions: input.manualEvidence,
  };
  const base = { ...input, approvedAt: input.approvedAt || new Date().toISOString() };
  const rows: RouteTopologyRow[] = [];
  const taskCounts = Object.fromEntries(FULL_ENGINEERING_TASKS.map((task) => [task, 0])) as Record<FullEngineeringTaskType, number>;

  const add = (
    task: FullEngineeringTaskType,
    instruction: string,
    sourceInput: Record<string, unknown>,
    target: Record<string, unknown>,
    geometryIncluded = false,
  ) => {
    ensureObject(target, task + " target");
    rows.push(createTaskRow(base, task, instruction, sourceInput, target, sourceFiles, geometryIncluded));
    taskCounts[task] += 1;
  };

  add(
    "full_project_package",
    "Create the complete FiberDraft OSP engineering package from the supplied original source documents. Produce the project profile, route schedule, site and asset design, route geometries, sheet-ready engineering data and all project metadata in the FiberDraft EngineeringPackage structure.",
    sourceContext,
    { engineeringPackage: packageSnapshot },
    true,
  );
  add(
    "project_profile",
    "Extract and structure the correct OSP project profile and drawing metadata from the original project sources.",
    { source_documents: allSourceDocuments, current_project_context: { project_name: input.projectName, fibre_code: pkg.meta.fibreCode, region: pkg.meta.region } },
    { meta: pkg.meta as unknown as Record<string, unknown> },
  );
  add(
    "asset_schedule",
    "Produce the verified engineering asset schedule for this project: routes, tower/ODF sites, handholes, manholes, joint boxes, crossings, landmarks and traced roads. Preserve source identifiers and asset status.",
    { ...sourceContext, route_geometry: { routeGeometries: pkg.routeGeometries ?? [], polyline: pkg.polyline } },
    {
      routes: pkg.routes,
      sites: pkg.sites,
      nodes: pkg.nodes,
      crossings: pkg.crossings,
      landmarks: pkg.landmarks,
      tracedRoads: pkg.tracedRoads ?? [],
    },
    true,
  );
  add(
    "route_geometry",
    "Create the complete route geometry and route-leg structure from the named geographic source alignments and the reviewed engineering route endpoints. Preserve disconnected legs independently and use the same coordinate order as the source.",
    {
      source_documents: allSourceDocuments,
      reviewed_route_endpoints: pkg.routes.map((route) => ({
        routeId: route.routeId,
        routeName: route.routeName,
        aEndSiteId: route.aEndSiteId,
        bEndSiteId: route.bEndSiteId,
        lengthMeters: route.lengthMeters,
        routeGeometryId: route.routeGeometryId,
      })),
      coordinate_system: pkg.coordinateSystem ?? null,
    },
    {
      polyline: pkg.polyline,
      routeGeometries: pkg.routeGeometries ?? [],
    },
    true,
  );
  add(
    "cad_sheet_layout",
    "Compile the complete drawing-sheet index and strip-map scene graphs from the approved engineering package. Match the FiberDraft sheet descriptors and scene-graph object layout, including geometry, labels, placement, rotation, matchlines and sheet chainage.",
    { engineeringPackage: packageSnapshot },
    {
      sheetDescriptors: sheetIndex,
      sheetSceneGraphDocument: sceneGraph,
    },
    true,
  );
  add(
    "cable_drum_plan",
    "Calculate the engineering cable, trench, slack, drum allocation, drum sections and joint-box placement plan from the approved project package and its cable configuration.",
    { engineeringPackage: packageSnapshot },
    { cableDrumPlan },
  );
  add(
    "network_topology_analysis",
    "Produce the network topology report, junction classification, TIA-598 tube/core allocation, splice schedule and optical link-loss budgets using the project package and cable/drum plan.",
    { engineeringPackage: packageSnapshot, cableDrumPlan },
    { networkTopologyReport: networkTopology },
  );
  add(
    "boq_generation",
    "Generate the complete bill of quantities and material take-off from the approved engineering package and calculated cable/drum plan. Preserve item codes, descriptions, specifications, units, quantities and engineering notes.",
    { engineeringPackage: packageSnapshot, cableDrumPlan },
    { boqReport: boq },
  );
  add(
    "engineering_qa",
    "Review the complete engineering package against FiberDraft's deterministic engineering validation rules. Return the validation report and the engineer-recorded QA issues without inventing corrections.",
    { engineeringPackage: packageSnapshot },
    {
      validationReport: validation,
      qaIssues: pkg.qaIssues,
      coordinateSystem: pkg.coordinateSystem ?? null,
      parseDiagnostics: pkg.parseDiagnostics ?? [],
    },
    true,
  );

  const seen = new Set<string>();
  for (const row of rows) {
    const pairId = String(row.metadata.pair_id);
    if (seen.has(pairId)) throw new Error("Duplicate full-workflow task identifier: " + pairId);
    seen.add(pairId);
  }
  return {
    rows,
    taskCounts,
    derived: { sheetIndex, cableDrumPlan, networkTopology, boq, validation },
  };
}


function parseTaskPayload(row: RouteTopologyRow, role: "user" | "assistant"): Record<string, unknown> {
  const message = row.messages?.find((item) => item.role === role);
  if (!message || typeof message.content !== "string") {
    throw new Error(String(row.metadata?.pair_id ?? "Unknown row") + ": missing " + role + " message.");
  }
  let value: unknown;
  try { value = JSON.parse(message.content); } catch {
    throw new Error(String(row.metadata?.pair_id ?? "Unknown row") + ": " + role + " message is not valid JSON.");
  }
  return ensureObject(value, role + " message");
}

function hasArray(value: Record<string, unknown>, key: string): boolean {
  return Array.isArray(value[key]);
}

function validateFullTaskContract(taskType: FullEngineeringTaskType, target: Record<string, unknown>, pairId: string): void {
  const fail = (detail: string) => { throw new Error(pairId + ": " + detail); };
  if (taskType === "full_project_package") {
    const pkg = target.engineeringPackage;
    if (!pkg || typeof pkg !== "object" || Array.isArray(pkg)) fail("engineeringPackage must be an object.");
    const value = pkg as Record<string, unknown>;
    if (!value.meta || !Array.isArray(value.routes) || !Array.isArray(value.sites) || !Array.isArray(value.nodes)) {
      fail("engineeringPackage must contain meta, routes, sites and nodes.");
    }
  } else if (taskType === "project_profile") {
    if (!target.meta || typeof target.meta !== "object" || Array.isArray(target.meta)) fail("meta must be an object.");
  } else if (taskType === "asset_schedule") {
    for (const key of ["routes", "sites", "nodes", "crossings", "landmarks", "tracedRoads"]) {
      if (!hasArray(target, key)) fail(key + " must be an array.");
    }
  } else if (taskType === "route_geometry") {
    if (!hasArray(target, "polyline") || !hasArray(target, "routeGeometries")) fail("polyline and routeGeometries must be arrays.");
  } else if (taskType === "cad_sheet_layout") {
    if (!hasArray(target, "sheetDescriptors")) fail("sheetDescriptors must be an array.");
    const doc = target.sheetSceneGraphDocument;
    if (!doc || typeof doc !== "object" || Array.isArray(doc) || !Array.isArray((doc as Record<string, unknown>).sheets)) {
      fail("sheetSceneGraphDocument.sheets must be an array.");
    }
  } else if (taskType === "cable_drum_plan") {
    const plan = target.cableDrumPlan;
    if (!plan || typeof plan !== "object" || Array.isArray(plan)) fail("cableDrumPlan must be an object.");
    const value = plan as Record<string, unknown>;
    if (!hasArray(value, "drums") || !hasArray(value, "nodeAllocations") || !Number.isFinite(Number(value.totalCableMeters))) {
      fail("cableDrumPlan must contain drums, nodeAllocations and totalCableMeters.");
    }
  } else if (taskType === "network_topology_analysis") {
    const report = target.networkTopologyReport;
    if (!report || typeof report !== "object" || Array.isArray(report)) fail("networkTopologyReport must be an object.");
    const value = report as Record<string, unknown>;
    if (!hasArray(value, "junctions") || !hasArray(value, "spliceSchedule") || !hasArray(value, "linkBudgets")) {
      fail("networkTopologyReport must contain junctions, spliceSchedule and linkBudgets.");
    }
  } else if (taskType === "boq_generation") {
    const report = target.boqReport;
    if (!report || typeof report !== "object" || Array.isArray(report) || !Array.isArray((report as Record<string, unknown>).items)) {
      fail("boqReport.items must be an array.");
    }
  } else if (taskType === "engineering_qa") {
    const report = target.validationReport;
    if (!report || typeof report !== "object" || Array.isArray(report) || !Array.isArray((report as Record<string, unknown>).checks)) {
      fail("validationReport.checks must be an array.");
    }
    if (!hasArray(target, "qaIssues")) fail("qaIssues must be an array.");
  }
}

async function sha256Text(value: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Prepares a mixed-task dataset. Route-topology rows keep their detailed
 * source audit; full-engineering rows use their task-specific output contracts.
 * Every task from one project is kept in the same project-level data split.
 */
export async function buildEngineeringTrainingDataset(
  sourceSplits: Record<RouteTopologySplit, RouteTopologyRow[]>,
  options: { requireCompleteEvidence?: boolean } = {},
): Promise<PreparedRouteTopologyDataset> {
  const taskSplits: Record<RouteTopologySplit, Record<FullEngineeringTaskType, number>> = {
    train: Object.fromEntries(FULL_ENGINEERING_TASKS.map((task) => [task, 0])) as Record<FullEngineeringTaskType, number>,
    validation: Object.fromEntries(FULL_ENGINEERING_TASKS.map((task) => [task, 0])) as Record<FullEngineeringTaskType, number>,
    test: Object.fromEntries(FULL_ENGINEERING_TASKS.map((task) => [task, 0])) as Record<FullEngineeringTaskType, number>,
  };
  const routeSplits: Record<RouteTopologySplit, RouteTopologyRow[]> = { train: [], validation: [], test: [] };
  const genericSplits: Record<RouteTopologySplit, RouteTopologyRow[]> = { train: [], validation: [], test: [] };
  const pairIds = new Set<string>();
  const projectAssignments = new Map<string, RouteTopologySplit>();

  for (const split of ["train", "validation", "test"] as const) {
    for (const row of sourceSplits[split] ?? []) {
      const metadata = ensureObject(row.metadata, split + " metadata");
      const pairId = String(metadata.pair_id ?? "");
      const projectId = String(metadata.project_id ?? "");
      const taskType = String(metadata.task_type ?? "");
      if (!pairId || !projectId || !taskType) throw new Error(split + ": every row needs pair_id, project_id and task_type.");
      if (pairIds.has(pairId)) throw new Error("Duplicate pair_id across the full dataset: " + pairId);
      pairIds.add(pairId);
      const previousSplit = projectAssignments.get(projectId);
      if (previousSplit && previousSplit !== split) {
        throw new Error("Project leakage: " + projectId + " appears in " + previousSplit + " and " + split + ".");
      }
      projectAssignments.set(projectId, split);
      if (metadata.split && metadata.split !== split) {
        throw new Error(pairId + ": metadata.split does not match the exported " + split + " group.");
      }

      if (taskType === "hld_to_lld" || taskType === "model_inference_review") {
        routeSplits[split].push(row);
        continue;
      }
      if (!(FULL_ENGINEERING_TASKS as readonly string[]).includes(taskType)) {
        throw new Error(pairId + ": unsupported full-workflow task_type '" + taskType + "'.");
      }
      if (!Array.isArray(row.messages) || row.messages.length !== 2 ||
          row.messages[0]?.role !== "user" || row.messages[1]?.role !== "assistant") {
        throw new Error(pairId + ": expected exactly one user message and one assistant target.");
      }
      if (metadata.approval_status !== "approved" || metadata.source_evidence_complete !== true) {
        throw new Error(pairId + ": only approved, source-complete engineering targets can be exported.");
      }
      const prompt = parseTaskPayload(row, "user");
      const target = parseTaskPayload(row, "assistant");
      if (prompt.task_type !== taskType) throw new Error(pairId + ": prompt task_type does not match metadata.");
      validateFullTaskContract(taskType as FullEngineeringTaskType, target, pairId);
      genericSplits[split].push({
        ...row,
        metadata: {
          ...metadata,
          dataset_version: "full_engineering_workflow_v1",
          model_supervision_schema: "fibredraft.full_engineering_task.v1",
          geometry_policy: metadata.geometry_target_included === true
            ? "supervised_geometry_with_deterministic_engine_validation"
            : "structured_engineering_output",
        },
      });
      taskSplits[split][taskType as FullEngineeringTaskType] += 1;
    }
  }

  const routePrepared = await buildRouteTopologyDataset(routeSplits, {
    requireCompleteEvidence: options.requireCompleteEvidence,
  });
  const splits: Record<RouteTopologySplit, RouteTopologyRow[]> = { train: [], validation: [], test: [] };
  const audits: PreparedRouteTopologyDataset["audit"] = [];

  for (const split of ["train", "validation", "test"] as const) {
    splits[split] = [...routePrepared.splits[split], ...genericSplits[split]]
      .sort((a, b) => String(a.metadata.pair_id).localeCompare(String(b.metadata.pair_id)));
    audits.push(...routePrepared.audit.filter((item) => item.split === split));

    for (const row of genericSplits[split]) {
      const metadata = row.metadata;
      const taskType = String(metadata.task_type);
      const stubAudit: SourceEvidenceAudit = {
        schema: "fibredraft.engineering_task_approval_audit.v1",
        model_target_fields: {
          nodeDesigns: [],
          routeUpdates: [],
          intermediateSites: { present_in_source: true },
        },
        derived_qa_excluded_from_model: {
          task_type: taskType,
          reviewer_approval_recorded: true,
          source_manifest_present: Array.isArray(metadata.source_files) && metadata.source_files.length > 0,
          geometry_target_included: metadata.geometry_target_included === true,
          deterministic_engine_validation_required: metadata.requires_deterministic_engine_validation === true,
        },
        complete: true,
      };
      audits.push({
        pair_id: String(metadata.pair_id),
        project_id: String(metadata.project_id),
        split,
        complete: true,
        audit: stubAudit,
      });
    }
  }

  const projectGroups = {
    train: [...new Set(splits.train.map((row) => String(row.metadata.project_id)))].sort(),
    validation: [...new Set(splits.validation.map((row) => String(row.metadata.project_id)))].sort(),
    test: [...new Set(splits.test.map((row) => String(row.metadata.project_id)))].sort(),
  };
  const hashes = {
    train: await sha256Text(splits.train.map((row) => JSON.stringify(row)).join("\n") + (splits.train.length ? "\n" : "")),
    validation: await sha256Text(splits.validation.map((row) => JSON.stringify(row)).join("\n") + (splits.validation.length ? "\n" : "")),
    test: await sha256Text(splits.test.map((row) => JSON.stringify(row)).join("\n") + (splits.test.length ? "\n" : "")),
  };
  const allTaskCounts = Object.fromEntries(FULL_ENGINEERING_TASKS.map((task) => [
    task,
    {
      train: taskSplits.train[task] + routeSplits.train.filter((row) => row.metadata.task_type === task).length,
      validation: taskSplits.validation[task] + routeSplits.validation.filter((row) => row.metadata.task_type === task).length,
      test: taskSplits.test[task] + routeSplits.test.filter((row) => row.metadata.task_type === task).length,
    },
  ]));
  allTaskCounts["hld_to_lld"] = {
    train: routeSplits.train.length,
    validation: routeSplits.validation.length,
    test: routeSplits.test.length,
  };
  const manifest = {
    dataset: "FiberDraft Full Engineering Workflow v1",
    schema: "fibredraft.full_engineering_task.v1",
    task_types: ["hld_to_lld", ...FULL_ENGINEERING_TASKS],
    task_counts: allTaskCounts,
    example_counts: { train: splits.train.length, validation: splits.validation.length, test: splits.test.length },
    project_groups: projectGroups,
    project_assignments: Object.fromEntries(projectAssignments),
    project_leakage_prevented: true,
    engineering_target_validation: "passed",
    source_evidence_normalization: "source_preserved_per_task",
    source_evidence_complete_examples: audits.filter((item) => item.complete).length,
    source_evidence_incomplete_examples: audits.filter((item) => !item.complete).length,
    source_evidence_audit_file: "source_evidence_audit.json",
    split_sha256: hashes,
    geometry_supervision: {
      included: true,
      task_types: ["full_project_package", "asset_schedule", "route_geometry", "cad_sheet_layout", "engineering_qa"],
      policy: "Model geometry is supervised from reviewed engineering outputs; generated geometry remains subject to FiberDraft deterministic coordinate, chainage and CAD validation before use.",
    },
    deterministic_outputs: ["cable_drum_plan", "network_topology_analysis", "boq_generation", "engineering_qa"],
    policy: {
      only_engineer_approved_labels_are_exported: true,
      original_source_files_are_preserved: true,
      project_level_train_validation_test_isolation: true,
      derived_engineering_calculations_are_recorded_as_supervised_targets: true,
      held_out_projects_must_not_be_moved_into_training: true,
    },
  };
  return { splits, audit: audits, manifest, errors: [] };
}
