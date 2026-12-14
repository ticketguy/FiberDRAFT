import type { EngineeringPackage, SheetDescriptor } from "../types/engineering";
import { summariseDrawingProcess } from "./drawingProcessEngine";
import { buildSheetIndex } from "./kmzParser";
import type { ExtractedSourceDocument, KmzSourceInventory, ScheduleFragment } from "./routeSourceIngestion";
import {
  buildArtifactEvidenceManifest,
  getArtifactRole,
  getDesignTargetDocuments,
  getModelInputDocuments,
  validateFullWorkflowArtifactRoles,
} from "./trainingDataContract";
import {
  buildRouteTopologyDataset,
  type PreparedRouteTopologyDataset,
  type RouteTopologyRow,
  type RouteTopologySplit,
  type SourceEvidenceAudit,
} from "./routeTopologyPipeline";

/**
 * Only model-planning/interpreting tasks belong in SFT.
 * Numeric calculations, exact GIS geometry and CAD compilation are deterministic
 * operations. They are deliberately not assistant targets in v2.
 */
export const FULL_ENGINEERING_TASKS = [
  "project_profile",
  "route_topology_plan",
  "asset_design_plan",
  "sheet_composition_plan",
  "drawing_process_plan",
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
  sheetIndex: SheetDescriptor[];
}

function cleanSourceDocument(document: ExtractedSourceDocument): Record<string, unknown> {
  const {
    original_file: _originalFile,
    visualAssets,
    visualSequence,
    kmz_inventory,
    ...metadata
  } = document;
  return {
    ...metadata,
    kmz_inventory_summary: kmz_inventory ? {
      document_name: kmz_inventory.document_name,
      folder_summary: kmz_inventory.folder_summary,
      total_length_m: kmz_inventory.total_length_m,
      disconnected_route_count: kmz_inventory.disconnected_route_count,
      coordinate_system: kmz_inventory.coordinate_system,
      diagnostic_count: kmz_inventory.parse_diagnostics.length,
      route_count: kmz_inventory.routes.length,
      traced_road_count: kmz_inventory.roads.length,
      site_count: kmz_inventory.sites.length,
      manhole_count: kmz_inventory.manholes.length,
      landmark_count: kmz_inventory.landmarks.length,
      crossing_count: kmz_inventory.crossings.length,
    } : undefined,
    // The visual order is part of the task; the target drawing/page relation is
    // evaluation metadata only and must not leak into the user prompt.
    visualSequence: visualSequence ? {
      groupId: visualSequence.groupId,
      index: visualSequence.index,
      viewKind: visualSequence.viewKind,
    } : undefined,
    visualAssets: visualAssets?.map(({
      blob: _blob,
      relatedOutputArtifactId: _relatedOutputArtifactId,
      relatedOutputPage: _relatedOutputPage,
      ...asset
    }) => asset),
  };
}


/**
 * Prompt-safe KMZ projection. The full road vertices remain in the saved local
 * inventory; model tasks receive route continuity, road endpoints and all
 * source-backed point assets with explicit evidence references.
 */
function kmzInventoryForModel(inventory: KmzSourceInventory) {
  return {
    file_name: inventory.file_name,
    document_name: inventory.document_name,
    folder_summary: inventory.folder_summary,
    total_length_m: inventory.total_length_m,
    disconnected_route_count: inventory.disconnected_route_count,
    bounds: inventory.bounds,
    coordinate_system: inventory.coordinate_system,
    parse_diagnostics: inventory.parse_diagnostics,
    routes: inventory.routes,
    traced_roads: inventory.roads.map((road) => ({
      id: road.id,
      source_ref: road.source_ref,
      name: road.name,
      description: road.description,
      folder_path: road.folder_path,
      vertex_count: road.vertex_count,
      start: road.coordinates_lon_lat[0] ?? null,
      end: road.coordinates_lon_lat[road.coordinates_lon_lat.length - 1] ?? null,
    })),
    sites: inventory.sites,
    manholes: inventory.manholes,
    landmarks: inventory.landmarks,
    crossings: inventory.crossings,
    duplicate_asset_groups: inventory.duplicate_asset_groups,
  };
}

function safeMediaName(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]/g, "_");
}

