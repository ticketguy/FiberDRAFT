import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  Download,
  Film,
  Layers,
  MapPin,
  MousePointer2,
  PanelRightClose,
  PanelRightOpen,
  Pause,
  PenTool,
  Play,
  Plus,
  RotateCcw,
  Shapes,
  SkipBack,
  SkipForward,
  Sparkles,
  Trash2,
  Undo2,
  Video,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  AssetSymbolKind,
  DrawingOperation,
  DrawingProcessTrace,
  EngineeringPackage,
  SceneObject,
  SheetDescriptor,
} from "../types/engineering";
import { buildDrawingProcessTrace } from "../lib/drawingProcessEngine";
import { Pt2D } from "../lib/utmGeometry";
import { SheetRenderer } from "./sheets/SheetRenderer";
import { CadToolMode, StripCanvasEditCallbacks } from "./sheets/StripMapSheetSvg";

const ASSET_SYMBOLS: Array<{ kind: AssetSymbolKind; label: string; badge: string }> = [
  { kind: "handhole", label: "Handhole", badge: "HH" },
  { kind: "joint-box", label: "Joint Box", badge: "JB" },
  { kind: "tower", label: "Tower / ODF", badge: "BTS" },
  { kind: "market", label: "Market", badge: "MKT" },
  { kind: "church", label: "Church", badge: "CH" },
  { kind: "station", label: "Filling Stn", badge: "OIL" },
  { kind: "school", label: "School", badge: "SCH" },
  { kind: "culvert", label: "Culvert", badge: "CLV" },
  { kind: "thrustbore", label: "Thrust-Bore", badge: "TB" },
];

export interface DrawingProcessStudioProps {
  pkg: EngineeringPackage;
  sheetGroup: number;
  sheetNumber: number;
  onSaveTrace?: (trace: DrawingProcessTrace) => void;
  // Live Drawing Board integration props (optional for standalone timelapse usage)
  sheets?: SheetDescriptor[];
  activeSheet?: SheetDescriptor;
  onChangeSheetNumber?: (sheetNo: number) => void;
  activeTool?: CadToolMode;
  activeSymbolKind?: AssetSymbolKind;
  selectedObject?: SceneObject | null;
  draftRoadPoints?: Pt2D[];
  onChangeTool?: (tool: CadToolMode) => void;
  onChangeSymbolKind?: (kind: AssetSymbolKind) => void;
  onSelectObject?: (obj: SceneObject | null) => void;
  onMoveObject?: (stripGroup: number, objId: string, x: number, y: number) => void;
  onCanvasPlaceObject?: (
    stripGroup: number,
    x: number,
    y: number,
    tool: "add-landmark" | "place-symbol",
    symbolKind: AssetSymbolKind
  ) => void;
  onAddDraftRoadPoint?: (pt: Pt2D) => void;
  onUpdateSelectedLabel?: (stripGroup: number, objId: string, label: string) => void;
  onDeleteSelectedObject?: (stripGroup: number, objId: string) => void;
  onFinishDraftRoad?: (stripGroup: number, roadName: string) => void;
  onCancelDraftRoad?: () => void;
  onResetSheetEdits?: (stripGroup: number) => void;
  onRequestCorrection?: (stripGroup: number, object: SceneObject, instruction: string) => void;
  onRequestSheetChange?: (sheet: SheetDescriptor, instruction: string) => Promise<void> | void;
  isAiBusy?: boolean;
  onUndo?: () => void;
  canUndo?: boolean;
}

