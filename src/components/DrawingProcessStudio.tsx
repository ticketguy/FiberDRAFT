import React, { useEffect, useMemo, useState } from "react";
import type {
  DrawingLayer,
  DrawingOperation,
  DrawingProcessTrace,
  EngineeringPackage,
} from "../types/engineering";
import { buildDrawingProcessTrace } from "../lib/drawingProcessEngine";

interface Props {
  pkg: EngineeringPackage;
  sheetGroup: number;
  sheetNumber?: number;
  onSaveTrace: (trace: DrawingProcessTrace) => void;
}

const speedOptions = [
  { value: 0.5, label: "0.5×" },
  { value: 1, label: "1×" },
  { value: 2, label: "2×" },
  { value: 4, label: "4×" },
];

function pointsToString(points?: Array<{ x: number; y: number }>): string {
  return (points ?? []).map((point) => point.x + "," + point.y).join(" ");
}

function OperationGraphic({ operation }: { operation: DrawingOperation }) {
  const text = operation.text ?? "";
  const common = {
    stroke: operation.stroke ?? "none",
    strokeWidth: operation.strokeWidth ?? 1,
    fill: operation.fill ?? "none",
    strokeLinejoin: "round" as const,
    strokeLinecap: "round" as const,
  };

  if (operation.kind === "draw-sheet-frame") {
    return (
      <rect
        x={operation.x ?? 0}
        y={operation.y ?? 0}
        width={operation.width ?? 0}
        height={operation.height ?? 0}
        {...common}
      />
    );
  }
  if (operation.kind === "draw-road" || operation.kind === "draw-route" || operation.kind === "draw-leader") {
    return (
      <polyline
        points={pointsToString(operation.points)}
        fill="none"
        stroke={operation.stroke ?? "#64748b"}
        strokeWidth={operation.strokeWidth ?? 2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    );
  }
  if (operation.kind === "draw-symbol") {
    const x = operation.x ?? 0;
    const y = operation.y ?? 0;
    const radius = operation.radius ?? 7;
    if (operation.targetObjectType === "handhole") {
      return <rect x={x - radius} y={y - radius} width={radius * 2} height={radius * 2} rx={2} {...common} />;
    }
    if (operation.targetObjectType === "joint-box") {
      return <circle cx={x} cy={y} r={radius + 1} {...common} />;
    }
    if (operation.targetObjectType === "crossing") {
      return <path d={`M ${x} ${y - radius - 2} L ${x + radius + 2} ${y} L ${x} ${y + radius + 2} L ${x - radius - 2} ${y} Z`} {...common} />;
    }
    if (operation.targetObjectType === "site") {
      return <rect x={x - radius} y={y - radius} width={radius * 2} height={radius * 2} rx={3} {...common} />;
    }
    return <circle cx={x} cy={y} r={radius} {...common} />;
  }
  if (operation.kind === "draw-label" || operation.kind === "draw-annotation") {
    const x = operation.x ?? 0;
    const y = operation.y ?? 0;
    const angle = operation.rotation ?? 0;
    return (
      <text
        x={x}
        y={y}
        fill={operation.fill ?? "#0f172a"}
        fontSize={operation.fontSize ?? 11}
        fontWeight={operation.kind === "draw-annotation" ? 600 : 500}
        fontFamily="Arial, sans-serif"
        transform={angle ? `rotate(${angle} ${x} ${y})` : undefined}
      >
        {text}
      </text>
    );
  }
  return null;
}

function LayerPreview({
  trace,
  layerId,
  compact = false,
}: {
  trace: DrawingProcessTrace;
  layerId?: string;
  compact?: boolean;
}) {
  const layerIds = layerId ? new Set([layerId]) : new Set(trace.layers.map((layer) => layer.id));
  const operations = trace.operations.filter((operation) => layerIds.has(operation.layerId));
  return (
    <svg viewBox={`0 0 ${trace.viewBox.width} ${trace.viewBox.height}`} className="w-full h-full bg-white" xmlns="http://www.w3.org/2000/svg">
      {operations.map((operation) => (
        <g key={operation.id}>
          <OperationGraphic operation={operation} />
        </g>
      ))}
      {compact && <rect x="22" y="22" width="1356" height="946" fill="none" stroke="#0f172a" strokeWidth="2" />}
    </svg>
  );
}

function paintCanvasOperation(ctx: CanvasRenderingContext2D, operation: DrawingOperation): void {
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = operation.stroke ?? "#475569";
  if (operation.fill && operation.fill !== "none") ctx.fillStyle = operation.fill;
  ctx.lineWidth = operation.strokeWidth ?? 1;

  if (operation.kind === "draw-sheet-frame") {
    ctx.fillStyle = operation.fill ?? "transparent";
    ctx.strokeStyle = operation.stroke ?? "#0f172a";
    ctx.lineWidth = operation.strokeWidth ?? 1;
    ctx.fillRect(operation.x ?? 0, operation.y ?? 0, operation.width ?? 0, operation.height ?? 0);
    ctx.strokeRect(operation.x ?? 0, operation.y ?? 0, operation.width ?? 0, operation.height ?? 0);
  } else if (operation.kind === "draw-road" || operation.kind === "draw-route" || operation.kind === "draw-leader") {
    const points = operation.points ?? [];
    if (points.length > 1) {
      ctx.beginPath();
      ctx.moveTo(points[0].x, points[0].y);
      for (const point of points.slice(1)) ctx.lineTo(point.x, point.y);
      ctx.stroke();
    }
  } else if (operation.kind === "draw-symbol") {
    const x = operation.x ?? 0;
    const y = operation.y ?? 0;
    const radius = operation.radius ?? 7;
    ctx.beginPath();
    if (operation.targetObjectType === "handhole" || operation.targetObjectType === "site") {
      ctx.rect(x - radius, y - radius, radius * 2, radius * 2);
    } else if (operation.targetObjectType === "crossing") {
      ctx.moveTo(x, y - radius - 2);
      ctx.lineTo(x + radius + 2, y);
      ctx.lineTo(x, y + radius + 2);
      ctx.lineTo(x - radius - 2, y);
      ctx.closePath();
    } else {
      ctx.arc(x, y, radius, 0, Math.PI * 2);
    }
    if (operation.fill && operation.fill !== "none") ctx.fill();
    ctx.stroke();
  } else if (operation.kind === "draw-label" || operation.kind === "draw-annotation") {
    ctx.translate(operation.x ?? 0, operation.y ?? 0);
    if (operation.rotation) ctx.rotate((operation.rotation * Math.PI) / 180);
    ctx.fillStyle = operation.fill ?? "#0f172a";
    ctx.font = `${operation.fontSize ?? 11}px Arial, sans-serif`;
    ctx.fillText(operation.text ?? "", 0, 0);
  }
  ctx.restore();
}

function drawVideoLayerPanel(
  ctx: CanvasRenderingContext2D,
  layers: DrawingLayer[],
  activeLayerId: string | undefined,
  progress: number,
  total: number,
  finalFrame = false,
): void {
  ctx.fillStyle = "#0f172a";
  ctx.fillRect(1350, 0, 570, 1080);
  ctx.fillStyle = "#e2e8f0";
  ctx.font = "bold 30px Arial, sans-serif";
  ctx.fillText(finalFrame ? "FINAL LAYER STACK" : "DRAWING LAYERS", 1390, 82);
  ctx.fillStyle = "#94a3b8";
  ctx.font = "18px Arial, sans-serif";
  ctx.fillText(finalFrame ? "Separated in 3D space" : "Layer order · English labels", 1390, 118);
  layers.forEach((layer, index) => {
    const y = 190 + index * 105;
    const active = !finalFrame && layer.id === activeLayerId;
    ctx.fillStyle = active ? "#1d4ed8" : "#1e293b";
    ctx.fillRect(1380, y - 34, 500, 78);
    ctx.fillStyle = layer.color;
    ctx.fillRect(1400, y - 10, 22, 22);
    ctx.fillStyle = "#f8fafc";
    ctx.font = "bold 18px Arial, sans-serif";
    ctx.fillText(layer.name, 1440, y);
    ctx.fillStyle = "#cbd5e1";
    ctx.font = "14px Arial, sans-serif";
    ctx.fillText(layer.description.slice(0, 52), 1440, y + 24);
  });
  if (!finalFrame) {
    ctx.fillStyle = "#f8fafc";
    ctx.font = "bold 19px Arial, sans-serif";
    ctx.fillText("TIMELAPSE", 1390, 1000);
    ctx.font = "18px Arial, sans-serif";
    ctx.fillStyle = "#cbd5e1";
    ctx.fillText(`Operation ${progress} / ${total}`, 1390, 1035);
  }
}

function drawVideoFrame(
  canvas: HTMLCanvasElement,
  trace: DrawingProcessTrace,
  operationCount: number,
): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D is unavailable for video export.");
  ctx.fillStyle = "#f1f5f9";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.save();
  ctx.setTransform(0.92, 0, 0, 0.92, 16, 58);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, trace.viewBox.width, trace.viewBox.height);
  trace.operations.slice(0, operationCount).forEach((operation) => paintCanvasOperation(ctx, operation));
  ctx.restore();
  const active = trace.operations[Math.min(operationCount, Math.max(0, trace.operations.length - 1))];
  drawVideoLayerPanel(
    ctx,
    trace.layers,
    active?.layerId,
    operationCount,
    trace.operations.length,
  );
}