function getPromptVisualAssets(documents: ExtractedSourceDocument[], projectId: string) {
  return documents.flatMap((document) => (document.visualAssets ?? [])
    .filter((asset) => asset.blob.size > 0)
    .map((asset) => {
      const sequence = document.visualSequence;
      const group = sequence?.groupId || asset.sequenceGroupId || document.id;
      const index = sequence?.index ?? asset.sequenceIndex ?? asset.pageNumber ?? 1;
      const viewKind = sequence?.viewKind ?? (asset.kind === "drawing_page_render" ? "drawing_page" : "google_earth_overview");
      const mediaPath = "media/" + projectId + "/" + asset.sha256.slice(0, 12) + "_" + safeMediaName(asset.name);
      return {
        document,
        asset,
        mediaPath,
        group,
        index,
        viewKind,
      };
    }))
    .sort((a, b) => a.group.localeCompare(b.group) || a.index - b.index || a.asset.name.localeCompare(b.asset.name));
}

function messageTextContent(content: string | Array<Record<string, unknown>>): string {
  if (typeof content === "string") return content;
  return content
    .filter((block) => block.type === "text" && typeof block.text === "string")
    .map((block) => String(block.text))
    .join("\n");
}

function ensureObject(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(label + " must be a JSON object.");
  }
  return value as Record<string, unknown>;
}

function parsedPackageRevision(pkg: EngineeringPackage): string {
  const timestamp = Date.parse(pkg.updatedAt || "");
  return Number.isFinite(timestamp)
    ? timestamp.toString(36)
    : String(pkg.revisionLabel || "initial").toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 24);
}

