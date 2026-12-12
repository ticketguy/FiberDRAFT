import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Braces,
  Calculator,
  ChevronLeft,
  ChevronRight,
  Download,
  FileCode2,
  FileSpreadsheet,
  Globe2,
  Printer,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  AssetLifecycleStatus,
  AssetSymbolKind,
  CableCalculatorConfig,
  CrossingKind,
  DesignStage,
  EngineeringPackage,
  LandmarkCategory,
  NodePrefix,
  ParsedKmzData,
  QaIssue,
  RouteLandmark,
  SavedProjectRecord,
  SceneObject,
  SurveyDiffReport,
} from './types/engineering';
import { applyAutoFixToPackage, OGBAKU_REFERENCE_PACKAGE } from './data/ogbakuProject';
import {
  buildBaselineFromKmz,
  buildSheetIndex,
  exportPackageToKml,
} from './lib/kmzParser';
import {
  exportPackageSceneGraphJson,
  exportPackageToVsdx,
  Pt2D,
  validateEngineeringPackage,
} from './lib/utmGeometry';
import {
  applyCableDrumPlanToPackage,
  calculateCableAndDrumPlan,
} from './lib/ospEngineering';
import { exportPackageToDxf } from './lib/dxfExporter';
import {
  applySurveyDiffToPackage,
  promoteNodeVerificationStatus,
} from './lib/asBuiltDiff';
import {
  deleteSavedProject,
  listSavedProjects,
  saveProjectSnapshot,
} from './lib/projectWorkspace';
import {
  registerManualReference,
  saveTrainingRevision,
  submitTrainingApproval,
  TrainingApprovalRecord,
  TrainingRevisionKind,
  TrainingRootReference,
} from './lib/trainingLedgerClient';
import { SheetRenderer } from './components/sheets/SheetRenderer';
import { CadToolMode, StripCanvasEditCallbacks } from './components/sheets/StripMapSheetSvg';
import { GoogleEarthGlobeView } from './components/GoogleEarthGlobeView';
import { CadToolsSidebar } from './components/CadToolsSidebar';
import { QaAndDataPanel } from './components/QaAndDataPanel';
import {
  AiDirectorPanel,
  KmzGenerationOptions,
  TemplateStylePatch,
} from './components/AiDirectorPanel';
import { TrainingStudioPanel } from './components/TrainingStudioPanel';
import { EngineeringSuitePanel } from './components/EngineeringSuitePanel';

const STORAGE_KEY = 'fibredraft_active_package_v3';
const CORPUS_STORAGE_KEY = 'fibredraft_custom_training_corpus_v1';
const MODEL_STORAGE_KEY = 'fibredraft_custom_model_id_v1';
const TRAINING_LINEAGE_STORAGE_KEY = 'fibredraft_training_lineage_v1';

interface TrainingProjectLineage {
  rootReferenceId?: string;
  headRevisionId?: string;
  lastSnapshotFingerprint?: string;
}

