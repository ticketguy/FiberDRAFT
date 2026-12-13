import JSZip from 'jszip';
import { EngineeringPackage } from '../types/engineering';
import { OSP_DESIGN_KNOWLEDGE_BASE } from './designKnowledgeBase';
import { buildSheetIndex } from './kmzParser';
import {
  buildNetworkTopologyAndLossBudget,
  calculateCableAndDrumPlan,
  generateBoqReport,
} from './ospEngineering';
import { exportPackageSceneGraphJson, validateEngineeringPackage } from './utmGeometry';
import { REFERENCE_BLUEPRINTS } from '../data/referenceCorpus';

export type DatasetSplit = 'train' | 'validation' | 'test';
export type TrainingExportFormat = 'chat_jsonl' | 'gemini_sft';

export interface TrainingTaskSelection {
  includeDesignAndAssets: boolean;
  includeCadDiagrams: boolean;
  includeEngineeringCalculations: boolean;
  includeDomainKnowledge: boolean;
}

export interface TrainingProjectEntry {
  id: string;
  source: 'active' | 'saved' | 'reference' | 'model_draft';
  originKind: 'hand_original' | 'model_generated' | 'engineer_edited';
  pkg: EngineeringPackage;
  split: DatasetSplit;
  selected: boolean;
  attachedFiles?: File[];
}

export interface ModelDraftSnapshot {
  id: string;
  projectId: string;
  projectTitle: string;
  fibreCode: string;
  capturedAt: string;
  modelName: string;
  action: 'generate_from_kmz' | 'refine_with_prompt';
  promptBrief?: string;
  draftPackage: EngineeringPackage;
}

export interface ModelVsOriginalPair {
  id: string;
  label: string;
  autoCaptured: boolean;
  split: DatasetSplit;
  modelDraft: EngineeringPackage;
  handOriginal: EngineeringPackage;
  modelSourceLabel: string;
  originalSourceLabel: string;
}

export interface PackageDiffItem {
  area: 'meta' | 'route' | 'node' | 'crossing' | 'landmark' | 'cad_edit';
  targetId: string;
  change: string;
  modelValue: unknown;
  originalValue: unknown;
}

export interface PackageComparisonSummary {
  totalDifferences: number;
  countsByArea: Record<PackageDiffItem['area'], number>;
  items: PackageDiffItem[];
}

export interface GeneratedTrainingRow {
  pairId: string;
  projectId: string;
  projectTitle: string;
  taskType: string;
  split: DatasetSplit;
  prompt: Record<string, unknown>;
  target: Record<string, unknown>;
  jsonlRecord: Record<string, unknown>;
}

export interface GeneratedPreferenceRow {
  pairId: string;
  label: string;
  split: DatasetSplit;
  diffCount: number;
  refinementSftRow: GeneratedTrainingRow;
  dpoRecord: Record<string, unknown>;
}

export interface DirectTrainingDataset {
  format: TrainingExportFormat;
  splits: Record<DatasetSplit, GeneratedTrainingRow[]>;
  comparisonRows: GeneratedPreferenceRow[];
  taskCounts: Record<string, number>;
  projectSplits: Record<DatasetSplit, string[]>;
  totalRows: number;
  manifest: Record<string, unknown>;
}

const MODEL_DRAFTS_STORAGE_KEY = 'fibredraft_model_drafts_v1';
const MAX_STORED_MODEL_DRAFTS = 12;

const SYSTEM_INSTRUCTION =
  'You are FibreDraft OSP Engineering Model — an expert Telecom Outside Plant (OSP) Fibre Optic Engineer and CAD Diagram Drafter. Given raw corridor geometry, site coordinates, traced roads, pinned landmarks, and specifications, you design complete FTTS fibre networks, place chambers and drum-boundary joint boxes, specify crossings, author CAD strip-map & single-line diagram blueprints, compute optical loss/drum/BoQ schedules, and audit engineering QA without ever inventing coordinates or unverified field data.';

function slugify(value: string): string {
  const cleaned = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned.slice(0, 48) || 'project';
}

function cleanPackageSnapshot(pkg: EngineeringPackage): Record<string, unknown> {
  const cloned = JSON.parse(JSON.stringify(pkg)) as Record<string, unknown>;
  delete cloned.id;
  delete cloned.updatedAt;
  return cloned;
}

// --- Browser storage for auto-captured AI model drafts (for Model vs. Hand-Made comparison) ---

export function listModelDraftSnapshots(): ModelDraftSnapshot[] {
  try {
    const raw = localStorage.getItem(MODEL_DRAFTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is ModelDraftSnapshot =>
        Boolean(item && item.id && item.projectId && item.draftPackage?.meta)
    );
  } catch {
    return [];
  }
}