function createTaskRow(args: {
  input: FullEngineeringTaskInput;
  taskType: FullEngineeringTaskType;
  instruction: string;
  modelInputDocuments: ExtractedSourceDocument[];
  targetDocuments: ExtractedSourceDocument[];
  sourceInput: Record<string, unknown>;
  target: Record<string, unknown>;
}): RouteTopologyRow {
  const { input, taskType, instruction, modelInputDocuments, targetDocuments, sourceInput, target } = args;
  const revisionId = parsedPackageRevision(input.package);
  const pairId = input.projectId + "-" + taskType + "-" + revisionId;
  const sourceManifest = buildArtifactEvidenceManifest(modelInputDocuments);
  const targetManifest = buildArtifactEvidenceManifest(targetDocuments);
  const sourceArtifactIds = modelInputDocuments.map((document) => document.id);
  const targetArtifactIds = targetDocuments.map((document) => document.id);
  const targetInputLeakageCheck = sourceArtifactIds.every((id) => !targetArtifactIds.includes(id));

  if (!targetInputLeakageCheck) {
    throw new Error(pairId + ": an artifact cannot be both model input and design target.");
  }

  // Only source-side artifacts enter messages. Output drawings are kept as
  // target evidence in metadata and in the portable source bundle.
  const visualAssets = getPromptVisualAssets(modelInputDocuments, input.projectId);
  const prompt = {
    schema: "fibredraft.full_engineering_task_prompt.v3_multimodal",
    task_type: taskType,
    instruction,
    source_artifacts: modelInputDocuments.map(cleanSourceDocument),
    visual_sequence_instructions: visualAssets.map((item) => ({
      asset_id: item.asset.id,
      sequence_group: item.group,
      sequence_index: item.index,
      view_kind: item.viewKind,
      media_path: item.mediaPath,
      source_artifact_id: item.document.id,
      source_reference: item.asset.pageNumber ? "page " + item.asset.pageNumber : item.document.name,
    })),
    manual_source_transcriptions: input.manualEvidence.filter((fragment) =>
      modelInputDocuments.some((document) => document.name === fragment.source_file)
    ),
    engineering_observations: input.engineeringObservations ?? [],
    input: sourceInput,
    response_format: modelInputDocuments.some((document) => Boolean(document.kmz_inventory?.routes.length))
      ? "Return one JSON object matching the task contract. Prefer the native KMZ/KML route geometries and typed feature inventory as the geographic source of truth. Use images only as supplementary context; never reconstruct or replace source geometry from screenshots when native route geometry exists. Preserve independent/disconnected route parts and every source reference. Do not invent coordinates, measurements, chainage, cable quantities, optical-loss values, material quantities, or CAD geometry. Select or describe engineering intent only."
      : "Return one JSON object matching the task contract. Use ordered source images only as supplementary visual evidence where available. Do not invent coordinates, measurements, chainage, cable quantities, optical-loss values, material quantities, or CAD geometry. Select or describe engineering intent only.",
  };
  const userText = JSON.stringify(prompt);
  const userContent: string | Array<Record<string, unknown>> = visualAssets.length
    ? [
        { type: "text", text: userText },
        ...visualAssets.map((item) => ({
          type: "image",
          image: item.mediaPath,
          alt: item.asset.name,
          sequence_group: item.group,
          sequence_index: item.index,
          view_kind: item.viewKind,
          source_artifact_id: item.document.id,
        })),
      ]
    : userText;

  return {
    messages: [
      { role: "user", content: userContent },
      { role: "assistant", content: JSON.stringify(target) },
    ],
    metadata: {
      pair_id: pairId,
      project_id: input.projectId,
      project_name: input.projectName,
      task_type: taskType,
      dataset_version: "full_engineering_workflow_v2",
      task_schema: "fibredraft.model_planning_task.v2",
      project_revision_id: revisionId,
      capture_status: "candidate",
      review_status: "needs_engineering_review",
      approval_status: "candidate",
      captured_by: input.reviewer,
      captured_at: input.approvedAt || new Date().toISOString(),
      approved_by: null,
      approved_at: null,
      source_artifact_manifest: sourceManifest,
      target_artifact_manifest: targetManifest,
      source_artifact_ids: sourceArtifactIds,
      target_artifact_ids: targetArtifactIds,
      source_artifact_roles: modelInputDocuments.map((document) => getArtifactRole(document)),
      target_artifact_roles: targetDocuments.map((document) => getArtifactRole(document)),
      visual_sequence_manifest: modelInputDocuments.filter((document) => (document.visualAssets ?? []).length > 0).map((document) => ({
        source_artifact_id: document.id,
        sequence: document.visualSequence ?? null,
        assets: (document.visualAssets ?? []).map(({ blob: _blob, ...asset }) => asset),
        related_output_artifact_id: document.visualSequence?.relatedOutputArtifactId ?? null,
        related_output_page: document.visualSequence?.relatedOutputPage ?? null,
      })),
      model_visual_assets: visualAssets.map((item) => ({
        media_path: item.mediaPath,
        source_artifact_id: item.document.id,
        asset_id: item.asset.id,
        sequence_group: item.group,
        sequence_index: item.index,
        view_kind: item.viewKind,
      })),
      target_input_leakage_check: targetInputLeakageCheck ? "passed" : "failed",
      source_evidence_complete: false,
      reviewed_task_scope: false,
      structural_contract_validation: "passed",
      engineering_validation: "not_run",
      split: input.split,
    },
  };
}