function drawExplodedVideoFrame(canvas: HTMLCanvasElement, trace: DrawingProcessTrace): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D is unavailable for video export.");
  ctx.fillStyle = "#e2e8f0";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#0f172a";
  ctx.font = "bold 38px Arial, sans-serif";
  ctx.fillText("How the drawing layers combine", 64, 70);

  trace.layers.forEach((layer, index) => {
    const layerCanvas = document.createElement("canvas");
    layerCanvas.width = 720;
    layerCanvas.height = 510;
    const layerCtx = layerCanvas.getContext("2d");
    if (!layerCtx) return;
    layerCtx.fillStyle = "#ffffff";
    layerCtx.fillRect(0, 0, layerCanvas.width, layerCanvas.height);
    layerCtx.save();
    layerCtx.scale(0.5, 0.5);
    trace.operations.filter((operation) => operation.layerId === layer.id)
      .forEach((operation) => paintCanvasOperation(layerCtx, operation));
    layerCtx.restore();

    const x = 110 + index * 42;
    const y = 135 + index * 55;
    ctx.save();
    ctx.shadowColor = "rgba(15, 23, 42, 0.28)";
    ctx.shadowBlur = 20;
    ctx.shadowOffsetX = 8;
    ctx.shadowOffsetY = 12;
    ctx.transform(1, 0.08, -0.18, 0.82, x, y);
    ctx.drawImage(layerCanvas, 0, 0, 650, 460);
    ctx.restore();
    ctx.fillStyle = "#0f172a";
    ctx.font = "bold 17px Arial, sans-serif";
    ctx.fillText(layer.name, 1040, 185 + index * 100);
  });

  drawVideoLayerPanel(ctx, trace.layers, undefined, trace.operations.length, trace.operations.length, true);
}

