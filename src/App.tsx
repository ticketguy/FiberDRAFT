import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Brain,
  Calculator,
  Check,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  FileText,
  Globe2,
  GraduationCap,
  ImagePlus,
  LayoutGrid,
  Layers3,
  Moon,
  MoreHorizontal,
  MousePointer2,
  Plus,
  RotateCcw,
  Save,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Trash2,
  Undo2,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  AiDesignReasoningEntry,
  AssetLifecycleStatus,
  AssetSymbolKind,
  CrossingKind,
  DesignStage,
  DrawingGestureEvent,
  EngineeringPackage,
  LandmarkCategory,
  NodePrefix,
  ParsedKmzData,
  QaIssue,
  RouteLandmark,
  SavedProjectRecord,
  SceneObject,
  SheetDescriptor,
  SurveyDiffReport,
} from './types/engineering';
import { applyAutoFixToPackage } from './data/ogbakuProject';
import {
  buildBaselineFromKmz,
  buildSheetIndex,
  exportPackageToKml,
} from './lib/kmzParser';
import {
  buildSheetSceneGraph,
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
  BlankProjectOptions,
  clearPackageKmzData,
  createBlankEngineeringPackage,
  deleteSavedProject,
  exportProjectArchiveJson,
  listSavedProjects,
  loadOpenProjectTabs,
  OpenProjectTab,
  saveOpenProjectTabs,
  saveProjectSnapshot,
} from './lib/projectWorkspace';
import {
  deleteModelDraftSnapshot,
  listModelDraftSnapshots,
  ModelDraftSnapshot,
  saveModelDraftSnapshot,
} from './lib/directTrainingExport';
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
import { DrawingProcessStudio } from './components/DrawingProcessStudio';
import { ProjectHubView } from './components/ProjectHubView';
import { NewProjectModal } from './components/NewProjectModal';
import { ExportMenu } from './components/ExportMenu';
import { AddReferenceModal } from './components/AddReferenceModal';
import { DesignReasoningPanel } from './components/DesignReasoningPanel';
import {
  addCustomReference,
  attachKmzToReference,
  clearAllManagedReferences,
  getHiddenBuiltInReferenceCount,
  loadManagedReferences,
  ManagedReferenceRecord,
  NewReferenceInput,
  removeKmzFromReference,
  removeManagedReference,
  restoreHiddenBuiltInReferences,
  toggleCustomReferencePermanent,
} from './lib/referenceLibrary';
import {
  applyDesignPlanToPackage,
  buildDefaultDesignPlan,
  KmzDesignPlan,
  prepareReferencePayloadsForAi,
} from './lib/kmzDesignEngine';

const LEGACY_STORAGE_KEY = 'fibredraft_active_package_v3';
const MODEL_STORAGE_KEY = 'fibredraft_custom_model_id_v1';

type WorkspaceView =
  | 'hub'
  | 'sheets'
  | 'drawing-process'
  | 'engineering'
  | 'map'
  | 'qa'
  | 'training';