function validatePlanningTarget(
  taskType: FullEngineeringTaskType,
  target: Record<string, unknown>,
  pairId: string,
): void {
  const fail = (message: string) => { throw new Error(pairId + ": " + message); };
  if (taskType === "project_profile") {
    const profile = target.profile;
    if (!profile || typeof profile !== "object" || Array.isArray(profile) || Object.keys(profile as object).length < 3) {
      fail("profile must contain a non-empty structured project profile.");
    }
  } else if (taskType === "route_topology_plan") {
    const routes = target.routes;
    if (!Array.isArray(routes) || routes.length === 0) fail("routes must be a non-empty array.");
    const routeRows = routes as unknown[];
    for (const [index, route] of routeRows.entries()) {
      if (!route || typeof route !== "object" ||
          !String((route as Record<string, unknown>).routeId ?? "").trim() ||
          !String((route as Record<string, unknown>).aEndSiteId ?? "").trim() ||
          !String((route as Record<string, unknown>).bEndSiteId ?? "").trim()) {
        fail("route " + (index + 1) + " must preserve its route ID and directed endpoint site IDs.");
      }
    }
  } else if (taskType === "asset_design_plan") {
    for (const key of ["sites", "nodes", "crossings", "landmarks"]) {
      if (!Array.isArray(target[key])) fail(key + " must be an array.");
    }
    if ((target.sites as unknown[]).length + (target.nodes as unknown[]).length === 0) {
      fail("asset design plan cannot contain only empty placeholder arrays.");
    }
  } else if (taskType === "drawing_process_plan") {
    const plans = Array.isArray(target.drawingProcessPlans)
      ? target.drawingProcessPlans as unknown[]
      : target.drawingProcessPlan ? [target.drawingProcessPlan] : [];
    if (plans.length === 0) fail("drawingProcessPlans must include at least one reviewed sheet plan.");
    for (const [planIndex, rawPlan] of plans.entries()) {
      if (!rawPlan || typeof rawPlan !== "object") fail("drawing process plan " + (planIndex + 1) + " must be an object.");
      const plan = rawPlan as Record<string, unknown>;
      const layers = plan.layers;
      const operations = plan.operations;
      if (!Array.isArray(layers) || layers.length < 2) {
        fail("drawing process plan " + (planIndex + 1) + " must include an ordered layer stack.");
      }
      if (!Array.isArray(operations) || operations.length === 0) {
        fail("drawing process plan " + (planIndex + 1) + " must include ordered drawing operations.");
      }
      const layerIds = new Set<string>();
      for (const [index, layer] of (layers as unknown[]).entries()) {
        if (!layer || typeof layer !== "object") fail("drawing layer " + (index + 1) + " must be an object.");
        const item = layer as Record<string, unknown>;
        const id = String(item.id ?? "");
        const order = Number(item.order);
        if (!id || layerIds.has(id) || !Number.isInteger(order) || order < 1) {
          fail("drawing layers must have unique IDs and positive integer stacking order.");
        }
        layerIds.add(id);
        if (!String(item.name ?? "").trim()) fail("every drawing layer needs an English name.");
      }
      let previousIndex = -1;
      for (const [index, operation] of (operations as unknown[]).entries()) {
        if (!operation || typeof operation !== "object") fail("drawing operation " + (index + 1) + " must be an object.");
        const item = operation as Record<string, unknown>;
        const operationIndex = Number(item.index);
        if (!Number.isInteger(operationIndex) || operationIndex <= previousIndex) {
          fail("drawing operations must have strictly increasing sequence indexes.");
        }
        previousIndex = operationIndex;
        if (!layerIds.has(String(item.layerId ?? ""))) {
          fail("drawing operation " + (index + 1) + " references an unknown layer.");
        }
        if (!String(item.kind ?? "").startsWith("draw-")) {
          fail("drawing operation " + (index + 1) + " must declare a drawing operation kind.");
        }
      }
    }
  } else if (taskType === "sheet_composition_plan") {
    const sheets = target.sheetDescriptors;
    if (!Array.isArray(sheets) || sheets.length < 2) fail("sheetDescriptors must contain the cover/legend/map or other project sheet sequence.");
    const sheetRows = sheets as unknown[];
    const seen = new Set<number>();
    for (const [index, sheet] of sheetRows.entries()) {
      if (!sheet || typeof sheet !== "object") fail("sheet descriptor " + (index + 1) + " must be an object.");
      const number = Number((sheet as Record<string, unknown>).sheetNumber);
      if (!Number.isInteger(number) || number < 1 || seen.has(number)) fail("sheet descriptors must have unique positive sheet numbers.");
      seen.add(number);
    }
  }
}

function parseTaskPayload(row: RouteTopologyRow, role: "user" | "assistant"): Record<string, unknown> {
  const message = row.messages?.find((item) => item.role === role);
  if (!message) throw new Error(String(row.metadata?.pair_id ?? "Unknown row") + ": missing " + role + " message.");
  const text = messageTextContent(message.content);
  if (!text) throw new Error(String(row.metadata?.pair_id ?? "Unknown row") + ": " + role + " message has no text payload.");
  let value: unknown;
  try { value = JSON.parse(text); } catch {
    throw new Error(String(row.metadata?.pair_id ?? "Unknown row") + ": " + role + " message is not valid JSON.");
  }
  return ensureObject(value, role + " payload");
}