export function saveModelDraftSnapshot(
  pkg: EngineeringPackage,
  action: ModelDraftSnapshot['action'],
  modelName: string,
  promptBrief?: string
): ModelDraftSnapshot[] {
  const existing = listModelDraftSnapshots();
  const snapshot: ModelDraftSnapshot = {
    id: `draft-${pkg.id}-${Date.now().toString(36)}`,
    projectId: pkg.id,
    projectTitle: pkg.meta.projectTitle || pkg.meta.fibreCode || 'Untitled Project',
    fibreCode: pkg.meta.fibreCode || '',
    capturedAt: new Date().toISOString(),
    modelName: modelName || 'gemini-default',
    action,
    promptBrief: promptBrief?.trim() || undefined,
    draftPackage: JSON.parse(JSON.stringify(pkg)),
  };

  // Keep the latest draft per projectId first, plus history up to MAX_STORED_MODEL_DRAFTS
  const next = [
    snapshot,
    ...existing.filter((item) => !(item.projectId === pkg.id && item.action === action)),
  ].slice(0, MAX_STORED_MODEL_DRAFTS);

  try {
    localStorage.setItem(MODEL_DRAFTS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Gracefully handle localStorage quota limits by keeping fewer snapshots
    try {
      localStorage.setItem(MODEL_DRAFTS_STORAGE_KEY, JSON.stringify(next.slice(0, 3)));
    } catch {
      // Ignore if storage is completely full
    }
  }
  return next;
}

export function deleteModelDraftSnapshot(draftId: string): ModelDraftSnapshot[] {
  const next = listModelDraftSnapshots().filter((item) => item.id !== draftId);
  try {
    localStorage.setItem(MODEL_DRAFTS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage error
  }
  return next;
}

// --- Deterministic Engineering Diff (Model Draft vs. Hand-Made Original) ---

export function diffEngineeringPackages(
  modelDraft: EngineeringPackage,
  handOriginal: EngineeringPackage
): PackageComparisonSummary {
  const items: PackageDiffItem[] = [];
  const countsByArea: Record<PackageDiffItem['area'], number> = {
    meta: 0,
    route: 0,
    node: 0,
    crossing: 0,
    landmark: 0,
    cad_edit: 0,
  };

  const pushDiff = (
    area: PackageDiffItem['area'],
    targetId: string,
    change: string,
    modelValue: unknown,
    originalValue: unknown
  ) => {
    countsByArea[area] += 1;
    items.push({ area, targetId, change, modelValue, originalValue });
  };

  // 1. Project metadata / drafting style differences
  const metaKeys = [
    'stage',
    'cableSpec',
    'hdpeSpec',
    'trenchDepthMm',
    'trenchWidthMm',
    'draftingStyle',
    'distributionStyle',
    'titleBlockStyle',
    'nodePrefix',
    'region',
  ] as const;
  for (const key of metaKeys) {
    if (modelDraft.meta[key] !== handOriginal.meta[key]) {
      pushDiff('meta', key, `meta.${key} adjusted`, modelDraft.meta[key], handOriginal.meta[key]);
    }
  }

  // 2. Route schedule differences
  const draftRoutes = new Map(modelDraft.routes.map((r) => [r.routeId || r.id, r]));
  const origRoutes = new Map(handOriginal.routes.map((r) => [r.routeId || r.id, r]));
  for (const [key, orig] of origRoutes) {
    const draft = draftRoutes.get(key);
    if (!draft) {
      pushDiff('route', key, 'Route added in hand-made original', null, orig);
      continue;
    }
    if (draft.routeName !== orig.routeName) {
      pushDiff('route', key, 'Route name corrected', draft.routeName, orig.routeName);
    }
    if (Math.abs((draft.lengthMeters || 0) - (orig.lengthMeters || 0)) > 5) {
      pushDiff('route', key, 'Route length corrected', draft.lengthMeters, orig.lengthMeters);
    }
    if ((draft.cableLengthMeters || 0) !== (orig.cableLengthMeters || 0)) {
      pushDiff(
        'route',
        key,
        'Cable length corrected',
        draft.cableLengthMeters,
        orig.cableLengthMeters
      );
    }
  }
  for (const [key, draft] of draftRoutes) {
    if (!origRoutes.has(key)) {
      pushDiff('route', key, 'Extra route removed in hand-made original', draft, null);
    }
  }

  // 3. Node / Handhole / Manhole / Joint Box differences
  const draftNodes = new Map(modelDraft.nodes.map((n) => [n.id, n]));
  const origNodes = new Map(handOriginal.nodes.map((n) => [n.id, n]));
  for (const [id, orig] of origNodes) {
    const draft = draftNodes.get(id);
    if (!draft) {
      pushDiff('node', id, 'Chamber/node added in original', null, {
        id: orig.id,
        roadName: orig.roadName,
        sheetGroup: orig.sheetGroup,
        isJointBox: orig.isJointBox,
        jointCode: orig.jointCode,
        intervalMeters: orig.intervalMeters,
      });
      continue;
    }
    if (draft.roadName !== orig.roadName) {
      pushDiff('node', id, 'Road name corrected', draft.roadName, orig.roadName);
    }
    if (draft.sheetGroup !== orig.sheetGroup) {
      pushDiff('node', id, 'Strip-map sheet pagination changed', draft.sheetGroup, orig.sheetGroup);
    }
    if (draft.isJointBox !== orig.isJointBox || (draft.jointCode || '') !== (orig.jointCode || '')) {
      pushDiff(
        'node',
        id,
        'Joint box placement/code changed',
        { isJointBox: draft.isJointBox, jointCode: draft.jointCode || null },
        { isJointBox: orig.isJointBox, jointCode: orig.jointCode || null }
      );
    }
    if (Math.abs(draft.lat - orig.lat) > 0.00005 || Math.abs(draft.lon - orig.lon) > 0.00005) {
      pushDiff(
        'node',
        id,
        'Node GPS coordinates adjusted',
        { lat: draft.lat, lon: draft.lon },
        { lat: orig.lat, lon: orig.lon }
      );
    }
  }
  for (const [id, draft] of draftNodes) {
    if (!origNodes.has(id)) {
      pushDiff('node', id, 'Chamber/node removed in original', { id: draft.id, roadName: draft.roadName }, null);
    }
  }

  // 4. Crossing differences
  const crossingKey = (c: EngineeringPackage['crossings'][number]) =>
    `${c.afterNodeId}:${c.crossingKind || 'THRUSTBORING'}`;
  const draftCrossings = new Map(modelDraft.crossings.map((c) => [crossingKey(c), c]));
  const origCrossings = new Map(handOriginal.crossings.map((c) => [crossingKey(c), c]));
  for (const [key, orig] of origCrossings) {
    const draft = draftCrossings.get(key);
    if (!draft) {
      pushDiff('crossing', key, 'Crossing added in original', null, orig);
    } else if (
      draft.boreLengthMeters !== orig.boreLengthMeters ||
      draft.pvcSpec !== orig.pvcSpec ||
      draft.roadCrossingLabel !== orig.roadCrossingLabel
    ) {
      pushDiff('crossing', key, 'Crossing specification corrected', draft, orig);
    }
  }
  for (const [key, draft] of draftCrossings) {
    if (!origCrossings.has(key)) {
      pushDiff('crossing', key, 'Crossing removed in original', draft, null);
    }
  }

  // 5. Landmark differences
  const draftLandmarks = new Map(
    modelDraft.landmarks.filter((l) => l.source !== 'suggested').map((l) => [l.name.toLowerCase(), l])
  );
  const origLandmarks = new Map(
    handOriginal.landmarks.filter((l) => l.source !== 'suggested').map((l) => [l.name.toLowerCase(), l])
  );
  for (const [key, orig] of origLandmarks) {
    const draft = draftLandmarks.get(key);
    if (!draft) {
      pushDiff('landmark', orig.name, 'Navigation landmark added in original', null, orig);
    } else if (draft.side !== orig.side || draft.nearNodeId !== orig.nearNodeId) {
      pushDiff(
        'landmark',
        orig.name,
        'Landmark placement side/node corrected',
        { side: draft.side, nearNodeId: draft.nearNodeId },
        { side: orig.side, nearNodeId: orig.nearNodeId }
      );
    }
  }
  for (const [key, draft] of draftLandmarks) {
    if (!origLandmarks.has(key)) {
      pushDiff('landmark', draft.name, 'Landmark removed in original', draft, null);
    }
  }

  // 6. Manual CAD strip-map scene edits (label moves, added symbols/roads, deletions)
  const draftEdits = JSON.stringify(modelDraft.sceneEdits ?? {});
  const origEdits = JSON.stringify(handOriginal.sceneEdits ?? {});
  if (draftEdits !== origEdits) {
    const sheetCount = Object.keys(handOriginal.sceneEdits ?? {}).length;
    pushDiff(
      'cad_edit',
      'sceneEdits',
      `Manual CAD diagram edits on ${sheetCount} strip sheet(s)`,
      modelDraft.sceneEdits ?? {},
      handOriginal.sceneEdits ?? {}
    );
  }

  return {
    totalDifferences: items.length,
    countsByArea,
    items,
  };
}

// --- Raw Input & Diagram Blueprint Builders ---

function buildRawProjectPromptInput(pkg: EngineeringPackage): Record<string, unknown> {
  const totalRouteMeters =
    pkg.kmzOriginalLengthMeters ??
    pkg.routes.reduce((sum, route) => sum + (route.lengthMeters || 0), 0);

  return {
    source_file: pkg.sourceFileName || null,
    project_context: {
      project_title: pkg.meta.projectTitle,
      stage: pkg.meta.stage,
      region: pkg.meta.region,
      fibre_code: pkg.meta.fibreCode,
      cable_spec: pkg.meta.cableSpec,
      hdpe_spec: pkg.meta.hdpeSpec,
      trench_width_mm: pkg.meta.trenchWidthMm,
      trench_depth_mm: pkg.meta.trenchDepthMm,
      node_prefix: pkg.meta.nodePrefix || 'HH',
      total_route_meters: Math.round(totalRouteMeters),
      cable_config: pkg.cableConfig ?? null,
    },
    sites: pkg.sites.map((site) => ({
      siteId: site.siteId,
      port: site.port,
      role: site.role,
      lat: site.lat,
      lon: site.lon,
      hasOdf: site.hasOdf,
    })),
    corridor_geometry: {
      coordinate_system: pkg.coordinateSystem ?? null,
      route_legs: (pkg.routeGeometries ?? []).map((leg) => ({
        id: leg.id,
        name: leg.name,
        lengthMeters: Math.round(leg.lengthMeters),
        pointCount: leg.points.length,
        points: leg.points,
      })),
      polyline: pkg.polyline,
    },
    traced_roads: (pkg.tracedRoads ?? []).map((road) => ({
      name: road.name,
      pointCount: road.points.length,
    })),
    pinned_landmarks: pkg.landmarks
      .filter((landmark) => landmark.source !== 'suggested')
      .map((landmark) => ({
        name: landmark.name,
        category: landmark.category,
        side: landmark.side,
        chainage: landmark.chainage,
        offsetMeters: landmark.offsetMeters,
        lat: landmark.lat,
        lon: landmark.lon,
      })),
    globe_field_notes: (pkg.globeNotes ?? []).map((note) => ({
      id: note.id,
      title: note.title,
      category: note.category,
      body: note.body,
      lat: note.lat,
      lon: note.lon,
      nearNodeId: note.nearNodeId ?? null,
    })),
  };
}

/**
 * Exact output schema consumed by FibreDraft's /api/design/generate endpoint,
 * so a trained model can drop in directly to replace Gemini.
 */
function buildGeminiDropInDesignTarget(pkg: EngineeringPackage): Record<string, unknown> {
  return {
    projectTitle: pkg.meta.projectTitle,
    region: pkg.meta.region,
    fibreCode: pkg.meta.fibreCode,
    cableSpec: pkg.meta.cableSpec,
    titleBlockStyle: pkg.meta.titleBlockStyle || 'CUSTOM',
    draftingStyle: pkg.meta.draftingStyle || 'VECTOR_URBAN',
    distributionStyle: pkg.meta.distributionStyle || 'INLINE',
    aiSummary:
      pkg.aiSummary ||
      `Completed ${pkg.meta.stage} FTTS OSP design for ${pkg.meta.fibreCode || pkg.meta.projectTitle} (${pkg.nodes.length} nodes, ${pkg.crossings.length} crossings).`,
    routeUpdates: pkg.routes.map((r) => ({
      id: r.id,
      routeId: r.routeId,
      routeName: r.routeName,
      lengthMeters: r.lengthMeters,
      cableLengthMeters: r.cableLengthMeters ?? Math.round(r.lengthMeters * 1.1),
      cableType: r.cableType,
    })),
    nodeDesigns: pkg.nodes.map((n) => ({
      id: n.id,
      roadName: n.roadName,
      sheetGroup: n.sheetGroup,
      isJointBox: n.isJointBox,
      jointCode: n.jointCode || '',
      jointSerial: n.jointSerial || '',
    })),
    crossings: pkg.crossings.map((c) => ({
      afterNodeId: c.afterNodeId,
      boreLengthMeters: c.boreLengthMeters,
      pvcSpec: c.pvcSpec,
      hdpeSpec: c.hdpeSpec || '',
      roadCrossingLabel: c.roadCrossingLabel || 'Road Crossing',
      crossingKind: c.crossingKind || 'THRUSTBORING',
    })),
    landmarkReviews: pkg.landmarks
      .filter((l) => l.source !== 'suggested')
      .map((l) => ({
        id: l.id,
        shortLabel: l.name,
        side: l.side,
        nearNodeId: l.nearNodeId,
      })),
    qaIssues: pkg.qaIssues.map((q) => ({
      severity: q.severity,
      sheetRef: q.sheetRef,
      category: q.category,
      title: q.title,
      description: q.description,
      suggestedFix: q.suggestedFix,
    })),
  };
}

/**
 * Full Diagram Blueprint describing how every engineering diagram sheet is constructed:
 * Cover title block, Overview map, SLD / Cable Distribution schematic, Trench & Crossing
 * longitudinal profiles (X / X+2 / X+4), and Strip Map CAD scene graphs.
 */
function buildDiagramDrawingBlueprint(pkg: EngineeringPackage): Record<string, unknown> {
  const sheetDescriptors = buildSheetIndex(pkg);
  const sheetSceneGraphDocument = JSON.parse(exportPackageSceneGraphJson(pkg)) as Record<
    string,
    unknown
  >;
  const cableDrumPlan = calculateCableAndDrumPlan(pkg);
  const topology = buildNetworkTopologyAndLossBudget(pkg, cableDrumPlan);

  return {
    drawingSetMeta: {
      canvasWidth: 1400,
      canvasHeight: 990,
      aspectRatio: 'A3 Landscape (1400x990)',
      titleBlockStyle: pkg.meta.titleBlockStyle || 'CUSTOM',
      draftingStyle: pkg.meta.draftingStyle || 'VECTOR_URBAN',
      distributionStyle: pkg.meta.distributionStyle || 'INLINE',
      totalSheets: sheetDescriptors.length,
    },
    sheetDescriptors,
    sldCableDistributionDiagram: {
      style: pkg.meta.distributionStyle || 'INLINE',
      sites: pkg.sites.map((s) => ({
        siteId: s.siteId,
        port: s.port,
        role: s.role,
        hasOdf: s.hasOdf,
        nearNodeId: s.nearNodeId,
      })),
      jointBoxes: pkg.nodes
        .filter((n) => n.isJointBox)
        .map((n) => ({
          nodeId: n.id,
          jointCode: n.jointCode || 'JO',
          chainageMeters: n.cumulativeMeters,
        })),
      routeLegs: pkg.routes.map((r) => ({
        routeId: r.routeId,
        aEnd: r.aEndSiteId,
        bEnd: r.bEndSiteId,
        trenchMeters: r.lengthMeters,
        opticalCableMeters: r.cableLengthMeters ?? cableDrumPlan.totalCableMeters,
        cableType: r.cableType,
      })),
      drumSections: cableDrumPlan.drums,
      spliceSchedule: topology.spliceSchedule,
    },
    trenchAndCrossingProfiles: {
      standardTrenchCrossSection: {
        widthMm: pkg.meta.trenchWidthMm,
        depthMm: pkg.meta.trenchDepthMm,
        hdpeSpec: pkg.meta.hdpeSpec,
        warningTapeDepthMm: Math.round(pkg.meta.trenchDepthMm * 0.45),
        sandBeddingMm: 100,
      },
      crossingLongitudinalDetails: pkg.crossings.map((c) => ({
        afterNodeId: c.afterNodeId,
        kind: c.crossingKind || 'THRUSTBORING',
        roadWidthX: c.boreLengthMeters,
        sleeveLengthXPlus2: c.boreLengthMeters + 2,
        borePitSpanXPlus4: c.boreLengthMeters + 4,
        minCoverDepthMm: 1500,
        protectionSpec: c.pvcSpec,
        label: c.roadCrossingLabel || 'Road Crossing',
      })),
    },
    stripMapSceneGraphs: sheetSceneGraphDocument,
    engineerDiagramOverrides: pkg.sceneEdits ?? {},
  };
}

function formatJsonlRow(
  format: TrainingExportFormat,
  promptObj: Record<string, unknown>,
  targetObj: Record<string, unknown>,
  metadata: Record<string, unknown>
): Record<string, unknown> {
  const userText = JSON.stringify(promptObj);
  const assistantText = JSON.stringify(targetObj);

  if (format === 'gemini_sft') {
    return {
      systemInstruction: {
        role: 'system',
        parts: [{ text: SYSTEM_INSTRUCTION }],
      },
      contents: [
        {
          role: 'user',
          parts: [{ text: userText }],
        },
        {
          role: 'model',
          parts: [{ text: assistantText }],
        },
      ],
    };
  }

  return {
    messages: [
      { role: 'system', content: SYSTEM_INSTRUCTION },
      { role: 'user', content: userText },
      { role: 'assistant', content: assistantText },
    ],
    metadata,
  };
}

function buildRowsForProject(
  entry: TrainingProjectEntry,
  tasks: TrainingTaskSelection,
  format: TrainingExportFormat
): GeneratedTrainingRow[] {
  const { pkg, split } = entry;
  const projectSlug = slugify(pkg.id || pkg.meta.fibreCode || pkg.meta.projectTitle);
  const projectTitle = pkg.meta.projectTitle || pkg.meta.fibreCode || 'Untitled Project';
  const rawInput = buildRawProjectPromptInput(pkg);
  const packageSnapshot = cleanPackageSnapshot(pkg);
  const engineer = (pkg.meta.checkedBy || pkg.meta.drawnBy || 'Engineer').trim();
  const rows: GeneratedTrainingRow[] = [];

  const pushRow = (
    taskType: string,
    instruction: string,
    input: Record<string, unknown>,
    target: Record<string, unknown>
  ) => {
    const pairId = `${projectSlug}__${taskType}`;
    const prompt = {
      task_type: taskType,
      instruction,
      input,
    };
    const metadata = {
      pair_id: pairId,
      project_id: projectSlug,
      project_title: projectTitle,
      fibre_code: pkg.meta.fibreCode,
      stage: pkg.meta.stage,
      source: entry.source,
      origin_kind: entry.originKind,
      source_file: pkg.sourceFileName || null,
      task_type: taskType,
      split,
      engineer,
      captured_at: pkg.updatedAt || new Date().toISOString(),
    };

    rows.push({
      pairId,
      projectId: projectSlug,
      projectTitle,
      taskType,
      split,
      prompt,
      target,
      jsonlRecord: formatJsonlRow(format, prompt, target, metadata),
    });
  };

  if (tasks.includeDesignAndAssets) {
    // 1. Direct Gemini drop-in replacement task (exact /api/design/generate schema)
    pushRow(
      'design_generate_api',
      'Act as the FibreDraft AI Engineering Designer. Given the raw KMZ corridor, sites, traced roads, pinned landmarks, and project parameters, generate the complete structured OSP design JSON (routeUpdates, nodeDesigns, crossings, landmarkReviews, qaIssues, metadata, and engineering summary). Never invent coordinates or unverified landmarks.',
      rawInput,
      buildGeminiDropInDesignTarget(pkg)
    );

    // 2. Full engineering asset schedule
    pushRow(
      'osp_design_schedule',
      'From the raw route corridor, sites, traced roads, and pinned landmarks, produce the complete verified OSP asset schedule: project metadata, routes, chambers/handholes/manholes with chainage and sheet groups, joint boxes, crossings, and navigation landmarks.',
      rawInput,
      {
        meta: pkg.meta,
        routes: pkg.routes,
        sites: pkg.sites,
        nodes: pkg.nodes,
        crossings: pkg.crossings,
        landmarks: pkg.landmarks.filter((l) => l.source !== 'suggested'),
      }
    );

    // 3. Complete end-to-end project package synthesis
    pushRow(
      'full_project_package',
      'Synthesize the complete FibreDraft EngineeringPackage from the raw geographic corridor, site list, and project specifications.',
      rawInput,
      {
        engineeringPackage: packageSnapshot,
      }
    );
    // 4. Geotagged 3D Earth Globe Field Observations -> Engineering Decisions (when notes exist)
    if ((pkg.globeNotes ?? []).length > 0) {
      pushRow(
        'globe_field_observations',
        'Analyze the engineer-pinned 3D Earth globe field notes, obstacles, crossing markings, and asset placements for this route. Map each geotagged observation to its nearest chamber, recommended crossing/protection action, and design adjustments.',
        {
          project_context: rawInput.project_context,
          sites: rawInput.sites,
          globe_field_notes: pkg.globeNotes,
        },
        {
          recorded_observations: pkg.globeNotes,
          resulting_nodes: pkg.nodes.map((n) => ({
            id: n.id,
            lat: n.lat,
            lon: n.lon,
            isJointBox: n.isJointBox,
            roadName: n.roadName,
          })),
          resulting_crossings: pkg.crossings,
          resulting_landmarks: pkg.landmarks.filter((l) => l.source !== 'suggested'),
        }
      );
    }
  }

  if (tasks.includeCadDiagrams) {
    const diagramBlueprint = buildDiagramDrawingBlueprint(pkg);

    // 4. Complete multi-sheet CAD diagram & schematic drawing blueprint
    pushRow(
      'cad_diagram_blueprint',
      'Design the complete multi-sheet telecom CAD drawing set from this engineering project: sheet index, Single-Line Diagram (SLD) / Cable Distribution schematic, trench & longitudinal road crossing detail profiles (X / X+2 / X+4), and Strip Map CAD scene graphs with match lines, North arrow rotation, road geometry, coordinate callouts, and landmark leader lines.',
      {
        meta: pkg.meta,
        routes: pkg.routes,
        sites: pkg.sites,
        nodes: pkg.nodes,
        crossings: pkg.crossings,
        landmarks: pkg.landmarks.filter((l) => l.source !== 'suggested'),
        globeNotes: pkg.globeNotes ?? [],
        polyline: pkg.polyline,
        routeGeometries: pkg.routeGeometries ?? [],
      },
      diagramBlueprint
    );
  }

  if (tasks.includeEngineeringCalculations) {
    const cableDrumPlan = calculateCableAndDrumPlan(pkg);
    const networkTopologyReport = buildNetworkTopologyAndLossBudget(pkg, cableDrumPlan);
    const boqReport = generateBoqReport(pkg, cableDrumPlan);
    const validationReport = validateEngineeringPackage(pkg);

    pushRow(
      'cable_drum_plan',
      'Calculate physical trench length, cable sag, ODF and per-chamber custom slack loops, custom cable drum allocations, spare tail reserves, and joint box placements (supporting both automatic drum-limit joints and engineer-specified manual joint chambers without fixed/hardcoded spacing limits).',
      {
        engineeringPackage: packageSnapshot,
        calculatorConfig: cableDrumPlan.config,
      },
      { cableDrumPlan }
    );

    pushRow(
      'network_topology_and_loss',
      'Generate the junction topology, TIA-598 tube/core color allocation, splice schedule, and 1310nm/1550nm optical link-loss budgets.',
      { engineeringPackage: packageSnapshot, cableDrumPlan },
      { networkTopologyReport }
    );

    pushRow(
      'boq_generation',
      'Generate the comprehensive multi-section Telecom OSP Bill of Quantities (BoQ / MTO) covering Preliminaries, Civil Works, Sub-Ducts, Chambers, Crossings, Optical Cable & Drums, Fusion Splicing, ODF Termination, OTDR/PMD Testing, and Custom items with category summaries.',
      {
        engineeringPackage: packageSnapshot,
        cableDrumPlan,
        boqCurrency: pkg.boqCurrency || 'NGN',
      },
      { boqReport }
    );

    pushRow(
      'engineering_qa',
      'Perform a full OSP engineering QA audit against coordinate integrity, chainage tolerances, chamber naming, verification provenance, and drawing completeness.',
      { engineeringPackage: packageSnapshot },
      {
        validationReport,
        qaIssues: pkg.qaIssues,
      }
    );
  }

  return rows;
}

function buildDomainKnowledgeRows(format: TrainingExportFormat): GeneratedTrainingRow[] {
  const rows: GeneratedTrainingRow[] = [];

  // 1. Core OSP engineering rules distilled from the user's hand-made drawings
  const rulesPrompt = {
    task_type: 'osp_engineering_rules',
    instruction:
      'Summarize the core Telecom OSP FTTS engineering design rules, chamber spacing allowances, drum-boundary joint rules, road/culvert crossing protection standards, strip-map drafting conventions, and coordinate provenance QA policies.',
    input: {
      domains: ['SPACING', 'CABLE_DRUM', 'CROSSINGS', 'DRAFTING', 'QA_VALIDATION'],
    },
  };
  const rulesTarget = {
    rules: OSP_DESIGN_KNOWLEDGE_BASE,
  };
  rows.push({
    pairId: 'domain_knowledge__osp_engineering_rules',
    projectId: 'domain_knowledge',
    projectTitle: 'OSP Engineering Rules & Standards',
    taskType: 'osp_engineering_rules',
    split: 'train',
    prompt: rulesPrompt,
    target: rulesTarget,
    jsonlRecord: formatJsonlRow(format, rulesPrompt, rulesTarget, {
      pair_id: 'domain_knowledge__osp_engineering_rules',
      project_id: 'domain_knowledge',
      task_type: 'osp_engineering_rules',
      split: 'train',
      origin_kind: 'hand_original',
    }),
  });

  // 2. Reference blueprint pattern catalog across all 9 original PDFs
  for (const bp of REFERENCE_BLUEPRINTS) {
    const bpSlug = slugify(bp.id);
    const bpPrompt = {
      task_type: 'blueprint_drafting_pattern',
      instruction:
        'Recommend the optimal CAD drafting template, sheet pagination, node naming convention, distribution diagram layout, and QA watchlist for this fibre project specification.',
      input: {
        fibreCode: bp.fibreCode,
        region: bp.region,
        stage: bp.stage,
        totalRouteMeters: bp.totalRouteMeters,
        nodeCount: bp.nodeCount,
      },
    };
    const bpTarget = {
      titleBlockStyle: bp.titleBlockStyle,
      draftingStyle: bp.draftingStyle,
      nodePrefix: bp.nodePrefix,
      distributionStyle: bp.distributionStyle,
      recommendedSheets: bp.sheetCount,
      keyPatterns: bp.keyPatterns,
      qaWatchlist: bp.qaSignature,
    };
    rows.push({
      pairId: `blueprint_${bpSlug}__drafting_pattern`,
      projectId: `blueprint_${bpSlug}`,
      projectTitle: bp.name,
      taskType: 'blueprint_drafting_pattern',
      split: 'train',
      prompt: bpPrompt,
      target: bpTarget,
      jsonlRecord: formatJsonlRow(format, bpPrompt, bpTarget, {
        pair_id: `blueprint_${bpSlug}__drafting_pattern`,
        project_id: `blueprint_${bpSlug}`,
        task_type: 'blueprint_drafting_pattern',
        split: 'train',
        origin_kind: 'hand_original',
      }),
    });
  }

  return rows;
}

function buildComparisonPairRows(
  pairs: ModelVsOriginalPair[],
  format: TrainingExportFormat,
  includeDiagramBlueprint = false
): GeneratedPreferenceRow[] {
  const results: GeneratedPreferenceRow[] = [];

  for (const pair of pairs) {
    const diff = diffEngineeringPackages(pair.modelDraft, pair.handOriginal);
    const pairSlug = slugify(pair.id);
    const rawInput = buildRawProjectPromptInput(pair.handOriginal);
    const modelTarget = buildGeminiDropInDesignTarget(pair.modelDraft);
    const handTarget = buildGeminiDropInDesignTarget(pair.handOriginal);
    const handDiagram = includeDiagramBlueprint
      ? buildDiagramDrawingBlueprint(pair.handOriginal)
      : undefined;

    const critiquePrompt = {
      task_type: 'model_vs_original_refinement',
      instruction: includeDiagramBlueprint
        ? 'Compare the AI model draft design against telecom OSP engineering standards and the raw project corridor. Identify engineering and drafting mistakes and output the corrected hand-grade engineering design and diagram layout.'
        : 'Compare the AI model draft design against the approved hand-made engineering original. Identify engineering and drafting mistakes and output the corrected design. Do not generate diagram geometry or deterministic engineering calculations.',
      input: {
        raw_project: rawInput,
        model_draft: modelTarget,
      },
    };

    const critiqueTarget = {
      correction_summary: {
        total_corrections: diff.totalDifferences,
        counts_by_area: diff.countsByArea,
        corrections: diff.items,
      },
      corrected_design: handTarget,
      ...(handDiagram ? { corrected_diagram_blueprint: handDiagram } : {}),
    };

    const metadata = {
      pair_id: `compare_${pairSlug}`,
      project_id: pairSlug,
      project_title: pair.label,
      task_type: 'model_vs_original_refinement',
      split: pair.split,
      auto_captured: pair.autoCaptured,
      model_source: pair.modelSourceLabel,
      original_source: pair.originalSourceLabel,
      total_differences: diff.totalDifferences,
    };

    const refinementSftRow: GeneratedTrainingRow = {
      pairId: `compare_${pairSlug}`,
      projectId: pairSlug,
      projectTitle: pair.label,
      taskType: 'model_vs_original_refinement',
      split: pair.split,
      prompt: critiquePrompt,
      target: critiqueTarget,
      jsonlRecord: formatJsonlRow(format, critiquePrompt, critiqueTarget, metadata),
    };

    // Standard DPO / RLHF preference record (chosen = engineer's hand-made original, rejected = model draft)
    const dpoRecord = {
      prompt: JSON.stringify({
        task_type: 'design_generate_api',
        instruction:
          'Generate the complete FTTS OSP engineering design and CAD layout from the raw corridor geometry and site list.',
        input: rawInput,
      }),
      chosen: JSON.stringify({
        design: handTarget,
        ...(handDiagram ? { diagram_blueprint: handDiagram } : {}),
      }),
      rejected: JSON.stringify({
        design: modelTarget,
        ...(includeDiagramBlueprint
          ? { diagram_blueprint: buildDiagramDrawingBlueprint(pair.modelDraft) }
          : {}),
      }),
      metadata: {
        ...metadata,
        preference_schema: 'fibredraft.dpo_model_vs_hand_original.v1',
        diff_areas: diff.countsByArea,
      },
    };

    results.push({
      pairId: `compare_${pairSlug}`,
      label: pair.label,
      split: pair.split,
      diffCount: diff.totalDifferences,
      refinementSftRow,
      dpoRecord,
    });
  }

  return results;
}

export function buildDirectTrainingDataset(
  entries: TrainingProjectEntry[],
  tasks: TrainingTaskSelection,
  format: TrainingExportFormat,
  comparisonPairs: ModelVsOriginalPair[] = []
): DirectTrainingDataset {
  const splits: Record<DatasetSplit, GeneratedTrainingRow[]> = {
    train: [],
    validation: [],
    test: [],
  };
  const projectSplits: Record<DatasetSplit, string[]> = {
    train: [],
    validation: [],
    test: [],
  };
  const taskCounts: Record<string, number> = {};
  const seenProjects = new Set<string>();

  for (const entry of entries) {
    if (!entry.selected) continue;
    const projectKey = slugify(entry.pkg.id || entry.pkg.meta.fibreCode || entry.pkg.meta.projectTitle);
    if (seenProjects.has(projectKey)) continue;
    seenProjects.add(projectKey);

    const projectRows = buildRowsForProject(entry, tasks, format);
    if (!projectRows.length) continue;

    splits[entry.split].push(...projectRows);
    projectSplits[entry.split].push(projectKey);
    for (const row of projectRows) {
      taskCounts[row.taskType] = (taskCounts[row.taskType] ?? 0) + 1;
    }
  }

  if (tasks.includeDomainKnowledge) {
    const knowledgeRows = buildDomainKnowledgeRows(format);
    splits.train.push(...knowledgeRows);
    for (const row of knowledgeRows) {
      taskCounts[row.taskType] = (taskCounts[row.taskType] ?? 0) + 1;
    }
  }

  const comparisonRows = buildComparisonPairRows(comparisonPairs, format, tasks.includeCadDiagrams);
  for (const comp of comparisonRows) {
    splits[comp.split].push(comp.refinementSftRow);
    taskCounts[comp.refinementSftRow.taskType] =
      (taskCounts[comp.refinementSftRow.taskType] ?? 0) + 1;
  }

  const totalRows = splits.train.length + splits.validation.length + splits.test.length;
  const manifest = {
    schema: 'fibredraft.full_osp_replacement_dataset.v2',
    generated_at: new Date().toISOString(),
    format,
    purpose: 'End-to-end OSP Fibre Engineering Design, CAD Diagram Synthesis & Model-vs-Original Preference Learning',
    total_sft_rows: totalRows,
    total_dpo_preference_pairs: comparisonRows.length,
    split_counts: {
      train: splits.train.length,
      validation: splits.validation.length,
      test: splits.test.length,
    },
    project_splits: projectSplits,
    project_leakage_prevented: true,
    task_counts: taskCounts,
    selected_task_groups: tasks,
  };

  return {
    format,
    splits,
    comparisonRows,
    taskCounts,
    projectSplits,
    totalRows,
    manifest,
  };
}

export function serializeSplitToJsonl(rows: GeneratedTrainingRow[]): string {
  if (!rows.length) return '';
  return rows.map((row) => JSON.stringify(row.jsonlRecord)).join('\n') + '\n';
}

export function serializeDpoToJsonl(rows: GeneratedPreferenceRow[]): string {
  if (!rows.length) return '';
  return rows.map((row) => JSON.stringify(row.dpoRecord)).join('\n') + '\n';
}

export async function buildTrainingZipBlob(
  dataset: DirectTrainingDataset,
  entries: TrainingProjectEntry[]
): Promise<Blob> {
  const zip = new JSZip();

  for (const split of ['train', 'validation', 'test'] as const) {
    zip.file(`${split}.jsonl`, serializeSplitToJsonl(dataset.splits[split]));
  }

  if (dataset.comparisonRows.length > 0) {
    zip.file(
      'refinement_sft.jsonl',
      serializeSplitToJsonl(dataset.comparisonRows.map((c) => c.refinementSftRow))
    );
    zip.file('preference_dpo.jsonl', serializeDpoToJsonl(dataset.comparisonRows));
  }

  zip.file('manifest.json', JSON.stringify(dataset.manifest, null, 2) + '\n');

  const selectedWithFiles = entries.filter(
    (entry) => entry.selected && entry.attachedFiles && entry.attachedFiles.length > 0
  );
  if (selectedWithFiles.length > 0) {
    const sourceRoot = zip.folder('source_files');
    for (const entry of selectedWithFiles) {
      const folder = sourceRoot?.folder(slugify(entry.pkg.id || entry.pkg.meta.projectTitle));
      for (const file of entry.attachedFiles ?? []) {
        folder?.file(file.name, file);
      }
    }
  }

  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
}
