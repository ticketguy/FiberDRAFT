import React, { useEffect, useMemo, useState } from "react";
import type {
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

export const DrawingProcessStudio: React.FC<Props> = ({ pkg, sheetGroup, sheetNumber, onSaveTrace }) => {
  const generatedTrace = useMemo(() => buildDrawingProcessTrace(pkg, sheetGroup, { sheetNumber }), [pkg, sheetGroup, sheetNumber]);
  const savedTrace = pkg.drawingProcessTraces?.find((item) =>
    item.sheetGroup === sheetGroup && item.sourcePackageUpdatedAt === pkg.updatedAt
  );
  const trace = savedTrace ?? generatedTrace;
  const [progress, setProgress] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [visibleLayerIds, setVisibleLayerIds] = useState<string[]>(trace.layers.map((layer) => layer.id));
  const [showExploded, setShowExploded] = useState(false);
  const [reviewer, setReviewer] = useState("");
  const [approvalNote, setApprovalNote] = useState("");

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

  const downloadTrace = () => {
    const blob = new Blob([JSON.stringify(trace, null, 2)], { type: "application/json" });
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

  return (
    <div className="h-full min-h-0 flex flex-col bg-slate-50 dark:bg-[#070b14] text-slate-900 dark:text-slate-100">
      <div className="shrink-0 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d1322] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-sm font-bold">Drawing Process Studio</div>
          <div className="text-[11px] text-slate-500">{trace.sheetTitle} · {trace.operations.length} replayable operations</div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className={`rounded-full px-2 py-1 text-[10px] font-semibold ${approved ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-900"}`}>
            {approved ? "Engineer approved" : "Candidate trace"}
          </span>
          <button type="button" onClick={downloadTrace} className="rounded-md border border-slate-300 dark:border-slate-700 px-3 py-2 text-[11px] font-semibold">Export operation JSON</button>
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
              {currentOperation ? `Next: ${currentOperation.kind.replaceAll("-", " ")} · ${currentOperation.text || currentOperation.targetObjectId || currentOperation.layerId}` : "Drawing sequence complete."}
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