export function validateFullEngineeringTaskContract(row: RouteTopologyRow): void {
  const pairId = String(row.metadata?.pair_id ?? "Unknown row");
  const taskType = String(row.metadata?.task_type ?? "") as FullEngineeringTaskType;
  if (!(FULL_ENGINEERING_TASKS as readonly string[]).includes(taskType)) {
    throw new Error(pairId + ": unsupported v2 planning task.");
  }
  const prompt = parseTaskPayload(row, "user");
  const target = parseTaskPayload(row, "assistant");
  if (prompt.task_type !== taskType) throw new Error(pairId + ": prompt and metadata task_type do not match.");
  validatePlanningTarget(taskType, target, pairId);

  const forbiddenKeys = new Set([
    "lat", "lon", "latitude", "longitude", "polyline", "coordinates", "geometry",
    "utm_easting", "utm_northing", "easting", "northing", "intervalmeters",
    "cumulativemeters", "lengthmeters", "borelengthmeters", "chainage", "cablemeters",
    "totalcablemeters", "loss1310db", "loss1550db", "spliceLossDb".toLowerCase(),
    "connectorlossdb", "safetymargindb", "quantity",
  ]);
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) { value.forEach(walk); return; }
    if (!value || typeof value !== "object") return;
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      if (forbiddenKeys.has(key.toLowerCase())) {
        throw new Error(pairId + ": planning target contains deterministic geometry/calculation field '" + key + "'.");
      }
      walk(child);
    }
  };
  walk(target);

  const sourceIds = row.metadata.source_artifact_ids;
  const targetIds = row.metadata.target_artifact_ids;
  if (!Array.isArray(sourceIds) || sourceIds.length === 0) {
    throw new Error(pairId + ": source artifact IDs are required.");
  }
  if (!Array.isArray(targetIds) || targetIds.length === 0) {
    throw new Error(pairId + ": approved design-output artifact IDs are required.");
  }
  const sourceSet = new Set(sourceIds.map(String));
  if (targetIds.some((id) => sourceSet.has(String(id)))) {
    throw new Error(pairId + ": source/target artifact leakage detected.");
  }
  const sourceRoles = row.metadata.source_artifact_roles;
  const targetRoles = row.metadata.target_artifact_roles;
  if (!Array.isArray(sourceRoles) || sourceRoles.length === 0 ||
      sourceRoles.some((role: unknown) => !["design_input", "change_request", "survey_evidence", "reference_standard"].includes(String(role)))) {
    throw new Error(pairId + ": invalid model-input artifact roles.");
  }
  if (!Array.isArray(targetRoles) || targetRoles.length === 0 ||
      targetRoles.some((role: unknown) => role !== "design_output")) {
    throw new Error(pairId + ": only approved design-output artifacts may serve as targets.");
  }
  if (row.metadata.target_input_leakage_check !== "passed") {
    throw new Error(pairId + ": target/input leakage check has not passed.");
  }
  const promptContent = row.messages.find((message) => message.role === "user")?.content ?? "";
  const promptText = messageTextContent(promptContent);
  const targetManifest = Array.isArray(row.metadata.target_artifact_manifest) ? row.metadata.target_artifact_manifest as Array<Record<string, unknown>> : [];
  for (const artifact of targetManifest) {
    for (const sensitiveRef of [artifact.artifact_id, artifact.sha256, artifact.filename]) {
      if (typeof sensitiveRef === "string" && sensitiveRef.length > 0 && promptText.includes(sensitiveRef)) {
        throw new Error(pairId + ": design-output artifact reference leaked into the model prompt.");
      }
    }
  }
}

/**
 * Captures four model-planning targets from a reviewed package while keeping
 * deterministic calculations out of assistant replies. The project and source
 * artifacts are not considered approved merely because capture was requested:
 * every generated row starts as a candidate and requires task-scoped review.
 */