function makeTabId(): string {
  return `tab-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function appendDrawingGesture(
  pkg: EngineeringPackage,
  event: Omit<DrawingGestureEvent, 'id' | 'sequence' | 'createdAt'>
): EngineeringPackage {
  const history = pkg.drawingGestureEvents ?? [];
  const sequence = (history[history.length - 1]?.sequence ?? -1) + 1;
  const createdAt = new Date().toISOString();
  return {
    ...pkg,
    drawingGestureEvents: [
      ...history,
      {
        ...event,
        id: `${pkg.id}-gesture-${sequence}-${Date.now()}`,
        sequence,
        createdAt,
      },
    ].slice(-10000),
  };
}

const PURGED_BUILTIN_PKG_IDS = new Set([
  'ogbaku-mtn-ftts-2025',
  'umuahia-cluster10-lld-2025',
  'obiaruku-t2678-asbuilt-2025',
  'warri-t2644-asbuilt-2025',
  'kwale-t2664-asbuilt-2025',
]);

function initializeWorkspaceTabs(): {
  tabs: OpenProjectTab[];
  activeTabId: string | null;
  initialView: WorkspaceView;
} {
  const persisted = loadOpenProjectTabs();
  if (persisted) {
    const cleanTabs = persisted.tabs.filter(
      (t) =>
        !PURGED_BUILTIN_PKG_IDS.has(t.pkg.id) &&
        !t.pkg.id.startsWith('ref-ref-')
    );
    const active =
      cleanTabs.find((t) => t.tabId === persisted.activeTabId) ||
      cleanTabs[0] ||
      null;
    return {
      tabs: cleanTabs,
      activeTabId: active ? active.tabId : null,
      initialView: active ? 'sheets' : 'hub',
    };
  }

  // First-time migration from legacy single-project storage
  try {
    const legacyRaw = localStorage.getItem(LEGACY_STORAGE_KEY);
    if (legacyRaw) {
      const parsed = JSON.parse(legacyRaw) as EngineeringPackage;
      if (parsed && parsed.meta && Array.isArray(parsed.nodes)) {
        const tabId = makeTabId();
        return {
          tabs: [
            {
              tabId,
              pkg: parsed,
              activeSheetNumber: parsed.nodes.length > 0 ? 5 : 1,
              isDirty: false,
            },
          ],
          activeTabId: tabId,
          initialView: 'sheets',
        };
      }
    }
  } catch {
    // Ignore corrupt legacy storage
  }

  // Fresh install: start cleanly on the Project Hub with zero forced KMZ lock-in,
  // while keeping Ogbaku & other reference blueprints 1-click away in the Hub.
  return {
    tabs: [],
    activeTabId: null,
    initialView: 'hub',
  };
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

function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
}

export default function App() {
  const initialWorkspace = useMemo(() => initializeWorkspaceTabs(), []);

  // Multi-tab project state
  const [openTabs, setOpenTabs] = useState<OpenProjectTab[]>(initialWorkspace.tabs);
  const [activeTabId, setActiveTabId] = useState<string | null>(initialWorkspace.activeTabId);
  const [activeView, setActiveView] = useState<WorkspaceView>(initialWorkspace.initialView);

  const [savedProjects, setSavedProjects] = useState<SavedProjectRecord[]>(listSavedProjects);
  const [undoStack, setUndoStack] = useState<Array<{ tabId: string; pkg: EngineeringPackage }>>([]);
  const [customModelId, setCustomModelId] = useState<string>(loadCustomModelId);
  const [modelDrafts, setModelDrafts] = useState<ModelDraftSnapshot[]>(listModelDraftSnapshots);

  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    try {
      return localStorage.getItem('fibredraft_theme_v1') === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });

  // Explicit responsive drawers (no hover-auto-hide fighting)
  const [showLeftDrawer, setShowLeftDrawer] = useState<boolean>(false);
  const [showRightDrawer, setShowRightDrawer] = useState<boolean>(false);
  const [showMobileMore, setShowMobileMore] = useState<boolean>(false);

  // New Project / Import Modal + Add Reference Modal
  const [newProjectModalOpen, setNewProjectModalOpen] = useState<boolean>(false);
  const [newProjectModalMode, setNewProjectModalMode] = useState<'kmz' | 'blank' | 'archive'>('kmz');
  const [pendingKmzForModal, setPendingKmzForModal] = useState<ParsedKmzData | null>(null);
  const [addRefModalOpen, setAddRefModalOpen] = useState<boolean>(false);
  const [managedReferences, setManagedReferences] = useState<ManagedReferenceRecord[]>(
    loadManagedReferences
  );
  const [hiddenBuiltInRefCount, setHiddenBuiltInRefCount] = useState<number>(
    getHiddenBuiltInReferenceCount
  );

  const [zoom, setZoom] = useState<number>(1);
  const [pdfPaperSize, setPdfPaperSize] = useState<'A2' | 'A3' | 'A4'>(() => {
    try {
      const stored = localStorage.getItem('fibredraft_pdf_paper_size_v1');
      return stored === 'A2' || stored === 'A4' ? stored : 'A3';
    } catch {
      return 'A3';
    }
  });

  // Interactive CAD Edit Mode State
  const [editMode, setEditMode] = useState<boolean>(false);
  const [activeTool, setActiveTool] = useState<CadToolMode>('select');
  const [activeSymbolKind, setActiveSymbolKind] = useState<AssetSymbolKind>('handhole');
  const [selectedObject, setSelectedObject] = useState<SceneObject | null>(null);
  const [draftRoadPoints, setDraftRoadPoints] = useState<Pt2D[]>([]);

  // Google Maps Platform Quota Warning
  const [gmpQuotaExceeded, setGmpQuotaExceeded] = useState<boolean>(false);

  // Loaded KMZ/KML overlays displayed on 3D Globe
  const [kmzOverlays, setKmzOverlays] = useState<ParsedKmzData[]>([]);

  // Async activity + toast notifications
  const [isGenerating, setIsGenerating] = useState(false);
  const [isRefining, setIsRefining] = useState(false);
  const [isAuditing, setIsAuditing] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Design Reasoning Drawer + Sheet Actions (Request Change, Delete Sheet, Scrap Design)
  const [reasoningOpen, setReasoningOpen] = useState(false);
  const [sheetChangeOpen, setSheetChangeOpen] = useState(false);
  const [sheetChangeDraft, setSheetChangeDraft] = useState('');
  const [confirmDeleteSheet, setConfirmDeleteSheet] = useState(false);
  const [confirmScrapDesign, setConfirmScrapDesign] = useState(false);

  const activeSheetContainerRef = useRef<HTMLDivElement | null>(null);

  // Derived active tab & package (safe fallback only used when hub is shown and no tab is open)
  const activeTabRecord = useMemo(
    () => openTabs.find((t) => t.tabId === activeTabId) || openTabs[0] || null,
    [openTabs, activeTabId]
  );

  const emptyFallbackPackage = useMemo<EngineeringPackage>(
    () =>
      createBlankEngineeringPackage({
        projectTitle: 'Untitled Fiber Project',
        clientName: '',
        region: '',
        stage: 'LLD',
        cableSpec: 'GYFTY 96F G.652D',
      }),
    []
  );

  const hasActiveProject = Boolean(activeTabRecord);
  const pkg: EngineeringPackage = activeTabRecord?.pkg ?? emptyFallbackPackage;
  const activeSheetNumber = activeTabRecord?.activeSheetNumber ?? 1;

  const sheets = useMemo(() => buildSheetIndex(pkg), [pkg]);
  const currentSheet = useMemo(
    () => sheets.find((s) => s.sheetNumber === activeSheetNumber) || sheets[0],
    [sheets, activeSheetNumber]
  );
  const validation = useMemo(() => validateEngineeringPackage(pkg), [pkg]);

  const openQaCount = useMemo(
    () => (hasActiveProject ? pkg.qaIssues.filter((q) => !q.resolved).length + validation.failCount : 0),
    [hasActiveProject, pkg.qaIssues, validation.failCount]
  );

  const canUndo = useMemo(
    () => Boolean(activeTabRecord && undoStack.some((u) => u.tabId === activeTabRecord.tabId)),
    [activeTabRecord, undoStack]
  );

  const hasLoadedKmzGeometry = useMemo(
    () =>
      hasActiveProject &&
      (pkg.nodes.length > 0 || pkg.polyline.length > 0 || pkg.routes.length > 0),
    [hasActiveProject, pkg.nodes.length, pkg.polyline.length, pkg.routes.length]
  );

  // Persist open project tabs
  useEffect(() => {
    saveOpenProjectTabs(openTabs, activeTabId);
  }, [openTabs, activeTabId]);

  useEffect(() => {
    try {
      localStorage.setItem(MODEL_STORAGE_KEY, customModelId);
    } catch {
      // Ignore storage quota errors
    }
  }, [customModelId]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    try {
      localStorage.setItem('fibredraft_theme_v1', theme);
    } catch {
      // Ignore storage quota errors
    }
  }, [theme]);

  useEffect(() => {
    try {
      localStorage.setItem('fibredraft_pdf_paper_size_v1', pdfPaperSize);
    } catch {
      // Ignore storage quota errors
    }
  }, [pdfPaperSize]);

  // Listen for GMP quota events
  useEffect(() => {
    const onQuota = () => setGmpQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuota);
  }, []);

  // Auto-dismiss transient success toast after 5s
  useEffect(() => {
    if (!statusMessage || isGenerating || isRefining || isAuditing) return;
    const timer = window.setTimeout(() => setStatusMessage(null), 5000);
    return () => window.clearTimeout(timer);
  }, [statusMessage, isGenerating, isRefining, isAuditing]);

  const setActiveSheetNumber = useCallback(
    (updater: number | ((prev: number) => number)) => {
      if (!activeTabRecord) return;
      const targetTabId = activeTabRecord.tabId;
      setOpenTabs((prev) =>
        prev.map((tab) => {
          if (tab.tabId !== targetTabId) return tab;
          const nextNum =
            typeof updater === 'function' ? updater(tab.activeSheetNumber) : updater;
          return { ...tab, activeSheetNumber: Math.max(1, nextNum) };
        })
      );
    },
    [activeTabRecord]
  );

  // Clamp sheet index if sheets shrink
  useEffect(() => {
    if (hasActiveProject && activeSheetNumber > sheets.length) {
      setActiveSheetNumber(sheets.length);
    }
  }, [hasActiveProject, sheets.length, activeSheetNumber, setActiveSheetNumber]);

  // Clear selection / draft road when switching sheets or tabs
  useEffect(() => {
    setSelectedObject(null);
    setDraftRoadPoints([]);
  }, [activeSheetNumber, activeTabId]);

  // Update active tab's package cleanly
  const updateActiveTabPkg = useCallback(
    (updater: (prev: EngineeringPackage) => EngineeringPackage, markDirty = true) => {
      if (!activeTabRecord) return;
      const targetTabId = activeTabRecord.tabId;
      setOpenTabs((prev) =>
        prev.map((tab) =>
          tab.tabId === targetTabId
            ? {
                ...tab,
                pkg: updater(tab.pkg),
                isDirty: markDirty ? true : tab.isDirty,
              }
            : tab
        )
      );
    },
    [activeTabRecord]
  );

  const commitPackageChange = useCallback(
    (nextPkg: EngineeringPackage, note?: string) => {
      if (!activeTabRecord) return;
      const targetTabId = activeTabRecord.tabId;
      setUndoStack((prev) => [...prev.slice(-18), { tabId: targetTabId, pkg: activeTabRecord.pkg }]);
      setOpenTabs((prev) =>
        prev.map((tab) =>
          tab.tabId === targetTabId ? { ...tab, pkg: nextPkg, isDirty: true } : tab
        )
      );
      setErrorMessage(null);
      if (note) setStatusMessage(note);
    },
    [activeTabRecord]
  );

  const handleSaveProjectSnapshot = useCallback(() => {
    if (!activeTabRecord) return;
    const updated = saveProjectSnapshot(activeTabRecord.pkg);
    setSavedProjects(updated);
    setOpenTabs((prev) =>
      prev.map((t) => (t.tabId === activeTabRecord.tabId ? { ...t, isDirty: false } : t))
    );
    setStatusMessage(`Saved "${activeTabRecord.pkg.meta.projectTitle}" to your workspace library.`);
  }, [activeTabRecord]);

  // Global keyboard shortcuts (Ctrl/Cmd+S to save, ArrowLeft/Right on sheets)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        if (hasActiveProject) {
          e.preventDefault();
          handleSaveProjectSnapshot();
        }
        return;
      }

      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT')
      ) {
        return;
      }
      if (activeView !== 'sheets' || !hasActiveProject) return;
      if (e.key === 'ArrowRight') {
        setActiveSheetNumber((n) => Math.min(sheets.length, n + 1));
      } else if (e.key === 'ArrowLeft') {
        setActiveSheetNumber((n) => Math.max(1, n - 1));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeView, hasActiveProject, sheets.length, setActiveSheetNumber, handleSaveProjectSnapshot]);

  // --- Multi-Tab Project Management Actions ---
  const openPackageInStudio = useCallback(
    (
      nextPkg: EngineeringPackage,
      options?: {
        openMode?: 'new-tab' | 'replace-current';
        note?: string;
        initialSheet?: number;
        isDirty?: boolean;
        sourceFileName?: string;
        targetView?: WorkspaceView;
      }
    ) => {
      const mode = options?.openMode ?? 'new-tab';
      const defaultSheet =
        options?.initialSheet ?? (nextPkg.nodes.length > 0 ? Math.min(5, buildSheetIndex(nextPkg).length) : 1);

      if (mode === 'replace-current' && activeTabRecord) {
        const targetId = activeTabRecord.tabId;
        setUndoStack((prev) => [...prev.slice(-18), { tabId: targetId, pkg: activeTabRecord.pkg }]);
        setOpenTabs((prev) =>
          prev.map((t) =>
            t.tabId === targetId
              ? {
                  ...t,
                  pkg: nextPkg,
                  activeSheetNumber: defaultSheet,
                  isDirty: options?.isDirty ?? true,
                  sourceFileName: options?.sourceFileName ?? nextPkg.sourceFileName,
                }
              : t
          )
        );
      } else {
        // If a tab with the same project id is already open (for saved projects), focus it
        const existing = openTabs.find((t) => t.pkg.id === nextPkg.id);
        if (existing) {
          setActiveTabId(existing.tabId);
        } else {
          const newId = makeTabId();
          const newTab: OpenProjectTab = {
            tabId: newId,
            pkg: nextPkg,
            activeSheetNumber: defaultSheet,
            isDirty: options?.isDirty ?? false,
            sourceFileName: options?.sourceFileName ?? nextPkg.sourceFileName,
          };
          setOpenTabs((prev) => [...prev, newTab]);
          setActiveTabId(newId);
        }
      }

      setActiveView(options?.targetView ?? 'sheets');
      setErrorMessage(null);
      if (options?.note) setStatusMessage(options.note);
    },
    [activeTabRecord, openTabs]
  );

  const handleCloseProjectTab = useCallback(
    (tabIdToClose: string) => {
      setOpenTabs((prev) => {
        const idx = prev.findIndex((t) => t.tabId === tabIdToClose);
        if (idx === -1) return prev;
        const remaining = prev.filter((t) => t.tabId !== tabIdToClose);
        if (activeTabId === tabIdToClose) {
          const fallback = remaining[Math.max(0, idx - 1)] || remaining[0] || null;
          setActiveTabId(fallback ? fallback.tabId : null);
          if (!fallback) {
            setActiveView('hub');
            setShowLeftDrawer(false);
            setShowRightDrawer(false);
          }
        }
        return remaining;
      });
      setUndoStack((prev) => prev.filter((item) => item.tabId !== tabIdToClose));
    },
    [activeTabId]
  );

  const handleSelectProjectTab = useCallback((tabId: string) => {
    setActiveTabId(tabId);
    setActiveView((prev) => (prev === 'hub' ? 'sheets' : prev));
  }, []);

  const handleOpenNewModal = useCallback((mode: 'kmz' | 'blank' | 'archive') => {
    setNewProjectModalMode(mode);
    setNewProjectModalOpen(true);
  }, []);

  const handleCreateBlankProject = useCallback(
    (opts: BlankProjectOptions, openMode: 'new-tab' | 'replace-current') => {
      const blank = createBlankEngineeringPackage(opts);
      openPackageInStudio(blank, {
        openMode,
        initialSheet: 1,
        isDirty: true,
        note: `Created blank project "${blank.meta.projectTitle}".`,
      });
    },
    [openPackageInStudio]
  );

  const handleClearActiveKmz = useCallback(() => {
    if (!activeTabRecord) return;
    const cleared = clearPackageKmzData(activeTabRecord.pkg);
    commitPackageChange(
      cleared,
      'Cleared KMZ route geometry from this tab. Import a new KMZ/KML or use Undo to restore.'
    );
    setActiveSheetNumber(1);
    setKmzOverlays([]);
    setEditMode(false);
    setSelectedObject(null);
  }, [activeTabRecord, commitPackageChange, setActiveSheetNumber]);

  const handleImportArchive = useCallback(
    (loadedPkg: EngineeringPackage, fileName: string, openMode: 'new-tab' | 'replace-current') => {
      openPackageInStudio(loadedPkg, {
        openMode,
        isDirty: false,
        sourceFileName: fileName,
        note: `Opened project archive "${fileName}".`,
      });
    },
    [openPackageInStudio]
  );

  const handleUndo = () => {
    if (!activeTabRecord) return;
    const idx = [...undoStack].reverse().findIndex((u) => u.tabId === activeTabRecord.tabId);
    if (idx === -1) return;
    const actualIdx = undoStack.length - 1 - idx;
    const previous = undoStack[actualIdx];
    setUndoStack((prev) => [...prev.slice(0, actualIdx), ...prev.slice(actualIdx + 1)]);
    setOpenTabs((prev) =>
      prev.map((t) =>
        t.tabId === activeTabRecord.tabId ? { ...t, pkg: previous.pkg, isDirty: true } : t
      )
    );
    setStatusMessage('Reverted last change.');
    setErrorMessage(null);
  };

  // --- Interactive CAD Edit Mode Handlers ---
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
      updateActiveTabPkg((prev) => {
        const nextEdits = ensureSheetEdits(prev, stripGroup);
        const before = buildSheetSceneGraph(prev, stripGroup).objects.find(
          (object) => object.id === objectId
        );
        nextEdits[stripGroup].overrides[objectId] = {
          ...(nextEdits[stripGroup].overrides[objectId] || {}),
          x,
          y,
          source: 'user-edit',
        };
        return appendDrawingGesture(
          {
            ...prev,
            sceneEdits: nextEdits,
            updatedAt: new Date().toISOString(),
          },
          {
            sheetGroup: stripGroup,
            kind: 'move-object',
            objectId,
            objectType: before?.type,
            fromX: before?.x,
            fromY: before?.y,
            toX: x,
            toY: y,
          }
        );
      });
      setSelectedObject((sel) =>
        sel && sel.id === objectId ? { ...sel, x, y, source: 'user-edit' } : sel
      );
    },
    [updateActiveTabPkg]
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
        appendDrawingGesture(
          {
            ...pkg,
            sceneEdits: nextEdits,
            updatedAt: new Date().toISOString(),
          },
          {
            sheetGroup: stripGroup,
            kind: tool === 'add-landmark' ? 'add-landmark' : 'place-symbol',
            objectId: newObj.id,
            objectType: newObj.type,
            symbolKind: tool === 'place-symbol' ? symbolKind : undefined,
            toX: x,
            toY: y,
            label: newObj.label,
          }
        ),
        `Placed ${newObj.label} (saved as user-edit).`
      );
      setSelectedObject(newObj);
      setActiveTool('select');
    },
    [pkg, commitPackageChange]
  );

  const handleUpdateSelectedLabel = useCallback(
    (stripGroup: number, objectId: string, label: string) => {
      updateActiveTabPkg((prev) => {
        const nextEdits = ensureSheetEdits(prev, stripGroup);
        const before = buildSheetSceneGraph(prev, stripGroup).objects.find(
          (object) => object.id === objectId
        );
        nextEdits[stripGroup].overrides[objectId] = {
          ...(nextEdits[stripGroup].overrides[objectId] || {}),
          label,
          source: 'user-edit',
        };
        return appendDrawingGesture(
          {
            ...prev,
            sceneEdits: nextEdits,
            updatedAt: new Date().toISOString(),
          },
          {
            sheetGroup: stripGroup,
            kind: 'edit-label',
            objectId,
            objectType: before?.type,
            toX: before?.x,
            toY: before?.y,
            label,
          }
        );
      });
      setSelectedObject((sel) =>
        sel && sel.id === objectId ? { ...sel, label, source: 'user-edit' } : sel
      );
    },
    [updateActiveTabPkg]
  );

  const handleDeleteSelectedObject = useCallback(
    (stripGroup: number, objectId: string) => {
      const before = buildSheetSceneGraph(pkg, stripGroup).objects.find(
        (object) => object.id === objectId
      );
      const nextEdits = ensureSheetEdits(pkg, stripGroup);
      if (!nextEdits[stripGroup].deletedIds.includes(objectId)) {
        nextEdits[stripGroup].deletedIds.push(objectId);
      }
      commitPackageChange(
        appendDrawingGesture(
          {
            ...pkg,
            sceneEdits: nextEdits,
            updatedAt: new Date().toISOString(),
          },
          {
            sheetGroup: stripGroup,
            kind: 'delete-object',
            objectId,
            objectType: before?.type,
            fromX: before?.x,
            fromY: before?.y,
            label: before?.label,
          }
        ),
        'Removed object from strip sheet.'
      );
      setSelectedObject(null);
    },
    [pkg, commitPackageChange]
  );

  const handleFinishDraftRoad = useCallback(
    (stripGroup: number, roadName: string) => {
      if (draftRoadPoints.length < 2) return;
      const nextEdits = ensureSheetEdits(pkg, stripGroup);
      const roadId = `user-road-${Date.now()}`;
      nextEdits[stripGroup].addedRoads.push({
        id: roadId,
        label: roadName,
        points: draftRoadPoints,
        source: 'user-edit',
      });
      commitPackageChange(
        appendDrawingGesture(
          {
            ...pkg,
            sceneEdits: nextEdits,
            updatedAt: new Date().toISOString(),
          },
          {
            sheetGroup: stripGroup,
            kind: 'draw-road',
            objectId: roadId,
            label: roadName,
            points: draftRoadPoints.map((point) => ({ x: point.x, y: point.y })),
          }
        ),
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

  // --- Google Places Nearby Suggestions ---
  const handleAddSuggestedLandmarks = useCallback(
    (suggestions: RouteLandmark[]) => {
      if (suggestions.length === 0) return;
      updateActiveTabPkg((prev) => {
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
    [updateActiveTabPkg]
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
      commitPackageChange(next, 'Confirmed suggested landmark as verified.');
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
      commitPackageChange(next, 'Dismissed suggested landmark.');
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
    commitPackageChange(next, 'Updated project profile and CAD settings.');
  };

  // --- Saved Projects Library Handlers ---
  const handleLoadSavedProject = (record: SavedProjectRecord) => {
    openPackageInStudio(JSON.parse(JSON.stringify(record.pkg)), {
      openMode: 'new-tab',
      isDirty: false,
      note: `Opened saved project "${record.projectTitle}".`,
    });
  };

  const handleDuplicateSavedProject = (record: SavedProjectRecord) => {
    const clone: EngineeringPackage = JSON.parse(JSON.stringify(record.pkg));
    clone.id = `proj-copy-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    clone.meta.projectTitle = `${record.projectTitle} (Copy)`;
    clone.updatedAt = new Date().toISOString();
    const updated = saveProjectSnapshot(clone);
    setSavedProjects(updated);
    openPackageInStudio(clone, {
      openMode: 'new-tab',
      isDirty: false,
      note: `Duplicated "${record.projectTitle}" into a new tab.`,
    });
  };

  const handleExportSavedProjectJson = (record: SavedProjectRecord) => {
    const json = exportProjectArchiveJson(record.pkg);
    const safeName = (record.pkg.meta.fibreCode || record.projectTitle || 'project').replace(
      /[^a-zA-Z0-9_-]+/g,
      '_'
    );
    downloadBlob(
      new Blob([json], { type: 'application/json;charset=utf-8' }),
      `${safeName}.fibredraft.json`
    );
    setStatusMessage(`Exported "${record.projectTitle}" backup (.fibredraft.json).`);
  };

  const handleDeleteSavedProject = (projectId: string) => {
    const updated = deleteSavedProject(projectId);
    setSavedProjects(updated);
    setStatusMessage('Deleted saved project from library.');
  };

  // --- Engineering & QA Handlers ---
  const handleApplyCableDrumPlan = () => {
    try {
      const { pkg: nextPkg, plan } = applyCableDrumPlanToPackage(pkg);
      commitPackageChange(
        nextPkg,
        `Applied cable & drum plan: ${plan.totalCableMeters.toLocaleString()}m cable across ${plan.drumsRequired} drum(s) with ${plan.predictedJointCount} Joint Box(es).`
      );
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : String(error));
    }
  };

  const handleApplySurveyDiff = (report: SurveyDiffReport) => {
    const nextPkg = applySurveyDiffToPackage(pkg, report);
    commitPackageChange(
      nextPkg,
      `Applied field survey GPS from ${report.surveyFileName} (${report.matchedCount + report.shiftedCount} chambers updated).`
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
    const clone: EngineeringPackage = JSON.parse(JSON.stringify(refPkg));
    clone.id = `ref-${refPkg.id}-${Date.now()}`;
    openPackageInStudio(clone, {
      openMode: 'new-tab',
      isDirty: false,
      note: label,
    });
  };

  // --- Managed Reference Design + Paired KMZ Library Handlers ---
  const handleAddReference = (input: NewReferenceInput) => {
    const updated = addCustomReference(input);
    setManagedReferences(updated);
    if (input.kmzData) {
      setKmzOverlays((prev) => [
        input.kmzData!,
        ...prev.filter((k) => k.fileName !== input.kmzData!.fileName),
      ]);
    }
    setStatusMessage(
      input.kmzFileName
        ? `Added reference "${input.name}" paired with ${input.kmzFileName}.`
        : `Added reference "${input.name}" to your Reference Library.`
    );
  };

  const handleOpenReferenceRecord = (record: ManagedReferenceRecord) => {
    const clone: EngineeringPackage = JSON.parse(JSON.stringify(record.pkg));
    clone.id = `ref-${record.id}-${Date.now()}`;
    if (record.kmzData) {
      setKmzOverlays((prev) => [
        record.kmzData!,
        ...prev.filter((k) => k.fileName !== record.kmzData!.fileName),
      ]);
    }
    openPackageInStudio(clone, {
      openMode: 'new-tab',
      isDirty: false,
      sourceFileName: record.kmzFileName || record.designFileName,
      note: record.kmzFileName
        ? `Opened copy of "${record.name}" + paired KMZ (${record.kmzFileName}) in a new tab.`
        : `Opened copy of "${record.name}" in a new tab.`,
    });
  };

  const handleRemoveReference = (id: string) => {
    const { records, removedName, removedKmzFileName } = removeManagedReference(id);
    setManagedReferences(records);
    setHiddenBuiltInRefCount(getHiddenBuiltInReferenceCount());
    if (removedKmzFileName) {
      setKmzOverlays((prev) => prev.filter((k) => k.fileName !== removedKmzFileName));
    }
    if (removedName) {
      setStatusMessage(
        removedKmzFileName
          ? `Removed reference "${removedName}" and its paired KMZ (${removedKmzFileName}).`
          : `Removed reference "${removedName}" from Reference Library.`
      );
    }
  };

  const handleToggleReferencePermanent = (id: string) => {
    setManagedReferences(toggleCustomReferencePermanent(id));
  };

  const handleAttachKmzToReference = (id: string, kmz: ParsedKmzData) => {
    setManagedReferences(attachKmzToReference(id, kmz));
    setStatusMessage(`Paired "${kmz.fileName}" with reference design.`);
  };

  const handleRemoveKmzFromReference = (id: string) => {
    const { records, removedKmzFileName } = removeKmzFromReference(id);
    setManagedReferences(records);
    if (removedKmzFileName) {
      setKmzOverlays((prev) => prev.filter((k) => k.fileName !== removedKmzFileName));
      setStatusMessage(`Unpaired "${removedKmzFileName}" from reference.`);
    }
  };

  const handleRestoreDefaultReferences = () => {
    setManagedReferences(restoreHiddenBuiltInReferences());
    setHiddenBuiltInRefCount(0);
  };

  const handleClearAllReferences = () => {
    const { records, removedCount, removedKmzFileNames } = clearAllManagedReferences();
    setManagedReferences(records);
    setHiddenBuiltInRefCount(0);
    if (removedKmzFileNames.length > 0) {
      const removedSet = new Set(removedKmzFileNames);
      setKmzOverlays((prev) => prev.filter((k) => !removedSet.has(k.fileName)));
    }
    setStatusMessage(
      removedCount > 0
        ? `Deleted all ${removedCount} reference design(s) and their paired KMZs.`
        : 'Reference Library is already empty.'
    );
  };

  const handleApplyAutoFix = (autoFixKey: string) => {
    const fixed = applyAutoFixToPackage(pkg, autoFixKey);
    commitPackageChange(fixed, 'Applied QA fix and updated affected CAD sheets.');
  };

  const handleFixAll = () => {
    const fixed = applyAutoFixToPackage(pkg, 'fix-all');
    commitPackageChange(fixed, 'Resolved all flagged QA discrepancies.');
  };

  // --- KMZ Design Generation (Uses Reviewed KmzDesignPlan + Geodesic Chamber Placement + Read-Only References) ---
  const handleGenerateFromKmzPlan = async (
    kmz: ParsedKmzData,
    plan: KmzDesignPlan,
    openMode: 'new-tab' | 'replace-current' = 'new-tab',
    useAi = true
  ) => {
    setErrorMessage(null);
    setKmzOverlays((prev) => [kmz, ...prev.filter((k) => k.fileName !== kmz.fileName)]);

    const rawBaseline = buildBaselineFromKmz(kmz, {
      stage: plan.stage,
      cableSpec: plan.cableSpec,
      region: plan.region,
      contractor: plan.contractorName,
      projectTitle: plan.projectTitle,
      clientName: plan.clientName,
      partnerName: plan.contractorName,
      drawnBy: plan.drawnBy,
      titleBlockStyle: plan.titleBlockStyle,
      draftingStyle: plan.draftingStyle,
      nodePrefix: plan.nodePrefix,
      distributionStyle:
        plan.draftingStyle === 'HIGHWAY_LONGHAUL' ? 'STACKED_WITH_LENGTHS' : 'INLINE',
    });

    // Apply engineered chamber placement, 2–4 chamber Strip Map pagination,
    // deterministic drum-boundary Joint Boxes, cable lengths, and confirmed specs.
    const designedBaseline = applyDesignPlanToPackage(rawBaseline, kmz, plan);
    const selectedRefs = managedReferences.filter((r) =>
      plan.selectedReferenceIds.includes(r.id)
    );

    const stripSheetCount = new Set(designedBaseline.nodes.map((n) => n.sheetGroup)).size;
    const jointCount = designedBaseline.nodes.filter((n) => n.isJointBox).length;

    const baselineReasoning: AiDesignReasoningEntry = {
      id: `reason-kmz-${Date.now()}`,
      timestamp: new Date().toISOString(),
      action: 'kmz-import',
      modelUsed: useAi ? 'KMZ Engineering Planner + Gemini' : 'KMZ Design Plan Engine',
      prompt: plan.brief || undefined,
      summary: `Designed "${designedBaseline.meta.projectTitle}" (${(kmz.totalLengthMeters / 1000).toFixed(2)} km) with ${designedBaseline.nodes.length} chamber(s) across ${stripSheetCount} Strip Map sheet(s) and ${jointCount} joint box(es).`,
      modelUnderstanding: plan.corridorUnderstanding,
      designDecisions: [
        `Chamber strategy: "${plan.chamberStrategy}" at ~${plan.targetSpacingMeters}m spacing (${designedBaseline.nodes.length} total ${plan.nodePrefix} chambers).`,
        `Paginated into ${stripSheetCount} clean Strip Map sheet(s) (${plan.chambersPerSheet} chambers per sheet).`,
        `Allocated ${jointCount} drum-boundary Joint Closure(s) for ${plan.drumCapacityMeters}m cable drums (${plan.cableSpec}, ${plan.hdpeSpec}, ${plan.trenchWidthMm}×${plan.trenchDepthMm}mm trench).`,
        ...(plan.referencePatternsApplied || []),
      ],
      inputsConsidered: [
        kmz.fileName,
        `${(kmz.totalLengthMeters / 1000).toFixed(2)} km`,
        `${designedBaseline.nodes.length} chambers`,
        `${stripSheetCount} strip sheets`,
        ...selectedRefs.map((r) => `Ref: ${r.name}`),
      ],
    };

    const baselineWithReasoning: EngineeringPackage = {
      ...designedBaseline,
      aiSummary: baselineReasoning.summary,
      aiReasoningHistory: [baselineReasoning, ...(designedBaseline.aiReasoningHistory ?? [])],
    };

    if (!useAi) {
      openPackageInStudio(baselineWithReasoning, {
        openMode,
        isDirty: true,
        sourceFileName: kmz.fileName,
        note: `Built "${designedBaseline.meta.projectTitle}" (${designedBaseline.nodes.length} chambers, ${buildSheetIndex(baselineWithReasoning).length} sheets).`,
      });
      return;
    }

    setIsGenerating(true);
    setStatusMessage(
      selectedRefs.length > 0
        ? `Designing "${plan.projectTitle}" with Gemini using ${selectedRefs.length} read-only Reference Design(s)…`
        : `Finalizing "${plan.projectTitle}" OSP design with Gemini…`
    );

    try {
      const referencePayloads = await prepareReferencePayloadsForAi(selectedRefs);

      const response = await fetch('/api/design/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          baselinePackage: designedBaseline,
          brief: plan.brief,
          designPlan: plan,
          referenceDesigns: referencePayloads,
          modelOverride: customModelId || undefined,
          kmzSummary: {
            fileName: kmz.fileName,
            totalLengthMeters: kmz.totalLengthMeters,
            folderSummary: kmz.folderSummary,
            tracedRoadNames: kmz.roads.map((r) => r.name),
            pinnedLandmarks: designedBaseline.landmarks.map((l) => ({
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
        throw new Error(data.error || 'Failed to generate AI design from KMZ.');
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

      const validRoadNames = new Set(
        [
          ...kmz.roads.map((r) => r.name.toLowerCase()),
          ...designedBaseline.nodes.map((n) => n.roadName.toLowerCase()),
        ].filter(Boolean)
      );

      const hasMultipleRoutes = (designedBaseline.routeGeometries?.length ?? 0) > 1;
      const designedNodes = designedBaseline.nodes.map((node) => {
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
            : plan.nodePrefix === 'MH'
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

      const designedRoutes = designedBaseline.routes.map((r) => {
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

      const designedCrossings =
        designedBaseline.crossings.length > 0
          ? designedBaseline.crossings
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
                    : plan.draftingStyle === 'HIGHWAY_LONGHAUL'
                      ? 'ROAD_CROSSING'
                      : 'THRUSTBORING',
                })
              );

      const reviewedLandmarksMap = new Map<string, { shortLabel?: string }>();
      for (const rl of d.landmarkReviews || []) {
        if (rl && typeof rl.id === 'string') {
          reviewedLandmarksMap.set(rl.id, { shortLabel: rl.shortLabel });
        }
      }
      const reviewedLandmarks = designedBaseline.landmarks.map((lm) => {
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

      const aiReasoningEntry: AiDesignReasoningEntry = {
        id: `reason-gen-${Date.now()}`,
        timestamp: new Date().toISOString(),
        action: 'generate',
        modelUsed: data.modelUsed || customModelId || 'gemini-4-hydrogen',
        prompt: plan.brief || undefined,
        summary:
          d.aiSummary || baselineReasoning.summary,
        modelUnderstanding:
          d.modelUnderstanding || plan.corridorUnderstanding,
        designDecisions:
          Array.isArray(d.designDecisions) && d.designDecisions.length > 0
            ? d.designDecisions
            : baselineReasoning.designDecisions,
        inputsConsidered: [
          kmz.fileName,
          `${(kmz.totalLengthMeters / 1000).toFixed(2)} km`,
          `${designedNodes.length} chambers`,
          `${designedCrossings.length} crossings`,
          ...selectedRefs.map((r) => `Ref: ${r.name}`),
        ],
      };

      const completePkg: EngineeringPackage = {
        ...designedBaseline,
        aiSummary: aiReasoningEntry.summary,
        aiReasoningHistory: [aiReasoningEntry, baselineReasoning],
        meta: {
          ...designedBaseline.meta,
          projectTitle: d.projectTitle || designedBaseline.meta.projectTitle,
          region: d.region || designedBaseline.meta.region,
          fibreCode: d.fibreCode || designedBaseline.meta.fibreCode,
          cableSpec: d.cableSpec || designedBaseline.meta.cableSpec,
        },
        routes: designedRoutes,
        nodes: designedNodes,
        crossings: designedCrossings,
        landmarks: reviewedLandmarks,
        qaIssues: designedQa,
        updatedAt: new Date().toISOString(),
      };

      setModelDrafts(
        saveModelDraftSnapshot(
          completePkg,
          'generate_from_kmz',
          data.modelUsed || customModelId || 'gemini-4-hydrogen',
          plan.brief
        )
      );

      openPackageInStudio(completePkg, {
        openMode,
        isDirty: true,
        sourceFileName: kmz.fileName,
        note: `Generated ${buildSheetIndex(completePkg).length}-sheet ${completePkg.meta.stage} package (${designedNodes.length} chambers) from ${kmz.fileName}.`,
      });
    } catch (err) {
      openPackageInStudio(baselineWithReasoning, {
        openMode,
        isDirty: true,
        sourceFileName: kmz.fileName,
        note: `Built "${designedBaseline.meta.projectTitle}" (${designedBaseline.nodes.length} chambers) locally — AI refinement skipped (${err instanceof Error ? err.message : 'API unavailable'}).`,
      });
    } finally {
      setIsGenerating(false);
    }
  };

  // Adapter for AI Director sidebar quick-generate form
  const handleGenerateFromKmz = async (
    kmz: ParsedKmzData,
    options: KmzGenerationOptions,
    openMode: 'new-tab' | 'replace-current' = 'new-tab',
    useAi = true
  ) => {
    const plan = buildDefaultDesignPlan(kmz, {
      projectTitle: options.projectTitle,
      clientName: options.clientName || '',
      contractorName: options.contractor || '',
      drawnBy: options.drawnBy || '',
      region: options.region || '',
      stage: options.stage,
      cableSpec: options.cableSpec || 'GYFTY 96F G.652D',
      draftingStyle: options.draftingStyle || 'VECTOR_URBAN',
      titleBlockStyle: options.titleBlockStyle || 'CUSTOM',
      nodePrefix: options.nodePrefix || 'HH',
      targetSpacingMeters: options.targetSpacingMeters || 480,
      chambersPerSheet: options.chambersPerSheet || 3,
      drumCapacityMeters: options.drumCapacityMeters || 3000,
      selectedReferenceIds: options.selectedReferenceIds || [],
      brief: options.brief || '',
    });
    await handleGenerateFromKmzPlan(kmz, plan, openMode, useAi);
  };

  // Quick Drop on Project Hub now opens the KMZ Design Studio for review instead of auto-dumping a raw script!
  const handleQuickDropKmzOnHub = (parsed: ParsedKmzData) => {
    setPendingKmzForModal(parsed);
    setNewProjectModalMode('kmz');
    setNewProjectModalOpen(true);
  };

  const handleRefineWithPrompt = async (instruction: string) => {
    setIsRefining(true);
    setErrorMessage(null);
    setStatusMessage('Applying calibrated OSP engineering instruction…');

    try {
      const globeNotesContext =
        (pkg.globeNotes ?? []).length > 0
          ? `\n\nPinned Earth Globe Field Observations (${pkg.globeNotes!.length}):\n` +
            pkg.globeNotes!
              .map(
                (n) =>
                  `- [${n.category}] "${n.title}" at (${n.lat.toFixed(5)}, ${n.lon.toFixed(5)})${
                    n.nearNodeId ? ` near ${n.nearNodeId}` : ''
                  }: ${n.body || 'No extra body'}`
              )
              .join('\n')
          : '';

      const response = await fetch('/api/design/refine', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          currentPackage: pkg,
          instruction: `${instruction}${globeNotesContext}`,
          modelOverride: customModelId || undefined,
        }),
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || 'Failed to refine design.');
      }

      const patch = data.patch || {};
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
            jointCode: typeof upd.jointCode === 'string' ? upd.jointCode : n.jointCode,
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

      const changeSummary = patch.changeSummary || 'Updated engineering package.';
      next.sceneEdits = preservedEdits;
      next.aiSummary = changeSummary;
      const isSheetScoped = instruction.startsWith('SHEET CHANGE REQUEST');
      const refineReasoning: AiDesignReasoningEntry = {
        id: `reason-ref-${Date.now()}`,
        timestamp: new Date().toISOString(),
        action: isSheetScoped ? 'sheet-change' : 'refine',
        modelUsed: data.modelUsed || customModelId || 'gemini-default',
        prompt: instruction.length > 260 ? `${instruction.slice(0, 260)}…` : instruction,
        sheetRef: isSheetScoped
          ? `Sheet ${currentSheet.sheetNumber} — ${currentSheet.title}`
          : undefined,
        summary: changeSummary,
        modelUnderstanding:
          patch.modelUnderstanding ||
          'Interpreted your design instruction against the active corridor state, keeping existing coordinates and approved user edits intact.',
        designDecisions:
          Array.isArray(patch.designDecisions) && patch.designDecisions.length > 0
            ? patch.designDecisions
            : [changeSummary],
      };
      next.aiReasoningHistory = [refineReasoning, ...(pkg.aiReasoningHistory ?? [])].slice(0, 30);
      next.updatedAt = new Date().toISOString();

      setModelDrafts(
        saveModelDraftSnapshot(
          next,
          'refine_with_prompt',
          customModelId || 'gemini-default',
          instruction
        )
      );

      commitPackageChange(next, next.aiSummary);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to apply design instruction.'
      );
      setStatusMessage(null);
    } finally {
      setIsRefining(false);
    }
  };

  // --- Sheet-Scoped Change Request, Delete Sheet, Restore Hidden Sheets, Scrap Design ---
  const handleRequestSheetChange = async (sheet: SheetDescriptor, instruction: string) => {
    const trimmed = instruction.trim();
    if (!trimmed) return;
    const scopedPrompt = [
      `SHEET CHANGE REQUEST — Sheet ${sheet.sheetNumber} (${sheet.title})`,
      sheet.kind === 'strip-map' && sheet.stripGroupIndex
        ? `Target Strip Map Group: ${sheet.stripGroupIndex} (${sheet.subtitle}).`
        : `Target Sheet Kind: ${sheet.kind} (${sheet.subtitle}).`,
      `Engineer request: ${trimmed}`,
      'Modify ONLY the elements relevant to this sheet while keeping all other sheets and verified coordinates intact.',
    ].join('\n');
    await handleRefineWithPrompt(scopedPrompt);
  };

  const handleDeleteSheet = (sheet: SheetDescriptor) => {
    setConfirmDeleteSheet(false);
    if (sheet.kind === 'cover') {
      setStatusMessage('Cover Sheet (Sheet 1) is the package anchor. Use Scrap Design to delete the entire design.');
      return;
    }

    if (sheet.kind === 'strip-map' && sheet.stripGroupIndex !== undefined) {
      const targetGroup = sheet.stripGroupIndex;
      const removedNodeIds = new Set(
        pkg.nodes.filter((n) => n.sheetGroup === targetGroup).map((n) => n.id)
      );
      const remainingNodes = pkg.nodes.filter((n) => n.sheetGroup !== targetGroup);
      const remainingCrossings = pkg.crossings.filter((c) => !removedNodeIds.has(c.afterNodeId));
      const remainingLandmarks = pkg.landmarks.filter((l) => !removedNodeIds.has(l.nearNodeId));
      const nextSceneEdits = { ...(pkg.sceneEdits ?? {}) };
      delete nextSceneEdits[targetGroup];

      const nextPkg: EngineeringPackage = {
        ...pkg,
        nodes: remainingNodes,
        crossings: remainingCrossings,
        landmarks: remainingLandmarks,
        sceneEdits: nextSceneEdits,
        updatedAt: new Date().toISOString(),
      };
      commitPackageChange(
        nextPkg,
        `Deleted ${sheet.title} (${removedNodeIds.size} chamber(s) removed — Undo available).`
      );
      const nextSheets = buildSheetIndex(nextPkg);
      setActiveSheetNumber(Math.min(Math.max(1, sheet.sheetNumber - 1), nextSheets.length));
      return;
    }

    // Optional standard sheets: legend, hld-map, distribution, sld
    const excluded = new Set(pkg.excludedSheetKeys ?? []);
    excluded.add(sheet.kind);
    const nextPkg: EngineeringPackage = {
      ...pkg,
      excludedSheetKeys: Array.from(excluded),
      updatedAt: new Date().toISOString(),
    };
    commitPackageChange(
      nextPkg,
      `Removed "${sheet.title}" from this design package (Undo or Restore Hidden Sheets anytime).`
    );
    const nextSheets = buildSheetIndex(nextPkg);
    setActiveSheetNumber(Math.min(Math.max(1, sheet.sheetNumber - 1), nextSheets.length));
  };

  const handleRestoreExcludedSheets = () => {
    if (!pkg.excludedSheetKeys?.length) return;
    commitPackageChange(
      {
        ...pkg,
        excludedSheetKeys: [],
        updatedAt: new Date().toISOString(),
      },
      'Restored all removed standard sheets to this design package.'
    );
  };

  const handleScrapActiveDesign = () => {
    if (!activeTabRecord) return;
    const scrappedTitle = activeTabRecord.pkg.meta.projectTitle || 'Active Design';
    const scrappedPkgId = activeTabRecord.pkg.id;
    const scrappedTabId = activeTabRecord.tabId;

    // Also remove from Saved Projects if this design was previously saved
    if (savedProjects.some((rec) => rec.id === scrappedPkgId)) {
      setSavedProjects(deleteSavedProject(scrappedPkgId));
    }

    setConfirmScrapDesign(false);
    setSheetChangeOpen(false);
    setConfirmDeleteSheet(false);
    handleCloseProjectTab(scrappedTabId);
    setStatusMessage(`Scrapped and deleted "${scrappedTitle}".`);
  };

  const handleRunAiAudit = async () => {
    setIsAuditing(true);
    setErrorMessage(null);
    setStatusMessage('Running FTTS acceptance QA audit…');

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

      const auditReasoning: AiDesignReasoningEntry = {
        id: `reason-audit-${Date.now()}`,
        timestamp: new Date().toISOString(),
        action: 'audit',
        modelUsed: data.modelUsed || customModelId || 'gemini-default',
        summary: data.auditSummary || `Completed AI QA audit with ${auditedIssues.length} finding(s).`,
        modelUnderstanding: `Audited ${pkg.nodes.length} chamber(s), ${pkg.routes.length} route leg(s), and ${pkg.crossings.length} crossing(s) for coordinate swaps, chainage drift, numbering conflicts, and drum-span limits.`,
        designDecisions:
          auditedIssues.length > 0
            ? auditedIssues.slice(0, 5).map((i) => `[${i.severity.toUpperCase()} · ${i.sheetRef}] ${i.title}`)
            : ['Zero critical or warning QA defects detected across the active design package.'],
      };

      commitPackageChange(
        {
          ...pkg,
          qaIssues: auditedIssues,
          aiSummary: data.auditSummary || pkg.aiSummary,
          aiReasoningHistory: [auditReasoning, ...(pkg.aiReasoningHistory ?? [])].slice(0, 30),
          updatedAt: new Date().toISOString(),
        },
        data.auditSummary || `Completed AI audit: ${auditedIssues.length} findings.`
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to run QA audit.');
      setStatusMessage(null);
    } finally {
      setIsAuditing(false);
    }
  };

  // --- Unified Exports ---
  const handlePrintPdf = () => window.print();

  const handleExportArchiveJson = () => {
    const json = exportProjectArchiveJson(pkg);
    const safeName = (pkg.meta.fibreCode || pkg.meta.projectTitle || 'project').replace(
      /[^a-zA-Z0-9_-]+/g,
      '_'
    );
    downloadBlob(
      new Blob([json], { type: 'application/json;charset=utf-8' }),
      `${safeName}.fibredraft.json`
    );
    setStatusMessage('Exported reloadable project backup (.fibredraft.json).');
  };

  const handleDownloadCurrentSvg = () => {
    const svgEl = activeSheetContainerRef.current?.querySelector('svg');
    if (!svgEl) return;
    const serializer = new XMLSerializer();
    const source = serializer.serializeToString(svgEl);
    downloadBlob(
      new Blob([source], { type: 'image/svg+xml;charset=utf-8' }),
      `${(pkg.meta.fibreCode || 'sheet').replace(/\s+/g, '_')}_Sheet_${currentSheet.sheetNumber}_of_${currentSheet.totalSheets}.svg`
    );
  };

  const handleExportVsdx = async () => {
    const blob = await exportPackageToVsdx(pkg);
    downloadBlob(
      blob,
      `${(pkg.meta.fibreCode || 'project').replace(/\s+/g, '_')}_${pkg.meta.stage}.vsdx`
    );
    setStatusMessage('Exported Microsoft Visio (.vsdx) multi-page package.');
  };

  const handleExportSceneJson = () => {
    const json = exportPackageSceneGraphJson(pkg);
    downloadBlob(
      new Blob([json], { type: 'application/json;charset=utf-8' }),
      `${(pkg.meta.fibreCode || 'project').replace(/\s+/g, '_')}_SceneGraph.json`
    );
    setStatusMessage('Exported deterministic UTM Scene Graph JSON.');
  };

  const handleExportKml = () => {
    const kml = exportPackageToKml(pkg);
    downloadBlob(
      new Blob([kml], { type: 'application/vnd.google-earth.kml+xml' }),
      `${(pkg.meta.fibreCode || 'project').replace(/\s+/g, '_')}_${pkg.meta.stage}.kml`
    );
    setStatusMessage('Exported Google Earth KML (.kml).');
  };

  const handleExportDxf = () => {
    try {
      const plan = calculateCableAndDrumPlan(pkg);
      const dxf = exportPackageToDxf(pkg, plan);
      downloadBlob(
        new Blob([dxf], { type: 'application/dxf;charset=utf-8' }),
        `${(pkg.meta.fibreCode || pkg.meta.projectTitle).replace(/\s+/g, '_')}_${pkg.meta.stage}.dxf`
      );
      setStatusMessage('Exported metric AutoCAD DXF (.dxf) in UTM coordinates.');
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : String(error));
    }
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

  const effectiveView: WorkspaceView = hasActiveProject ? activeView : 'hub';
  const isStripSheet = effectiveView === 'sheets' && currentSheet.kind === 'strip-map';
  const activeStripGroup = isStripSheet ? currentSheet.stripGroupIndex || 1 : null;

  const navItems: Array<{
    id: WorkspaceView;
    label: string;
    shortLabel: string;
    icon: React.ComponentType<{ className?: string }>;
    requiresProject?: boolean;
    badge?: number;
  }> = [
    { id: 'hub', label: 'Project Hub', shortLabel: 'Hub', icon: LayoutGrid },
    { id: 'sheets', label: 'Drawing Sheets', shortLabel: 'Sheets', icon: FileText, requiresProject: true },
    { id: 'map', label: '3D Earth Globe', shortLabel: 'Globe', icon: Globe2, requiresProject: true },
    { id: 'engineering', label: 'Engineering & BoQ', shortLabel: 'BoQ', icon: Calculator, requiresProject: true },
    { id: 'drawing-process', label: 'Live Drawing Board', shortLabel: 'Board', icon: Layers3, requiresProject: true },
    { id: 'qa', label: 'QA & Audit', shortLabel: 'QA', icon: ShieldCheck, requiresProject: true, badge: openQaCount },
    { id: 'training', label: 'Training Studio', shortLabel: 'Train', icon: GraduationCap, requiresProject: true },
  ];

  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col bg-neutral-100 dark:bg-black text-neutral-900 dark:text-neutral-100">
      {/* GOOGLE MAPS PLATFORM QUOTA BANNER */}
      {gmpQuotaExceeded && (
        <div className="bg-amber-50 dark:bg-amber-950/90 border-b border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200 px-4 py-2 text-xs text-center shrink-0 z-50 no-print">
          Google Maps Platform quota reached. Visit the{' '}
          <a
            href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
            target="_blank"
            rel="noopener noreferrer"
            className="underline font-semibold"
          >
            maps developer site
          </a>{' '}
          to update your account.
        </div>
      )}

      {/* TOP MULTI-TAB STUDIO BAR (Figma / Linear / AutoCAD Web style) */}
      <header className="h-12 shrink-0 bg-white dark:bg-black border-b border-neutral-200 dark:border-neutral-800/90 px-2 sm:px-3 flex items-center gap-2 z-30 no-print">
        {/* Brand / Project Hub Home Button */}
        <button
          type="button"
          onClick={() => setActiveView('hub')}
          className={`inline-flex items-center gap-2 h-8 px-2.5 rounded-lg text-xs font-extrabold tracking-tight shrink-0 transition-colors font-[Plus_Jakarta_Sans] ${
            effectiveView === 'hub'
              ? 'bg-neutral-900 text-white dark:bg-white dark:text-black'
              : 'text-neutral-900 dark:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900'
          }`}
          title="Open Project Hub (All Projects & Templates)"
        >
          <svg viewBox="0 0 24 24" className="w-4 h-4 shrink-0" fill="none" aria-hidden="true">
            <rect
              x="2.5"
              y="2.5"
              width="19"
              height="19"
              rx="4.5"
              stroke="currentColor"
              strokeWidth="1.9"
            />
            <path
              d="M6.5 16L10.5 10.5L14 13.5L17.5 8"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <circle cx="6.5" cy="16" r="1.5" fill="currentColor" />
            <circle cx="17.5" cy="8" r="1.5" fill="currentColor" />
          </svg>
          <span className="hidden sm:inline">FibreDraft</span>
        </button>

        <span className="h-5 w-px bg-neutral-200 dark:bg-neutral-800 shrink-0" aria-hidden="true" />

        {/* Scrollable Open Project Tabs Strip */}
        <div className="flex-1 min-w-0 flex items-center gap-1 overflow-x-auto py-1">
          {openTabs.map((tab) => {
            const isSelected = effectiveView !== 'hub' && tab.tabId === activeTabRecord?.tabId;
            return (
              <div
                key={tab.tabId}
                className={`group inline-flex items-center gap-1.5 h-8 pl-2.5 pr-1 rounded-lg border text-xs shrink-0 max-w-[180px] sm:max-w-[220px] transition-colors ${
                  isSelected
                    ? 'bg-neutral-100 dark:bg-[#141414] border-neutral-300 dark:border-neutral-700 text-neutral-950 dark:text-white font-semibold'
                    : 'bg-transparent border-transparent text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100/70 dark:hover:bg-neutral-900 hover:text-neutral-900 dark:hover:text-neutral-200'
                }`}
              >
                <button
                  type="button"
                  onClick={() => handleSelectProjectTab(tab.tabId)}
                  className="flex items-center gap-1.5 min-w-0 flex-1 text-left"
                  title={`${tab.pkg.meta.projectTitle} (${tab.pkg.meta.stage})`}
                >
                  <span className="px-1 py-0.5 rounded text-[9px] font-mono font-bold bg-neutral-200/80 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300 shrink-0">
                    {tab.pkg.meta.stage === 'AS-BUILT' ? 'ASB' : tab.pkg.meta.stage}
                  </span>
                  <span className="truncate">{tab.pkg.meta.projectTitle || 'Untitled'}</span>
                  {tab.isDirty && (
                    <span
                      className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0"
                      title="Unsaved changes"
                    />
                  )}
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleCloseProjectTab(tab.tabId);
                  }}
                  className="p-1 rounded-md text-neutral-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/60 dark:hover:text-rose-400 transition-colors shrink-0"
                  title="Close project tab"
                  aria-label={`Close ${tab.pkg.meta.projectTitle || 'project'} tab`}
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            );
          })}

          {/* New Tab / Project Button */}
          <button
            type="button"
            onClick={() => handleOpenNewModal('kmz')}
            className="inline-flex items-center gap-1 h-8 px-2 rounded-lg text-xs font-semibold text-neutral-600 dark:text-neutral-400 hover:text-neutral-950 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors shrink-0"
            title="New project tab or import KMZ / backup"
            aria-label="New project tab"
          >
            <Plus className="w-4 h-4" />
            {openTabs.length === 0 && <span className="hidden sm:inline">New Project</span>}
          </button>
        </div>

        {/* Right Studio Utility Actions: Save | Import | Export | Theme */}
        <div className="flex items-center gap-1.5 shrink-0">
          {hasActiveProject && (
            <button
              type="button"
              onClick={handleSaveProjectSnapshot}
              className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-xs font-semibold border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0d0d0d] text-neutral-800 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors"
              title="Save snapshot to Workspace Library (Ctrl+S)"
            >
              <Save className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Save</span>
              {activeTabRecord?.isDirty && (
                <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
              )}
            </button>
          )}

          <button
            type="button"
            onClick={() => handleOpenNewModal('kmz')}
            className="hidden sm:inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-xs font-semibold border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0d0d0d] text-neutral-800 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors"
            title="Import KMZ, KML, or JSON project"
          >
            <Upload className="w-3.5 h-3.5 text-blue-600 dark:text-sky-400" />
            <span className="hidden lg:inline">Import</span>
          </button>

          <ExportMenu
            disabled={!hasActiveProject}
            canExportSvg={effectiveView === 'sheets'}
            pdfPaperSize={pdfPaperSize}
            onChangePdfPaperSize={setPdfPaperSize}
            onPrintPdf={handlePrintPdf}
            onExportArchiveJson={handleExportArchiveJson}
            onExportVsdx={handleExportVsdx}
            onExportDxf={handleExportDxf}
            onExportSvg={handleDownloadCurrentSvg}
            onExportKml={handleExportKml}
            onExportSceneJson={handleExportSceneJson}
          />

          <button
            type="button"
            onClick={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
            className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0d0d0d] text-neutral-700 dark:text-amber-300 hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors"
            title={theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Pitch-Black Dark Mode'}
            aria-label={theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </header>

      {/* BODY: Desktop Icon Rail + Center Stage + Optional Left/Right Drawers */}
      <div className="flex-1 flex min-h-0 overflow-hidden relative no-print">
        {/* DESKTOP & TABLET LEFT VERTICAL NAVIGATION RAIL */}
        <aside className="hidden md:flex w-16 shrink-0 flex-col items-center justify-between py-2.5 bg-white dark:bg-[#050505] border-r border-neutral-200 dark:border-neutral-900 z-20">
          <nav className="flex flex-col items-center gap-1 w-full px-1.5" aria-label="Workspace navigation">
            {navItems.map((item) => {
              const Icon = item.icon;
              const disabled = Boolean(item.requiresProject && !hasActiveProject);
              const active = effectiveView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  disabled={disabled}
                  onClick={() => setActiveView(item.id)}
                  title={disabled ? 'Open or create a project first' : item.label}
                  className={`relative w-full py-2 rounded-xl flex flex-col items-center justify-center gap-1 transition-colors disabled:opacity-30 disabled:cursor-not-allowed ${
                    active
                      ? 'bg-neutral-900 text-white dark:bg-white dark:text-black shadow-xs'
                      : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-900 hover:text-neutral-950 dark:hover:text-white'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  <span className="text-[9.5px] font-semibold leading-none">{item.shortLabel}</span>
                  {item.badge && item.badge > 0 ? (
                    <span className="absolute top-1 right-1.5 min-w-[14px] h-[14px] px-1 rounded-full bg-amber-500 text-black text-[9px] font-bold flex items-center justify-center">
                      {item.badge > 9 ? '9+' : item.badge}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </nav>

          {/* Bottom Drawer Toggles */}
          {hasActiveProject && effectiveView !== 'hub' && (
            <div className="flex flex-col items-center gap-1.5 w-full px-1.5 pt-2 border-t border-neutral-200 dark:border-neutral-900">
              <button
                type="button"
                onClick={() => setShowLeftDrawer((v) => !v)}
                title={showLeftDrawer ? 'Hide CAD Properties' : 'Open CAD Properties'}
                className={`w-full py-2 rounded-xl flex flex-col items-center justify-center gap-1 transition-colors ${
                  showLeftDrawer
                    ? 'bg-blue-600 text-white'
                    : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-900 hover:text-neutral-950 dark:hover:text-white'
                }`}
              >
                <SlidersHorizontal className="w-4 h-4" />
                <span className="text-[9.5px] font-semibold leading-none">CAD</span>
              </button>
              <button
                type="button"
                onClick={() => setShowRightDrawer((v) => !v)}
                title={showRightDrawer ? 'Hide AI Director' : 'Open AI Director'}
                className={`w-full py-2 rounded-xl flex flex-col items-center justify-center gap-1 transition-colors ${
                  showRightDrawer
                    ? 'bg-violet-600 text-white'
                    : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-900 hover:text-neutral-950 dark:hover:text-white'
                }`}
              >
                <Sparkles className="w-4 h-4" />
                <span className="text-[9.5px] font-semibold leading-none">AI</span>
              </button>
            </div>
          )}
        </aside>

        {/* DRAWER BACKDROP ON SMALL/MEDIUM SCREENS */}
        {(showLeftDrawer || showRightDrawer) && (
          <div
            className="fixed inset-0 z-30 bg-black/50 backdrop-blur-[1px] xl:hidden"
            onClick={() => {
              setShowLeftDrawer(false);
              setShowRightDrawer(false);
            }}
            aria-hidden="true"
          />
        )}

        {/* LEFT CAD TOOLS DRAWER */}
        {hasActiveProject && effectiveView !== 'hub' && showLeftDrawer && (
          <div className="fixed inset-y-0 left-0 z-40 xl:relative xl:z-20 flex h-full">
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
              onRequestCorrection={(stripGroup, object, instruction) => {
                const correctionPrompt = [
                  'FOCUSED DRAWING CORRECTION REQUEST',
                  `Current sheet: ${currentSheet.title} (sheet ${currentSheet.sheetNumber}).`,
                  `Target strip group: ${stripGroup}.`,
                  `Selected object ID: ${object.id}.`,
                  `Object type: ${object.type}.`,
                  `Current label: ${object.label}.`,
                  `Current source/status: ${object.source}.`,
                  `Current sheet-local position: x=${object.x}, y=${object.y}.`,
                  `Current chainage: ${object.chainage} metres.`,
                  `Engineer instruction: ${instruction}`,
                  'Apply the smallest valid engineering change to the selected object and only the directly dependent elements required by that change. Preserve all unrelated geometry, approved user edits, route topology, and source provenance. Do not invent field-verified information. If the requested correction cannot be safely represented by the current refinement tools, explain the limitation instead of guessing.',
                ].join('\n');
                void handleRefineWithPrompt(correctionPrompt).finally(() => {
                  updateActiveTabPkg((previous) =>
                    appendDrawingGesture(
                      {
                        ...previous,
                        updatedAt: new Date().toISOString(),
                      },
                      {
                        sheetGroup: stripGroup,
                        kind: 'request-correction',
                        objectId: object.id,
                        objectType: object.type,
                        fromX: object.x,
                        fromY: object.y,
                        label: instruction,
                      }
                    )
                  );
                });
              }}
              onJumpToSheet={(sheetNo) => {
                setActiveSheetNumber(Math.min(sheets.length, Math.max(1, sheetNo)));
                setActiveView('sheets');
              }}
              onOpenGlobeScanner={() => setActiveView('map')}
              onClose={() => setShowLeftDrawer(false)}
            />
          </div>
        )}

        {/* MAIN CENTER STAGE */}
        <main className="flex-1 min-w-0 h-full flex flex-col overflow-hidden bg-neutral-100 dark:bg-black">
          {effectiveView === 'hub' && (
            <ProjectHubView
              openTabs={openTabs}
              activeTabId={activeTabId}
              savedProjects={savedProjects}
              managedReferences={managedReferences}
              hiddenBuiltInRefCount={hiddenBuiltInRefCount}
              onOpenNewProjectModal={handleOpenNewModal}
              onOpenAddReferenceModal={() => setAddRefModalOpen(true)}
              onSelectTab={handleSelectProjectTab}
              onCloseTab={handleCloseProjectTab}
              onOpenSavedProject={handleLoadSavedProject}
              onDuplicateSavedProject={handleDuplicateSavedProject}
              onExportSavedProjectJson={handleExportSavedProjectJson}
              onDeleteSavedProject={handleDeleteSavedProject}
              onOpenReferenceRecord={handleOpenReferenceRecord}
              onRemoveReference={handleRemoveReference}
              onToggleReferencePermanent={handleToggleReferencePermanent}
              onAttachKmzToReference={handleAttachKmzToReference}
              onRemoveKmzFromReference={handleRemoveKmzFromReference}
              onRestoreDefaultReferences={handleRestoreDefaultReferences}
              onClearAllReferences={handleClearAllReferences}
              onQuickDropKmz={handleQuickDropKmzOnHub}
              onQuickDropArchive={(loadedPkg, fileName) =>
                handleImportArchive(loadedPkg, fileName, 'new-tab')
              }
            />
          )}

          {effectiveView === 'sheets' && hasActiveProject && (
            <>
              {/* Clean Contextual Sheet Toolbar */}
              <div className="min-h-[46px] shrink-0 bg-white dark:bg-[#070707] border-b border-neutral-200 dark:border-neutral-900 px-2.5 sm:px-4 py-1.5 flex flex-wrap items-center justify-between gap-2">
                {/* Left: Sheet Prev/Next + Title */}
                <div className="flex items-center gap-1.5 min-w-0">
                  <button
                    type="button"
                    disabled={activeSheetNumber <= 1}
                    onClick={() => setActiveSheetNumber((n) => Math.max(1, n - 1))}
                    className="p-1.5 rounded-lg text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-900 disabled:opacity-30 transition-colors"
                    aria-label="Previous sheet"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <span className="font-mono tabular-nums text-xs font-bold text-neutral-950 dark:text-white whitespace-nowrap">
                    {currentSheet.sheetNumber}/{currentSheet.totalSheets}
                  </span>
                  <button
                    type="button"
                    disabled={activeSheetNumber >= sheets.length}
                    onClick={() => setActiveSheetNumber((n) => Math.min(sheets.length, n + 1))}
                    className="p-1.5 rounded-lg text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-900 disabled:opacity-30 transition-colors"
                    aria-label="Next sheet"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                  <span className="hidden sm:inline text-xs font-medium text-neutral-600 dark:text-neutral-400 truncate max-w-[260px] lg:max-w-[360px]">
                    {currentSheet.title} — {currentSheet.subtitle}
                  </span>
                </div>

                {/* Right: KMZ Clear/Import + Edit + Zoom + Drawer Quick Toggles */}
                <div className="flex items-center gap-1.5 flex-wrap">
                  {hasLoadedKmzGeometry ? (
                    <button
                      type="button"
                      onClick={handleClearActiveKmz}
                      className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-[11px] font-semibold text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/70 hover:bg-rose-100 dark:hover:bg-rose-950/70 transition-colors"
                      title="Remove loaded KMZ route geometry from this project tab (Undo available)"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">Clear KMZ</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleOpenNewModal('kmz')}
                      className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-[11px] font-semibold bg-blue-600 text-white hover:bg-blue-500 transition-colors"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>Import KMZ</span>
                    </button>
                  )}

                  {currentSheet.kind === 'hld-map' && (
                    <label className="inline-flex cursor-pointer items-center gap-1.5 h-8 px-2.5 rounded-lg text-[11px] font-semibold border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 text-emerald-700 dark:text-emerald-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors">
                      <ImagePlus className="w-3.5 h-3.5" />
                      <span className="hidden md:inline">
                        {pkg.meta.overviewImageUrl ? 'Replace Map' : 'Satellite Map'}
                      </span>
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(event) => {
                          const file = event.target.files?.[0];
                          if (!file) return;
                          const reader = new FileReader();
                          reader.onload = () => {
                            if (typeof reader.result === 'string') {
                              commitPackageChange(
                                {
                                  ...pkg,
                                  meta: { ...pkg.meta, overviewImageUrl: reader.result },
                                },
                                `Attached satellite overview image "${file.name}" to Sheet 3.`
                              );
                            }
                          };
                          reader.readAsDataURL(file);
                          event.target.value = '';
                        }}
                      />
                    </label>
                  )}

                  <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950">
                    <button
                      type="button"
                      disabled={!isStripSheet}
                      onClick={() => {
                        setEditMode((v) => !v);
                        setActiveTool('select');
                        setSelectedObject(null);
                        setDraftRoadPoints([]);
                      }}
                      className={`inline-flex items-center gap-1 h-7 px-2.5 rounded-md text-[11px] font-semibold transition-colors disabled:opacity-35 ${
                        editMode
                          ? 'bg-blue-600 text-white'
                          : 'text-neutral-700 dark:text-neutral-300 hover:bg-neutral-200/70 dark:hover:bg-neutral-800'
                      }`}
                    >
                      <MousePointer2 className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">{editMode ? 'Done' : 'Edit'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={!isStripSheet}
                      onClick={() => {
                        setEditMode(true);
                        setActiveTool('correct');
                        setSelectedObject(null);
                        setShowLeftDrawer(true);
                      }}
                      className={`inline-flex items-center gap-1 h-7 px-2.5 rounded-md text-[11px] font-semibold transition-colors disabled:opacity-35 ${
                        editMode && activeTool === 'correct'
                          ? 'bg-violet-600 text-white'
                          : 'text-violet-700 dark:text-violet-300 hover:bg-violet-50 dark:hover:bg-violet-950/50'
                      }`}
                      title="Pick an object on the strip map for focused AI correction"
                    >
                      <Crosshair className="w-3.5 h-3.5" />
                      <span className="hidden lg:inline">AI Correct</span>
                    </button>
                    <button
                      type="button"
                      disabled={!canUndo}
                      onClick={handleUndo}
                      className="inline-flex items-center gap-1 h-7 px-2 rounded-md text-[11px] font-semibold text-neutral-600 dark:text-neutral-300 hover:bg-neutral-200/70 dark:hover:bg-neutral-800 disabled:opacity-30 transition-colors"
                      title="Undo last change"
                      aria-label="Undo"
                    >
                      <Undo2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {/* AI Design Reasoning & Explanation */}
                  <button
                    type="button"
                    onClick={() => setReasoningOpen(true)}
                    className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-[11px] font-semibold border border-blue-200 dark:border-blue-900/70 bg-blue-50/70 dark:bg-blue-950/40 text-blue-700 dark:text-sky-300 hover:bg-blue-100 dark:hover:bg-blue-950/70 transition-colors"
                    title="View how the model understood your route and came to this design"
                  >
                    <Brain className="w-3.5 h-3.5" />
                    <span className="hidden lg:inline">AI Reasoning</span>
                  </button>

                  {/* Request Change on This Sheet */}
                  <button
                    type="button"
                    onClick={() => {
                      setSheetChangeOpen((v) => !v);
                      setConfirmDeleteSheet(false);
                      setConfirmScrapDesign(false);
                    }}
                    className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-[11px] font-semibold border transition-colors ${
                      sheetChangeOpen
                        ? 'bg-violet-600 text-white border-violet-600'
                        : 'border-violet-200 dark:border-violet-900/70 bg-violet-50/70 dark:bg-violet-950/40 text-violet-700 dark:text-violet-300 hover:bg-violet-100 dark:hover:bg-violet-950/70'
                    }`}
                    title={`Request an AI design change on Sheet ${currentSheet.sheetNumber}`}
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span className="hidden md:inline">Request Change</span>
                  </button>

                  {/* Delete Active Sheet (non-cover) */}
                  {currentSheet.kind !== 'cover' &&
                    (confirmDeleteSheet ? (
                      <div className="inline-flex items-center gap-1 h-8 px-2 rounded-lg bg-rose-50 dark:bg-rose-950/70 border border-rose-300 dark:border-rose-800 text-[11px]">
                        <button
                          type="button"
                          onClick={() => handleDeleteSheet(currentSheet)}
                          className="inline-flex items-center gap-1 font-bold text-rose-700 dark:text-rose-300 hover:underline"
                        >
                          <Check className="w-3 h-3" />
                          Delete S{currentSheet.sheetNumber}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteSheet(false)}
                          className="p-0.5 text-neutral-500 hover:text-neutral-900 dark:hover:text-white"
                          aria-label="Cancel delete sheet"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmDeleteSheet(true);
                          setConfirmScrapDesign(false);
                        }}
                        className="inline-flex items-center gap-1 h-8 px-2 rounded-lg text-[11px] font-semibold border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0d0d0d] text-neutral-600 dark:text-neutral-300 hover:text-rose-600 dark:hover:text-rose-400 hover:border-rose-300 dark:hover:border-rose-900 transition-colors"
                        title={`Delete Sheet ${currentSheet.sheetNumber} (${currentSheet.title})`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span className="hidden xl:inline">Delete Sheet</span>
                      </button>
                    ))}

                  {/* Scrap Entire Design */}
                  {confirmScrapDesign ? (
                    <div className="inline-flex items-center gap-1 h-8 px-2 rounded-lg bg-rose-600 text-white text-[11px]">
                      <button
                        type="button"
                        onClick={handleScrapActiveDesign}
                        className="inline-flex items-center gap-1 font-bold hover:underline"
                      >
                        <Check className="w-3 h-3" />
                        Confirm Scrap
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmScrapDesign(false)}
                        className="p-0.5 text-rose-100 hover:text-white"
                        aria-label="Cancel scrap design"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmScrapDesign(true);
                        setConfirmDeleteSheet(false);
                      }}
                      className="inline-flex items-center gap-1 h-8 px-2 rounded-lg text-[11px] font-semibold border border-rose-200 dark:border-rose-900/70 bg-rose-50/50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-400 hover:bg-rose-100 dark:hover:bg-rose-950/60 transition-colors"
                      title="Scrap and delete this entire design project"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span className="hidden xl:inline">Scrap</span>
                    </button>
                  )}

                  {/* Zoom Controls */}
                  <div className="hidden sm:inline-flex items-center gap-0.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 p-0.5">
                    <button
                      type="button"
                      onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.15).toFixed(2))))}
                      className="p-1.5 rounded-md text-neutral-600 dark:text-neutral-400 hover:bg-neutral-200/70 dark:hover:bg-neutral-800"
                      aria-label="Zoom out"
                    >
                      <ZoomOut className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setZoom(1)}
                      className="px-1.5 text-[11px] font-mono font-semibold text-neutral-800 dark:text-neutral-200"
                    >
                      {Math.round(zoom * 100)}%
                    </button>
                    <button
                      type="button"
                      onClick={() => setZoom((z) => Math.min(1.8, Number((z + 0.15).toFixed(2))))}
                      className="p-1.5 rounded-md text-neutral-600 dark:text-neutral-400 hover:bg-neutral-200/70 dark:hover:bg-neutral-800"
                      aria-label="Zoom in"
                    >
                      <ZoomIn className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>

              {/* Inline Sheet-Scoped AI Change Request Bar */}
              {sheetChangeOpen && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!sheetChangeDraft.trim() || isRefining) return;
                    const text = sheetChangeDraft.trim();
                    setSheetChangeDraft('');
                    setSheetChangeOpen(false);
                    void handleRequestSheetChange(currentSheet, text);
                  }}
                  className="shrink-0 px-3 sm:px-4 py-2 bg-violet-50/95 dark:bg-[#0d0a16] border-b border-violet-200 dark:border-violet-900/70 flex flex-wrap sm:flex-nowrap items-center gap-2"
                >
                  <Sparkles className="w-4 h-4 text-violet-600 dark:text-violet-400 shrink-0" />
                  <span className="text-[11px] font-mono font-bold text-violet-800 dark:text-violet-300 shrink-0">
                    Sheet {currentSheet.sheetNumber}:
                  </span>
                  <input
                    type="text"
                    value={sheetChangeDraft}
                    onChange={(e) => setSheetChangeDraft(e.target.value)}
                    placeholder={`Describe the change for ${currentSheet.title} (e.g. "Add 14m thrust-bore after HH03", "Switch to 3 chambers per sheet")`}
                    className="flex-1 min-w-[200px] h-8 px-3 rounded-lg text-xs bg-white dark:bg-black border border-violet-300 dark:border-violet-800 text-neutral-900 dark:text-white placeholder:text-neutral-500"
                    autoFocus
                  />
                  <button
                    type="submit"
                    disabled={!sheetChangeDraft.trim() || isRefining}
                    className="h-8 px-3 rounded-lg text-xs font-semibold bg-violet-600 hover:bg-violet-500 text-white disabled:opacity-40 whitespace-nowrap"
                  >
                    {isRefining ? 'Applying…' : 'Apply to Sheet'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setSheetChangeOpen(false)}
                    className="p-1.5 rounded-lg text-neutral-500 hover:bg-white/60 dark:hover:bg-neutral-900"
                    aria-label="Close sheet change request"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </form>
              )}

              {/* Sheet Canvas Viewport */}
              <div className="relative flex-1 overflow-auto drafting-canvas p-3 sm:p-6 lg:p-8 flex flex-col items-center">
                {!hasLoadedKmzGeometry && (
                  <div className="w-full max-w-[1040px] mb-4 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white/95 dark:bg-[#0a0a0a]/95 px-4 py-3 flex flex-wrap items-center justify-between gap-3 shadow-sm">
                    <div className="text-xs text-neutral-700 dark:text-neutral-300">
                      <span className="font-bold text-neutral-950 dark:text-white">Blank project canvas</span>{' '}
                      — No KMZ route loaded in this tab yet. Import a KMZ/KML file or open the 3D Earth Globe to start plotting.
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleOpenNewModal('kmz')}
                        className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-blue-600 text-white hover:bg-blue-500 transition-colors"
                      >
                        Import KMZ / KML
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveView('map')}
                        className="px-3 py-1.5 rounded-lg text-xs font-semibold border border-neutral-300 dark:border-neutral-700 text-neutral-800 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors"
                      >
                        Open 3D Globe
                      </button>
                    </div>
                  </div>
                )}

                {isStripSheet && editMode && (
                  <div className="pointer-events-none sticky top-2 z-10 mb-3 flex max-w-[min(85vw,560px)] items-center gap-2 rounded-xl border border-violet-300/80 bg-white/95 px-3 py-1.5 text-[11px] font-semibold text-neutral-700 shadow-lg backdrop-blur-md dark:border-violet-800/80 dark:bg-[#0c0c0c]/95 dark:text-neutral-200">
                    <span className="h-2 w-2 shrink-0 rounded-full bg-violet-500" />
                    <span className="shrink-0 uppercase tracking-wider text-violet-700 dark:text-violet-300">
                      {activeTool === 'correct' ? 'AI Correction Target' : 'CAD Edit Mode'}
                    </span>
                    <span className="truncate font-normal text-neutral-500 dark:text-neutral-400">
                      {selectedObject
                        ? `${selectedObject.label} · ${selectedObject.type}`
                        : 'Click any object to move, edit, or correct'}
                    </span>
                  </div>
                )}

                <div
                  ref={activeSheetContainerRef}
                  style={{
                    width: zoom === 1 ? 'min(100%, 1040px)' : `${Math.round(1040 * zoom)}px`,
                    aspectRatio: '1400 / 990',
                  }}
                  className="relative bg-white border border-neutral-300 dark:border-neutral-700 shadow-[0_24px_70px_-20px_rgba(0,0,0,0.45)] dark:shadow-[0_28px_90px_-16px_rgba(0,0,0,0.95)] shrink-0 transition-[width] duration-200"
                >
                  <SheetRenderer
                    pkg={pkg}
                    sheet={currentSheet}
                    editCallbacks={isStripSheet ? editCallbacks : undefined}
                  />
                </div>
              </div>

              {/* Clean Compact Bottom Sheet Index Strip */}
              <div className="h-11 shrink-0 bg-white dark:bg-[#050505] border-t border-neutral-200 dark:border-neutral-900 px-2.5 flex items-center gap-1.5 overflow-x-auto">
                <span className="text-[10px] font-mono font-bold uppercase text-neutral-400 pr-1.5 shrink-0">
                  Sheets ({sheets.length})
                </span>
                {sheets.map((sheet) => {
                  const isSelected = sheet.sheetNumber === activeSheetNumber;
                  const hasGap = validation.sheetsMissingLandmarks.includes(sheet.sheetNumber);
                  return (
                    <button
                      key={sheet.sheetNumber}
                      type="button"
                      onClick={() => setActiveSheetNumber(sheet.sheetNumber)}
                      className={`shrink-0 h-7 px-2.5 rounded-lg border text-left transition-colors inline-flex items-center gap-1.5 ${
                        isSelected
                          ? 'bg-neutral-900 text-white border-neutral-900 dark:bg-white dark:text-black dark:border-white'
                          : hasGap
                            ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-900 dark:text-amber-200 border-amber-300 dark:border-amber-800'
                            : 'bg-neutral-50 dark:bg-[#0f0f0f] text-neutral-700 dark:text-neutral-300 border-neutral-200 dark:border-neutral-800 hover:bg-neutral-100 dark:hover:bg-neutral-900'
                      }`}
                    >
                      <span className="font-mono text-[10px] font-bold opacity-70">
                        {String(sheet.sheetNumber).padStart(2, '0')}
                      </span>
                      <span className="text-[11px] font-semibold whitespace-nowrap">
                        {sheet.title}
                      </span>
                    </button>
                  );
                })}
                {(pkg.excludedSheetKeys?.length ?? 0) > 0 && (
                  <button
                    type="button"
                    onClick={handleRestoreExcludedSheets}
                    className="shrink-0 h-7 px-2.5 rounded-lg border border-dashed border-neutral-300 dark:border-neutral-700 text-[11px] font-semibold text-blue-600 dark:text-sky-400 hover:bg-blue-50 dark:hover:bg-blue-950/30 inline-flex items-center gap-1"
                    title="Restore deleted standard sheets"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Restore {pkg.excludedSheetKeys!.length} Hidden
                  </button>
                )}
              </div>
            </>
          )}

          {effectiveView === 'drawing-process' && hasActiveProject && (
            <DrawingProcessStudio
              pkg={pkg}
              sheetGroup={
                currentSheet.kind === 'strip-map'
                  ? currentSheet.stripGroupIndex || 1
                  : pkg.nodes[0]?.sheetGroup ?? 1
              }
              sheetNumber={currentSheet.sheetNumber}
              sheets={sheets}
              activeSheet={currentSheet}
              onChangeSheetNumber={(n) =>
                setActiveSheetNumber(Math.min(sheets.length, Math.max(1, n)))
              }
              activeTool={activeTool}
              activeSymbolKind={activeSymbolKind}
              selectedObject={selectedObject}
              draftRoadPoints={draftRoadPoints}
              onChangeTool={(tool) => {
                setActiveTool(tool);
                if (tool !== 'draw-road') setDraftRoadPoints([]);
              }}
              onChangeSymbolKind={setActiveSymbolKind}
              onSelectObject={setSelectedObject}
              onMoveObject={handleMoveObject}
              onCanvasPlaceObject={handleCanvasPlaceObject}
              onAddDraftRoadPoint={(pt) => setDraftRoadPoints((prev) => [...prev, pt])}
              onUpdateSelectedLabel={handleUpdateSelectedLabel}
              onDeleteSelectedObject={handleDeleteSelectedObject}
              onFinishDraftRoad={handleFinishDraftRoad}
              onCancelDraftRoad={() => {
                setDraftRoadPoints([]);
                setActiveTool('select');
              }}
              onResetSheetEdits={handleResetSheetEdits}
              onRequestCorrection={(stripGroup, object, instruction) => {
                const correctionPrompt = [
                  'SHEET CHANGE REQUEST — FOCUSED DRAWING CORRECTION',
                  `Current sheet: ${currentSheet.title} (sheet ${currentSheet.sheetNumber}).`,
                  `Target strip group: ${stripGroup}.`,
                  `Selected object ID: ${object.id}.`,
                  `Object type: ${object.type}.`,
                  `Current label: ${object.label}.`,
                  `Engineer instruction: ${instruction}`,
                ].join('\n');
                void handleRefineWithPrompt(correctionPrompt);
              }}
              onRequestSheetChange={handleRequestSheetChange}
              isAiBusy={isRefining || isGenerating}
              onUndo={handleUndo}
              canUndo={canUndo}
              onSaveTrace={(trace) => {
                const nextTraces = [
                  ...(pkg.drawingProcessTraces ?? []).filter((item) => item.id !== trace.id),
                  trace,
                ];
                commitPackageChange(
                  {
                    ...pkg,
                    drawingProcessTraces: nextTraces,
                    updatedAt: new Date().toISOString(),
                  },
                  trace.approvalStatus === 'engineer_approved'
                    ? 'Drawing-process sequence approved for reviewed training use.'
                    : 'Candidate drawing-process sequence saved to this project.'
                );
              }}
            />
          )}

          {effectiveView === 'engineering' && hasActiveProject && (
            <EngineeringSuitePanel
              pkg={pkg}
              onUpdatePackage={commitPackageChange}
              onApplyCableDrumPlan={handleApplyCableDrumPlan}
              onApplySurveyDiff={handleApplySurveyDiff}
              onPromoteNodeStatus={handlePromoteNodeStatus}
              onExportDxf={handleExportDxf}
              onJumpToSheet={(sheetNo) => {
                setActiveSheetNumber(Math.min(sheets.length, Math.max(1, sheetNo)));
                setActiveView('sheets');
              }}
            />
          )}

          {effectiveView === 'map' && hasActiveProject && (
            <GoogleEarthGlobeView
              pkg={pkg}
              savedProjects={savedProjects}
              kmzOverlays={kmzOverlays}
              onAddKmzOverlay={(parsed) => {
                setKmzOverlays((prev) => [
                  parsed,
                  ...prev.filter((k) => k.fileName !== parsed.fileName),
                ]);
                setStatusMessage(
                  `Loaded KMZ "${parsed.fileName}" (${(parsed.totalLengthMeters / 1000).toFixed(2)} km) on 3D Globe.`
                );
              }}
              onRemoveKmzOverlay={(fileName) => {
                setKmzOverlays((prev) => prev.filter((k) => k.fileName !== fileName));
                setStatusMessage(`Removed KMZ overlay "${fileName}" from globe.`);
              }}
              onBuildProjectFromKmz={(parsed) => {
                setPendingKmzForModal(parsed);
                setNewProjectModalMode('kmz');
                setNewProjectModalOpen(true);
              }}
              onUpdatePackage={commitPackageChange}
              onJumpToStripSheet={(stripGroup) => {
                setActiveSheetNumber(4 + stripGroup);
                setActiveView('sheets');
              }}
              onAddSuggestedLandmarks={handleAddSuggestedLandmarks}
            />
          )}

          {effectiveView === 'qa' && hasActiveProject && (
            <QaAndDataPanel
              pkg={pkg}
              isAuditing={isAuditing}
              onRunAiAudit={handleRunAiAudit}
              onApplyAutoFix={handleApplyAutoFix}
              onFixAll={handleFixAll}
              onPromoteNodeStatus={handlePromoteNodeStatus}
              onJumpToSheet={(sheetNo) => {
                setActiveSheetNumber(Math.min(sheets.length, Math.max(1, sheetNo)));
                setActiveView('sheets');
              }}
            />
          )}

          {effectiveView === 'training' && hasActiveProject && (
            <TrainingStudioPanel
              activePackage={pkg}
              savedProjects={savedProjects}
              modelDrafts={modelDrafts}
              customModelId={customModelId}
              onUpdateCustomModelId={setCustomModelId}
              onSaveCurrentProject={() => handleSaveProjectSnapshot()}
              onDeleteModelDraft={(draftId) => setModelDrafts(deleteModelDraftSnapshot(draftId))}
            />
          )}
        </main>

        {/* RIGHT AI DIRECTOR DRAWER */}
        {hasActiveProject && effectiveView !== 'hub' && showRightDrawer && (
          <div className="fixed inset-y-0 right-0 z-40 xl:relative xl:z-20 flex h-full">
            <AiDirectorPanel
              pkg={pkg}
              savedProjects={savedProjects}
              isGenerating={isGenerating}
              isRefining={isRefining}
              statusMessage={statusMessage}
              errorMessage={errorMessage}
              canUndo={canUndo}
              onUndo={handleUndo}
              onGenerateFromKmz={(kmz, opts) =>
                void handleGenerateFromKmz(kmz, opts, 'new-tab', true)
              }
              onRefineWithPrompt={handleRefineWithPrompt}
              onLoadReferencePackage={handleLoadReferencePackage}
              onSaveProjectSnapshot={handleSaveProjectSnapshot}
              onLoadSavedProject={handleLoadSavedProject}
              onDeleteSavedProject={handleDeleteSavedProject}
              onChangeStage={handleChangeStage}
              onUpdateTemplateStyle={handleUpdateTemplateStyle}
              managedReferences={managedReferences}
              onClearActiveKmz={handleClearActiveKmz}
              onClose={() => setShowRightDrawer(false)}
            />
          </div>
        )}
      </div>

      {/* MOBILE BOTTOM NAVIGATION BAR (< md) */}
      <nav
        className="flex md:hidden h-14 shrink-0 bg-white dark:bg-black border-t border-neutral-200 dark:border-neutral-900 px-1 items-center justify-around z-30 no-print"
        aria-label="Mobile navigation"
      >
        {(
          [
            { id: 'hub', label: 'Hub', icon: LayoutGrid },
            { id: 'sheets', label: 'Sheets', icon: FileText, requiresProject: true },
            { id: 'map', label: 'Globe', icon: Globe2, requiresProject: true },
            { id: 'engineering', label: 'BoQ', icon: Calculator, requiresProject: true },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const disabled = Boolean('requiresProject' in item && item.requiresProject && !hasActiveProject);
          const active = effectiveView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              disabled={disabled}
              onClick={() => {
                setActiveView(item.id);
                setShowMobileMore(false);
              }}
              className={`flex flex-col items-center justify-center gap-0.5 px-3 py-1.5 rounded-xl transition-colors disabled:opacity-30 ${
                active
                  ? 'text-blue-600 dark:text-white font-bold'
                  : 'text-neutral-500 dark:text-neutral-400'
              }`}
            >
              <Icon className="w-5 h-5" />
              <span className="text-[10px]">{item.label}</span>
            </button>
          );
        })}

        <button
          type="button"
          onClick={() => setShowMobileMore((v) => !v)}
          className={`flex flex-col items-center justify-center gap-0.5 px-3 py-1.5 rounded-xl transition-colors ${
            showMobileMore
              ? 'text-blue-600 dark:text-white font-bold'
              : 'text-neutral-500 dark:text-neutral-400'
          }`}
        >
          <MoreHorizontal className="w-5 h-5" />
          <span className="text-[10px]">More</span>
        </button>
      </nav>

      {/* MOBILE "MORE" ACTION SHEET */}
      {showMobileMore && (
        <div
          className="fixed inset-0 z-50 md:hidden bg-black/60 flex items-end no-print"
          onClick={() => setShowMobileMore(false)}
        >
          <div
            className="w-full rounded-t-2xl bg-white dark:bg-[#0a0a0a] border-t border-neutral-200 dark:border-neutral-800 p-4 space-y-2"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-2 border-b border-neutral-200 dark:border-neutral-800">
              <span className="text-xs font-bold uppercase tracking-wider text-neutral-500">
                Studio Tools &amp; Views
              </span>
              <button
                type="button"
                onClick={() => setShowMobileMore(false)}
                className="p-1 text-neutral-400"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={!hasActiveProject}
                onClick={() => {
                  setActiveView('drawing-process');
                  setShowMobileMore(false);
                }}
                className="flex items-center gap-2 p-3 rounded-xl border border-neutral-200 dark:border-neutral-800 text-xs font-semibold disabled:opacity-35"
              >
                <Layers3 className="w-4 h-4 text-violet-500" />
                Drawing Board
              </button>
              <button
                type="button"
                disabled={!hasActiveProject}
                onClick={() => {
                  setActiveView('qa');
                  setShowMobileMore(false);
                }}
                className="flex items-center gap-2 p-3 rounded-xl border border-neutral-200 dark:border-neutral-800 text-xs font-semibold disabled:opacity-35"
              >
                <ShieldCheck className="w-4 h-4 text-emerald-500" />
                QA &amp; Audit {openQaCount > 0 ? `(${openQaCount})` : ''}
              </button>
              <button
                type="button"
                disabled={!hasActiveProject}
                onClick={() => {
                  setActiveView('training');
                  setShowMobileMore(false);
                }}
                className="flex items-center gap-2 p-3 rounded-xl border border-neutral-200 dark:border-neutral-800 text-xs font-semibold disabled:opacity-35"
              >
                <GraduationCap className="w-4 h-4 text-blue-500" />
                Training Studio
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowMobileMore(false);
                  handleOpenNewModal('kmz');
                }}
                className="flex items-center gap-2 p-3 rounded-xl border border-neutral-200 dark:border-neutral-800 text-xs font-semibold"
              >
                <Upload className="w-4 h-4 text-sky-500" />
                Import KMZ / JSON
              </button>
              {hasActiveProject && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setShowMobileMore(false);
                      setShowLeftDrawer(true);
                    }}
                    className="flex items-center gap-2 p-3 rounded-xl border border-neutral-200 dark:border-neutral-800 text-xs font-semibold"
                  >
                    <SlidersHorizontal className="w-4 h-4" />
                    CAD Properties
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowMobileMore(false);
                      setShowRightDrawer(true);
                    }}
                    className="flex items-center gap-2 p-3 rounded-xl border border-neutral-200 dark:border-neutral-800 text-xs font-semibold"
                  >
                    <Sparkles className="w-4 h-4 text-violet-500" />
                    AI Director
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* FLOATING STATUS / ERROR TOAST */}
      {(statusMessage || errorMessage) && (
        <div
          className={`fixed bottom-16 md:bottom-5 right-4 z-50 max-w-md rounded-xl border px-3.5 py-2.5 text-xs shadow-2xl flex items-center gap-2.5 no-print ${
            errorMessage
              ? 'bg-rose-950 text-rose-100 border-rose-800'
              : 'bg-neutral-950 text-white border-neutral-800 dark:bg-[#141414] dark:border-neutral-700'
          }`}
        >
          <span className="leading-snug flex-1">{errorMessage || statusMessage}</span>
          <button
            type="button"
            onClick={() => {
              setStatusMessage(null);
              setErrorMessage(null);
            }}
            className="p-0.5 rounded hover:bg-white/10 shrink-0"
            aria-label="Dismiss notification"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* NEW PROJECT / KMZ DESIGN STUDIO MODAL */}
      <NewProjectModal
        isOpen={newProjectModalOpen}
        initialMode={newProjectModalMode}
        initialKmz={pendingKmzForModal}
        hasActiveProject={hasActiveProject}
        isGenerating={isGenerating}
        managedReferences={managedReferences}
        customModelId={customModelId}
        onClose={() => {
          setNewProjectModalOpen(false);
          setPendingKmzForModal(null);
        }}
        onCreateFromKmz={(kmz, plan, openMode, useAi) =>
          void handleGenerateFromKmzPlan(kmz, plan, openMode, useAi)
        }
        onCreateBlank={handleCreateBlankProject}
        onImportArchive={handleImportArchive}
      />

      {/* ADD REFERENCE DESIGN + PAIRED KMZ MODAL */}
      <AddReferenceModal
        isOpen={addRefModalOpen}
        openTabs={openTabs}
        onClose={() => setAddRefModalOpen(false)}
        onAddReference={handleAddReference}
      />

      {/* AI DESIGN EXPLANATION & MODEL UNDERSTANDING DRAWER */}
      {hasActiveProject && (
        <DesignReasoningPanel
          isOpen={reasoningOpen}
          pkg={pkg}
          onClose={() => setReasoningOpen(false)}
        />
      )}

      {/* HIDDEN MULTI-PAGE VECTOR PRINT DECK */}
      {hasActiveProject && (
        <div className={`hidden print-deck print-deck--${pdfPaperSize.toLowerCase()}`}>
          {sheets.map((sheet) => (
            <div
              key={`print-${sheet.sheetNumber}`}
              className={`print-sheet print-sheet--${pdfPaperSize.toLowerCase()}`}
            >
              <SheetRenderer pkg={pkg} sheet={sheet} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
