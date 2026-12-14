import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Braces,
  Calculator,
  Crosshair,
  MousePointer2,
  ChevronLeft,
  ChevronRight,
  Download,
  FileCode2,
  FileSpreadsheet,
  Globe2,
  Layers3,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Pin,
  PinOff,
  Printer,
  Sun,
  ZoomIn,
  ZoomOut,
  Undo2,
} from 'lucide-react';
import {
  AssetLifecycleStatus,
  AssetSymbolKind,
  CableCalculatorConfig,
  CrossingKind,
  DrawingGestureEvent,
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
  deleteSavedProject,
  listSavedProjects,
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

const STORAGE_KEY = 'fibredraft_active_package_v3';
const MODEL_STORAGE_KEY = 'fibredraft_custom_model_id_v1';

type WorkspaceTab = 'sheets' | 'drawing-process' | 'engineering' | 'map' | 'qa' | 'training';

function appendDrawingGesture(
  pkg: EngineeringPackage,
  event: Omit<DrawingGestureEvent, "id" | "sequence" | "createdAt">,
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
        id: pkg.id + "-gesture-" + sequence + "-" + Date.now(),
        sequence,
        createdAt,
      },
    ].slice(-10000),
  };
}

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
  const [customModelId, setCustomModelId] = useState<string>(loadCustomModelId);
  const [modelDrafts, setModelDrafts] = useState<ModelDraftSnapshot[]>(listModelDraftSnapshots);
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    try {
      return localStorage.getItem('fibredraft_theme_v1') === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });

  // Floating workspace shelves. Auto-hide is the default; a pinned preference restores both panels.
  const [autoHidePanels, setAutoHidePanels] = useState<boolean>(() => {
    try {
      return localStorage.getItem('fibredraft_auto_hide_panels_v1') !== 'false';
    } catch {
      return true;
    }
  });
  const [showLeftSidebar, setShowLeftSidebar] = useState<boolean>(() => !autoHidePanels);
  const [showRightSidebar, setShowRightSidebar] = useState<boolean>(() => !autoHidePanels);

  const [activeTab, setActiveTab] = useState<WorkspaceTab>('sheets');
  const [activeSheetNumber, setActiveSheetNumber] = useState<number>(5);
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

  // Google Maps Platform Demo Key Quota Warning Banner State
  const [gmpQuotaExceeded, setGmpQuotaExceeded] = useState<boolean>(false);

  // Loaded KMZ/KML overlays displayed directly on the 3D Earth Globe (auto-synced with Upload KMZ & Globe Drop)
  const [kmzOverlays, setKmzOverlays] = useState<ParsedKmzData[]>([]);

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
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(pkg));
    } catch {
      // Ignore storage quota errors
    }
  }, [pkg]);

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
      localStorage.setItem('fibredraft_auto_hide_panels_v1', String(autoHidePanels));
    } catch {
      // Ignore preference storage errors
    }
  }, [autoHidePanels]);

  useEffect(() => {
    try {
      localStorage.setItem('fibredraft_pdf_paper_size_v1', pdfPaperSize);
    } catch {
      // Ignore preference storage errors
    }
  }, [pdfPaperSize]);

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

  const commitPackageChange = useCallback(
    (nextPkg: EngineeringPackage, note?: string) => {
      setUndoStack((prev) => [...prev.slice(-14), pkg]);
      setPkg(nextPkg);
      setErrorMessage(null);
      if (note) setStatusMessage(note);
    },
    [pkg]
  );

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const previous = undoStack[undoStack.length - 1];
    setUndoStack((prev) => prev.slice(0, -1));
    setPkg(previous);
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
      setPkg((prev) => {
        const nextEdits = ensureSheetEdits(prev, stripGroup);
        const before = buildSheetSceneGraph(prev, stripGroup).objects.find((object) => object.id === objectId);
        nextEdits[stripGroup].overrides[objectId] = {
          ...(nextEdits[stripGroup].overrides[objectId] || {}),
          x,
          y,
          source: 'user-edit',
        };
        return appendDrawingGesture({
          ...prev,
          sceneEdits: nextEdits,
          updatedAt: new Date().toISOString(),
        }, {
          sheetGroup: stripGroup,
          kind: 'move-object',
          objectId,
          objectType: before?.type,
          fromX: before?.x,
          fromY: before?.y,
          toX: x,
          toY: y,
        });
      });
      setSelectedObject((sel) =>
        sel && sel.id === objectId ? { ...sel, x, y, source: 'user-edit' } : sel
      );
    },
    []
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
        appendDrawingGesture({
          ...pkg,
          sceneEdits: nextEdits,
          updatedAt: new Date().toISOString(),
        }, {
          sheetGroup: stripGroup,
          kind: tool === 'add-landmark' ? 'add-landmark' : 'place-symbol',
          objectId: newObj.id,
          objectType: newObj.type,
          symbolKind: tool === 'place-symbol' ? symbolKind : undefined,
          toX: x,
          toY: y,
          label: newObj.label,
        }),
        `Placed ${newObj.label} (saved as user-edit and recorded as a drawing gesture).`
      );
      setSelectedObject(newObj);
      setActiveTool('select');
    },
    [pkg, commitPackageChange]
  );

  const handleUpdateSelectedLabel = useCallback(
    (stripGroup: number, objectId: string, label: string) => {
      setPkg((prev) => {
        const nextEdits = ensureSheetEdits(prev, stripGroup);
        const before = buildSheetSceneGraph(prev, stripGroup).objects.find((object) => object.id === objectId);
        nextEdits[stripGroup].overrides[objectId] = {
          ...(nextEdits[stripGroup].overrides[objectId] || {}),
          label,
          source: 'user-edit',
        };
        return appendDrawingGesture({
          ...prev,
          sceneEdits: nextEdits,
          updatedAt: new Date().toISOString(),
        }, {
          sheetGroup: stripGroup,
          kind: 'edit-label',
          objectId,
          objectType: before?.type,
          toX: before?.x,
          toY: before?.y,
          label,
        });
      });
      setSelectedObject((sel) =>
        sel && sel.id === objectId ? { ...sel, label, source: 'user-edit' } : sel
      );
    },
    []
  );

  const handleDeleteSelectedObject = useCallback(
    (stripGroup: number, objectId: string) => {
      const before = buildSheetSceneGraph(pkg, stripGroup).objects.find((object) => object.id === objectId);
      const nextEdits = ensureSheetEdits(pkg, stripGroup);
      if (!nextEdits[stripGroup].deletedIds.includes(objectId)) {
        nextEdits[stripGroup].deletedIds.push(objectId);
      }
      commitPackageChange(
        appendDrawingGesture({
          ...pkg,
          sceneEdits: nextEdits,
          updatedAt: new Date().toISOString(),
        }, {
          sheetGroup: stripGroup,
          kind: 'delete-object',
          objectId,
          objectType: before?.type,
          fromX: before?.x,
          fromY: before?.y,
          label: before?.label,
        }),
        'Removed object from strip sheet and recorded the drawing gesture.'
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
        appendDrawingGesture({
          ...pkg,
          sceneEdits: nextEdits,
          updatedAt: new Date().toISOString(),
        }, {
          sheetGroup: stripGroup,
          kind: 'draw-road',
          objectId: roadId,
          label: roadName,
          points: draftRoadPoints.map((point) => ({ x: point.x, y: point.y })),
        }),
        `Added traced road "${roadName}" to Strip ${stripGroup} and recorded the drawing gesture.`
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
  const handleApplyCableDrumPlan = () => {
    try {
      const { pkg: nextPkg, plan } = applyCableDrumPlanToPackage(pkg);
      commitPackageChange(
        nextPkg,
        `Applied profile-backed cable & drum plan: ${plan.totalCableMeters.toLocaleString()}m cable across ${plan.drumsRequired} drum(s) with ${plan.predictedJointCount} Joint Box(es).`
      );
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : String(error));
    }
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

    // Keep the raw KMZ available on the 3D Earth Globe immediately
    setKmzOverlays((prev) => [kmz, ...prev.filter((k) => k.fileName !== kmz.fileName)]);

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

      // Auto-capture the AI model's draft so Training Studio can compare Model Draft vs. Engineer Hand Edits
      setModelDrafts(
        saveModelDraftSnapshot(
          completePkg,
          'generate_from_kmz',
          customModelId || 'gemini-default',
          options.brief
        )
      );

      commitPackageChange(
        completePkg,
        `Generated ${buildSheetIndex(completePkg).length}-sheet ${completePkg.meta.stage} package from ${kmz.fileName}.`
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
        data.auditSummary || `Completed AI audit: ${auditedIssues.length} findings.`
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
    try {
      const plan = calculateCableAndDrumPlan(pkg);
      const dxf = exportPackageToDxf(pkg, plan);
      const blob = new Blob([dxf], { type: 'application/dxf;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${(pkg.meta.fibreCode || pkg.meta.projectTitle).replace(/\s+/g, '_')}_${pkg.meta.stage}.dxf`;
      a.click();
      URL.revokeObjectURL(url);
      setStatusMessage('Exported profile-backed metric AutoCAD (.dxf) file in UTM coordinates.');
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

  const isStripSheet = activeTab === 'sheets' && currentSheet.kind === 'strip-map';
  const activeStripGroup = isStripSheet ? currentSheet.stripGroupIndex || 1 : null;

  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col bg-slate-100 dark:bg-[#070b14] text-slate-900 dark:text-slate-100">
      {/* GOOGLE MAPS PLATFORM QUOTA WARNING BANNER (Section 8 Case A) */}
      {gmpQuotaExceeded && (
        <div className="bg-amber-50 dark:bg-amber-950/80 border-b border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm no-print">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 dark:text-amber-100 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}

      {/* TOP BAR: Modern studio header, responsive across all screen sizes */}
      <header className="relative z-30 shrink-0 bg-[#f8fafc] dark:bg-[#080d17] border-b border-slate-200 dark:border-slate-800/90 px-3 sm:px-5 no-print">
        <div className="h-12 sm:h-14 flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setShowLeftSidebar((v) => !v)}
              className={`p-1.5 rounded-md border transition-colors ${
                showLeftSidebar
                  ? 'bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white'
                  : 'bg-white dark:bg-slate-900/60 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
              }`}
              title={showLeftSidebar ? 'Hide CAD Tools sidebar' : 'Show CAD Tools sidebar'}
              aria-label={showLeftSidebar ? 'Hide CAD Tools sidebar' : 'Show CAD Tools sidebar'}
            >
              {showLeftSidebar ? (
                <PanelLeftClose className="w-4 h-4" />
              ) : (
                <PanelLeftOpen className="w-4 h-4" />
              )}
            </button>

            <div className="flex items-center gap-2 shrink-0">
              <svg
                viewBox="0 0 24 24"
                className="w-5 h-5 text-blue-600 dark:text-sky-400 shrink-0"
                fill="none"
                aria-hidden="true"
              >
                <rect
                  x="2.5"
                  y="2.5"
                  width="19"
                  height="19"
                  rx="4.5"
                  stroke="currentColor"
                  strokeWidth="1.75"
                />
                <path
                  d="M6.5 16L10.5 10.5L14 13.5L17.5 8"
                  stroke="currentColor"
                  strokeWidth="1.9"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <circle cx="6.5" cy="16" r="1.5" fill="currentColor" />
                <circle cx="17.5" cy="8" r="1.5" fill="currentColor" />
              </svg>
              <span className="text-sm sm:text-base font-extrabold tracking-tight text-slate-900 dark:text-white whitespace-nowrap font-[Plus_Jakarta_Sans]">
                FibreDraft AI
              </span>
            </div>
          </div>

          <nav className="hidden lg:flex items-center gap-1 h-10 px-1 rounded-xl border border-slate-200 bg-slate-100/80 dark:border-slate-800 dark:bg-slate-950/70 min-w-0 overflow-x-auto">
            <button
              type="button"
              onClick={() => setActiveTab('sheets')}
              className={`h-full inline-flex items-center text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'sheets'
                  ? 'border-blue-600 dark:border-sky-400 text-slate-900 dark:text-white'
                  : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              Drawing Sheets
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('drawing-process')}
              className={`h-full inline-flex items-center gap-1.5 text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'drawing-process'
                  ? 'border-blue-600 dark:border-sky-400 text-slate-900 dark:text-white'
                  : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <Layers3 className="w-4 h-4 text-violet-600 dark:text-violet-400" />
              Drawing Process
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('engineering')}
              className={`h-full inline-flex items-center gap-1.5 text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'engineering'
                  ? 'border-blue-600 dark:border-sky-400 text-slate-900 dark:text-white'
                  : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <Calculator className="w-4 h-4 text-blue-600 dark:text-sky-400" />
              Engineering &amp; BoQ
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('map')}
              className={`h-full inline-flex items-center gap-1.5 text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'map'
                  ? 'border-blue-600 dark:border-sky-400 text-slate-900 dark:text-white'
                  : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <Globe2 className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
              3D Globe &amp; Street View
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('qa')}
              className={`h-full inline-flex items-center text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'qa'
                  ? 'border-blue-600 dark:border-sky-400 text-slate-900 dark:text-white'
                  : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              QA &amp; Data{openQaCount > 0 ? ` (${openQaCount})` : ''}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('training')}
              className={`h-full inline-flex items-center text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'training'
                  ? 'border-blue-600 dark:border-sky-400 text-slate-900 dark:text-white'
                  : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              Training Studio
            </button>
          </nav>

          <div className="shrink-0 flex items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={() => setAutoHidePanels((value) => {
                const next = !value;
                if (!next) {
                  setShowLeftSidebar(true);
                  setShowRightSidebar(true);
                }
                return next;
              })}
              className="hidden sm:inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-[11px] font-semibold text-slate-600 transition hover:border-violet-300 hover:text-violet-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-violet-800 dark:hover:text-violet-200"
              title={autoHidePanels ? 'Auto-hide side panels is on. Click to pin panels open.' : 'Side panels are pinned open. Click to enable hover auto-hide.'}
              aria-label={autoHidePanels ? 'Disable auto-hide side panels' : 'Enable auto-hide side panels'}
            >
              {autoHidePanels ? <PinOff className="h-3.5 w-3.5" /> : <Pin className="h-3.5 w-3.5" />}
              {autoHidePanels ? 'Auto-hide' : 'Pinned'}
            </button>
            <button
              type="button"
              onClick={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
              className="p-1.5 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 text-slate-600 dark:text-amber-300 hover:bg-slate-50 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-amber-200 transition-colors"
              title={theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
              aria-label={theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={handleExportVsdx}
              className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 sm:py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
              title="Export Microsoft Visio .VSDX"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Export .VSDX</span>
            </button>
            <label className="hidden lg:flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2 py-1.5 text-[10px] font-semibold text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
              PDF size
              <select
                aria-label="PDF paper size"
                value={pdfPaperSize}
                onChange={(event) => setPdfPaperSize(event.target.value as 'A2' | 'A3' | 'A4')}
                className="bg-transparent text-[11px] font-bold text-slate-800 outline-none dark:text-slate-100"
              >
                <option value="A3">A3</option>
                <option value="A2">A2</option>
                <option value="A4">A4</option>
              </select>
            </label>
            <button
              type="button"
              onClick={handlePrintPdf}
              className="inline-flex items-center gap-1.5 px-2.5 sm:px-3.5 py-1.5 sm:py-2 text-xs font-semibold text-white bg-slate-900 dark:bg-blue-600 rounded-md hover:bg-slate-800 dark:hover:bg-blue-500 transition-colors whitespace-nowrap shrink-0"
              title={`Export Multi-Page Vector PDF · ${pdfPaperSize} landscape`}
            >
              <Printer className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">Export PDF</span>
              <span className="inline xl:hidden">PDF</span>
            </button>
            <button
              type="button"
              onClick={() => setShowRightSidebar((v) => !v)}
              className={`p-1.5 rounded-md border transition-colors ${
                showRightSidebar
                  ? 'bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white'
                  : 'bg-white dark:bg-slate-900/60 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
              }`}
              title={
                showRightSidebar
                  ? 'Hide Project & AI Director sidebar'
                  : 'Show Project & AI Director sidebar'
              }
              aria-label={
                showRightSidebar
                  ? 'Hide Project & AI Director sidebar'
                  : 'Show Project & AI Director sidebar'
              }
            >
              {showRightSidebar ? (
                <PanelRightClose className="w-4 h-4" />
              ) : (
                <PanelRightOpen className="w-4 h-4" />
              )}
            </button>
          </div>
        </div>

        {/* Mobile & Tablet Horizontal Tab Rail */}
        <nav className="flex lg:hidden items-center gap-4 overflow-x-auto border-t border-slate-100 dark:border-slate-800/80 -mx-3 sm:-mx-5 px-3 sm:px-5">
          <button
            type="button"
            onClick={() => setActiveTab('sheets')}
            className={`py-2.5 inline-flex items-center text-xs font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'sheets'
                ? 'border-blue-600 dark:border-sky-400 text-slate-900 dark:text-white'
                : 'border-transparent text-slate-600 dark:text-slate-400'
            }`}
          >
            Sheets
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('drawing-process')}
            className={`py-2.5 inline-flex items-center gap-1 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'drawing-process'
                ? 'border-blue-600 dark:border-sky-400 text-slate-900 dark:text-white'
                : 'border-transparent text-slate-600 dark:text-slate-400'
            }`}
          >
            <Layers3 className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
            Draw Process
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('engineering')}
            className={`py-2.5 inline-flex items-center gap-1 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'engineering'
                ? 'border-blue-600 dark:border-sky-400 text-slate-900 dark:text-white'
                : 'border-transparent text-slate-600 dark:text-slate-400'
            }`}
          >
            <Calculator className="w-3.5 h-3.5 text-blue-600 dark:text-sky-400" />
            Engineering
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('map')}
            className={`py-2.5 inline-flex items-center gap-1 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'map'
                ? 'border-blue-600 dark:border-sky-400 text-slate-900 dark:text-white'
                : 'border-transparent text-slate-600 dark:text-slate-400'
            }`}
          >
            <Globe2 className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400" />
            3D Globe
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('qa')}
            className={`py-2.5 inline-flex items-center text-xs font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'qa'
                ? 'border-blue-600 dark:border-sky-400 text-slate-900 dark:text-white'
                : 'border-transparent text-slate-600 dark:text-slate-400'
            }`}
          >
            QA{openQaCount > 0 ? ` (${openQaCount})` : ''}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('training')}
            className={`py-2.5 inline-flex items-center text-xs font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'training'
                ? 'border-blue-600 dark:border-sky-400 text-slate-900 dark:text-white'
                : 'border-transparent text-slate-600 dark:text-slate-400'
            }`}
          >
            Training
          </button>
        </nav>
      </header>

      {/* MAIN RESPONSIVE WORKSPACE (Hideable Left CAD Tools | Center Viewport | Hideable Right AI Director) */}
      <div className="flex-1 flex min-h-0 overflow-hidden relative no-print">
        {/* Mobile drawer backdrop. Desktop panels float above the canvas and retract on pointer leave. */}
        {(showLeftSidebar || showRightSidebar) && (
          <div
            className="fixed inset-0 z-30 bg-slate-950/35 backdrop-blur-[2px] lg:hidden"
            onClick={() => {
              setShowLeftSidebar(false);
              setShowRightSidebar(false);
            }}
            aria-hidden="true"
          />
        )}

        {autoHidePanels && !showLeftSidebar && (
          <button
            type="button"
            onMouseEnter={() => setShowLeftSidebar(true)}
            onClick={() => setShowLeftSidebar(true)}
            className="absolute inset-y-0 left-0 z-20 hidden w-3.5 items-center justify-center border-r border-slate-300/60 bg-white/35 text-slate-500 transition hover:w-6 hover:bg-white/80 hover:text-blue-600 dark:border-slate-700/70 dark:bg-slate-950/20 dark:text-slate-500 dark:hover:bg-slate-900/80 dark:hover:text-sky-300 lg:flex"
            aria-label="Open drawing tools"
            title="Move pointer here to open drawing tools"
          >
            <span className="h-10 w-1 rounded-full bg-current opacity-40" />
          </button>
        )}

        {showLeftSidebar && (
          <div
            className="workspace-drawer workspace-drawer-left fixed inset-y-0 left-0 z-40 flex h-full shadow-2xl lg:absolute lg:inset-y-0 lg:shadow-[18px_0_50px_-28px_rgba(0,0,0,0.55)]"
            onMouseEnter={() => setShowLeftSidebar(true)}
            onMouseLeave={() => {
              const inspectorNeedsPanel = editMode && Boolean(selectedObject);
              if (
                autoHidePanels &&
                activeTool !== 'correct' &&
                !inspectorNeedsPanel &&
                window.matchMedia('(min-width: 1024px)').matches
              ) {
                setShowLeftSidebar(false);
              }
            }}
          >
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
                  setPkg((previous) => appendDrawingGesture({
                    ...previous,
                    updatedAt: new Date().toISOString(),
                  }, {
                    sheetGroup: stripGroup,
                    kind: 'request-correction',
                    objectId: object.id,
                    objectType: object.type,
                    fromX: object.x,
                    fromY: object.y,
                    label: instruction,
                  }));
                });
              }}
              onJumpToSheet={(sheetNo) => {
                setActiveSheetNumber(Math.min(sheets.length, Math.max(1, sheetNo)));
                setActiveTab('sheets');
              }}
              onOpenGlobeScanner={() => setActiveTab('map')}
              onClose={() => setShowLeftSidebar(false)}
            />
          </div>
        )}

        {autoHidePanels && !showRightSidebar && (
          <button
            type="button"
            onMouseEnter={() => setShowRightSidebar(true)}
            onClick={() => setShowRightSidebar(true)}
            className="absolute inset-y-0 right-0 z-20 hidden w-3.5 items-center justify-center border-l border-slate-300/60 bg-white/35 text-slate-500 transition hover:w-6 hover:bg-white/80 hover:text-violet-600 dark:border-slate-700/70 dark:bg-slate-950/20 dark:text-slate-500 dark:hover:bg-slate-900/80 dark:hover:text-violet-300 lg:flex"
            aria-label="Open AI design director"
            title="Move pointer here to open AI design director"
          >
            <span className="h-10 w-1 rounded-full bg-current opacity-40" />
          </button>
        )}

        {/* CENTER VIEWPORT */}
        <main className="flex-1 min-w-0 h-full flex flex-col overflow-hidden">
          {activeTab === 'sheets' && (
            <>
              <div className="h-[52px] shrink-0 bg-white/95 dark:bg-[#0b1220]/95 border-b border-slate-200/80 dark:border-slate-800/80 px-3 sm:px-5 flex items-center justify-between gap-2 sm:gap-4 backdrop-blur-xl">
                <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                  <button
                    type="button"
                    disabled={activeSheetNumber <= 1}
                    onClick={() => setActiveSheetNumber((n) => Math.max(1, n - 1))}
                    className="p-1.5 rounded text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 transition-colors"
                    aria-label="Previous sheet"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <span className="font-mono tabular-nums text-xs font-bold text-slate-900 dark:text-white whitespace-nowrap">
                    Sheet {currentSheet.sheetNumber}/{currentSheet.totalSheets}
                  </span>
                  <button
                    type="button"
                    disabled={activeSheetNumber >= sheets.length}
                    onClick={() =>
                      setActiveSheetNumber((n) => Math.min(sheets.length, n + 1))
                    }
                    className="p-1.5 rounded text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 transition-colors"
                    aria-label="Next sheet"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                  <span className="hidden sm:inline text-slate-300 dark:text-slate-700" aria-hidden="true">
                    |
                  </span>
                  <span className="hidden sm:inline text-xs font-medium text-slate-700 dark:text-slate-300 truncate">
                    {currentSheet.title} — {currentSheet.subtitle}
                  </span>
                </div>

                <div className="flex items-center gap-1.5 shrink-0 rounded-xl border border-slate-200/90 bg-slate-50/90 p-1 shadow-sm dark:border-slate-700/80 dark:bg-slate-900/80">
                  <button
                    type="button"
                    disabled={!isStripSheet}
                    onClick={() => {
                      setEditMode((wasEditing) => !wasEditing);
                      setActiveTool('select');
                      setSelectedObject(null);
                      setDraftRoadPoints([]);
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-[11px] font-bold transition ${
                      editMode
                        ? 'bg-blue-600 text-white shadow-sm shadow-blue-950/20'
                        : 'text-slate-700 hover:bg-white hover:text-blue-700 dark:text-slate-200 dark:hover:bg-slate-800 dark:hover:text-sky-300'
                    } disabled:cursor-not-allowed disabled:opacity-40`}
                    title={editMode ? 'Exit drawing edit mode' : 'Enter drawing edit mode'}
                  >
                    <MousePointer2 className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">{editMode ? 'Exit edit' : 'Edit'}</span>
                  </button>
                  <span className="h-5 w-px bg-slate-200 dark:bg-slate-700" />
                  <button
                    type="button"
                    disabled={!isStripSheet}
                    onClick={() => {
                      setEditMode(true);
                      setActiveTool('correct');
                      setSelectedObject(null);
                      setShowLeftSidebar(true);
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-[11px] font-bold transition ${
                      editMode && activeTool === 'correct'
                        ? 'bg-violet-600 text-white shadow-sm shadow-violet-950/20'
                        : 'text-violet-700 hover:bg-violet-50 dark:text-violet-300 dark:hover:bg-violet-950/50'
                    } disabled:cursor-not-allowed disabled:opacity-40`}
                    title="Highlight a drawing object and send a focused AI correction"
                  >
                    <Crosshair className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">AI Correct</span>
                  </button>
                  <span className="h-5 w-px bg-slate-200 dark:bg-slate-700" />
                  <button
                    type="button"
                    disabled={undoStack.length === 0}
                    onClick={handleUndo}
                    className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-[11px] font-semibold text-slate-600 transition hover:bg-white hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-35 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white"
                    title="Undo last package change"
                    aria-label="Undo last package change"
                  >
                    <Undo2 className="h-3.5 w-3.5" />
                    <span className="hidden xl:inline">Undo</span>
                  </button>
                </div>
                <div className="flex items-center gap-1.5 shrink-0 border-l border-slate-200 pl-2 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.15).toFixed(2))))}
                    className="p-1.5 rounded text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                    aria-label="Zoom out"
                  >
                    <ZoomOut className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setZoom(1)}
                    className="px-2 py-1 text-xs font-mono tabular-nums font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 rounded transition-colors"
                  >
                    {Math.round(zoom * 100)}%
                  </button>
                  <button
                    type="button"
                    onClick={() => setZoom((z) => Math.min(1.8, Number((z + 0.15).toFixed(2))))}
                    className="p-1.5 rounded text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                    aria-label="Zoom in"
                  >
                    <ZoomIn className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="relative flex-1 overflow-auto drafting-canvas p-3 sm:p-6 lg:p-8 flex items-start justify-center">
                {isStripSheet && editMode && (
                  <div className="pointer-events-none absolute left-4 top-4 z-10 flex max-w-[min(70vw,560px)] items-center gap-2 rounded-xl border border-violet-300/70 bg-white/90 px-3 py-2 text-[11px] font-semibold text-slate-700 shadow-lg shadow-slate-900/10 backdrop-blur-md dark:border-violet-700/60 dark:bg-[#111827]/90 dark:text-slate-200">
                    <span className="h-2 w-2 shrink-0 rounded-full bg-violet-500 shadow-[0_0_0_4px_rgba(139,92,246,0.14)]" />
                    <span className="shrink-0 uppercase tracking-[0.12em] text-violet-700 dark:text-violet-300">
                      {activeTool === 'correct' ? 'Correction target' : 'Edit mode'}
                    </span>
                    <span className="truncate font-normal text-slate-500 dark:text-slate-400">
                      {selectedObject
                        ? `${selectedObject.label} · ${selectedObject.type} · CH ${selectedObject.chainage.toLocaleString()}m`
                        : activeTool === 'correct'
                          ? 'Click a drawing object to highlight it for AI correction'
                          : 'Select and move objects, place symbols, or trace roads'}
                    </span>
                  </div>
                )}
                <div
                  ref={activeSheetContainerRef}
                  style={{
                    width: zoom === 1 ? 'min(100%, 1040px)' : `${Math.round(1040 * zoom)}px`,
                    aspectRatio: '1400 / 990',
                  }}
                  className="relative bg-white border border-slate-300 dark:border-slate-600 shadow-[0_22px_70px_-18px_rgba(15,23,42,0.36)] dark:shadow-[0_28px_90px_-20px_rgba(0,0,0,0.9)] shrink-0 transition-[width] duration-200"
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

          {activeTab === 'drawing-process' && (
            <DrawingProcessStudio
              pkg={pkg}
              sheetGroup={currentSheet.kind === 'strip-map'
                ? (currentSheet.stripGroupIndex || 1)
                : (pkg.nodes[0]?.sheetGroup ?? 1)}
              sheetNumber={currentSheet.kind === 'strip-map' ? currentSheet.sheetNumber : undefined}
              onSaveTrace={(trace) => {
                const nextTraces = [
                  ...(pkg.drawingProcessTraces ?? []).filter((item) => item.id !== trace.id),
                  trace,
                ];
                commitPackageChange({
                  ...pkg,
                  drawingProcessTraces: nextTraces,
                  updatedAt: pkg.updatedAt,
                }, trace.approvalStatus === 'engineer_approved'
                  ? 'Drawing-process sequence approved for reviewed training use.'
                  : 'Candidate drawing-process sequence saved to this project.');
              }}
            />
          )}

          {activeTab === 'engineering' && (
            <EngineeringSuitePanel
              pkg={pkg}
              onUpdatePackage={commitPackageChange}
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
              savedProjects={savedProjects}
              kmzOverlays={kmzOverlays}
              onAddKmzOverlay={(parsed) => {
                setKmzOverlays((prev) => [
                  parsed,
                  ...prev.filter((k) => k.fileName !== parsed.fileName),
                ]);
                setStatusMessage(
                  `Loaded KMZ "${parsed.fileName}" (${(parsed.totalLengthMeters / 1000).toFixed(2)} km, ${parsed.polylines.length} routes, ${parsed.placemarks.length} placemarks) on 3D Earth Globe.`
                );
              }}
              onRemoveKmzOverlay={(fileName) => {
                setKmzOverlays((prev) => prev.filter((k) => k.fileName !== fileName));
                setStatusMessage(`Removed KMZ overlay "${fileName}" from globe.`);
              }}
              onBuildProjectFromKmz={(parsed) => {
                const baseline = buildBaselineFromKmz(parsed, {
                  // A route import is an LLD starting point, not proof of an installed/verified As-Built.
                  stage: 'LLD',
                  cableSpec: '',
                  region: pkg.meta.region || '',
                  contractor: pkg.meta.contractorName || '',
                  projectTitle:
                    parsed.documentName || parsed.fileName.replace(/\.(kmz|kml)$/i, ''),
                  nodePrefix: pkg.meta.nodePrefix,
                  draftingStyle: pkg.meta.draftingStyle,
                  distributionStyle: pkg.meta.distributionStyle,
                });
                commitPackageChange(
                  baseline,
                  `Built full FibreDraft engineering package from "${parsed.fileName}" (${baseline.nodes.length} chambers, ${(parsed.totalLengthMeters / 1000).toFixed(2)} km).`
                );
              }}
              onUpdatePackage={commitPackageChange}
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

        {/* RIGHT RAIL: Hover-to-open AI Director and project panel */}
        {showRightSidebar && (
          <div
            className="workspace-drawer workspace-drawer-right fixed inset-y-0 right-0 z-40 flex h-full shadow-2xl lg:absolute lg:inset-y-0 lg:shadow-[-18px_0_50px_-28px_rgba(0,0,0,0.55)]"
            onMouseEnter={() => setShowRightSidebar(true)}
            onMouseLeave={() => {
              if (
                autoHidePanels &&
                !isGenerating &&
                !isRefining &&
                window.matchMedia('(min-width: 1024px)').matches
              ) {
                setShowRightSidebar(false);
              }
            }}
          >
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
              onClose={() => setShowRightSidebar(false)}
            />
          </div>
        )}
      </div>

      {/* BOTTOM HORIZONTAL SHEET INDEX DOCK (Responsive + Dark/Light) */}
      <footer className="h-[54px] sm:h-[58px] shrink-0 bg-white dark:bg-[#0b1120] border-t border-slate-200 dark:border-slate-800/90 px-2 sm:px-3 flex items-center gap-1.5 sm:gap-2 no-print">
        <div className="flex items-center gap-1 shrink-0 pr-1.5 sm:pr-2 border-r border-slate-200 dark:border-slate-800">
          <button
            type="button"
            disabled={activeSheetNumber <= 1}
            onClick={() => {
              setActiveSheetNumber((n) => Math.max(1, n - 1));
              setActiveTab('sheets');
            }}
            className="p-1.5 rounded text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35"
            aria-label="Previous sheet"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <span className="hidden sm:inline text-[11px] font-mono font-bold text-slate-700 dark:text-slate-300 whitespace-nowrap">
            SHEETS ({sheets.length})
          </span>
          <button
            type="button"
            disabled={activeSheetNumber >= sheets.length}
            onClick={() => {
              setActiveSheetNumber((n) => Math.min(sheets.length, n + 1));
              setActiveTab('sheets');
            }}
            className="p-1.5 rounded text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35"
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
                    ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                    : hasGap
                      ? 'bg-amber-50 dark:bg-amber-950/60 text-amber-950 dark:text-amber-200 border-amber-300 dark:border-amber-800 hover:bg-amber-100 dark:hover:bg-amber-900/60'
                      : 'bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <span
                  className={`font-mono text-[10px] font-extrabold ${
                    isSelected ? 'text-blue-200' : 'text-slate-400 dark:text-slate-500'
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

        {/* Quick Vector / Data Export Actions (Hidden on very small screens to preserve sheet dock) */}
        <div className="hidden md:flex items-center gap-1.5 shrink-0 pl-2 border-l border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={handleDownloadCurrentSvg}
            disabled={activeTab !== 'sheets'}
            className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-45 whitespace-nowrap"
            title="Export active sheet as SVG"
          >
            <FileCode2 className="w-3.5 h-3.5" />
            SVG
          </button>
          <button
            type="button"
            onClick={handleExportSceneJson}
            className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
            title="Export editable Scene Graph JSON"
          >
            <Braces className="w-3.5 h-3.5" />
            JSON
          </button>
          <button
            type="button"
            onClick={handleExportDxf}
            className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-semibold text-blue-800 dark:text-sky-300 bg-blue-50 dark:bg-sky-950/60 border border-blue-200 dark:border-sky-800 rounded hover:bg-blue-100 dark:hover:bg-sky-900/60 whitespace-nowrap"
            title="Export layered metric AutoCAD DXF"
          >
            <FileCode2 className="w-3.5 h-3.5" />
            DXF
          </button>
          <button
            type="button"
            onClick={handleExportKml}
            className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
            title="Export Google Earth KML"
          >
            <Download className="w-3.5 h-3.5" />
            KML
          </button>
        </div>
      </footer>

      {/* HIDDEN MULTI-PAGE VECTOR PRINT DECK */}
      <div className={`hidden print-deck print-deck--${pdfPaperSize.toLowerCase()}`}>
        {sheets.map((sheet) => (
          <div key={`print-${sheet.sheetNumber}`} className={`print-sheet print-sheet--${pdfPaperSize.toLowerCase()}`}>
            <SheetRenderer pkg={pkg} sheet={sheet} />
          </div>
        ))}
      </div>
    </div>
  );
}
