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
import type { RouteTopologyRow, RouteTopologySplit } from "./routeTopologyPipeline";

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
  const pairId = input.projectId + "-" + taskType;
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