export const DrawingProcessStudio: React.FC<Props> = ({ pkg, sheetGroup, sheetNumber, onSaveTrace }) => {
  const availableSheetGroups = useMemo(
    () => [...new Set(pkg.nodes.map((node) => node.sheetGroup))].sort((left, right) => left - right),
    [pkg.nodes],
  );
  const [selectedSheetGroup, setSelectedSheetGroup] = useState(sheetGroup);
  useEffect(() => {
    if (!availableSheetGroups.includes(selectedSheetGroup)) setSelectedSheetGroup(sheetGroup);
  }, [sheetGroup, availableSheetGroups, selectedSheetGroup]);
  const activeSheetGroup = availableSheetGroups.includes(selectedSheetGroup) ? selectedSheetGroup : sheetGroup;
  const processSheetNumber = 4 + activeSheetGroup;
  const generatedTrace = useMemo(
    () => buildDrawingProcessTrace(pkg, activeSheetGroup, { sheetNumber: processSheetNumber }),
    [pkg, activeSheetGroup, processSheetNumber],
  );
  const savedTrace = pkg.drawingProcessTraces?.find((item) =>
    item.sheetGroup === activeSheetGroup && item.sourcePackageUpdatedAt === pkg.updatedAt
  );
  const trace = savedTrace ?? generatedTrace;
  const [progress, setProgress] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [visibleLayerIds, setVisibleLayerIds] = useState<string[]>(trace.layers.map((layer) => layer.id));
  const [showExploded, setShowExploded] = useState(false);
  const [reviewer, setReviewer] = useState("");
  const [approvalNote, setApprovalNote] = useState("");
  const [exportingVideo, setExportingVideo] = useState(false);
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  useEffect(() => {
    setProgress(0);
    setPlaying(false);
    setVisibleLayerIds(trace.layers.map((layer) => layer.id));
  }, [trace.id]);

  useEffect(() => {
    if (!playing) return;
    if (progress >= trace.operations.length) {
      setPlaying(false);
      return;
    }
    const operation = trace.operations[progress];
    const timeout = window.setTimeout(() => {
      setProgress((current) => Math.min(trace.operations.length, current + 1));
    }, Math.max(60, (operation?.durationMs ?? 220) / speed));
    return () => window.clearTimeout(timeout);
  }, [playing, progress, speed, trace]);

  const engineerGestureEvents = useMemo(
    () => (pkg.drawingGestureEvents ?? [])
      .filter((event) => event.sheetGroup === activeSheetGroup)
      .slice()
      .sort((left, right) => left.sequence - right.sequence),
    [pkg.drawingGestureEvents, activeSheetGroup],
  );
  const completedOperations = trace.operations.slice(0, progress);
  const currentOperation = trace.operations[Math.min(progress, Math.max(0, trace.operations.length - 1))];
  const visibleOperations = completedOperations.filter((operation) => visibleLayerIds.includes(operation.layerId));
  const percent = trace.operations.length ? Math.round((progress / trace.operations.length) * 100) : 0;
  const saved = Boolean(savedTrace);
  const approved = trace.approvalStatus === "engineer_approved";

  const toggleLayer = (layerId: string) => {
    setVisibleLayerIds((current) => current.includes(layerId)
      ? current.filter((id) => id !== layerId)
      : [...current, layerId]);
  };

  const saveCandidate = () => {
    onSaveTrace({
      ...trace,
      sourcePackageUpdatedAt: pkg.updatedAt,
      origin: "compiler_reconstruction",
      approvalStatus: "candidate",
      approvedBy: undefined,
      approvedAt: undefined,
      approvalNote: undefined,
    });
  };

  const approveTrace = () => {
    if (!reviewer.trim() || !approvalNote.trim()) return;
    onSaveTrace({
      ...trace,
      sourcePackageUpdatedAt: pkg.updatedAt,
      origin: "compiler_reconstruction",
      approvalStatus: "engineer_approved",
      approvedBy: reviewer.trim(),
      approvedAt: new Date().toISOString(),
      approvalNote: approvalNote.trim(),
    });
  };

  const exportTimelapseVideo = async () => {
    if (typeof MediaRecorder === "undefined" || !HTMLCanvasElement.prototype.captureStream) {
      setExportNotice("This browser does not support WebM recording. Use the in-app replay or export the operation JSON.");
      return;
    }
    setExportingVideo(true);
    setExportNotice(null);
    const canvas = document.createElement("canvas");
    canvas.width = 1920;
    canvas.height = 1080;
    const stream = canvas.captureStream(12);
    const mimeType = [
      "video/webm;codecs=vp9",
      "video/webm;codecs=vp8",
      "video/webm",
    ].find((candidate) => MediaRecorder.isTypeSupported(candidate));
    const recorder = mimeType
      ? new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 3_000_000 })
      : new MediaRecorder(stream);
    const chunks: BlobPart[] = [];
    const recording = new Promise<Blob>((resolve, reject) => {
      recorder.ondataavailable = (event) => { if (event.data.size > 0) chunks.push(event.data); };
      recorder.onerror = () => reject(new Error("Browser video recording failed."));
      recorder.onstop = () => resolve(new Blob(chunks, { type: recorder.mimeType || "video/webm" }));
    });
    try {
      recorder.start();
      for (let index = 0; index <= trace.operations.length; index++) {
        drawVideoFrame(canvas, trace, index);
        await new Promise((resolve) => window.setTimeout(resolve, 95));
      }
      drawExplodedVideoFrame(canvas, trace);
      await new Promise((resolve) => window.setTimeout(resolve, 1800));
      recorder.stop();
      const video = await recording;
      const url = URL.createObjectURL(video);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `fibredraft-sheet-${trace.sheetNumber}-drawing-timelapse.webm`;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 2000);
      setExportNotice("Timelapse video exported with the layer list and final exploded stack.");
    } catch (error) {
      if (recorder.state !== "inactive") recorder.stop();
      setExportNotice(error instanceof Error ? error.message : String(error));
    } finally {
      stream.getTracks().forEach((track) => track.stop());
      setExportingVideo(false);
    }
  };

  const downloadTrace = () => {
    const blob = new Blob([JSON.stringify({
      trace,
      engineerRecordedActions: engineerGestureEvents,
      note: "The trace is a compiler reconstruction. The engineerRecordedActions array contains actual CAD edits captured by FiberDraft.",
    }, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `fibredraft-drawing-process-sheet-${trace.sheetNumber}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const reset = () => {
    setProgress(0);
    setPlaying(false);
  };

  const groupSelect = (
    <select
      aria-label="Strip map group"
      value={activeSheetGroup}
      onChange={(event) => {
        setPlaying(false);
        setProgress(0);
        setSelectedSheetGroup(Number(event.target.value));
      }}
      className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2 text-[11px] font-semibold"
    >
      {availableSheetGroups.map((group) => (
        <option key={group} value={group}>Strip {group}</option>
      ))}
    </select>
  );

  return (
    <div className="h-full min-h-0 flex flex-col bg-slate-50 dark:bg-[#070b14] text-slate-900 dark:text-slate-100">
      <div className="shrink-0 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d1322] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-sm font-bold">Drawing Process Studio</div>
          <div className="text-[11px] text-slate-500">{trace.sheetTitle} · {trace.operations.length} replayable operations · {engineerGestureEvents.length} recorded engineer actions</div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {availableSheetGroups.length > 1 && groupSelect}
          <span className={`rounded-full px-2 py-1 text-[10px] font-semibold ${approved ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-900"}`}>
            {approved ? "Engineer approved" : "Candidate trace"}
          </span>
          <button type="button" onClick={downloadTrace} className="rounded-md border border-slate-300 dark:border-slate-700 px-3 py-2 text-[11px] font-semibold">Export operation JSON</button>
          <button type="button" disabled={exportingVideo} onClick={() => void exportTimelapseVideo()} className="rounded-md bg-violet-700 px-3 py-2 text-[11px] font-semibold text-white disabled:opacity-50">
            {exportingVideo ? "Rendering video…" : "Export timelapse video"}
          </button>
          <button type="button" onClick={() => setShowExploded((value) => !value)} className="rounded-md bg-slate-900 dark:bg-blue-600 px-3 py-2 text-[11px] font-semibold text-white">
            {showExploded ? "Hide 3D layer stack" : "Explode layers in 3D"}
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_310px]">
        <div className="min-h-0 overflow-auto p-3 sm:p-5 space-y-3">
          <div className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white shadow-xl overflow-hidden">
            <div className="aspect-[1400/990]">
              <svg viewBox={`0 0 ${trace.viewBox.width} ${trace.viewBox.height}`} className="w-full h-full bg-white" xmlns="http://www.w3.org/2000/svg">
                {trace.layers.map((layer) => visibleLayerIds.includes(layer.id) && (
                  <g key={layer.id}>
                    {visibleOperations.filter((operation) => operation.layerId === layer.id).map((operation) => (
                      <g key={operation.id}>
                        <OperationGraphic operation={operation} />
                      </g>
                    ))}
                  </g>
                ))}
              </svg>
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d1322] p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-bold">Recorded engineer drawing actions</div>
              <span className="text-[10px] text-slate-500">{engineerGestureEvents.length} events</span>
            </div>
            <p className="text-[10px] text-slate-500">These events are captured from actual CAD edits in this project. They are separate from the compiler-reconstructed animation above.</p>
            {engineerGestureEvents.length === 0 ? (
              <div className="rounded border border-dashed border-slate-300 dark:border-slate-700 px-3 py-4 text-center text-[10px] text-slate-500">
                No engineer edits have been recorded on this strip yet. Move/place a symbol, edit a label or trace a road in Drawing Sheets to build a real action history.
              </div>
            ) : (
              <div className="max-h-48 overflow-auto space-y-1">
                {engineerGestureEvents.map((event) => (
                  <div key={event.id} className="flex items-start gap-2 rounded bg-slate-50 dark:bg-slate-900 px-2 py-1.5">
                    <span className="font-mono text-[9px] text-slate-400">{String(event.sequence + 1).padStart(3, "0")}</span>
                    <span className="min-w-0 flex-1 text-[10px] text-slate-700 dark:text-slate-300">
                      <strong>{event.kind.replaceAll("-", " ")}</strong>
                      {event.objectType ? " · " + event.objectType : ""}
                      {event.symbolKind ? " · " + event.symbolKind : ""}
                      {event.label ? " · " + event.label : ""}
                    </span>
                    <span className="text-[9px] text-slate-400 shrink-0">{new Date(event.createdAt).toLocaleTimeString()}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d1322] p-3 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold">Drawing timelapse</div>
              <div className="flex items-center gap-1.5">
                <button type="button" onClick={reset} className="rounded border border-slate-300 dark:border-slate-700 px-2.5 py-1.5 text-[10px]">Reset</button>
                <button type="button" disabled={progress === trace.operations.length && !playing} onClick={() => {
                  if (progress >= trace.operations.length) setProgress(0);
                  setPlaying((value) => !value);
                }} className="rounded bg-blue-600 px-3 py-1.5 text-[10px] font-semibold text-white disabled:opacity-40">
                  {playing ? "Pause" : progress >= trace.operations.length ? "Replay" : "Play"}
                </button>
                <button type="button" onClick={() => { setPlaying(false); setProgress((value) => Math.min(trace.operations.length, value + 1)); }} disabled={progress >= trace.operations.length} className="rounded border border-slate-300 dark:border-slate-700 px-2.5 py-1.5 text-[10px] disabled:opacity-40">Step</button>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="text-[10px] text-slate-500 tabular-nums">Operation {progress} / {trace.operations.length} · {percent}%</div>
              <label className="flex items-center gap-2 text-[10px] text-slate-500">Playback speed
                <select value={speed} onChange={(event) => setSpeed(Number(event.target.value))} className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-[10px]">
                  {speedOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                </select>
              </label>
            </div>
            <input aria-label="Drawing replay progress" type="range" min={0} max={trace.operations.length} value={progress} onChange={(event) => { setPlaying(false); setProgress(Number(event.target.value)); }} className="w-full accent-blue-600" />
            <div className="text-[11px] text-slate-700 dark:text-slate-300 min-h-4">
              {progress >= trace.operations.length
                ? "Drawing sequence complete."
                : currentOperation
                  ? `Next: ${currentOperation.kind.replaceAll("-", " ")} · ${currentOperation.text || currentOperation.targetObjectId || currentOperation.layerId}`
                  : "Ready to start."}
            </div>
          </div>

          {showExploded && (
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d1322] p-4 space-y-3">
              <div>
                <div className="text-xs font-bold">Exploded 3D layer stack</div>
                <p className="text-[10px] text-slate-500">Each plane is an editable vector layer. Separation visualises the actual stacking order; it is not a flattened image or a decorative simulation.</p>
              </div>
              <div className="overflow-hidden rounded-lg bg-slate-100 dark:bg-slate-950 p-5">
                <div className="mx-auto relative h-[420px] max-w-[700px]" style={{ perspective: "1100px" }}>
                  <div className="absolute inset-0" style={{ transformStyle: "preserve-3d", transform: "rotateX(52deg) rotateZ(-8deg) scale(.78)" }}>
                    {trace.layers.map((layer) => (
                      <div key={layer.id} className="absolute inset-0 rounded border border-slate-400 bg-white shadow-xl overflow-hidden"
                        style={{
                          transform: `translateZ(${(layer.order - 1) * 34}px) translateY(${(layer.order - 1) * -9}px)`,
                          opacity: visibleLayerIds.includes(layer.id) ? 0.94 : 0.14,
                        }}>
                        <LayerPreview trace={trace} layerId={layer.id} />
                        <div className="absolute left-2 top-2 rounded bg-slate-900/85 px-2 py-1 text-[10px] font-semibold text-white">{layer.name}</div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {trace.layers.map((layer) => (
                  <div key={layer.id} className="flex items-start gap-2 rounded border border-slate-200 dark:border-slate-800 p-2">
                    <span className="mt-1 h-2.5 w-2.5 rounded-sm shrink-0" style={{ background: layer.color }} />
                    <div><div className="text-[10px] font-semibold">{layer.name}</div><div className="text-[9px] text-slate-500">{layer.description}</div></div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {exportNotice && (
            <div className="rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-[10px] text-slate-700 dark:text-slate-300">
              {exportNotice}
            </div>
          )}

          <div className="rounded-lg border border-amber-300/70 bg-amber-50/70 p-3 text-[10px] leading-relaxed text-amber-950">
            This trace is reconstructed from FiberDraft's current vector scene graph. It demonstrates the deterministic layer/operation order, but it is not a recording of a human engineer's original mouse strokes. Engineer-recorded gesture traces will be a separate training signal.
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d1322] p-3 space-y-3">
            <div className="text-xs font-bold">Approve this drawing-process example for training</div>
            <p className="text-[10px] text-slate-500">Review the sequence and layer names. Approval confirms that this reconstructed operation plan is an acceptable example; it does not claim the operations were manually recorded.</p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              <input value={reviewer} onChange={(event) => setReviewer(event.target.value)} placeholder="Reviewing engineer" className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2 text-xs" />
              <input value={approvalNote} onChange={(event) => setApprovalNote(event.target.value)} placeholder="Approval note / drawing convention checked" className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2 text-xs" />
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={saveCandidate} className="rounded-md border border-slate-300 dark:border-slate-700 px-3 py-2 text-[11px] font-semibold">{saved ? "Refresh candidate trace" : "Save candidate trace"}</button>
              <button type="button" disabled={!saved || !reviewer.trim() || !approvalNote.trim()} onClick={approveTrace} className="rounded-md bg-emerald-700 px-3 py-2 text-[11px] font-semibold text-white disabled:opacity-40">Approve for drawing-process training</button>
            </div>
            {approved && <p className="text-[10px] text-emerald-700">Approved by {trace.approvedBy} on {trace.approvedAt ? new Date(trace.approvedAt).toLocaleString() : "unknown date"}.</p>}
          </div>
        </div>

        <aside className="min-h-0 overflow-auto border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d1322] p-3">
          <div className="text-xs font-bold mb-2">Layer stack</div>
          <p className="text-[10px] text-slate-500 mb-3">Toggle layers to inspect how each part contributes to the final sheet.</p>
          <div className="space-y-2">
            {trace.layers.map((layer) => {
              const active = visibleLayerIds.includes(layer.id);
              const count = layer.operationIds.length;
              const done = trace.operations.filter((operation) => operation.layerId === layer.id && operation.index < progress).length;
              return (
                <label key={layer.id} className="flex items-start gap-2 rounded-md border border-slate-200 dark:border-slate-800 p-2.5 cursor-pointer">
                  <input type="checkbox" checked={active} onChange={() => toggleLayer(layer.id)} className="mt-0.5 accent-blue-600" />
                  <span className="mt-1 h-2.5 w-2.5 rounded-sm shrink-0" style={{ background: layer.color }} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[10px] font-semibold">{layer.name}</span>
                    <span className="block text-[9px] text-slate-500 mt-0.5">{layer.description}</span>
                    <span className="block text-[9px] text-slate-500 mt-1 tabular-nums">{done}/{count} operations drawn</span>
                  </span>
                </label>
              );
            })}
          </div>
          <div className="mt-4 border-t border-slate-200 dark:border-slate-800 pt-3 space-y-2">
            <div className="text-[10px] font-semibold">Operation sequence</div>
            {trace.operations.map((operation) => (
              <div key={operation.id} className={`rounded px-2 py-1.5 text-[9px] ${operation.index < progress ? "bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200" : "text-slate-400"}`}>
                <span className="font-mono tabular-nums mr-1">{String(operation.index + 1).padStart(3, "0")}</span>
                {operation.kind.replaceAll("-", " ")}
                {operation.text ? <span className="block truncate pl-7 text-slate-500">{operation.text}</span> : null}
              </div>
            ))}
          </div>
        </aside>
      </div>
    </div>
  );
};