export function buildFullEngineeringTaskRows(input: FullEngineeringTaskInput): FullEngineeringTaskBuild {
  if (!input.projectId.trim() || !input.projectName.trim()) {
    throw new Error("A stable source project ID and project name are required.");
  }
  if (!input.reviewer.trim()) throw new Error("An engineer/reviewer is required.");
  const roleCheck = validateFullWorkflowArtifactRoles(input.sourceDocuments);
  if (roleCheck.errors.length) throw new Error(roleCheck.errors.join("\n"));

  const pkg = input.package;
  if (!pkg?.meta || !Array.isArray(pkg.routes) || !Array.isArray(pkg.nodes) || !Array.isArray(pkg.sites)) {
    throw new Error("The active FiberDraft package is incomplete and cannot be captured as a planning example.");
  }
  const modelInputDocuments = roleCheck.modelInputs;
  const targetDocuments = roleCheck.designTargets;
  const sourceContext = {
    source_alignment_records: modelInputDocuments.flatMap((document) => document.alignments),
    source_site_identifiers: [...new Set(modelInputDocuments.flatMap((document) => document.named_site_ids))],
    source_schedule_fragments: modelInputDocuments.flatMap((document) => document.schedules),
    source_kmz_inventories: modelInputDocuments.flatMap((document) => document.kmz_inventory
      ? [{
          source_file: document.name,
          source_sha256: document.sha256,
          inventory: kmzInventoryForModel(document.kmz_inventory),
        }]
      : []),
  };
  const base = { ...input, approvedAt: input.approvedAt || new Date().toISOString() };
  const sheetIndex = buildSheetIndex(pkg);
  const taskCounts = Object.fromEntries(FULL_ENGINEERING_TASKS.map((task) => [task, 0])) as Record<FullEngineeringTaskType, number>;
  const rows: RouteTopologyRow[] = [];

  const add = (
    taskType: FullEngineeringTaskType,
    instruction: string,
    sourceInput: Record<string, unknown>,
    target: Record<string, unknown>,
  ) => {
    ensureObject(target, taskType + " target");
    const row = createTaskRow({
      input: base,
      taskType,
      instruction,
      modelInputDocuments,
      targetDocuments,
      sourceInput,
      target,
    });
    validateFullPlanningTaskTarget(row);
    rows.push(row);
    taskCounts[taskType] += 1;
  };

  add(
    "project_profile",
    "Interpret the supplied project sources and return the project profile fields that are explicitly supported by the evidence. Preserve uncertainty and do not invent missing client, contractor, fibre, cable, duct, or construction specifications.",
    sourceContext,
    {
      profile: {
        stage: pkg.meta.stage,
        region: pkg.meta.region,
        fibreCode: pkg.meta.fibreCode,
        clientName: pkg.meta.clientName,
        partnerName: pkg.meta.partnerName,
        contractorName: pkg.meta.contractorName,
        cableSpec: pkg.meta.cableSpec,
        hdpeSpec: pkg.meta.hdpeSpec,
        trenchDepthMm: pkg.meta.trenchDepthMm,
        trenchWidthMm: pkg.meta.trenchWidthMm,
        titleBlockStyle: pkg.meta.titleBlockStyle,
        draftingStyle: pkg.meta.draftingStyle,
        nodePrefix: pkg.meta.nodePrefix,
        distributionStyle: pkg.meta.distributionStyle,
      },
    },
  );
  add(
    "route_topology_plan",
    "Interpret the source route evidence and produce the approved directed route graph. Preserve each independent route leg, endpoint identity, route name, and network relationships. Do not generate coordinates, lengths, chainage, or geometry.",
    sourceContext,
    {
      routes: pkg.routes.map((route) => ({
        routeId: route.routeId,
        routeName: route.routeName,
        aEndSiteId: route.aEndSiteId,
        bEndSiteId: route.bEndSiteId,
        cableType: route.cableType,
        routeGeometryId: route.routeGeometryId,
      })),
    },
  );
  add(
    "asset_design_plan",
    "Interpret the source evidence and return the approved asset-design intent: site roles, chamber/manhole/handhole identities and types, joint locations, crossing methods/specifications, and landmark associations. Do not generate coordinates, chainage, distances, or material quantities.",
    sourceContext,
    {
      sites: pkg.sites.map((site) => ({
        siteId: site.siteId,
        displayCode: site.displayCode,
        role: site.role,
        hasOdf: site.hasOdf,
        nearNodeId: site.nearNodeId,
        assetStatus: site.assetStatus,
      })),
      nodes: pkg.nodes.map((node) => ({
        id: node.id,
        nodeType: node.nodeType,
        isJointBox: node.isJointBox,
        jointCode: node.jointCode,
        jointSerial: node.jointSerial,
        roadName: node.roadName,
        sheetGroup: node.sheetGroup,
        routeGeometryId: node.routeGeometryId,
        assetStatus: node.assetStatus,
      })),
      crossings: pkg.crossings.map((crossing) => ({
        id: crossing.id,
        afterNodeId: crossing.afterNodeId,
        pvcSpec: crossing.pvcSpec,
        hdpeSpec: crossing.hdpeSpec,
        crossingKind: crossing.crossingKind,
        method: crossing.method,
        sleeve: crossing.sleeve,
        assetStatus: crossing.assetStatus,
      })),
      landmarks: pkg.landmarks.map((landmark) => ({
        id: landmark.id,
        name: landmark.name,
        category: landmark.category,
        nearNodeId: landmark.nearNodeId,
        side: landmark.side,
        confirmed: landmark.confirmed,
        assetStatus: landmark.assetStatus,
      })),
    },
  );
  add(
    "sheet_composition_plan",
    "Describe the approved drawing package structure: sheet sequence, sheet types, titles, strip-map grouping, and continuation/matchline relationships. Do not reproduce scene-graph coordinates or CAD object placements; FiberDraft's deterministic renderer compiles those.",
    sourceContext,
    {
      sheetDescriptors: sheetIndex.map((sheet) => ({
        sheetNumber: sheet.sheetNumber,
        totalSheets: sheet.totalSheets,
        kind: sheet.kind,
        title: sheet.title,
        subtitle: sheet.subtitle,
        stripGroupIndex: sheet.stripGroupIndex,
        matchIn: sheet.matchIn,
        matchOut: sheet.matchOut,
      })),
    },
  );

  // Drawing-process targets are layer/operation intent only. Exact geometry remains
  // the responsibility of the deterministic CAD scene compiler.
  const approvedDrawingTraces = (pkg.drawingProcessTraces ?? []).filter((trace) =>
    trace.approvalStatus === "engineer_approved" &&
    trace.sourcePackageUpdatedAt === pkg.updatedAt &&
    trace.approvedBy?.trim() &&
    trace.approvedAt?.trim() &&
    trace.approvalNote?.trim()
  );
  if (approvedDrawingTraces.length > 0) {
    add(
      "drawing_process_plan",
      "Study the ordered geographical input views and produce the drawing-process plan for each reviewed strip-map sheet: layer names and stacking order, operation categories, object classes, and dependencies between drawing phases. Do not generate coordinates, pixel positions, route geometry, chainage, dimensions, or CAD paths. The deterministic scene compiler resolves all exact geometry. Explain how the drawing is constructed from the source evidence, not how to reproduce the finished page as a flattened image.",
      {
        sourceContext,
        sheets: approvedDrawingTraces.map((trace) => ({
          sheetGroup: trace.sheetGroup,
          sheetNumber: trace.sheetNumber,
          sheetTitle: trace.sheetTitle,
        })),
      },
      {
        drawingProcessPlans: approvedDrawingTraces.map((trace) =>
          summariseDrawingProcess(trace, pkg.drawingGestureEvents ?? [])
        ),
      },
    );
  }

  const seen = new Set<string>();
  for (const row of rows) {
    const pairId = String(row.metadata.pair_id);
    if (seen.has(pairId)) throw new Error("Duplicate full-workflow task identifier: " + pairId);
    seen.add(pairId);
  }
  return { rows, taskCounts, sheetIndex };
}

