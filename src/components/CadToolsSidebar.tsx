import React, { useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Compass,
  Crosshair,
  Edit3,
  Sparkles,
  MapPin,
  MousePointer2,
  PenTool,
  Plus,
  RotateCcw,
  ShieldCheck,
  Shapes,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import {
  AssetSymbolKind,
  EngineeringPackage,
  RouteLandmark,
  SceneObject,
  ValidationReport,
} from '../types/engineering';
import { CadToolMode } from './sheets/StripMapSheetSvg';
import { Pt2D } from '../lib/utmGeometry';

interface CadToolsSidebarProps {
  pkg: EngineeringPackage;
  isStripSheet: boolean;
  activeStripGroup: number | null;
  editMode: boolean;
  activeTool: CadToolMode;
  activeSymbolKind: AssetSymbolKind;
  selectedObject: SceneObject | null;
  draftRoadPoints: Pt2D[];
  validation: ValidationReport;
  onToggleEditMode: () => void;
  onChangeTool: (tool: CadToolMode) => void;
  onChangeSymbolKind: (kind: AssetSymbolKind) => void;
  onUpdateSelectedLabel: (stripGroup: number, objId: string, label: string) => void;
  onDeleteSelectedObject: (stripGroup: number, objId: string) => void;
  onFinishDraftRoad: (stripGroup: number, roadName: string) => void;
  onCancelDraftRoad: () => void;
  onResetSheetEdits: (stripGroup: number) => void;
  onConfirmSuggestedLandmark: (landmarkId: string) => void;
  onDismissSuggestedLandmark: (landmarkId: string) => void;
  onRequestCorrection: (stripGroup: number, object: SceneObject, instruction: string) => void;
  onJumpToSheet: (sheetNo: number) => void;
  onOpenGlobeScanner: () => void;
  onClose?: () => void;
}

const ASSET_SYMBOLS: Array<{ kind: AssetSymbolKind; label: string; badge: string }> = [
  { kind: 'handhole', label: 'Handhole', badge: 'HH' },
  { kind: 'joint-box', label: 'Joint Box', badge: 'JB' },
  { kind: 'tower', label: 'Tower / ODF', badge: 'BTS' },
  { kind: 'market', label: 'Market', badge: 'MKT' },
  { kind: 'church', label: 'Church', badge: 'CH' },
  { kind: 'station', label: 'Filling Stn', badge: 'OIL' },
  { kind: 'school', label: 'School', badge: 'SCH' },
  { kind: 'culvert', label: 'Culvert', badge: 'CLV' },
  { kind: 'thrustbore', label: 'Thrust-Bore', badge: 'TB' },
];

export const CadToolsSidebar: React.FC<CadToolsSidebarProps> = ({
  pkg,
  isStripSheet,
  activeStripGroup,
  editMode,
  activeTool,
  activeSymbolKind,
  selectedObject,
  draftRoadPoints,
  validation,
  onToggleEditMode,
  onChangeTool,
  onChangeSymbolKind,
  onUpdateSelectedLabel,
  onDeleteSelectedObject,
  onFinishDraftRoad,
  onCancelDraftRoad,
  onResetSheetEdits,
  onConfirmSuggestedLandmark,
  onDismissSuggestedLandmark,
  onRequestCorrection,
  onJumpToSheet,
  onOpenGlobeScanner,
  onClose,
}) => {
  const [roadNameInput, setRoadNameInput] = useState('Access Road');
  const [section, setSection] = useState<'tools' | 'suggestions' | 'validation'>('tools');
  const [correctionInstruction, setCorrectionInstruction] = useState('');

  const pendingSuggestions: RouteLandmark[] = pkg.landmarks.filter(
    (l) => l.source === 'suggested' && !l.confirmed
  );

  const activeEditCount = activeStripGroup
    ? Object.keys(pkg.sceneEdits?.[activeStripGroup]?.overrides || {}).length +
      (pkg.sceneEdits?.[activeStripGroup]?.addedObjects?.length || 0) +
      (pkg.sceneEdits?.[activeStripGroup]?.addedRoads?.length || 0) +
      (pkg.sceneEdits?.[activeStripGroup]?.deletedIds?.length || 0)
    : 0;

  return (
    <aside className="workspace-drawer-panel w-[320px] max-w-[90vw] shrink-0 bg-[#f8fafc] dark:bg-[#0a101c] border-r border-slate-200/90 dark:border-slate-800/90 flex flex-col h-full overflow-hidden shadow-2xl shadow-slate-950/10 dark:shadow-black/40">
      {/* Header & Edit Mode Switch */}
      <div className="workspace-panel-header px-4 py-3.5 border-b border-slate-200/80 dark:border-slate-800/90 shrink-0 bg-white/90 dark:bg-[#0d1422]">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-500 dark:text-slate-400">
              Workspace
            </div>
            <div className="text-sm font-extrabold tracking-tight text-slate-900 dark:text-white truncate">
              CAD Properties
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={!isStripSheet}
              onClick={onToggleEditMode}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold rounded border transition-colors disabled:opacity-45 whitespace-nowrap ${
                editMode && isStripSheet
                  ? 'bg-blue-600 text-white border-blue-600'
                  : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Edit3 className="w-3 h-3" />
              {editMode && isStripSheet ? 'Edit ON' : 'Edit'}
            </button>
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                className="p-1 rounded text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors"
                title="Hide CAD Tools sidebar"
                aria-label="Hide CAD Tools sidebar"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Sub-tab switch */}
        <div className="grid grid-cols-3 gap-1.5 mt-3" role="tablist" aria-label="CAD property sections">
          <button type="button" role="tab" aria-selected={section === 'tools'} onClick={() => setSection('tools')}
            className={`flex items-center justify-center gap-1.5 rounded-lg border px-2 py-2 text-[10px] font-bold transition ${
              section === 'tools'
                ? 'border-blue-300 bg-blue-50 text-blue-800 shadow-sm dark:border-blue-800 dark:bg-blue-950/50 dark:text-sky-200'
                : 'border-transparent bg-slate-100/80 text-slate-500 hover:border-slate-200 hover:bg-white hover:text-slate-800 dark:bg-slate-950/70 dark:text-slate-400 dark:hover:border-slate-700 dark:hover:bg-slate-900 dark:hover:text-white'
            }`}>
            <PenTool className="h-3.5 w-3.5" /> Tools
          </button>
          <button type="button" role="tab" aria-selected={section === 'suggestions'} onClick={() => setSection('suggestions')}
            className={`flex items-center justify-center gap-1.5 rounded-lg border px-2 py-2 text-[10px] font-bold transition ${
              section === 'suggestions'
                ? 'border-amber-300 bg-amber-50 text-amber-800 shadow-sm dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200'
                : 'border-transparent bg-slate-100/80 text-slate-500 hover:border-slate-200 hover:bg-white hover:text-slate-800 dark:bg-slate-950/70 dark:text-slate-400 dark:hover:border-slate-700 dark:hover:bg-slate-900 dark:hover:text-white'
            }`}>
            <MapPin className="h-3.5 w-3.5" /> Places{pendingSuggestions.length > 0 ? ` · ${pendingSuggestions.length}` : ''}
          </button>
          <button type="button" role="tab" aria-selected={section === 'validation'} onClick={() => setSection('validation')}
            className={`flex items-center justify-center gap-1.5 rounded-lg border px-2 py-2 text-[10px] font-bold transition ${
              section === 'validation'
                ? 'border-rose-300 bg-rose-50 text-rose-800 shadow-sm dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200'
                : validation.failCount > 0
                  ? 'border-transparent bg-slate-100/80 text-rose-700 dark:bg-slate-950/70 dark:text-rose-400'
                  : 'border-transparent bg-slate-100/80 text-slate-500 hover:border-slate-200 hover:bg-white hover:text-slate-800 dark:bg-slate-950/70 dark:text-slate-400 dark:hover:border-slate-700 dark:hover:bg-slate-900 dark:hover:text-white'
            }`}>
            <ShieldCheck className="h-3.5 w-3.5" /> Gate{validation.failCount > 0 ? ` · ${validation.failCount}` : ''}
          </button>
        </div>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto p-3.5 space-y-4">
        {section === 'tools' && (
          <>
            {!isStripSheet ? (
              <div className="p-3 rounded-md bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Select any <strong className="text-slate-900 dark:text-white">Strip Map</strong>{' '}
                sheet from the bottom sheet dock to enable interactive CAD editing, drag-and-drop
                placement, road tracing, and symbol dropping.
              </div>
            ) : (
              <>
                {/* Tool Palette */}
                <div>
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
                      Tool Palette
                    </div>
                    <span className="rounded-md border border-slate-200 bg-white px-1.5 py-0.5 text-[9px] font-mono text-slate-400 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-500">
                      {editMode ? 'EDIT ON' : 'PREVIEW'}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        if (!editMode) onToggleEditMode();
                        onChangeTool('select');
                      }}
                      className={`flex items-center gap-1.5 px-2.5 py-2 text-[11px] font-semibold rounded border transition-colors ${
                        editMode && activeTool === 'select'
                          ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-900 dark:text-sky-300 border-blue-400 dark:border-blue-600'
                          : 'bg-white dark:bg-slate-900/70 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      <MousePointer2 className="w-3.5 h-3.5 shrink-0" />
                      Select / Drag
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (!editMode) onToggleEditMode();
                        onChangeTool('correct');
                      }}
                      className={`flex items-center gap-1.5 px-2.5 py-2 text-[11px] font-semibold rounded border transition-colors ${
                        editMode && activeTool === 'correct'
                          ? 'bg-violet-50 dark:bg-violet-950/50 text-violet-900 dark:text-violet-200 border-violet-400 dark:border-violet-700'
                          : 'bg-white dark:bg-slate-900/70 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      <Crosshair className="w-3.5 h-3.5 shrink-0" />
                      Highlight for AI
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (!editMode) onToggleEditMode();
                        onChangeTool('add-landmark');
                      }}
                      className={`flex items-center gap-1.5 px-2.5 py-2 text-[11px] font-semibold rounded border transition-colors ${
                        editMode && activeTool === 'add-landmark'
                          ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-900 dark:text-sky-300 border-blue-400 dark:border-blue-600'
                          : 'bg-white dark:bg-slate-900/70 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      <MapPin className="w-3.5 h-3.5 shrink-0" />
                      Add Landmark
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (!editMode) onToggleEditMode();
                        onChangeTool('place-symbol');
                      }}
                      className={`flex items-center gap-1.5 px-2.5 py-2 text-[11px] font-semibold rounded border transition-colors ${
                        editMode && activeTool === 'place-symbol'
                          ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-900 dark:text-sky-300 border-blue-400 dark:border-blue-600'
                          : 'bg-white dark:bg-slate-900/70 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      <Shapes className="w-3.5 h-3.5 shrink-0" />
                      Drop Symbol
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (!editMode) onToggleEditMode();
                        onChangeTool('draw-road');
                      }}
                      className={`flex items-center gap-1.5 px-2.5 py-2 text-[11px] font-semibold rounded border transition-colors ${
                        editMode && activeTool === 'draw-road'
                          ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-900 dark:text-sky-300 border-blue-400 dark:border-blue-600'
                          : 'bg-white dark:bg-slate-900/70 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      <PenTool className="w-3.5 h-3.5 shrink-0" />
                      Redraw Road
                    </button>
                  </div>
                </div>

                {/* Draw Road Active Helper */}
                {editMode && activeTool === 'draw-road' && activeStripGroup && (
                  <div className="p-2.5 rounded-md bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 space-y-2">
                    <div className="text-[11px] font-bold text-blue-950 dark:text-sky-300">
                      Click points on canvas ({draftRoadPoints.length} pts)
                    </div>
                    <input
                      type="text"
                      value={roadNameInput}
                      onChange={(e) => setRoadNameInput(e.target.value)}
                      placeholder="Road name (e.g. Orogwe Rd)"
                      className="w-full px-2 py-1 text-xs bg-white dark:bg-slate-950 border border-blue-300 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                    />
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={draftRoadPoints.length < 2 || !roadNameInput.trim()}
                        onClick={() =>
                          onFinishDraftRoad(activeStripGroup, roadNameInput.trim())
                        }
                        className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1.5 text-[11px] font-semibold bg-blue-600 text-white rounded hover:bg-blue-500 disabled:opacity-40"
                      >
                        <Check className="w-3 h-3" />
                        Save Road
                      </button>
                      <button
                        type="button"
                        onClick={onCancelDraftRoad}
                        className="px-2 py-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}

                {/* Selected Object Inspector */}
                {editMode && selectedObject && activeStripGroup && (
                  <div className="cad-object-inspector rounded-xl border border-violet-200/80 bg-white p-3.5 shadow-sm shadow-violet-950/5 dark:border-violet-800/70 dark:bg-[#111827] space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        Selected {selectedObject.type}
                      </span>
                      <span
                        className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded ${
                          selectedObject.source === 'user-edit'
                            ? 'bg-cyan-100 dark:bg-cyan-950/60 text-cyan-900 dark:text-cyan-300'
                            : selectedObject.source === 'suggested'
                              ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-900 dark:text-amber-300'
                              : 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-900 dark:text-emerald-300'
                        }`}
                      >
                        {selectedObject.source}
                      </span>
                    </div>

                    <div>
                      <label className="block text-[10px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                        Label
                      </label>
                      <input
                        type="text"
                        value={selectedObject.label}
                        onChange={(e) =>
                          onUpdateSelectedLabel(
                            activeStripGroup,
                            selectedObject.id,
                            e.target.value
                          )
                        }
                        className="w-full px-2 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-blue-500"
                      />
                    </div>

                    <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      <span>
                        X:{selectedObject.x} Y:{selectedObject.y}
                      </span>
                      <span>CH: {selectedObject.chainage.toLocaleString()}m</span>
                    </div>

                    <div className="rounded-xl border border-violet-200/80 bg-violet-50/70 p-3 dark:border-violet-800/70 dark:bg-violet-950/30 space-y-2.5">
                      <div className="flex items-center gap-2 text-[11px] font-bold text-violet-900 dark:text-violet-200">
                        <Sparkles className="h-3.5 w-3.5" />
                        Ask AI to correct this object
                      </div>
                      <textarea
                        rows={3}
                        value={correctionInstruction}
                        onChange={(event) => setCorrectionInstruction(event.target.value)}
                        placeholder="Describe exactly what should change…"
                        className="w-full resize-y rounded-lg border border-violet-200 bg-white px-2.5 py-2 text-xs text-slate-900 outline-none transition focus:border-violet-400 focus:ring-2 focus:ring-violet-200 dark:border-violet-900 dark:bg-slate-950 dark:text-slate-100 dark:focus:ring-violet-950"
                      />
                      <button
                        type="button"
                        disabled={!correctionInstruction.trim()}
                        onClick={() => {
                          onRequestCorrection(activeStripGroup, selectedObject, correctionInstruction.trim());
                          setCorrectionInstruction('');
                        }}
                        className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-violet-600 px-3 py-2 text-[11px] font-bold text-white transition hover:bg-violet-700 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        Send focused correction
                      </button>
                      <p className="text-[10px] leading-relaxed text-violet-800/80 dark:text-violet-300/70">
                        The selected object and its current drawing context are sent with your instruction.
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        onDeleteSelectedObject(activeStripGroup, selectedObject.id)
                      }
                      className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 rounded hover:bg-rose-100 dark:hover:bg-rose-950/80 transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Remove Object
                    </button>
                  </div>
                )}

                {/* Asset Symbol Library */}
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
                    Asset Symbol Library
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {ASSET_SYMBOLS.map((sym) => {
                      const active =
                        editMode &&
                        activeTool === 'place-symbol' &&
                        activeSymbolKind === sym.kind;
                      return (
                        <button
                          key={sym.kind}
                          type="button"
                          onClick={() => {
                            if (!editMode) onToggleEditMode();
                            onChangeSymbolKind(sym.kind);
                            onChangeTool('place-symbol');
                          }}
                          className={`flex flex-col items-center justify-center p-2 rounded border text-center transition-colors ${
                            active
                              ? 'bg-blue-50 dark:bg-blue-950/60 border-blue-500 text-blue-950 dark:text-sky-200'
                              : 'bg-white dark:bg-slate-900/70 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                          }`}
                        >
                          <span className="font-mono text-[10px] font-extrabold text-slate-900 dark:text-slate-100 bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded mb-1">
                            {sym.badge}
                          </span>
                          <span className="text-[10px] font-medium leading-tight">
                            {sym.label}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Persistent Edit Status */}
                {activeStripGroup && activeEditCount > 0 && (
                  <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-600 dark:text-slate-400 font-medium">
                      {activeEditCount} saved edit{activeEditCount === 1 ? '' : 's'} (protected)
                    </span>
                    <button
                      type="button"
                      onClick={() => onResetSheetEdits(activeStripGroup)}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 dark:text-slate-400 hover:text-rose-700 dark:hover:text-rose-400"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Reset
                    </button>
                  </div>
                )}
              </>
            )}
          </>
        )}

        {section === 'suggestions' && (
          <div className="space-y-3">
            <div className="p-2.5 rounded-md bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
              <strong className="text-slate-900 dark:text-white">Data-First Rule:</strong> Pinned
              KMZ landmarks are ground truth. Google Places suggestions are never auto-confirmed and
              never invented.
            </div>

            <button
              type="button"
              onClick={onOpenGlobeScanner}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold bg-slate-900 dark:bg-blue-600 text-white rounded-md hover:bg-slate-800 dark:hover:bg-blue-500 transition-colors"
            >
              <Compass className="w-3.5 h-3.5" />
              Scan Corridor in 3D Globe
            </button>

            {pendingSuggestions.length === 0 ? (
              <div className="p-4 text-center border border-dashed border-slate-300 dark:border-slate-700 rounded-md text-xs text-slate-500 dark:text-slate-400">
                No unconfirmed Google Places suggestions queued.
              </div>
            ) : (
              <div className="space-y-2">
                {pendingSuggestions.map((lm) => (
                  <div
                    key={lm.id}
                    className="p-2.5 rounded-md bg-amber-50/70 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800/80 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                          {lm.name}
                        </div>
                        <div className="text-[10px] font-mono text-amber-900 dark:text-amber-300 mt-0.5">
                          {lm.category} · {lm.offsetMeters ?? 0}m {lm.side} · near {lm.nearNodeId}
                        </div>
                      </div>
                      <span className="text-[9px] font-mono font-bold uppercase px-1.5 py-0.5 rounded bg-amber-200 dark:bg-amber-900/70 text-amber-950 dark:text-amber-200 shrink-0">
                        suggested
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => onConfirmSuggestedLandmark(lm.id)}
                        className="inline-flex items-center justify-center gap-1 px-2 py-1 text-[11px] font-semibold bg-emerald-600 text-white rounded hover:bg-emerald-500"
                      >
                        <Plus className="w-3 h-3" />
                        Confirm Pin
                      </button>
                      <button
                        type="button"
                        onClick={() => onDismissSuggestedLandmark(lm.id)}
                        className="inline-flex items-center justify-center gap-1 px-2 py-1 text-[11px] font-semibold bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 rounded hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        <X className="w-3 h-3" />
                        Dismiss
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {section === 'validation' && (
          <div className="space-y-2.5">
            <div
              className={`p-2.5 rounded-md border flex items-center justify-between ${
                validation.passed
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-950 dark:text-emerald-300'
                  : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-950 dark:text-rose-300'
              }`}
            >
              <div className="flex items-center gap-2 text-xs font-bold">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                {validation.passed ? 'Validation Gate Passed' : `${validation.failCount} Gate Failure(s)`}
              </div>
              <span className="font-mono text-[10px] font-bold tabular-nums">
                Drift {validation.lengthDriftPercent}%
              </span>
            </div>

            {validation.checks.map((chk) => (
              <div
                key={chk.id}
                className="p-2.5 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d1322] space-y-1"
              >
                <div className="flex items-start gap-2">
                  {chk.status === 'pass' ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                  ) : chk.status === 'fail' ? (
                    <XCircle className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="text-[11px] font-bold text-slate-900 dark:text-slate-100">
                      {chk.rule}
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-snug mt-0.5">
                      {chk.message}
                    </p>
                    {chk.sheetNumber && (
                      <button
                        type="button"
                        onClick={() => onJumpToSheet(chk.sheetNumber!)}
                        className="mt-1 text-[10px] font-semibold text-blue-700 dark:text-sky-400 hover:underline"
                      >
                        Inspect {chk.sheetRef || `Sheet ${chk.sheetNumber}`} →
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Footer summary of current project */}
      <div className="px-3.5 py-2.5 border-t border-slate-200 dark:border-slate-800/90 bg-slate-50 dark:bg-slate-900/50 shrink-0">
        <div className="text-[11px] font-bold font-mono text-slate-900 dark:text-white truncate">
          {pkg.meta.fibreCode}
        </div>
        <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
          {pkg.landmarks.filter((l) => l.source !== 'suggested').length} pinned ·{' '}
          {pkg.tracedRoads?.length || 0} traced roads · {pkg.nodes.length} nodes
        </div>
      </div>
    </aside>
  );
};