function renderOperationSvg(op: DrawingOperation, isActive: boolean): React.ReactNode {
  const activeStyle = isActive ? { filter: "drop-shadow(0 0 6px rgba(37,99,235,0.65))" } : undefined;
  if (op.kind === "draw-sheet-frame") {
    return (
      <rect
        key={op.id}
        x={op.x ?? 18}
        y={op.y ?? 18}
        width={op.width ?? 1564}
        height={op.height ?? 1095}
        fill={op.fill ?? "#ffffff"}
        stroke={op.stroke ?? "#0f172a"}
        strokeWidth={op.strokeWidth ?? 2}
        style={activeStyle}
      />
    );
  }
  if ((op.kind === "draw-road" || op.kind === "draw-route" || op.kind === "draw-leader") && op.points?.length) {
    const pts = op.points.map((point) => `${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(" ");
    return (
      <polyline
        key={op.id}
        points={pts}
        fill="none"
        stroke={op.stroke ?? "#2563eb"}
        strokeWidth={op.strokeWidth ?? 3}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeDasharray={op.kind === "draw-leader" ? "6,4" : undefined}
        style={activeStyle}
      />
    );
  }
  if (op.kind === "draw-symbol") {
    const x = op.x ?? 0;
    const y = op.y ?? 0;
    const r = op.radius ?? 9;
    return (
      <g key={op.id} style={activeStyle}>
        <circle
          cx={x}
          cy={y}
          r={r}
          fill={op.fill ?? "#1d4ed8"}
          stroke={op.stroke ?? "#ffffff"}
          strokeWidth={op.strokeWidth ?? 2}
        />
        {op.symbolKind === "joint-box" && (
          <rect x={x - r * 0.55} y={y - r * 0.55} width={r * 1.1} height={r * 1.1} fill="none" stroke="#ffffff" strokeWidth={1.6} />
        )}
      </g>
    );
  }
  if (op.kind === "draw-label" || op.kind === "draw-annotation") {
    return (
      <text
        key={op.id}
        x={op.x ?? 0}
        y={op.y ?? 0}
        fill={op.fill ?? "#0f172a"}
        fontSize={op.fontSize ?? 12}
        fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
        fontWeight={op.kind === "draw-label" ? 700 : 500}
        style={activeStyle}
      >
        {op.text || ""}
      </text>
    );
  }
  return null;
}

export const DrawingProcessStudio: React.FC<DrawingProcessStudioProps> = ({
  pkg,
  sheetGroup,
  sheetNumber,
  onSaveTrace,
  sheets,
  activeSheet,
  onChangeSheetNumber,
  activeTool = "select",
  activeSymbolKind = "handhole",
  selectedObject = null,
  draftRoadPoints = [],
  onChangeTool,
  onChangeSymbolKind,
  onSelectObject,
  onMoveObject,
  onCanvasPlaceObject,
  onAddDraftRoadPoint,
  onUpdateSelectedLabel,
  onDeleteSelectedObject,
  onFinishDraftRoad,
  onCancelDraftRoad,
  onResetSheetEdits,
  onRequestCorrection,
  onRequestSheetChange,
  isAiBusy = false,
  onUndo,
  canUndo = false,
}) => {
  const supportsLiveBoard = Boolean(activeSheet && sheets && onChangeSheetNumber);
  const [studioMode, setStudioMode] = useState<"live-board" | "timelapse">(
    supportsLiveBoard ? "live-board" : "timelapse"
  );

  // Live board UI state
  const [boardZoom, setBoardZoom] = useState(0.92);
  const [showSymbolMenu, setShowSymbolMenu] = useState(false);
  const [showInspector, setShowInspector] = useState(true);
  const [roadNameInput, setRoadNameInput] = useState("");
  const [labelDraft, setLabelDraft] = useState("");
  const [correctionInput, setCorrectionInput] = useState("");
  const [showSheetChangeBox, setShowSheetChangeBox] = useState(false);
  const [sheetChangeInput, setSheetChangeInput] = useState("");

  useEffect(() => {
    setLabelDraft(selectedObject?.label ?? "");
    setCorrectionInput("");
  }, [selectedObject?.id, selectedObject?.label]);

  // Timelapse & 3D Layer Stack state
  const trace = useMemo(
    () => buildDrawingProcessTrace(pkg, sheetGroup, { sheetNumber }),
    [pkg, sheetGroup, sheetNumber]
  );
  const [currentStep, setCurrentStep] = useState<number>(trace.operations.length);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<number>(1);
  const [viewMode, setViewMode] = useState<"2d" | "3d">("2d");
  const [visibleLayerIds, setVisibleLayerIds] = useState<Record<string, boolean>>({});
  const [reviewer, setReviewer] = useState(pkg.meta.drawnBy || "Engineer");
  const [approvalNote, setApprovalNote] = useState("");
  const [exportingVideo, setExportingVideo] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  useEffect(() => {
    setCurrentStep(trace.operations.length);
    setPlaying(false);
    setVisibleLayerIds(Object.fromEntries(trace.layers.map((layer) => [layer.id, true])));
  }, [trace]);

  useEffect(() => {
    if (!playing) return;
    if (currentStep >= trace.operations.length) {
      setPlaying(false);
      return;
    }
    const nextOp = trace.operations[currentStep];
    const delay = Math.max(40, Math.round((nextOp?.durationMs ?? 120) / speed));
    const timer = window.setTimeout(() => {
      setCurrentStep((previous) => Math.min(trace.operations.length, previous + 1));
    }, delay);
    return () => window.clearTimeout(timer);
  }, [playing, currentStep, speed, trace]);

  const visibleOperations = useMemo(() => {
    return trace.operations
      .slice(0, currentStep)
      .filter((op) => visibleLayerIds[op.layerId] !== false);
  }, [trace, currentStep, visibleLayerIds]);

  const activeOperation = currentStep > 0 ? trace.operations[currentStep - 1] : null;

  const isStripSheet = activeSheet?.kind === "strip-map";
  const activeStripGroup = isStripSheet ? activeSheet?.stripGroupIndex ?? sheetGroup : null;
  const firstStripSheet = sheets?.find((s) => s.kind === "strip-map");
  const gestureEvents = pkg.drawingGestureEvents ?? [];
  const activeSheetGestures = useMemo(
    () =>
      activeStripGroup !== null
        ? gestureEvents.filter((g) => g.sheetGroup === activeStripGroup).slice(-14).reverse()
        : gestureEvents.slice(-14).reverse(),
    [gestureEvents, activeStripGroup]
  );

  // Live editCallbacks wired directly into SheetRenderer (always live editMode = true on Drawing Board!)
  const liveEditCallbacks = useMemo<StripCanvasEditCallbacks | undefined>(() => {
    if (
      !isStripSheet ||
      activeStripGroup === null ||
      !onSelectObject ||
      !onMoveObject ||
      !onCanvasPlaceObject ||
      !onAddDraftRoadPoint
    ) {
      return undefined;
    }
    return {
      editMode: true,
      activeTool,
      activeSymbolKind,
      selectedObjectId: selectedObject?.id ?? null,
      draftRoadPoints,
      onSelectObject,
      onMoveObject,
      onCanvasPlaceObject,
      onAddDraftRoadPoint,
    };
  }, [
    isStripSheet,
    activeStripGroup,
    activeTool,
    activeSymbolKind,
    selectedObject?.id,
    draftRoadPoints,
    onSelectObject,
    onMoveObject,
    onCanvasPlaceObject,
    onAddDraftRoadPoint,
  ]);

  const toggleLayer = (layerId: string) => {
    setVisibleLayerIds((previous) => ({ ...previous, [layerId]: previous[layerId] === false }));
  };

  const downloadTraceJson = () => {
    const blob = new Blob([JSON.stringify(trace, null, 2)], {
      type: "application/json;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${trace.id}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setStatusMessage("Exported DrawingProcessTrace JSON.");
  };

  const approveAndSaveTrace = () => {
    if (!onSaveTrace) return;
    if (!reviewer.trim() || !approvalNote.trim()) {
      setStatusMessage("Enter reviewer identity and approval note to save an approved trace.");
      return;
    }
    onSaveTrace({
      ...trace,
      approvalStatus: "engineer_approved",
      approvedBy: reviewer.trim(),
      approvedAt: new Date().toISOString(),
      approvalNote: approvalNote.trim(),
    });
    setStatusMessage("Saved engineer-approved drawing process trace to the active package.");
  };

  const exportTimelapseWebm = async () => {
    if (typeof MediaRecorder === "undefined") {
      setStatusMessage("MediaRecorder WebM export is not supported in this browser.");
      return;
    }
    setExportingVideo(true);
    setStatusMessage("Recording deterministic drawing timelapse to WebM…");
    try {
      const canvas = document.createElement("canvas");
      canvas.width = 1280;
      canvas.height = 904;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas 2D context unavailable.");
      const stream = canvas.captureStream(24);
      const recorder = new MediaRecorder(stream, { mimeType: "video/webm" });
      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunks.push(event.data);
      };
      const done = new Promise<Blob>((resolve) => {
        recorder.onstop = () => resolve(new Blob(chunks, { type: "video/webm" }));
      });
      recorder.start();

      const frameCount = Math.min(trace.operations.length, 90);
      const stepStride = Math.max(1, Math.ceil(trace.operations.length / Math.max(1, frameCount)));
      for (let step = 1; step <= trace.operations.length; step += stepStride) {
        const ops = trace.operations.slice(0, step);
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        const sx = canvas.width / trace.viewBox.width;
        const sy = canvas.height / trace.viewBox.height;
        for (const op of ops) {
          if (op.kind === "draw-sheet-frame") {
            ctx.strokeStyle = op.stroke ?? "#0f172a";
            ctx.lineWidth = (op.strokeWidth ?? 2) * sx;
            ctx.strokeRect((op.x ?? 18) * sx, (op.y ?? 18) * sy, (op.width ?? 1564) * sx, (op.height ?? 1095) * sy);
          } else if (op.points?.length) {
            ctx.strokeStyle = op.stroke ?? "#2563eb";
            ctx.lineWidth = Math.max(1, (op.strokeWidth ?? 3) * sx);
            ctx.beginPath();
            op.points.forEach((pt, idx) => {
              if (idx === 0) ctx.moveTo(pt.x * sx, pt.y * sy);
              else ctx.lineTo(pt.x * sx, pt.y * sy);
            });
            ctx.stroke();
          } else if (op.kind === "draw-symbol") {
            ctx.fillStyle = op.fill ?? "#1d4ed8";
            ctx.beginPath();
            ctx.arc((op.x ?? 0) * sx, (op.y ?? 0) * sy, Math.max(3, (op.radius ?? 9) * sx), 0, Math.PI * 2);
            ctx.fill();
          } else if (op.text) {
            ctx.fillStyle = op.fill ?? "#0f172a";
            ctx.font = `bold ${Math.max(10, Math.round((op.fontSize ?? 12) * sx))}px monospace`;
            ctx.fillText(op.text, (op.x ?? 0) * sx, (op.y ?? 0) * sy);
          }
        }
        await new Promise((resolve) => window.setTimeout(resolve, 45));
      }

      recorder.stop();
      const webm = await done;
      const url = URL.createObjectURL(webm);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${trace.id}.webm`;
      a.click();
      URL.revokeObjectURL(url);
      setStatusMessage("Exported deterministic drawing timelapse (.webm).");
    } catch (error) {
      setStatusMessage(error instanceof Error ? error.message : "Unable to export WebM timelapse.");
    } finally {
      setExportingVideo(false);
    }
  };

  const handleSubmitSheetChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeSheet || !sheetChangeInput.trim() || !onRequestSheetChange || isAiBusy) return;
    const text = sheetChangeInput.trim();
    setSheetChangeInput("");
    setShowSheetChangeBox(false);
    await onRequestSheetChange(activeSheet, text);
  };

  const toolBtnCls = (active: boolean) =>
    `w-10 h-10 rounded-xl flex items-center justify-center transition-colors relative ${
      active
        ? "bg-blue-600 text-white shadow-sm shadow-blue-600/30"
        : "text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-900 hover:text-neutral-950 dark:hover:text-white"
    }`;

  return (
    <div className="flex h-full min-h-0 flex-col bg-neutral-100 dark:bg-black text-neutral-900 dark:text-neutral-100 overflow-hidden">
      {/* Top Studio Header Bar */}
      <header className="shrink-0 h-12 px-3 sm:px-4 border-b border-neutral-200 dark:border-neutral-800/90 bg-white dark:bg-[#080808] flex items-center justify-between gap-2 overflow-x-auto">
        <div className="flex items-center gap-2.5 shrink-0">
          <div className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            <h2 className="text-xs sm:text-sm font-bold tracking-tight text-neutral-950 dark:text-white whitespace-nowrap">
              Drawing Board
            </h2>
          </div>

          {supportsLiveBoard && (
            <div className="inline-flex p-0.5 rounded-lg bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
              <button
                type="button"
                onClick={() => setStudioMode("live-board")}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap ${
                  studioMode === "live-board"
                    ? "bg-white dark:bg-neutral-800 text-neutral-950 dark:text-white shadow-xs"
                    : "text-neutral-600 dark:text-neutral-400 hover:text-neutral-950 dark:hover:text-white"
                }`}
              >
                <PenTool className="w-3 h-3" />
                Live CAD Board
              </button>
              <button
                type="button"
                onClick={() => setStudioMode("timelapse")}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap ${
                  studioMode === "timelapse"
                    ? "bg-white dark:bg-neutral-800 text-neutral-950 dark:text-white shadow-xs"
                    : "text-neutral-600 dark:text-neutral-400 hover:text-neutral-950 dark:hover:text-white"
                }`}
              >
                <Film className="w-3 h-3" />
                Timelapse &amp; 3D Layers
              </button>
            </div>
          )}
        </div>

        {/* Center Sheet Selector when in Live Board */}
        {supportsLiveBoard && sheets && activeSheet && onChangeSheetNumber && (
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              disabled={activeSheet.sheetNumber <= 1}
              onClick={() => onChangeSheetNumber(activeSheet.sheetNumber - 1)}
              className="p-1.5 rounded-lg text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-900 disabled:opacity-30"
              aria-label="Previous sheet"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <select
              value={activeSheet.sheetNumber}
              onChange={(e) => onChangeSheetNumber(Number(e.target.value))}
              aria-label="Select active sheet on drawing board"
              className="h-7 max-w-[220px] px-2 rounded-lg text-[11px] font-semibold bg-neutral-100 dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 text-neutral-900 dark:text-white"
            >
              {sheets.map((s) => (
                <option key={`${s.kind}-${s.sheetNumber}`} value={s.sheetNumber}>
                  S{s.sheetNumber}: {s.title}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={activeSheet.sheetNumber >= sheets.length}
              onClick={() => onChangeSheetNumber(activeSheet.sheetNumber + 1)}
              className="p-1.5 rounded-lg text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-900 disabled:opacity-30"
              aria-label="Next sheet"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Right Controls */}
        <div className="flex items-center gap-1.5 shrink-0">
          {studioMode === "live-board" && (
            <>
              {onRequestSheetChange && activeSheet && (
                <button
                  type="button"
                  onClick={() => setShowSheetChangeBox((v) => !v)}
                  className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg text-[11px] font-semibold border transition-colors whitespace-nowrap ${
                    showSheetChangeBox
                      ? "bg-blue-600 text-white border-blue-600"
                      : "bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-sky-400 border-blue-200 dark:border-blue-900 hover:bg-blue-100 dark:hover:bg-blue-950/70"
                  }`}
                >
                  <Sparkles className="w-3 h-3" />
                  Request Sheet Change
                </button>
              )}

              {onUndo && (
                <button
                  type="button"
                  onClick={onUndo}
                  disabled={!canUndo}
                  title="Undo last CAD edit"
                  className="inline-flex items-center gap-1 h-7 px-2 rounded-lg text-[11px] font-semibold border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111111] text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-900 disabled:opacity-35"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Undo</span>
                </button>
              )}

              <div className="hidden md:flex items-center gap-0.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#111111] px-1 py-0.5">
                <button
                  type="button"
                  onClick={() => setBoardZoom((z) => Math.max(0.5, Number((z - 0.1).toFixed(2))))}
                  className="p-1 text-neutral-600 dark:text-neutral-400 hover:text-neutral-950 dark:hover:text-white"
                  aria-label="Zoom out"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <span className="text-[10.5px] font-mono w-9 text-center text-neutral-700 dark:text-neutral-300">
                  {Math.round(boardZoom * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() => setBoardZoom((z) => Math.min(1.6, Number((z + 0.1).toFixed(2))))}
                  className="p-1 text-neutral-600 dark:text-neutral-400 hover:text-neutral-950 dark:hover:text-white"
                  aria-label="Zoom in"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
              </div>

              <button
                type="button"
                onClick={() => setShowInspector((v) => !v)}
                title={showInspector ? "Hide live layer & gesture panel" : "Show live layer & gesture panel"}
                className="p-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-900"
              >
                {showInspector ? (
                  <PanelRightClose className="w-3.5 h-3.5" />
                ) : (
                  <PanelRightOpen className="w-3.5 h-3.5" />
                )}
              </button>
            </>
          )}

          {studioMode === "timelapse" && (
            <>
              <button
                type="button"
                onClick={downloadTraceJson}
                className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg text-[11px] font-semibold border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111111] text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-900"
              >
                <Download className="w-3.5 h-3.5" />
                JSON
              </button>
              <button
                type="button"
                disabled={exportingVideo}
                onClick={() => void exportTimelapseWebm()}
                className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg text-[11px] font-semibold bg-blue-600 hover:bg-blue-500 text-white disabled:opacity-40"
              >
                <Video className="w-3.5 h-3.5" />
                {exportingVideo ? "Recording…" : "Export WebM"}
              </button>
            </>
          )}
        </div>
      </header>

      {/* ====================================================================
          MODE 1: LIVE INTERACTIVE CAD DRAWING BOARD
         ==================================================================== */}
      {studioMode === "live-board" && activeSheet ? (
        <div className="flex-1 min-h-0 flex flex-col md:flex-row relative overflow-hidden">
          {/* Left Floating CAD Tool Rail */}
          <aside className="shrink-0 md:w-14 border-b md:border-b-0 md:border-r border-neutral-200 dark:border-neutral-800/90 bg-white dark:bg-[#080808] px-2 py-2 flex md:flex-col items-center justify-between md:justify-start gap-1.5 z-20 overflow-x-auto md:overflow-visible">
            <div className="flex md:flex-col items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  onChangeTool?.("select");
                  setShowSymbolMenu(false);
                }}
                className={toolBtnCls(activeTool === "select")}
                title="Select & Move Objects (Drag any node, label, or landmark)"
              >
                <MousePointer2 className="w-4 h-4" />
              </button>

              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    onChangeTool?.("place-symbol");
                    setShowSymbolMenu((v) => !v);
                  }}
                  className={toolBtnCls(activeTool === "place-symbol")}
                  title={`Place OSP Symbol (${activeSymbolKind})`}
                >
                  <Shapes className="w-4 h-4" />
                </button>
                {showSymbolMenu && (
                  <div className="absolute left-0 top-12 md:left-12 md:top-0 z-40 w-48 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0d0d0d] shadow-2xl p-2 grid grid-cols-1 gap-1">
                    <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-neutral-400">
                      OSP Symbol Palette
                    </div>
                    {ASSET_SYMBOLS.map((sym) => (
                      <button
                        key={sym.kind}
                        type="button"
                        onClick={() => {
                          onChangeSymbolKind?.(sym.kind);
                          onChangeTool?.("place-symbol");
                          setShowSymbolMenu(false);
                        }}
                        className={`flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                          activeSymbolKind === sym.kind
                            ? "bg-blue-600 text-white"
                            : "text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-900"
                        }`}
                      >
                        <span>{sym.label}</span>
                        <span className="font-mono text-[10px] opacity-80">{sym.badge}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => {
                  onChangeTool?.("add-landmark");
                  setShowSymbolMenu(false);
                }}
                className={toolBtnCls(activeTool === "add-landmark")}
                title="Pin Field Landmark onto Strip Map"
              >
                <MapPin className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => {
                  onChangeTool?.("draw-road");
                  setShowSymbolMenu(false);
                }}
                className={toolBtnCls(activeTool === "draw-road")}
                title="Trace Road / Junction Centerline"
              >
                <PenTool className="w-4 h-4" />
              </button>

              {isStripSheet && activeStripGroup !== null && onResetSheetEdits && (
                <button
                  type="button"
                  onClick={() => onResetSheetEdits(activeStripGroup)}
                  className="w-10 h-10 rounded-xl flex items-center justify-center text-neutral-500 hover:text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-950/40 transition-colors"
                  title="Reset manual edits on this strip sheet"
                >
                  <RotateCcw className="w-4 h-4" />
                </button>
              )}
            </div>

            <div className="hidden md:flex flex-col items-center gap-1 mt-auto pt-3 border-t border-neutral-200 dark:border-neutral-800">
              <span
                className="text-[9px] font-mono uppercase tracking-wider text-emerald-600 dark:text-emerald-400 font-bold"
                title="All edits on the board are live and auto-recorded"
              >
                LIVE
              </span>
            </div>
          </aside>

          {/* Center Interactive CAD Drawing Surface */}
          <div className="flex-1 min-w-0 min-h-0 flex flex-col relative bg-neutral-200/70 dark:bg-[#050505]">
            {/* Inline AI Sheet Change Request Bar */}
            {showSheetChangeBox && onRequestSheetChange && (
              <form
                onSubmit={(e) => void handleSubmitSheetChange(e)}
                className="shrink-0 px-4 py-2.5 bg-blue-50/95 dark:bg-[#0c1220] border-b border-blue-200 dark:border-blue-900/70 flex flex-wrap sm:flex-nowrap items-center gap-2 z-20"
              >
                <Sparkles className="w-4 h-4 text-blue-600 dark:text-sky-400 shrink-0" />
                <span className="text-[11px] font-mono font-bold text-blue-800 dark:text-sky-300 shrink-0">
                  Sheet {activeSheet.sheetNumber}:
                </span>
                <input
                  type="text"
                  value={sheetChangeInput}
                  onChange={(e) => setSheetChangeInput(e.target.value)}
                  placeholder={`Request a change on ${activeSheet.title} (e.g. "Add 12m thrust-bore after HH02", "Update road name to Airport Rd")`}
                  className="flex-1 min-w-[200px] h-8 px-3 rounded-lg text-xs bg-white dark:bg-black border border-blue-300 dark:border-blue-800 text-neutral-900 dark:text-white placeholder:text-neutral-500"
                  autoFocus
                />
                <button
                  type="submit"
                  disabled={!sheetChangeInput.trim() || isAiBusy}
                  className="h-8 px-3 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white disabled:opacity-40 whitespace-nowrap"
                >
                  {isAiBusy ? "Applying…" : "Apply Change"}
                </button>
                <button
                  type="button"
                  onClick={() => setShowSheetChangeBox(false)}
                  className="p-1.5 rounded-lg text-neutral-500 hover:bg-white/60 dark:hover:bg-neutral-900"
                  aria-label="Close change bar"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </form>
            )}

            {/* Helper Banner when viewing a non-strip sheet or active tool instructions */}
            {!isStripSheet ? (
              <div className="shrink-0 px-4 py-2 bg-amber-50/90 dark:bg-[#0d0d0d] border-b border-amber-200 dark:border-neutral-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-neutral-700 dark:text-neutral-300">
                  Viewing <strong>Sheet {activeSheet.sheetNumber} ({activeSheet.title})</strong>. Vector placement &amp; drag editing happen on <strong>Strip Map sheets</strong> — or use <em>Request Sheet Change</em> above to edit this sheet via AI.
                </span>
                {firstStripSheet && onChangeSheetNumber && (
                  <button
                    type="button"
                    onClick={() => onChangeSheetNumber(firstStripSheet.sheetNumber)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-blue-600 text-white hover:bg-blue-500 shrink-0"
                  >
                    <Crosshair className="w-3 h-3" />
                    Jump to {firstStripSheet.title} (S{firstStripSheet.sheetNumber})
                  </button>
                )}
              </div>
            ) : activeTool === "draw-road" ? (
              <div className="shrink-0 px-4 py-2 bg-blue-50/90 dark:bg-[#0c1220] border-b border-blue-200 dark:border-blue-900/70 flex flex-wrap items-center gap-2 text-xs">
                <span className="font-semibold text-blue-800 dark:text-sky-300">
                  Trace Road Mode ({draftRoadPoints.length} vertices) — click directly on the canvas to plot road vertices.
                </span>
                <input
                  type="text"
                  value={roadNameInput}
                  onChange={(e) => setRoadNameInput(e.target.value)}
                  placeholder="Road / street name"
                  className="h-7 px-2.5 rounded-lg text-xs bg-white dark:bg-black border border-blue-300 dark:border-blue-800 text-neutral-900 dark:text-white"
                />
                <button
                  type="button"
                  disabled={draftRoadPoints.length < 2 || activeStripGroup === null}
                  onClick={() => {
                    if (activeStripGroup === null) return;
                    onFinishDraftRoad?.(activeStripGroup, roadNameInput.trim() || "Traced Road");
                    setRoadNameInput("");
                  }}
                  className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg text-[11px] font-semibold bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-40"
                >
                  <Check className="w-3 h-3" />
                  Finish Road
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onCancelDraftRoad?.();
                    setRoadNameInput("");
                  }}
                  className="h-7 px-2 rounded-lg text-[11px] font-semibold text-neutral-600 dark:text-neutral-300 hover:bg-neutral-200 dark:hover:bg-neutral-800"
                >
                  Cancel
                </button>
              </div>
            ) : activeTool === "place-symbol" || activeTool === "add-landmark" ? (
              <div className="shrink-0 px-4 py-1.5 bg-neutral-100 dark:bg-[#0c0c0c] border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-2 text-[11px] text-neutral-600 dark:text-neutral-300">
                <span>
                  {activeTool === "place-symbol"
                    ? `Click anywhere on Strip Map ${activeStripGroup} to place a ${activeSymbolKind.toUpperCase()} symbol.`
                    : `Click anywhere on Strip Map ${activeStripGroup} to pin a new field landmark.`}
                </span>
                <button
                  type="button"
                  onClick={() => onChangeTool?.("select")}
                  className="text-blue-600 dark:text-sky-400 font-semibold hover:underline"
                >
                  Done (Esc)
                </button>
              </div>
            ) : null}

            {/* Scrollable Architectural Canvas Viewport */}
            <div className="flex-1 min-h-0 overflow-auto p-3 sm:p-6 flex items-start justify-center">
              <div
                className="bg-white rounded-lg shadow-2xl border border-neutral-300 dark:border-neutral-800 transition-transform origin-top"
                style={{
                  width: `${Math.round(1120 * boardZoom)}px`,
                  minWidth: `${Math.round(680 * boardZoom)}px`,
                }}
              >
                <SheetRenderer
                  pkg={pkg}
                  sheet={activeSheet}
                  editCallbacks={liveEditCallbacks}
                />
              </div>
            </div>

            {/* Bottom Floating Selected-Object Quick Edit Bar */}
            {selectedObject && isStripSheet && activeStripGroup !== null && (
              <div className="shrink-0 px-4 py-2.5 border-t border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0a0a0a] flex flex-wrap items-center justify-between gap-2.5 z-20">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="px-2 py-0.5 rounded-md bg-blue-100 dark:bg-blue-950/60 text-blue-800 dark:text-sky-300 text-[10px] font-mono font-bold uppercase">
                    {selectedObject.type}
                  </span>
                  <input
                    type="text"
                    value={labelDraft}
                    onChange={(e) => setLabelDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && labelDraft.trim()) {
                        onUpdateSelectedLabel?.(activeStripGroup, selectedObject.id, labelDraft.trim());
                      }
                    }}
                    className="h-7 w-40 sm:w-52 px-2 rounded-lg text-xs bg-neutral-50 dark:bg-black border border-neutral-300 dark:border-neutral-800 text-neutral-900 dark:text-white"
                    aria-label="Edit selected object label"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (labelDraft.trim()) {
                        onUpdateSelectedLabel?.(activeStripGroup, selectedObject.id, labelDraft.trim());
                      }
                    }}
                    className="h-7 px-2.5 rounded-lg text-[11px] font-semibold bg-neutral-900 dark:bg-white text-white dark:text-black hover:opacity-90"
                  >
                    Save Label
                  </button>
                </div>

                <div className="flex items-center gap-2 flex-1 sm:flex-initial justify-end">
                  {onRequestCorrection && (
                    <div className="flex items-center gap-1">
                      <input
                        type="text"
                        value={correctionInput}
                        onChange={(e) => setCorrectionInput(e.target.value)}
                        placeholder="AI edit this element…"
                        className="h-7 w-36 sm:w-44 px-2 rounded-lg text-xs bg-neutral-50 dark:bg-black border border-neutral-300 dark:border-neutral-800 text-neutral-900 dark:text-white"
                      />
                      <button
                        type="button"
                        disabled={!correctionInput.trim()}
                        onClick={() => {
                          if (!correctionInput.trim()) return;
                          onRequestCorrection(activeStripGroup, selectedObject, correctionInput.trim());
                          setCorrectionInput("");
                        }}
                        className="h-7 px-2.5 rounded-lg text-[11px] font-semibold bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-40"
                      >
                        Fix
                      </button>
                    </div>
                  )}

                  {onDeleteSelectedObject && (
                    <button
                      type="button"
                      onClick={() => onDeleteSelectedObject(activeStripGroup, selectedObject.id)}
                      className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg text-[11px] font-semibold border border-rose-300 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-400 hover:bg-rose-100 dark:hover:bg-rose-950/70"
                    >
                      <Trash2 className="w-3 h-3" />
                      Delete
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => onSelectObject?.(null)}
                    className="p-1 text-neutral-400 hover:text-neutral-900 dark:hover:text-white"
                    aria-label="Deselect object"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Right Collapsible Live Activity & Layer Inspector */}
          {showInspector && (
            <aside className="hidden lg:flex w-72 shrink-0 flex-col border-l border-neutral-200 dark:border-neutral-800/90 bg-white dark:bg-[#080808] overflow-y-auto p-3.5 space-y-4">
              <div>
                <div className="flex items-center justify-between">
                  <h3 className="text-[11px] font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5" />
                    Live CAD Layers
                  </h3>
                  <span className="text-[10px] font-mono text-neutral-500">
                    {trace.operations.length} ops
                  </span>
                </div>
                <div className="mt-2 space-y-1.5">
                  {trace.layers.map((layer) => (
                    <div
                      key={layer.id}
                      className="flex items-center justify-between rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0e0e0e] px-2.5 py-1.5 text-[11px]"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="h-2.5 w-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: layer.color }}
                        />
                        <span className="font-medium text-neutral-800 dark:text-neutral-200 truncate">
                          {layer.name}
                        </span>
                      </div>
                      <span className="text-[10px] font-mono text-neutral-500 shrink-0">
                        {layer.operationIds.length}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="pt-3 border-t border-neutral-200 dark:border-neutral-800">
                <div className="flex items-center justify-between mb-2">
                  <h3 className="text-[11px] font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                    Recorded Live Gestures
                  </h3>
                  <span className="text-[10px] font-mono text-emerald-600 dark:text-emerald-400">
                    {gestureEvents.length} total
                  </span>
                </div>
                {activeSheetGestures.length === 0 ? (
                  <p className="text-[11px] leading-relaxed text-neutral-500 dark:text-neutral-400 rounded-lg border border-dashed border-neutral-200 dark:border-neutral-800 p-2.5">
                    Drag a node, place a symbol, pin a landmark, or trace a road on the board — every live action is recorded here automatically.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {activeSheetGestures.map((ev) => (
                      <div
                        key={ev.id}
                        className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#0e0e0e] px-2.5 py-1.5 text-[10.5px]"
                      >
                        <div className="flex items-center justify-between gap-1 font-mono text-neutral-800 dark:text-neutral-200">
                          <span className="font-bold">#{ev.sequence} {ev.kind}</span>
                          <span className="text-neutral-500">S{ev.sheetGroup}</span>
                        </div>
                        {(ev.label || ev.symbolKind || ev.objectId) && (
                          <div className="text-[10px] text-neutral-500 dark:text-neutral-400 truncate mt-0.5">
                            {ev.label || ev.symbolKind || ev.objectId}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="pt-3 border-t border-neutral-200 dark:border-neutral-800">
                <button
                  type="button"
                  onClick={() => setStudioMode("timelapse")}
                  className="w-full inline-flex items-center justify-center gap-1.5 h-8 rounded-lg text-xs font-semibold border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#111111] text-neutral-800 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors"
                >
                  <Film className="w-3.5 h-3.5" />
                  Replay Drawing Timelapse →
                </button>
              </div>
            </aside>
          )}
        </div>
      ) : (
        /* ====================================================================
           MODE 2: DETERMINISTIC TIMELAPSE & 3D EXPLODED LAYER STACK
           ==================================================================== */
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          {/* Playback Bar */}
          <div className="shrink-0 flex flex-wrap items-center gap-2 border-b border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0a0a0a] px-4 py-2.5 text-xs">
            <button
              type="button"
              onClick={() => {
                if (currentStep >= trace.operations.length) setCurrentStep(0);
                setPlaying((previous) => !previous);
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-blue-600 hover:bg-blue-500 px-3 py-1.5 font-semibold text-white"
            >
              {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              {playing ? "Pause" : "Play"}
            </button>
            <button
              type="button"
              onClick={() => {
                setPlaying(false);
                setCurrentStep((previous) => Math.max(0, previous - 1));
              }}
              className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111111] p-1.5 text-neutral-700 dark:text-neutral-300"
              aria-label="Step back"
            >
              <SkipBack className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                setPlaying(false);
                setCurrentStep((previous) => Math.min(trace.operations.length, previous + 1));
              }}
              className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111111] p-1.5 text-neutral-700 dark:text-neutral-300"
              aria-label="Step forward"
            >
              <SkipForward className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                setPlaying(false);
                setCurrentStep(0);
              }}
              className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111111] p-1.5 text-neutral-700 dark:text-neutral-300"
              aria-label="Restart timelapse"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
            <input
              type="range"
              min={0}
              max={trace.operations.length}
              value={currentStep}
              onChange={(event) => {
                setPlaying(false);
                setCurrentStep(Number(event.target.value));
              }}
              className="min-w-[140px] flex-1 accent-blue-600"
            />
            <span className="font-mono text-[11px] tabular-nums text-neutral-600 dark:text-neutral-400">
              {currentStep}/{trace.operations.length}
            </span>
            <select
              value={speed}
              onChange={(event) => setSpeed(Number(event.target.value))}
              className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-black text-neutral-900 dark:text-white px-2 py-1 text-[11px]"
            >
              <option value={0.5}>0.5x</option>
              <option value={1}>1x</option>
              <option value={2}>2x</option>
              <option value={4}>4x</option>
            </select>
            <div className="inline-flex rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-100 dark:bg-neutral-900 p-0.5">
              <button
                type="button"
                onClick={() => setViewMode("2d")}
                className={`rounded-md px-2.5 py-1 text-[11px] font-semibold ${
                  viewMode === "2d"
                    ? "bg-white dark:bg-neutral-800 text-neutral-950 dark:text-white"
                    : "text-neutral-600 dark:text-neutral-400"
                }`}
              >
                2D Timelapse
              </button>
              <button
                type="button"
                onClick={() => setViewMode("3d")}
                className={`rounded-md px-2.5 py-1 text-[11px] font-semibold ${
                  viewMode === "3d"
                    ? "bg-white dark:bg-neutral-800 text-neutral-950 dark:text-white"
                    : "text-neutral-600 dark:text-neutral-400"
                }`}
              >
                3D Layer Stack
              </button>
            </div>
          </div>

          <div className="grid flex-1 min-h-0 grid-cols-1 gap-4 overflow-auto p-4 lg:grid-cols-[minmax(0,1fr)_320px]">
            {/* Replay Viewport */}
            <div className="flex flex-col rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0a0a0a] p-4">
              {viewMode === "2d" ? (
                <svg
                  ref={svgRef}
                  viewBox={`0 0 ${trace.viewBox.width} ${trace.viewBox.height}`}
                  className="h-auto w-full rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white"
                >
                  {visibleOperations.map((op) => renderOperationSvg(op, op.id === activeOperation?.id))}
                </svg>
              ) : (
                <div className="relative min-h-[460px] overflow-hidden rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-950 p-6">
                  <div className="mb-3 text-[11px] text-neutral-300">
                    Exploded 3D layer view — every CAD layer separated vertically to inspect drawing order.
                  </div>
                  <div className="relative mx-auto h-[420px] max-w-3xl" style={{ perspective: "1200px" }}>
                    {trace.layers
                      .filter((layer) => visibleLayerIds[layer.id] !== false)
                      .map((layer, idx) => {
                        const layerOps = visibleOperations.filter((op) => op.layerId === layer.id);
                        return (
                          <div
                            key={layer.id}
                            className="absolute inset-x-4 top-20 rounded-xl border bg-white/95 shadow-lg transition-transform"
                            style={{
                              borderColor: layer.color,
                              transform: `rotateX(56deg) rotateZ(-14deg) translateZ(${idx * 26}px) translateY(${-idx * 24}px)`,
                              opacity: layerOps.length ? 0.96 : 0.28,
                            }}
                          >
                            <div
                              className="flex items-center justify-between px-2 py-1 text-[10px] font-bold text-white"
                              style={{ backgroundColor: layer.color }}
                            >
                              <span>
                                {layer.order}. {layer.name}
                              </span>
                              <span>{layerOps.length} ops</span>
                            </div>
                            <svg
                              viewBox={`0 0 ${trace.viewBox.width} ${trace.viewBox.height}`}
                              className="h-36 w-full"
                            >
                              {layerOps.map((op) => renderOperationSvg(op, op.id === activeOperation?.id))}
                            </svg>
                          </div>
                        );
                      })}
                  </div>
                </div>
              )}

              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-neutral-500 dark:text-neutral-400">
                <span>
                  {activeOperation
                    ? `Active op #${activeOperation.index + 1}: ${activeOperation.kind} (${activeOperation.layerId})`
                    : "At step 0 — press Play to animate drawing construction."}
                </span>
                <span className="font-mono">
                  {trace.sheetTitle} · {trace.origin} · {trace.approvalStatus}
                </span>
              </div>
            </div>

            {/* Right Controls */}
            <aside className="space-y-4">
              <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0a0a0a] p-3.5 space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-bold text-neutral-950 dark:text-white">
                  <Layers className="h-3.5 w-3.5" /> Drawing Layers
                </div>
                {trace.layers.map((layer) => (
                  <label
                    key={layer.id}
                    className="flex items-start gap-2 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#050505] p-2 text-[11px] cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={visibleLayerIds[layer.id] !== false}
                      onChange={() => toggleLayer(layer.id)}
                      className="mt-0.5"
                    />
                    <span
                      className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: layer.color }}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold text-neutral-900 dark:text-white">
                        {layer.name}
                      </span>
                      <span className="block text-[10px] text-neutral-500 dark:text-neutral-400">
                        {layer.operationIds.length} ops · {layer.description}
                      </span>
                    </span>
                  </label>
                ))}
              </div>

              <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0a0a0a] p-3.5 space-y-2.5 text-xs">
                <div className="flex items-center gap-1.5 font-bold text-neutral-950 dark:text-white">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" /> Training Trace Approval
                </div>
                <p className="text-[10.5px] leading-relaxed text-neutral-500 dark:text-neutral-400">
                  Approve this drawing sequence so the v2 training pipeline can learn real drawing order.
                </p>
                <input
                  value={reviewer}
                  onChange={(event) => setReviewer(event.target.value)}
                  placeholder="Engineer / reviewer"
                  className="w-full rounded-lg border border-neutral-300 dark:border-neutral-800 bg-white dark:bg-black text-neutral-900 dark:text-white px-2.5 py-1.5 text-xs"
                />
                <textarea
                  rows={2}
                  value={approvalNote}
                  onChange={(event) => setApprovalNote(event.target.value)}
                  placeholder="Approval note for this drawing sequence"
                  className="w-full rounded-lg border border-neutral-300 dark:border-neutral-800 bg-white dark:bg-black text-neutral-900 dark:text-white px-2.5 py-1.5 text-xs"
                />
                <button
                  type="button"
                  disabled={!onSaveTrace}
                  onClick={approveAndSaveTrace}
                  className="w-full rounded-lg bg-blue-600 hover:bg-blue-500 px-3 py-2 text-xs font-semibold text-white disabled:opacity-40"
                >
                  Approve &amp; Save Drawing Trace
                </button>
                {statusMessage && (
                  <p className="text-[10.5px] text-emerald-600 dark:text-emerald-400">
                    {statusMessage}
                  </p>
                )}
              </div>
            </aside>
          </div>
        </div>
      )}
    </div>
  );
};