/** Alias retained for the capture builder's internal structural check. */
function validateFullPlanningTaskTarget(row: RouteTopologyRow): void {
  validateFullEngineeringTaskContract(row);
}

/**
 * Prepares a mixed v2 dataset. Legacy route-topology extraction rows remain
 * supported, while new full-workflow rows must have passed task-scoped review.
 */
export async function buildEngineeringTrainingDataset(
  sourceSplits: Record<RouteTopologySplit, RouteTopologyRow[]>,
  options: { requireCompleteEvidence?: boolean } = {},
): Promise<PreparedRouteTopologyDataset> {
  const taskCounts: Record<RouteTopologySplit, Record<FullEngineeringTaskType, number>> = {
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
        if (!Array.isArray(metadata.source_artifact_roles) || metadata.source_artifact_roles.length === 0) {
          throw new Error(pairId + ": source artifact roles are missing. Re-capture this legacy row after classifying its files.");
        }
        if (metadata.source_artifact_roles.some((role: unknown) => !["design_input", "change_request", "survey_evidence", "reference_standard"].includes(String(role)))) {
          throw new Error(pairId + ": output/reference artifacts must not be included in an HLD-to-LLD model input.");
        }
        routeSplits[split].push(row);
        continue;
      }

      if (!(FULL_ENGINEERING_TASKS as readonly string[]).includes(taskType)) {
        throw new Error(pairId + ": unsupported task_type '" + taskType + "'. Legacy numeric calculation targets must not be used for v2 SFT.");
      }
      if (!Array.isArray(row.messages) || row.messages.length !== 2 ||
          row.messages[0]?.role !== "user" || row.messages[1]?.role !== "assistant") {
        throw new Error(pairId + ": expected exactly one user message and one assistant target.");
      }
      if (metadata.approval_status !== "approved" ||
          metadata.source_evidence_complete !== true ||
          metadata.reviewed_task_scope !== true ||
          !String(metadata.approved_by ?? "").trim() ||
          !String(metadata.approved_at ?? "").trim()) {
        throw new Error(pairId + ": candidate rows require explicit task-scoped engineer review before export.");
      }
      validateFullEngineeringTaskContract(row);
      const prompt = parseTaskPayload(row, "user");
      const target = parseTaskPayload(row, "assistant");
      if (prompt.task_type !== taskType) throw new Error(pairId + ": prompt task_type does not match metadata.");
      genericSplits[split].push({
        ...row,
        metadata: {
          ...metadata,
          dataset_version: "full_engineering_workflow_v2",
          model_supervision_schema: "fibredraft.model_planning_task.v2",
          deterministic_calculation_targets_included: false,
        },
      });
      taskCounts[split][taskType as FullEngineeringTaskType] += 1;
      void target;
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
      const audit: SourceEvidenceAudit = {
        schema: "fibredraft.engineering_task_approval_audit.v2",
        model_target_fields: {
          nodeDesigns: [],
          routeUpdates: [],
          intermediateSites: { present_in_source: false },
        },
        derived_qa_excluded_from_model: {
          task_type: taskType,
          reviewer_approval_recorded: true,
          engineer_reviewed_task_scope: true,
          source_artifact_manifest_present: Array.isArray(metadata.source_artifact_manifest) && metadata.source_artifact_manifest.length > 0,
          target_artifact_manifest_present: Array.isArray(metadata.target_artifact_manifest) && metadata.target_artifact_manifest.length > 0,
          target_input_leakage_check: metadata.target_input_leakage_check === "passed",
          deterministic_calculation_targets_included: false,
        },
        complete: true,
      };
      audits.push({
        pair_id: String(metadata.pair_id),
        project_id: String(metadata.project_id),
        split,
        complete: true,
        audit,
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
      train: taskCounts.train[task],
      validation: taskCounts.validation[task],
      test: taskCounts.test[task],
    },
  ]));
  allTaskCounts["hld_to_lld"] = {
    train: routeSplits.train.length,
    validation: routeSplits.validation.length,
    test: routeSplits.test.length,
  };
  const manifest = {
    dataset: "FiberDraft Model Planning Workflow v2",
    schema: "fibredraft.model_planning_task.v2",
    task_types: ["hld_to_lld", ...FULL_ENGINEERING_TASKS],
    task_counts: allTaskCounts,
    example_counts: { train: splits.train.length, validation: splits.validation.length, test: splits.test.length },
    project_groups: projectGroups,
    project_assignments: Object.fromEntries(projectAssignments),
    project_leakage_prevented: true,
    source_evidence_complete_examples: audits.filter((item) => item.complete).length,
    source_evidence_incomplete_examples: audits.filter((item) => !item.complete).length,
    split_sha256: hashes,
    deterministic_tools: [
      "crs_and_route_geometry",
      "chainage_and_asset_geometry",
      "cable_and_drum_calculation",
      "network_topology_and_splice_allocation",
      "optical_link_budget",
      "boq_material_takeoff",
      "cad_sheet_compilation",
      "engineering_qa",
    ],
    policy: {
      only_engineer_approved_task_scopes_are_exported: true,
      output_artifacts_are_never_model_inputs: true,
      numeric_engineering_calculations_are_not_sft_targets: true,
      project_level_train_validation_test_isolation: true,
      candidate_rows_are_excluded: true,
    },
  };
  return { splits, audit: audits, manifest, errors: [] };
}

async function sha256Text(value: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