function loadTrainingLineage(): Record<string, TrainingProjectLineage> {
  try {
    const raw = localStorage.getItem(TRAINING_LINEAGE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function getTrainingProjectId(packageId: string): string {
  const safeId = packageId.replace(/[^a-zA-Z0-9._-]/g, '-').replace(/^[^a-zA-Z0-9]+/, '');
  return `fd-${(safeId || 'workspace').slice(0, 117)}`;
}

function getTrainingPackageSnapshot(pkg: EngineeringPackage): EngineeringPackage {
  const snapshot = JSON.parse(JSON.stringify(pkg)) as EngineeringPackage;
  // Suggested Google Places results are navigation cues, not verified training labels.
  snapshot.landmarks = snapshot.landmarks.filter((landmark) => landmark.source !== 'suggested');
  return snapshot;
}

function fingerprintTrainingPackage(pkg: EngineeringPackage): string {
  const serialized = JSON.stringify(getTrainingPackageSnapshot(pkg));
  let hash = 2166136261;
  for (let index = 0; index < serialized.length; index += 1) {
    hash = Math.imul(hash ^ serialized.charCodeAt(index), 16777619);
  }
  return `${serialized.length}-${(hash >>> 0).toString(16)}`;
}

function createTrainingRevisionId(): string {
  const randomPart =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
  return `rev-${randomPart}`;
}

type WorkspaceTab = 'sheets' | 'engineering' | 'map' | 'qa' | 'training';

function loadSavedPackage(): EngineeringPackage {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return OGBAKU_REFERENCE_PACKAGE;
    const parsed = JSON.parse(raw) as EngineeringPackage;
    if (parsed && parsed.meta && Array.isArray(parsed.nodes) && parsed.nodes.length > 0) {
      return parsed;
    }
  } catch {
    // Fallback to Ogbaku reference package
  }
  return OGBAKU_REFERENCE_PACKAGE;
}

function loadCustomCorpus(): EngineeringPackage[] {
  try {
    const raw = localStorage.getItem(CORPUS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function loadCustomModelId(): string {
  try {
    return localStorage.getItem(MODEL_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

function applyNodePrefixToPackage(
  pkg: EngineeringPackage,
  nextPrefix: NodePrefix
): EngineeringPackage {
  const idMap = new Map<string, string>();
  const renamedNodes = pkg.nodes.map((n, idx) => {
    const newId = `${nextPrefix}${String(idx + 1).padStart(2, '0')}`;
    idMap.set(n.id, newId);
    return {
      ...n,
      id: newId,
      printedLabel: undefined,
      nodeType: n.isJointBox
        ? ('JOINT_BOX' as const)
        : nextPrefix === 'MH'
          ? ('MANHOLE' as const)
          : ('HANDHOLE' as const),
    };
  });

  return {
    ...pkg,
    meta: { ...pkg.meta, nodePrefix: nextPrefix },
    nodes: renamedNodes,
    sites: pkg.sites.map((s) => ({
      ...s,
      nearNodeId: s.nearNodeId ? idMap.get(s.nearNodeId) || s.nearNodeId : undefined,
    })),
    crossings: pkg.crossings.map((c) => ({
      ...c,
      afterNodeId: idMap.get(c.afterNodeId) || c.afterNodeId,
    })),
    landmarks: pkg.landmarks.map((l) => ({
      ...l,
      nearNodeId: idMap.get(l.nearNodeId) || l.nearNodeId,
    })),
  };
}

export default function App() {
  const [pkg, setPkg] = useState<EngineeringPackage>(loadSavedPackage);
  const [savedProjects, setSavedProjects] = useState<SavedProjectRecord[]>(listSavedProjects);
  const [undoStack, setUndoStack] = useState<EngineeringPackage[]>([]);
  const [customCorpus, setCustomCorpus] = useState<EngineeringPackage[]>(loadCustomCorpus);
  const [customModelId, setCustomModelId] = useState<string>(loadCustomModelId);
  const [trainingWriteToken, setTrainingWriteToken] = useState('');
  const [trainingLineageByProject, setTrainingLineageByProject] =
    useState<Record<string, TrainingProjectLineage>>(loadTrainingLineage);
  const trainingLineageByProjectRef = useRef(trainingLineageByProject);
  const trainingRevisionQueueRef = useRef<Promise<unknown>>(Promise.resolve());
  const pkgRef = useRef(pkg);
  const trainingMoveRevisionTimerRef = useRef<number | null>(null);

  const trainingProjectId = useMemo(() => getTrainingProjectId(pkg.id), [pkg.id]);
  const activeTrainingLineage = trainingLineageByProject[pkg.id] || {};

  const [activeTab, setActiveTab] = useState<WorkspaceTab>('sheets');
  const [activeSheetNumber, setActiveSheetNumber] = useState<number>(5);
  const [zoom, setZoom] = useState<number>(1);

  // Interactive CAD Edit Mode State
  const [editMode, setEditMode] = useState<boolean>(false);
  const [activeTool, setActiveTool] = useState<CadToolMode>('select');
  const [activeSymbolKind, setActiveSymbolKind] = useState<AssetSymbolKind>('handhole');
  const [selectedObject, setSelectedObject] = useState<SceneObject | null>(null);
  const [draftRoadPoints, setDraftRoadPoints] = useState<Pt2D[]>([]);

  // Google Maps Platform Demo Key Quota Warning Banner State
  const [gmpQuotaExceeded, setGmpQuotaExceeded] = useState<boolean>(false);

  const [isGenerating, setIsGenerating] = useState(false);
  const [isRefining, setIsRefining] = useState(false);
  const [isAuditing, setIsAuditing] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const activeSheetContainerRef = useRef<HTMLDivElement | null>(null);

  const sheets = useMemo(() => buildSheetIndex(pkg), [pkg]);
  const currentSheet = useMemo(
    () => sheets.find((s) => s.sheetNumber === activeSheetNumber) || sheets[0],
    [sheets, activeSheetNumber]
  );

  const validation = useMemo(() => validateEngineeringPackage(pkg), [pkg]);

  const openQaCount = useMemo(
    () => pkg.qaIssues.filter((q) => !q.resolved).length + validation.failCount,
    [pkg.qaIssues, validation.failCount]
  );

  // Listen for Google Maps Platform Tier 1 & Tier 2 quota events
  useEffect(() => {
    const onQuota = () => setGmpQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuota);
  }, []);

  useEffect(() => {
    pkgRef.current = pkg;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(pkg));
    } catch {
      // Ignore storage quota errors
    }
  }, [pkg]);

  useEffect(
    () => () => {
      if (trainingMoveRevisionTimerRef.current !== null) {
        window.clearTimeout(trainingMoveRevisionTimerRef.current);
      }
    },
    []
  );

  useEffect(() => {
    try {
      localStorage.setItem(CORPUS_STORAGE_KEY, JSON.stringify(customCorpus));
    } catch {
      // Ignore storage quota errors
    }
  }, [customCorpus]);

  useEffect(() => {
    try {
      localStorage.setItem(MODEL_STORAGE_KEY, customModelId);
    } catch {
      // Ignore storage quota errors
    }
  }, [customModelId]);

  useEffect(() => {
    trainingLineageByProjectRef.current = trainingLineageByProject;
    try {
      localStorage.setItem(TRAINING_LINEAGE_STORAGE_KEY, JSON.stringify(trainingLineageByProject));
    } catch {
      // Lineage can be recovered from the cloud ledger when the token is supplied again.
    }
  }, [trainingLineageByProject]);

  useEffect(() => {
    if (activeSheetNumber > sheets.length) {
      setActiveSheetNumber(sheets.length);
    }
  }, [sheets.length, activeSheetNumber]);

  // Clear selection / draft road when switching sheets
  useEffect(() => {
    setSelectedObject(null);
    setDraftRoadPoints([]);
  }, [activeSheetNumber]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT')
      ) {
        return;
      }
      if (activeTab !== 'sheets') return;
      if (e.key === 'ArrowRight') {
        setActiveSheetNumber((n) => Math.min(sheets.length, n + 1));
      } else if (e.key === 'ArrowLeft') {
        setActiveSheetNumber((n) => Math.max(1, n - 1));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTab, sheets.length]);

  const updateTrainingLineage = useCallback(
    (packageId: string, patch: Partial<TrainingProjectLineage>) => {
      const next = {
        ...trainingLineageByProjectRef.current,
        [packageId]: {
          ...(trainingLineageByProjectRef.current[packageId] || {}),
          ...patch,
        },
      };
      trainingLineageByProjectRef.current = next;
      setTrainingLineageByProject(next);
    },
    []
  );

  const queueTrainingRevision = useCallback(
    (
      targetPackage: EngineeringPackage,
      revisionKind: TrainingRevisionKind,
      instruction?: string
    ) => {
      const queued = trainingRevisionQueueRef.current
        .catch(() => undefined)
        .then(async () => {
          const lineage = trainingLineageByProjectRef.current[targetPackage.id];
          if (!trainingWriteToken.trim() || !lineage?.rootReferenceId || !lineage.headRevisionId) {
            return null;
          }

          const snapshotFingerprint = fingerprintTrainingPackage(targetPackage);
          if (lineage.lastSnapshotFingerprint === snapshotFingerprint) return null;

          const revisionId = createTrainingRevisionId();
          const saved = await saveTrainingRevision(
            getTrainingProjectId(targetPackage.id),
            {
              revisionId,
              parentRevisionId: lineage.headRevisionId,
              rootReferenceId: lineage.rootReferenceId,
              revisionKind,
              instruction: instruction || 'Record the latest FiberDraft engineering package revision.',
              modelContext: { provider: 'FiberDraft', modelId: customModelId || undefined },
              engineeringPackage: getTrainingPackageSnapshot(targetPackage),
            },
            trainingWriteToken
          );

          updateTrainingLineage(targetPackage.id, {
            headRevisionId: saved.revisionId,
            lastSnapshotFingerprint: snapshotFingerprint,
          });
          return saved;
        });

      trainingRevisionQueueRef.current = queued.catch(() => undefined);
      return queued;
    },
    [customModelId, trainingWriteToken, updateTrainingLineage]
  );

  const handleRegisterManualReference = useCallback(
    async (file: File): Promise<TrainingRootReference> => {
      const reference = await registerManualReference(trainingProjectId, file, trainingWriteToken);
      updateTrainingLineage(pkg.id, {
        rootReferenceId: reference.rootReferenceId,
        headRevisionId: undefined,
        lastSnapshotFingerprint: undefined,
      });
      return reference;
    },
    [pkg.id, trainingProjectId, trainingWriteToken, updateTrainingLineage]
  );

  const handleLinkActivePackageAsReference = useCallback(
    async (rootReferenceId: string, sourceFileName?: string): Promise<string> => {
      if (!trainingWriteToken.trim()) {
        throw new Error('Enter the training write token before linking the original package.');
      }
      const lineage = trainingLineageByProjectRef.current[pkg.id];
      if (lineage?.rootReferenceId !== rootReferenceId) {
        throw new Error('The registered source reference does not match the active project.');
      }
      if (lineage.headRevisionId) return lineage.headRevisionId;

      const revisionId = createTrainingRevisionId();
      const isHldSource = /\.(kmz|kml)$/i.test(sourceFileName || '');
      const saved = await saveTrainingRevision(
        trainingProjectId,
        {
          revisionId,
          rootReferenceId,
          revisionKind: isHldSource ? 'hld_kmz' : 'manual_reference',
          instruction: sourceFileName
            ? `Immutable starting package snapshot linked to original source ${sourceFileName}.`
            : 'Immutable starting package snapshot linked to the registered original source.',
          modelContext: { provider: 'FiberDraft', modelId: 'baseline-snapshot' },
          engineeringPackage: getTrainingPackageSnapshot(pkg),
        },
        trainingWriteToken
      );

      updateTrainingLineage(pkg.id, {
        rootReferenceId,
        headRevisionId: saved.revisionId,
        lastSnapshotFingerprint: fingerprintTrainingPackage(pkg),
      });
      return saved.revisionId;
    },
    [pkg, trainingProjectId, trainingWriteToken, updateTrainingLineage]
  );

  const handleApproveTrainingRevision = useCallback(
    (
      revisionId: string,
      approvedBy: string,
      status: 'approved' | 'rejected',
      qaSummary?: string
    ): Promise<TrainingApprovalRecord> =>
      submitTrainingApproval(
        trainingProjectId,
        revisionId,
        approvedBy,
        status,
        trainingWriteToken,
        qaSummary
      ),
    [trainingProjectId, trainingWriteToken]
  );

  const commitPackageChange = useCallback(
    (
      nextPkg: EngineeringPackage,
      note?: string,
      revisionKind: TrainingRevisionKind = 'human_edit'
    ) => {
      setUndoStack((prev) => [...prev.slice(-14), pkg]);
      setPkg(nextPkg);
      setErrorMessage(null);
      if (note) setStatusMessage(note);

      void queueTrainingRevision(nextPkg, revisionKind, note).catch((err) => {
        console.warn('[FiberDraft Training Ledger] Revision save failed:', err);
        setStatusMessage(
          `Package updated locally; cloud revision save failed: ${err instanceof Error ? err.message : 'training storage unavailable'}`
        );
      });
    },
    [pkg, queueTrainingRevision]
  );

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const previous = undoStack[undoStack.length - 1];
    setUndoStack((prev) => prev.slice(0, -1));
    setPkg(previous);
    void queueTrainingRevision(previous, 'human_edit', 'Reverted to the previous engineering package revision.').catch((err) => {
      console.warn('[FiberDraft Training Ledger] Undo revision save failed:', err);
    });
    setStatusMessage('Reverted last design revision.');
    setErrorMessage(null);
  };

  // --- Interactive CAD Edit Mode Handlers (persisted as source: 'user-edit', NEVER overwritten!) ---
  const ensureSheetEdits = (target: EngineeringPackage, stripGroup: number) => {
    const nextEdits = { ...(target.sceneEdits || {}) };
    const existing = nextEdits[stripGroup] || {
      overrides: {},
      addedObjects: [],
      deletedIds: [],
      addedRoads: [],
    };
    nextEdits[stripGroup] = {
      overrides: { ...existing.overrides },
      addedObjects: [...existing.addedObjects],
      deletedIds: [...existing.deletedIds],
      addedRoads: [...existing.addedRoads],
    };
    return nextEdits;
  };

  const handleMoveObject = useCallback(
    (stripGroup: number, objectId: string, x: number, y: number) => {
      // Drag events can fire many times per second. Keep the canvas update immediate,
      // but write only the final settled position to the append-only training ledger.
      setPkg((prev) => {
        const nextEdits = ensureSheetEdits(prev, stripGroup);
        nextEdits[stripGroup].overrides[objectId] = {
          ...(nextEdits[stripGroup].overrides[objectId] || {}),
          x,
          y,
          source: 'user-edit',
        };
        return {
          ...prev,
          sceneEdits: nextEdits,
          updatedAt: new Date().toISOString(),
        };
      });
      setSelectedObject((sel) =>
        sel && sel.id === objectId ? { ...sel, x, y, source: 'user-edit' } : sel
      );

      if (trainingMoveRevisionTimerRef.current !== null) {
        window.clearTimeout(trainingMoveRevisionTimerRef.current);
      }
      const movedPackageId = pkg.id;
      trainingMoveRevisionTimerRef.current = window.setTimeout(() => {
        trainingMoveRevisionTimerRef.current = null;
        const latestPackage = pkgRef.current;
        if (latestPackage.id !== movedPackageId) return;
        void queueTrainingRevision(
          latestPackage,
          'human_edit',
          `Recorded final position of drawing object ${objectId} on Strip ${stripGroup}.`
        ).catch((err) => {
          console.warn('[FiberDraft Training Ledger] CAD move revision save failed:', err);
        });
      }, 900);
    },
    [pkg.id, queueTrainingRevision]
  );

  const handleCanvasPlaceObject = useCallback(
    (
      stripGroup: number,
      x: number,
      y: number,
      tool: 'add-landmark' | 'place-symbol',
      symbolKind: AssetSymbolKind
    ) => {
      const id = `user-${tool === 'add-landmark' ? 'lm' : 'sym'}-${Date.now()}`;
      const newObj: SceneObject =
        tool === 'add-landmark'
          ? {
              id,
              type: 'landmark',
              x,
              y,
              anchorX: x,
              anchorY: Math.min(460, Math.max(330, y)),
              rotation: 0,
              label: 'New Landmark',
              chainage: 0,
              side: y < 390 ? 'left' : 'right',
              offset: 20,
              source: 'user-edit',
              category: 'commercial',
              confirmed: true,
            }
          : {
              id,
              type: 'symbol',
              x,
              y,
              rotation: 0,
              label: symbolKind.toUpperCase(),
              chainage: 0,
              source: 'user-edit',
              symbolKind,
              confirmed: true,
            };

      const nextEdits = ensureSheetEdits(pkg, stripGroup);
      nextEdits[stripGroup].addedObjects.push(newObj);
      commitPackageChange(
        {
          ...pkg,
          sceneEdits: nextEdits,
          updatedAt: new Date().toISOString(),
        },
        `Placed ${newObj.label} (saved as user-edit).`
      );
      setSelectedObject(newObj);
      setActiveTool('select');
    },
    [pkg, commitPackageChange]
  );

  const handleUpdateSelectedLabel = useCallback(
    (stripGroup: number, objectId: string, label: string) => {
      const nextEdits = ensureSheetEdits(pkg, stripGroup);
      nextEdits[stripGroup].overrides[objectId] = {
        ...(nextEdits[stripGroup].overrides[objectId] || {}),
        label,
        source: 'user-edit',
      };
      commitPackageChange(
        { ...pkg, sceneEdits: nextEdits, updatedAt: new Date().toISOString() },
        `Updated drawing object label for ${objectId}.`
      );
      setSelectedObject((sel) =>
        sel && sel.id === objectId ? { ...sel, label, source: 'user-edit' } : sel
      );
    },
    [pkg, commitPackageChange]
  );

  const handleDeleteSelectedObject = useCallback(
    (stripGroup: number, objectId: string) => {
      const nextEdits = ensureSheetEdits(pkg, stripGroup);
      if (!nextEdits[stripGroup].deletedIds.includes(objectId)) {
        nextEdits[stripGroup].deletedIds.push(objectId);
      }
      commitPackageChange(
        {
          ...pkg,
          sceneEdits: nextEdits,
          updatedAt: new Date().toISOString(),
        },
        'Removed object from strip sheet (saved in user-edits).'
      );
      setSelectedObject(null);
    },
    [pkg, commitPackageChange]
  );

  const handleFinishDraftRoad = useCallback(
    (stripGroup: number, roadName: string) => {
      if (draftRoadPoints.length < 2) return;
      const nextEdits = ensureSheetEdits(pkg, stripGroup);
      nextEdits[stripGroup].addedRoads.push({
        id: `user-road-${Date.now()}`,
        label: roadName,
        points: draftRoadPoints,
        source: 'user-edit',
      });
      commitPackageChange(
        {
          ...pkg,
          sceneEdits: nextEdits,
          updatedAt: new Date().toISOString(),
        },
        `Added traced road "${roadName}" to Strip ${stripGroup}.`
      );
      setDraftRoadPoints([]);
      setActiveTool('select');
    },
    [pkg, draftRoadPoints, commitPackageChange]
  );

  const handleResetSheetEdits = useCallback(
    (stripGroup: number) => {
      const nextEdits = { ...(pkg.sceneEdits || {}) };
      delete nextEdits[stripGroup];
      commitPackageChange(
        {
          ...pkg,
          sceneEdits: nextEdits,
          updatedAt: new Date().toISOString(),
        },
        `Reset custom CAD edits on Strip ${stripGroup}.`
      );
      setSelectedObject(null);
    },
    [pkg, commitPackageChange]
  );

  // --- Google Places Nearby Suggestions Handlers (never auto-confirmed!) ---
  const handleAddSuggestedLandmarks = useCallback(
    (suggestions: RouteLandmark[]) => {
      if (suggestions.length === 0) return;
      setPkg((prev) => {
        const existing = new Set(prev.landmarks.map((l) => l.name.trim().toLowerCase()));
        const unique = suggestions.filter(
          (s) => !existing.has(s.name.trim().toLowerCase())
        );
        if (unique.length === 0) return prev;
        return {
          ...prev,
          landmarks: [...prev.landmarks, ...unique],
          updatedAt: new Date().toISOString(),
        };
      });
    },
    []
  );

  const handleConfirmSuggestedLandmark = useCallback(
    (landmarkId: string) => {
      const next: EngineeringPackage = {
        ...pkg,
        landmarks: pkg.landmarks.map((l) =>
          l.id === landmarkId
            ? { ...l, source: 'user-edit' as const, confirmed: true }
            : l
        ),
        updatedAt: new Date().toISOString(),
      };
      commitPackageChange(next, 'Confirmed suggested landmark as a verified navigation cue.');
    },
    [pkg, commitPackageChange]
  );

  const handleDismissSuggestedLandmark = useCallback(
    (landmarkId: string) => {
      const next: EngineeringPackage = {
        ...pkg,
        landmarks: pkg.landmarks.filter((l) => l.id !== landmarkId),
        updatedAt: new Date().toISOString(),
      };
      commitPackageChange(next, 'Dismissed Google Places suggestion.');
    },
    [pkg, commitPackageChange]
  );

  // --- Stage & Template Style ---
  const handleChangeStage = (stage: DesignStage) => {
    if (pkg.meta.stage === stage) return;
    commitPackageChange(
      {
        ...pkg,
        meta: { ...pkg.meta, stage },
        updatedAt: new Date().toISOString(),
      },
      `Switched drawing package stage to ${stage}.`
    );
  };

  const handleUpdateTemplateStyle = (patch: TemplateStylePatch) => {
    let next: EngineeringPackage = JSON.parse(JSON.stringify(pkg));
    if (patch.titleBlockStyle) {
      next.meta.titleBlockStyle = patch.titleBlockStyle;
      if (patch.titleBlockStyle === 'BAYOBAB_ICHIEM' && !patch.clientName) {
        next.meta.clientName = 'BAYOBAB NIGERIA';
        next.meta.partnerName = 'ICHIEM NIGERIA LIMITED';
        next.meta.contractorName = 'ICHIEM Nigeria Limited';
        next.meta.drawnBy = 'ICHIEM';
      } else if (patch.titleBlockStyle === 'MTN_BAYOBAB' && !patch.clientName) {
        next.meta.clientName = 'MTN NIGERIA';
        next.meta.partnerName = 'BAYOBAB NIGERIA';
        next.meta.contractorName = 'Epath Project Nigeria';
        next.meta.drawnBy = 'EPATH';
      }
    }
    if (patch.projectTitle !== undefined) next.meta.projectTitle = patch.projectTitle;
    if (patch.clientName !== undefined) next.meta.clientName = patch.clientName;
    if (patch.partnerName !== undefined) next.meta.partnerName = patch.partnerName;
    if (patch.contractorName !== undefined) {
      next.meta.contractorName = patch.contractorName;
      next.meta.drawnBy =
        patch.drawnBy || patch.contractorName.trim().split(/\s+/)[0]?.toUpperCase() || 'ENG';
    }
    if (patch.drawnBy !== undefined) next.meta.drawnBy = patch.drawnBy;
    if (patch.region !== undefined) next.meta.region = patch.region;
    if (patch.cableSpec !== undefined) {
      next.meta.cableSpec = patch.cableSpec;
      next.routes = next.routes.map((r) => ({ ...r, cableType: patch.cableSpec! }));
    }
    if (patch.draftingStyle) next.meta.draftingStyle = patch.draftingStyle;
    if (patch.distributionStyle) next.meta.distributionStyle = patch.distributionStyle;
    if (patch.nodePrefix && patch.nodePrefix !== next.meta.nodePrefix) {
      next = applyNodePrefixToPackage(next, patch.nodePrefix);
    }
    next.updatedAt = new Date().toISOString();
    commitPackageChange(next, 'Updated project profile and CAD settings across all sheets.');
  };

  // --- Disposable Local Multi-Project Workspace Actions ---
  const handleSaveProjectSnapshot = () => {
    const updated = saveProjectSnapshot(pkg);
    setSavedProjects(updated);
    setStatusMessage(`Saved "${pkg.meta.projectTitle}" to local workspace.`);
  };

  const handleLoadSavedProject = (record: SavedProjectRecord) => {
    commitPackageChange(
      JSON.parse(JSON.stringify(record.pkg)),
      `Loaded saved project "${record.projectTitle}".`
    );
    setActiveSheetNumber(5);
    setActiveTab('sheets');
  };

  const handleDeleteSavedProject = (projectId: string) => {
    const updated = deleteSavedProject(projectId);
    setSavedProjects(updated);
    setStatusMessage('Deleted finished project from workspace.');
  };

  // --- Milestone 2 & 3 Deterministic Engineering Handlers ---
  const handleApplyCableDrumPlan = (config: CableCalculatorConfig) => {
    const { pkg: nextPkg, plan } = applyCableDrumPlanToPackage(pkg, config);
    commitPackageChange(
      nextPkg,
      `Applied cable & drum plan: ${plan.totalCableMeters.toLocaleString()}m cable across ${plan.drumsRequired} drum(s) with ${plan.predictedJointCount} Joint Box(es).`
    );
  };

  const handleApplySurveyDiff = (report: SurveyDiffReport) => {
    const nextPkg = applySurveyDiffToPackage(pkg, report);
    commitPackageChange(
      nextPkg,
      `Applied field survey GPS from ${report.surveyFileName} (${report.matchedCount + report.shiftedCount} chambers marked Surveyed; ready for individual verification).`
    );
  };

  const handlePromoteNodeStatus = (
    nodeId: string,
    nextStatus: AssetLifecycleStatus,
    note?: string
  ) => {
    const nextPkg = promoteNodeVerificationStatus(pkg, nodeId, nextStatus, note);
    commitPackageChange(nextPkg, `Chamber ${nodeId} lifecycle updated to ${nextStatus}.`);
  };

  const handleLoadReferencePackage = (refPkg: EngineeringPackage, label: string) => {
    commitPackageChange(refPkg, label);
    setActiveSheetNumber(5);
    setActiveTab('sheets');
  };

  const handleAddCurrentToCorpus = () => {
    if (customCorpus.some((p) => p.id === pkg.id)) return;
    const snapshot: EngineeringPackage = JSON.parse(JSON.stringify(pkg));
    // Compliance: never include Google Places suggested data in ML training corpus
    snapshot.landmarks = snapshot.landmarks.filter((l) => l.source !== 'suggested');
    setCustomCorpus((prev) => [snapshot, ...prev]);
    setStatusMessage(`Added ${pkg.meta.fibreCode} to your SFT training dataset.`);
  };

  const handleRemoveCustomPackage = (id: string) => {
    setCustomCorpus((prev) => prev.filter((p) => p.id !== id));
  };

  const handleApplyAutoFix = (autoFixKey: string) => {
    const fixed = applyAutoFixToPackage(pkg, autoFixKey);
    commitPackageChange(fixed, 'Applied QA fix and updated affected CAD sheets.');
  };

  const handleFixAll = () => {
    const fixed = applyAutoFixToPackage(pkg, 'fix-all');
    commitPackageChange(
      fixed,
      'Resolved all flagged QA discrepancies across Cover, Strip Maps, and SLD.'
    );
  };

  // --- KMZ Generation (Strict Data-First Rule 1 + Custom Project Profile + Deterministic Cable/Drum Plan) ---
  const handleGenerateFromKmz = async (
    kmz: ParsedKmzData,
    options: KmzGenerationOptions
  ) => {
    setIsGenerating(true);
    setErrorMessage(null);
    setStatusMessage('Parsing KMZ folders, computing UTM strip geometry & drum joints…');

    let baseline: EngineeringPackage | null = null;
    try {
      baseline = buildBaselineFromKmz(kmz, options);
      const response = await fetch('/api/design/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          baselinePackage: baseline,
          brief: options.brief,
          modelOverride: customModelId || undefined,
          kmzSummary: {
            fileName: kmz.fileName,
            totalLengthMeters: kmz.totalLengthMeters,
            folderSummary: kmz.folderSummary,
            tracedRoadNames: kmz.roads.map((r) => r.name),
            pinnedLandmarks: baseline.landmarks.map((l) => ({
              id: l.id,
              name: l.name,
              category: l.category,
              nearNodeId: l.nearNodeId,
              side: l.side,
              chainage: l.chainage,
              offsetMeters: l.offsetMeters,
              source: l.source || 'pinned',
            })),
          },
        }),
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || 'Failed to generate design from KMZ.');
      }

      const d = data.design;
      const nodeDesignMap = new Map<
        string,
        {
          roadName: string;
          sheetGroup: number;
          isJointBox: boolean;
          jointCode?: string;
          jointSerial?: string;
        }
      >();
      for (const nd of d.nodeDesigns || []) {
        nodeDesignMap.set(nd.id, nd);
      }

      // Only allow road names that actually exist in the KMZ Roads folder or baseline
      const validRoadNames = new Set(
        [
          ...kmz.roads.map((r) => r.name.toLowerCase()),
          ...baseline.nodes.map((n) => n.roadName.toLowerCase()),
        ].filter(Boolean)
      );

      const hasMultipleRoutes = (baseline.routeGeometries?.length ?? 0) > 1;
      const designedNodes = baseline.nodes.map((node) => {
        const aiNode = nodeDesignMap.get(node.id);
        if (!aiNode) return node;
        const proposedRoad = (aiNode.roadName || '').trim();
        const safeRoadName =
          proposedRoad && validRoadNames.has(proposedRoad.toLowerCase())
            ? proposedRoad
            : node.roadName;
        return {
          ...node,
          roadName: safeRoadName,
          sheetGroup: hasMultipleRoutes
            ? node.sheetGroup
            : Math.max(1, Number(aiNode.sheetGroup) || node.sheetGroup),
          isJointBox: Boolean(aiNode.isJointBox),
          jointCode: aiNode.isJointBox ? aiNode.jointCode || node.jointCode || 'JO' : undefined,
          jointSerial: aiNode.isJointBox ? aiNode.jointSerial || node.jointSerial : undefined,
          nodeType: aiNode.isJointBox
            ? ('JOINT_BOX' as const)
            : options.nodePrefix === 'MH'
              ? ('MANHOLE' as const)
              : ('HANDHOLE' as const),
          verified: node.isAutoGenerated || node.assetStatus === 'proposed' ? false : node.verified,
        };
      });

      const routeUpdateMap = new Map<
        string,
        { routeId: string; routeName: string; cableType: string; cableLengthMeters?: number }
      >();
      for (const ru of d.routeUpdates || []) {
        routeUpdateMap.set(ru.id, ru);
      }

      const designedRoutes = baseline.routes.map((r) => {
        const upd = routeUpdateMap.get(r.id);
        return upd
          ? {
              ...r,
              routeId: upd.routeId || r.routeId,
              routeName: upd.routeName || r.routeName,
              cableLengthMeters: upd.cableLengthMeters || r.cableLengthMeters,
              cableType: upd.cableType || d.cableSpec || r.cableType,
            }
          : r;
      });

      const validNodeIds = new Set(designedNodes.map((n) => n.id));
      const allowedCrossingKinds = new Set<CrossingKind>([
        'THRUSTBORING',
        'CULVERT',
        'DRAINAGE',
        'ROAD_CROSSING',
      ]);

      // Prefer KMZ Crossings folder first; append non-overlapping AI crossing specs
      const designedCrossings =
        baseline.crossings.length > 0
          ? baseline.crossings
          : (d.crossings || [])
              .filter((c: { afterNodeId: string }) => validNodeIds.has(c.afterNodeId))
              .map(
                (
                  c: {
                    afterNodeId: string;
                    boreLengthMeters: number;
                    pvcSpec: string;
                    hdpeSpec?: string;
                    roadCrossingLabel?: string;
                    crossingKind?: string;
                  },
                  idx: number
                ) => ({
                  id: `cx-ai-${idx + 1}`,
                  afterNodeId: c.afterNodeId,
                  boreLengthMeters: c.boreLengthMeters || 10,
                  pvcSpec: c.pvcSpec || 'Ø110mm PVC 12m',
                  hdpeSpec: c.hdpeSpec || undefined,
                  roadCrossingLabel: c.roadCrossingLabel || 'Road Crossing',
                  crossingKind: allowedCrossingKinds.has(c.crossingKind as CrossingKind)
                    ? (c.crossingKind as CrossingKind)
                    : options.draftingStyle === 'HIGHWAY_LONGHAUL'
                      ? 'ROAD_CROSSING'
                      : 'THRUSTBORING',
                })
              );

      // RULE 1 ENFORCEMENT: AI may ONLY shorten/re-rank EXISTING baseline landmarks — NEVER add invented places!
      const reviewedLandmarksMap = new Map<string, { shortLabel?: string }>();
      for (const rl of d.landmarkReviews || []) {
        if (rl && typeof rl.id === 'string') {
          reviewedLandmarksMap.set(rl.id, { shortLabel: rl.shortLabel });
        }
      }
      const reviewedLandmarks = baseline.landmarks.map((lm) => {
        const rev = reviewedLandmarksMap.get(lm.id);
        return rev?.shortLabel && rev.shortLabel.trim().length >= 3
          ? { ...lm, name: rev.shortLabel.trim() }
          : lm;
      });

      const designedQa: QaIssue[] = (d.qaIssues || []).map(
        (
          q: {
            severity: string;
            sheetRef: string;
            category: string;
            title: string;
            description: string;
            suggestedFix: string;
          },
          idx: number
        ) => ({
          id: `qa-ai-${idx + 1}`,
          severity:
            q.severity === 'critical'
              ? 'critical'
              : q.severity === 'warning'
                ? 'warning'
                : 'info',
          sheetRef: q.sheetRef || 'Sheet 1',
          category: (['Coordinates', 'Chainage', 'Numbering', 'Title Block', 'Typography'].includes(
            q.category
          )
            ? q.category
            : 'Title Block') as QaIssue['category'],
          title: q.title,
          description: q.description,
          suggestedFix: q.suggestedFix,
          resolved: false,
        })
      );

      const completePkg: EngineeringPackage = {
        ...baseline,
        aiSummary:
          d.aiSummary || 'Generated deterministic UTM strip-map package from KMZ folder data.',
        meta: {
          ...baseline.meta,
          projectTitle: d.projectTitle || baseline.meta.projectTitle,
          region: d.region || baseline.meta.region,
          fibreCode: d.fibreCode || baseline.meta.fibreCode,
          cableSpec: d.cableSpec || baseline.meta.cableSpec,
        },
        routes: designedRoutes,
        nodes: designedNodes,
        crossings: designedCrossings,
        landmarks: reviewedLandmarks,
        qaIssues: designedQa,
        updatedAt: new Date().toISOString(),
      };

      commitPackageChange(
        completePkg,
        `Generated ${buildSheetIndex(completePkg).length}-sheet ${completePkg.meta.stage} package from ${kmz.fileName}.`,
        'model_inference'
      );
      setActiveSheetNumber(5);
      setActiveTab('sheets');
    } catch (err) {
      if (baseline) {
        commitPackageChange(
          baseline,
          `Loaded deterministic UTM & cable-drum baseline from ${kmz.fileName} (AI refinement skipped: ${err instanceof Error ? err.message : 'API unavailable'}).`
        );
        setActiveSheetNumber(5);
        setActiveTab('sheets');
      } else {
        setErrorMessage(
          err instanceof Error ? err.message : 'Unable to complete KMZ design generation.'
        );
        setStatusMessage(null);
      }
    } finally {
      setIsGenerating(false);
    }
  };

  const handleRefineWithPrompt = async (instruction: string) => {
    setIsRefining(true);
    setErrorMessage(null);
    setStatusMessage('Applying calibrated OSP engineering instruction…');

    try {
      const response = await fetch('/api/design/refine', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          currentPackage: pkg,
          instruction,
          modelOverride: customModelId || undefined,
        }),
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || 'Failed to refine design.');
      }

      const patch = data.patch || {};
      // Preserve sceneEdits (source: 'user-edit') untouched during regeneration/refinement!
      const preservedEdits = pkg.sceneEdits ? JSON.parse(JSON.stringify(pkg.sceneEdits)) : {};
      let next: EngineeringPackage = JSON.parse(JSON.stringify(pkg));

      if (patch.resolveAllQaIssues) {
        next = applyAutoFixToPackage(next, 'fix-all');
      } else {
        if (patch.fixDuplicateIds) next = applyAutoFixToPackage(next, 'fix-duplicate-hh');
        if (patch.recalculateChainage) next = applyAutoFixToPackage(next, 'fix-chainage');
      }

      if (patch.metaPatch) {
        const mp = patch.metaPatch;
        if (mp.projectTitle) next.meta.projectTitle = mp.projectTitle;
        if (mp.stage === 'HLD' || mp.stage === 'LLD' || mp.stage === 'AS-BUILT') {
          next.meta.stage = mp.stage;
        }
        if (mp.region) {
          next.meta.region = mp.region;
          next.meta.headerRegionOverride = undefined;
        }
        if (mp.clearHeaderRegionOverride) next.meta.headerRegionOverride = undefined;
        if (mp.fibreCode) next.meta.fibreCode = mp.fibreCode;
        if (mp.clientName) next.meta.clientName = mp.clientName;
        if (mp.partnerName) next.meta.partnerName = mp.partnerName;
        if (mp.contractorName) next.meta.contractorName = mp.contractorName;
        if (mp.drawnBy) next.meta.drawnBy = mp.drawnBy;
        if (mp.checkedBy) next.meta.checkedBy = mp.checkedBy;
        if (mp.dateLabel) next.meta.dateLabel = mp.dateLabel;
        if (mp.cableSpec) {
          next.meta.cableSpec = mp.cableSpec;
          next.routes = next.routes.map((r) => ({ ...r, cableType: mp.cableSpec }));
        }
        if (mp.trenchDepthMm) next.meta.trenchDepthMm = mp.trenchDepthMm;
        if (mp.trenchWidthMm) next.meta.trenchWidthMm = mp.trenchWidthMm;
        if (mp.titleBlockStyle === 'MTN_BAYOBAB' || mp.titleBlockStyle === 'BAYOBAB_ICHIEM') {
          next.meta.titleBlockStyle = mp.titleBlockStyle;
          if (mp.titleBlockStyle === 'BAYOBAB_ICHIEM') {
            next.meta.clientName = 'BAYOBAB NIGERIA';
            next.meta.partnerName = 'ICHIEM NIGERIA LIMITED';
            next.meta.drawnBy = 'ICHIEM';
          }
        }
        if (mp.draftingStyle === 'VECTOR_URBAN' || mp.draftingStyle === 'HIGHWAY_LONGHAUL') {
          next.meta.draftingStyle = mp.draftingStyle;
        }
        if (
          mp.distributionStyle === 'INLINE' ||
          mp.distributionStyle === 'STACKED_WITH_LENGTHS'
        ) {
          next.meta.distributionStyle = mp.distributionStyle;
        }
        if (
          mp.nodePrefix === 'HH' ||
          mp.nodePrefix === 'MH' ||
          mp.nodePrefix === 'EO-' ||
          mp.nodePrefix === 'JE-'
        ) {
          next = applyNodePrefixToPackage(next, mp.nodePrefix);
        }
      }

      if (Array.isArray(patch.nodePatches) && patch.nodePatches.length > 0) {
        const npMap = new Map<string, Record<string, unknown>>();
        patch.nodePatches.forEach((np: Record<string, unknown>) => {
          if (typeof np.id === 'string') npMap.set(np.id.toUpperCase(), np);
        });
        next.nodes = next.nodes.map((n) => {
          const upd = npMap.get(n.id.toUpperCase());
          if (!upd) return n;
          return {
            ...n,
            isJointBox:
              typeof upd.isJointBox === 'boolean' ? upd.isJointBox : n.isJointBox,
            jointCode:
              typeof upd.jointCode === 'string' ? upd.jointCode : n.jointCode,
            jointSerial:
              typeof upd.jointSerial === 'string' ? upd.jointSerial : n.jointSerial,
            intervalMeters:
              typeof upd.intervalMeters === 'number' && upd.intervalMeters > 0
                ? upd.intervalMeters
                : n.intervalMeters,
            sheetGroup:
              typeof upd.sheetGroup === 'number' && upd.sheetGroup > 0
                ? upd.sheetGroup
                : n.sheetGroup,
          };
        });
      }

      if (typeof patch.nodesPerSheet === 'number' && patch.nodesPerSheet >= 1 && patch.nodesPerSheet <= 6) {
        const perSheet = Math.round(patch.nodesPerSheet);
        next.nodes = next.nodes.map((n, idx) => ({
          ...n,
          sheetGroup: Math.floor(idx / perSheet) + 1,
        }));
      }

      if (Array.isArray(patch.addCrossings) && patch.addCrossings.length > 0) {
        const allowedKinds = new Set<CrossingKind>([
          'THRUSTBORING',
          'CULVERT',
          'DRAINAGE',
          'ROAD_CROSSING',
        ]);
        patch.addCrossings.forEach(
          (
            cx: {
              afterNodeId: string;
              boreLengthMeters: number;
              pvcSpec: string;
              hdpeSpec?: string;
              roadCrossingLabel?: string;
              crossingKind?: string;
            },
            idx: number
          ) => {
            next.crossings.push({
              id: `cx-ref-${Date.now()}-${idx}`,
              afterNodeId: cx.afterNodeId.toUpperCase(),
              boreLengthMeters: cx.boreLengthMeters || 10,
              pvcSpec: cx.pvcSpec || 'Ø110mm PVC 12m',
              hdpeSpec: cx.hdpeSpec || undefined,
              roadCrossingLabel: cx.roadCrossingLabel || 'Road Crossing',
              crossingKind: allowedKinds.has(cx.crossingKind as CrossingKind)
                ? (cx.crossingKind as CrossingKind)
                : 'THRUSTBORING',
              source: 'user-edit',
            });
          }
        );
      }

      // Only add landmarks explicitly named by the user in their instruction (marked 'user-edit')
      if (Array.isArray(patch.addLandmarks) && patch.addLandmarks.length > 0) {
        patch.addLandmarks.forEach(
          (
            lm: { name: string; category: string; nearNodeId: string; side: string },
            idx: number
          ) => {
            if (
              lm.name &&
              instruction.toLowerCase().includes(lm.name.trim().toLowerCase().slice(0, 6))
            ) {
              next.landmarks.push({
                id: `lm-user-${Date.now()}-${idx}`,
                name: lm.name.trim(),
                category: (lm.category as LandmarkCategory) || 'commercial',
                nearNodeId: lm.nearNodeId.toUpperCase(),
                side: lm.side === 'right' ? 'right' : 'left',
                source: 'user-edit',
                confirmed: true,
              });
            }
          }
        );
      }

      next.sceneEdits = preservedEdits;
      next.aiSummary = patch.changeSummary || 'Updated engineering package.';
      next.updatedAt = new Date().toISOString();

      commitPackageChange(next, next.aiSummary, 'gemini_edit');
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to apply design instruction.'
      );
      setStatusMessage(null);
    } finally {
      setIsRefining(false);
    }
  };

  const handleRunAiAudit = async () => {
    setIsAuditing(true);
    setErrorMessage(null);
    setStatusMessage('Running 9-reference calibrated FTTS acceptance QA audit…');

    try {
      const response = await fetch('/api/design/audit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          currentPackage: pkg,
          modelOverride: customModelId || undefined,
        }),
      });

      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'QA audit request failed.');

      const auditedIssues: QaIssue[] = (data.issues || []).map(
        (
          item: {
            severity: string;
            sheetRef: string;
            category: string;
            title: string;
            description: string;
            suggestedFix: string;
          },
          idx: number
        ) => ({
          id: `qa-live-${Date.now()}-${idx}`,
          severity:
            item.severity === 'critical'
              ? 'critical'
              : item.severity === 'warning'
                ? 'warning'
                : 'info',
          sheetRef: item.sheetRef || 'Sheet 1',
          category: (['Coordinates', 'Chainage', 'Numbering', 'Title Block', 'Typography'].includes(
            item.category
          )
            ? item.category
            : 'Title Block') as QaIssue['category'],
          title: item.title,
          description: item.description,
          suggestedFix: item.suggestedFix,
          resolved: false,
        })
      );

      commitPackageChange(
        {
          ...pkg,
          qaIssues: auditedIssues,
          aiSummary: data.auditSummary || pkg.aiSummary,
          updatedAt: new Date().toISOString(),
        },
        data.auditSummary || `Completed AI audit: ${auditedIssues.length} findings.`,
        'qa_audit'
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to run QA audit.');
      setStatusMessage(null);
    } finally {
      setIsAuditing(false);
    }
  };

  // --- Exports (PDF, SVG, Visio VSDX, Scene Graph JSON, KML) ---
  const handlePrintPdf = () => window.print();

  const handleDownloadCurrentSvg = () => {
    const svgEl = activeSheetContainerRef.current?.querySelector('svg');
    if (!svgEl) return;
    const serializer = new XMLSerializer();
    const source = serializer.serializeToString(svgEl);
    const blob = new Blob([source], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${pkg.meta.fibreCode.replace(/\s+/g, '_')}_Sheet_${currentSheet.sheetNumber}_of_${currentSheet.totalSheets}.svg`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportVsdx = async () => {
    const blob = await exportPackageToVsdx(pkg);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${pkg.meta.fibreCode.replace(/\s+/g, '_')}_${pkg.meta.stage}.vsdx`;
    a.click();
    URL.revokeObjectURL(url);
    setStatusMessage('Exported Microsoft Visio (.vsdx) multi-page package from Scene Graph.');
  };

  const handleExportSceneJson = () => {
    const json = exportPackageSceneGraphJson(pkg);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${pkg.meta.fibreCode.replace(/\s+/g, '_')}_SceneGraph.json`;
    a.click();
    URL.revokeObjectURL(url);
    setStatusMessage('Exported deterministic UTM Scene Graph JSON.');
  };

  const handleExportKml = () => {
    const kml = exportPackageToKml(pkg);
    const blob = new Blob([kml], { type: 'application/vnd.google-earth.kml+xml' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${pkg.meta.fibreCode.replace(/\s+/g, '_')}_${pkg.meta.stage}.kml`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportDxf = () => {
    const plan = calculateCableAndDrumPlan(pkg);
    const dxf = exportPackageToDxf(pkg, plan);
    const blob = new Blob([dxf], { type: 'application/dxf;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(pkg.meta.fibreCode || pkg.meta.projectTitle).replace(/\s+/g, '_')}_${pkg.meta.stage}.dxf`;
    a.click();
    URL.revokeObjectURL(url);
    setStatusMessage('Exported layered metric AutoCAD (.dxf) file in UTM coordinates.');
  };

  const editCallbacks: StripCanvasEditCallbacks = useMemo(
    () => ({
      editMode,
      activeTool,
      activeSymbolKind,
      selectedObjectId: selectedObject?.id || null,
      draftRoadPoints,
      onSelectObject: setSelectedObject,
      onMoveObject: handleMoveObject,
      onCanvasPlaceObject: handleCanvasPlaceObject,
      onAddDraftRoadPoint: (pt) => setDraftRoadPoints((prev) => [...prev, pt]),
    }),
    [
      editMode,
      activeTool,
      activeSymbolKind,
      selectedObject?.id,
      draftRoadPoints,
      handleMoveObject,
      handleCanvasPlaceObject,
    ]
  );

  const isStripSheet = activeTab === 'sheets' && currentSheet.kind === 'strip-map';
  const activeStripGroup = isStripSheet ? currentSheet.stripGroupIndex || 1 : null;

  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col bg-slate-100 text-slate-900">
      {/* GOOGLE MAPS PLATFORM QUOTA WARNING BANNER (Section 8 Case A) */}
      {gmpQuotaExceeded && (
        <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm no-print">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}

      {/* TOP BAR: 3 clean single-line zones */}
      <header className="h-14 shrink-0 bg-white border-b border-slate-200 px-6 flex items-center justify-between gap-8 no-print">
        <div className="text-base font-extrabold tracking-tight text-slate-900 whitespace-nowrap shrink-0 font-[Plus_Jakarta_Sans]">
          FibreDraft AI
        </div>

        <nav className="flex items-center gap-6 h-full">
          <button
            type="button"
            onClick={() => setActiveTab('sheets')}
            className={`h-full inline-flex items-center text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'sheets'
                ? 'border-blue-700 text-slate-900'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            Drawing Sheets
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('engineering')}
            className={`h-full inline-flex items-center gap-1.5 text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'engineering'
                ? 'border-blue-700 text-slate-900'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <Calculator className="w-4 h-4 text-blue-700" />
            Engineering &amp; BoQ
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('map')}
            className={`h-full inline-flex items-center gap-1.5 text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'map'
                ? 'border-blue-700 text-slate-900'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <Globe2 className="w-4 h-4 text-cyan-700" />
            3D Globe &amp; Street View
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('qa')}
            className={`h-full inline-flex items-center text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'qa'
                ? 'border-blue-700 text-slate-900'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            QA &amp; Data{openQaCount > 0 ? ` (${openQaCount})` : ''}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('training')}
            className={`h-full inline-flex items-center text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'training'
                ? 'border-blue-700 text-slate-900'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            Training Studio
          </button>
        </nav>

        <div className="shrink-0 flex items-center gap-2">
          <button
            type="button"
            onClick={handleExportVsdx}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Export .VSDX
          </button>
          <button
            type="button"
            onClick={handlePrintPdf}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-md hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
          >
            <Printer className="w-3.5 h-3.5" />
            Export Multi-Page PDF
          </button>
        </div>
      </header>

      {/* MAIN THREE-PANE WORKSPACE (Left = CAD Tools | Center = Canvas/Globe | Right = AI Director) */}
      <div className="flex-1 flex min-h-0 overflow-hidden no-print">
        <CadToolsSidebar
          pkg={pkg}
          isStripSheet={isStripSheet}
          activeStripGroup={activeStripGroup}
          editMode={editMode}
          activeTool={activeTool}
          activeSymbolKind={activeSymbolKind}
          selectedObject={selectedObject}
          draftRoadPoints={draftRoadPoints}
          validation={validation}
          onToggleEditMode={() => {
            setEditMode((v) => !v);
            setSelectedObject(null);
            setDraftRoadPoints([]);
          }}
          onChangeTool={(tool) => {
            setActiveTool(tool);
            if (tool !== 'draw-road') setDraftRoadPoints([]);
          }}
          onChangeSymbolKind={setActiveSymbolKind}
          onUpdateSelectedLabel={handleUpdateSelectedLabel}
          onDeleteSelectedObject={handleDeleteSelectedObject}
          onFinishDraftRoad={handleFinishDraftRoad}
          onCancelDraftRoad={() => {
            setDraftRoadPoints([]);
            setActiveTool('select');
          }}
          onResetSheetEdits={handleResetSheetEdits}
          onConfirmSuggestedLandmark={handleConfirmSuggestedLandmark}
          onDismissSuggestedLandmark={handleDismissSuggestedLandmark}
          onJumpToSheet={(sheetNo) => {
            setActiveSheetNumber(Math.min(sheets.length, Math.max(1, sheetNo)));
            setActiveTab('sheets');
          }}
          onOpenGlobeScanner={() => setActiveTab('map')}
        />

        {/* CENTER VIEWPORT */}
        <main className="flex-1 min-w-0 h-full flex flex-col overflow-hidden">
          {activeTab === 'sheets' && (
            <>
              <div className="h-11 shrink-0 bg-white border-b border-slate-200 px-4 flex items-center justify-between gap-4">
                <div className="flex items-center gap-2 min-w-0">
                  <button
                    type="button"
                    disabled={activeSheetNumber <= 1}
                    onClick={() => setActiveSheetNumber((n) => Math.max(1, n - 1))}
                    className="p-1.5 rounded text-slate-600 hover:bg-slate-100 disabled:opacity-35 transition-colors"
                    aria-label="Previous sheet"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <span className="font-mono tabular-nums text-xs font-bold text-slate-900 whitespace-nowrap">
                    Sheet {currentSheet.sheetNumber} / {currentSheet.totalSheets}
                  </span>
                  <button
                    type="button"
                    disabled={activeSheetNumber >= sheets.length}
                    onClick={() =>
                      setActiveSheetNumber((n) => Math.min(sheets.length, n + 1))
                    }
                    className="p-1.5 rounded text-slate-600 hover:bg-slate-100 disabled:opacity-35 transition-colors"
                    aria-label="Next sheet"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                  <span className="text-slate-300" aria-hidden="true">
                    |
                  </span>
                  <span className="text-xs font-medium text-slate-700 truncate">
                    {currentSheet.title} — {currentSheet.subtitle}
                  </span>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setZoom((z) => Math.max(0.6, Number((z - 0.15).toFixed(2))))}
                    className="p-1.5 rounded text-slate-600 hover:bg-slate-100 transition-colors"
                    aria-label="Zoom out"
                  >
                    <ZoomOut className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setZoom(1)}
                    className="px-2 py-1 text-xs font-mono tabular-nums font-medium text-slate-700 hover:bg-slate-100 rounded transition-colors"
                  >
                    {Math.round(zoom * 100)}%
                  </button>
                  <button
                    type="button"
                    onClick={() => setZoom((z) => Math.min(1.8, Number((z + 0.15).toFixed(2))))}
                    className="p-1.5 rounded text-slate-600 hover:bg-slate-100 transition-colors"
                    aria-label="Zoom in"
                  >
                    <ZoomIn className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-auto drafting-canvas p-5 flex items-start justify-center">
                <div
                  ref={activeSheetContainerRef}
                  style={{
                    width: `${Math.round(1040 * zoom)}px`,
                    aspectRatio: '1400 / 990',
                  }}
                  className="bg-white border border-slate-300 shadow-md shrink-0 transition-[width] duration-150"
                >
                  <SheetRenderer
                    pkg={pkg}
                    sheet={currentSheet}
                    editCallbacks={isStripSheet ? editCallbacks : undefined}
                  />
                </div>
              </div>
            </>
          )}

          {activeTab === 'engineering' && (
            <EngineeringSuitePanel
              pkg={pkg}
              onApplyCableDrumPlan={handleApplyCableDrumPlan}
              onApplySurveyDiff={handleApplySurveyDiff}
              onPromoteNodeStatus={handlePromoteNodeStatus}
              onExportDxf={handleExportDxf}
              onJumpToSheet={(sheetNo) => {
                setActiveSheetNumber(Math.min(sheets.length, Math.max(1, sheetNo)));
                setActiveTab('sheets');
              }}
            />
          )}

          {activeTab === 'map' && (
            <GoogleEarthGlobeView
              pkg={pkg}
              onJumpToStripSheet={(stripGroup) => {
                setActiveSheetNumber(4 + stripGroup);
                setActiveTab('sheets');
              }}
              onAddSuggestedLandmarks={handleAddSuggestedLandmarks}
            />
          )}

          {activeTab === 'qa' && (
            <QaAndDataPanel
              pkg={pkg}
              isAuditing={isAuditing}
              onRunAiAudit={handleRunAiAudit}
              onApplyAutoFix={handleApplyAutoFix}
              onFixAll={handleFixAll}
              onPromoteNodeStatus={handlePromoteNodeStatus}
              onJumpToSheet={(sheetNo) => {
                setActiveSheetNumber(Math.min(sheets.length, Math.max(1, sheetNo)));
                setActiveTab('sheets');
              }}
            />
          )}

          {activeTab === 'training' && (
            <TrainingStudioPanel
              activePkg={pkg}
              customTrainingPackages={customCorpus}
              customModelId={customModelId}
              onUpdateCustomModelId={setCustomModelId}
              onAddCurrentToCorpus={handleAddCurrentToCorpus}
              onRemoveCustomPackage={handleRemoveCustomPackage}
              onLoadPackage={handleLoadReferencePackage}
              trainingWriteToken={trainingWriteToken}
              onTrainingWriteTokenChange={setTrainingWriteToken}
              projectId={trainingProjectId}
              rootReferenceId={activeTrainingLineage.rootReferenceId}
              headRevisionId={activeTrainingLineage.headRevisionId}
              onRegisterManualReference={handleRegisterManualReference}
              onLinkActivePackageAsReference={handleLinkActivePackageAsReference}
              onApproveTrainingRevision={handleApproveTrainingRevision}
            />
          )}
        </main>

        {/* RIGHT RAIL: Project Profile, Disposable Workspace & AI Design Director */}
        <AiDirectorPanel
          pkg={pkg}
          savedProjects={savedProjects}
          isGenerating={isGenerating}
          isRefining={isRefining}
          statusMessage={statusMessage}
          errorMessage={errorMessage}
          canUndo={undoStack.length > 0}
          onUndo={handleUndo}
          onGenerateFromKmz={handleGenerateFromKmz}
          onRefineWithPrompt={handleRefineWithPrompt}
          onLoadReferencePackage={handleLoadReferencePackage}
          onSaveProjectSnapshot={handleSaveProjectSnapshot}
          onLoadSavedProject={handleLoadSavedProject}
          onDeleteSavedProject={handleDeleteSavedProject}
          onChangeStage={handleChangeStage}
          onUpdateTemplateStyle={handleUpdateTemplateStyle}
        />
      </div>

      {/* BOTTOM HORIZONTAL SHEET INDEX DOCK (Replaces Left Sidebar Sheet List!) */}
      <footer className="h-[58px] shrink-0 bg-white border-t border-slate-200 px-3 flex items-center gap-2 no-print">
        <div className="flex items-center gap-1 shrink-0 pr-2 border-r border-slate-200">
          <button
            type="button"
            disabled={activeSheetNumber <= 1}
            onClick={() => {
              setActiveSheetNumber((n) => Math.max(1, n - 1));
              setActiveTab('sheets');
            }}
            className="p-1.5 rounded text-slate-600 hover:bg-slate-100 disabled:opacity-35"
            aria-label="Previous sheet"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <span className="text-[11px] font-mono font-bold text-slate-700 whitespace-nowrap">
            SHEETS ({sheets.length})
          </span>
          <button
            type="button"
            disabled={activeSheetNumber >= sheets.length}
            onClick={() => {
              setActiveSheetNumber((n) => Math.min(sheets.length, n + 1));
              setActiveTab('sheets');
            }}
            className="p-1.5 rounded text-slate-600 hover:bg-slate-100 disabled:opacity-35"
            aria-label="Next sheet"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Horizontal Sheet Tabs */}
        <div className="flex-1 flex items-center gap-1.5 overflow-x-auto py-1">
          {sheets.map((sheet) => {
            const isSelected =
              activeTab === 'sheets' && sheet.sheetNumber === activeSheetNumber;
            const hasGap = validation.sheetsMissingLandmarks.includes(sheet.sheetNumber);
            return (
              <button
                key={sheet.sheetNumber}
                type="button"
                onClick={() => {
                  setActiveSheetNumber(sheet.sheetNumber);
                  setActiveTab('sheets');
                }}
                className={`shrink-0 px-2.5 py-1.5 rounded-md border text-left transition-colors flex items-center gap-2 ${
                  isSelected
                    ? 'bg-blue-700 text-white border-blue-700 shadow-xs'
                    : hasGap
                      ? 'bg-amber-50 text-amber-950 border-amber-300 hover:bg-amber-100'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <span
                  className={`font-mono text-[10px] font-extrabold ${
                    isSelected ? 'text-blue-200' : 'text-slate-400'
                  }`}
                >
                  {String(sheet.sheetNumber).padStart(2, '0')}
                </span>
                <span className="text-[11px] font-semibold whitespace-nowrap">
                  {sheet.title}
                </span>
              </button>
            );
          })}
        </div>

        {/* Quick Vector / Data Export Actions */}
        <div className="flex items-center gap-1.5 shrink-0 pl-2 border-l border-slate-200">
          <button
            type="button"
            onClick={handleDownloadCurrentSvg}
            disabled={activeTab !== 'sheets'}
            className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-semibold text-slate-700 bg-slate-50 border border-slate-200 rounded hover:bg-slate-100 disabled:opacity-45 whitespace-nowrap"
            title="Export active sheet as SVG"
          >
            <FileCode2 className="w-3.5 h-3.5" />
            SVG
          </button>
          <button
            type="button"
            onClick={handleExportSceneJson}
            className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-semibold text-slate-700 bg-slate-50 border border-slate-200 rounded hover:bg-slate-100 whitespace-nowrap"
            title="Export editable Scene Graph JSON"
          >
            <Braces className="w-3.5 h-3.5" />
            JSON
          </button>
          <button
            type="button"
            onClick={handleExportDxf}
            className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-semibold text-blue-800 bg-blue-50 border border-blue-200 rounded hover:bg-blue-100 whitespace-nowrap"
            title="Export layered metric AutoCAD DXF"
          >
            <FileCode2 className="w-3.5 h-3.5" />
            DXF
          </button>
          <button
            type="button"
            onClick={handleExportKml}
            className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-semibold text-slate-700 bg-slate-50 border border-slate-200 rounded hover:bg-slate-100 whitespace-nowrap"
            title="Export Google Earth KML"
          >
            <Download className="w-3.5 h-3.5" />
            KML
          </button>
        </div>
      </footer>

      {/* HIDDEN MULTI-PAGE VECTOR PRINT DECK */}
      <div className="hidden print-deck">
        {sheets.map((sheet) => (
          <div key={`print-${sheet.sheetNumber}`} className="print-sheet">
            <SheetRenderer pkg={pkg} sheet={sheet} />
          </div>
        ))}
      </div>
    </div>
  );
}
