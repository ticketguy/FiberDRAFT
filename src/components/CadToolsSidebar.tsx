import React, { useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Compass,
  Edit3,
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
  onJumpToSheet: (sheetNo: number) => void;
  onOpenGlobeScanner: () => void;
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
  onJumpToSheet,
  onOpenGlobeScanner,
}) => {
  const [roadNameInput, setRoadNameInput] = useState('Access Road');
  const [section, setSection] = useState<'tools' | 'suggestions' | 'validation'>('tools');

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
    <aside className="w-[272px] shrink-0 bg-white border-r border-slate-200 flex flex-col h-full overflow-hidden">
      {/* Header & Edit Mode Switch */}
      <div className="px-3.5 py-3 border-b border-slate-200 shrink-0 bg-slate-50/60">
        <div className="flex items-center justify-between gap-2">
          <div className="text-xs font-bold text-slate-900 tracking-tight">CAD Drafting Tools</div>
          <button
            type="button"
            disabled={!isStripSheet}
            onClick={onToggleEditMode}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold rounded border transition-colors disabled:opacity-45 ${
              editMode && isStripSheet
                ? 'bg-blue-700 text-white border-blue-700'
                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
            }`}
          >
            <Edit3 className="w-3 h-3" />
            {editMode && isStripSheet ? 'Edit Mode ON' : 'Edit Mode'}
          </button>
        </div>

        {/* Sub-tab switch */}
        <div className="grid grid-cols-3 gap-1 mt-2.5 bg-slate-100 p-0.5 rounded-md">
          <button
            type="button"
            onClick={() => setSection('tools')}
            className={`py-1 text-[11px] font-semibold rounded transition-colors ${
              section === 'tools'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Tools
          </button>
          <button
            type="button"
            onClick={() => setSection('suggestions')}
            className={`py-1 text-[11px] font-semibold rounded transition-colors ${
              section === 'suggestions'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Places{pendingSuggestions.length > 0 ? ` (${pendingSuggestions.length})` : ''}
          </button>
          <button
            type="button"
            onClick={() => setSection('validation')}
            className={`py-1 text-[11px] font-semibold rounded transition-colors ${
              section === 'validation'
                ? 'bg-white text-slate-900 shadow-xs'
                : validation.failCount > 0
                  ? 'text-rose-700'
                  : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Gate{validation.failCount > 0 ? ` (${validation.failCount})` : ''}
          </button>
        </div>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto p-3.5 space-y-4">
        {section === 'tools' && (
          <>
            {!isStripSheet ? (
              <div className="p-3 rounded-md bg-slate-50 border border-slate-200 text-xs text-slate-600 leading-relaxed">
                Select any <strong className="text-slate-900">Strip Map</strong> sheet from the
                bottom sheet dock to enable interactive CAD editing, drag-and-drop placement,
                road tracing, and symbol dropping.
              </div>
            ) : (
              <>
                {/* Tool Palette */}
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-2">
                    Drawing Tools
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
                          ? 'bg-blue-50 text-blue-900 border-blue-400'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <MousePointer2 className="w-3.5 h-3.5 shrink-0" />
                      Select / Drag
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (!editMode) onToggleEditMode();
                        onChangeTool('add-landmark');
                      }}
                      className={`flex items-center gap-1.5 px-2.5 py-2 text-[11px] font-semibold rounded border transition-colors ${
                        editMode && activeTool === 'add-landmark'
                          ? 'bg-blue-50 text-blue-900 border-blue-400'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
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
                          ? 'bg-blue-50 text-blue-900 border-blue-400'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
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
                          ? 'bg-blue-50 text-blue-900 border-blue-400'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <PenTool className="w-3.5 h-3.5 shrink-0" />
                      Redraw Road
                    </button>
                  </div>
                </div>

                {/* Draw Road Active Helper */}
                {editMode && activeTool === 'draw-road' && activeStripGroup && (
                  <div className="p-2.5 rounded-md bg-blue-50 border border-blue-200 space-y-2">
                    <div className="text-[11px] font-bold text-blue-950">
                      Click points on canvas ({draftRoadPoints.length} pts)
                    </div>
                    <input
                      type="text"
                      value={roadNameInput}
                      onChange={(e) => setRoadNameInput(e.target.value)}
                      placeholder="Road name (e.g. Orogwe Rd)"
                      className="w-full px-2 py-1 text-xs bg-white border border-blue-300 rounded text-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-600"
                    />
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={draftRoadPoints.length < 2 || !roadNameInput.trim()}
                        onClick={() =>
                          onFinishDraftRoad(activeStripGroup, roadNameInput.trim())
                        }
                        className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1.5 text-[11px] font-semibold bg-blue-700 text-white rounded hover:bg-blue-800 disabled:opacity-40"
                      >
                        <Check className="w-3 h-3" />
                        Save Road
                      </button>
                      <button
                        type="button"
                        onClick={onCancelDraftRoad}
                        className="px-2 py-1.5 text-[11px] font-semibold text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}

                {/* Selected Object Inspector */}
                {editMode && selectedObject && activeStripGroup && (
                  <div className="p-3 rounded-md bg-slate-50 border border-slate-300 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                        Selected {selectedObject.type}
                      </span>
                      <span
                        className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded ${
                          selectedObject.source === 'user-edit'
                            ? 'bg-cyan-100 text-cyan-900'
                            : selectedObject.source === 'suggested'
                              ? 'bg-amber-100 text-amber-900'
                              : 'bg-emerald-100 text-emerald-900'
                        }`}
                      >
                        {selectedObject.source}
                      </span>
                    </div>

                    <div>
                      <label className="block text-[10px] font-semibold text-slate-600 mb-1">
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
                        className="w-full px-2 py-1.5 text-xs bg-white border border-slate-300 rounded text-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-600"
                      />
                    </div>

                    <div className="flex items-center justify-between text-[11px] font-mono text-slate-500">
                      <span>
                        X:{selectedObject.x} Y:{selectedObject.y}
                      </span>
                      <span>CH: {selectedObject.chainage.toLocaleString()}m</span>
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        onDeleteSelectedObject(activeStripGroup, selectedObject.id)
                      }
                      className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold text-rose-700 bg-rose-50 border border-rose-200 rounded hover:bg-rose-100 transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Remove Object
                    </button>
                  </div>
                )}

                {/* Asset Symbol Library */}
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-2">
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
                              ? 'bg-blue-50 border-blue-500 text-blue-950'
                              : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <span className="font-mono text-[10px] font-extrabold text-slate-900 bg-slate-100 px-1.5 py-0.5 rounded mb-1">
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
                  <div className="pt-2 border-t border-slate-200 flex items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-600 font-medium">
                      {activeEditCount} saved edit{activeEditCount === 1 ? '' : 's'} (protected)
                    </span>
                    <button
                      type="button"
                      onClick={() => onResetSheetEdits(activeStripGroup)}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 hover:text-rose-700"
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
            <div className="p-2.5 rounded-md bg-slate-50 border border-slate-200 text-[11px] text-slate-600 leading-relaxed">
              <strong className="text-slate-900">Data-First Rule:</strong> Pinned KMZ landmarks are
              ground truth. Google Places suggestions are never auto-confirmed and never invented.
            </div>

            <button
              type="button"
              onClick={onOpenGlobeScanner}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold bg-slate-900 text-white rounded-md hover:bg-slate-800 transition-colors"
            >
              <Compass className="w-3.5 h-3.5" />
              Scan Corridor in 3D Globe
            </button>

            {pendingSuggestions.length === 0 ? (
              <div className="p-4 text-center border border-dashed border-slate-300 rounded-md text-xs text-slate-500">
                No unconfirmed Google Places suggestions queued.
              </div>
            ) : (
              <div className="space-y-2">
                {pendingSuggestions.map((lm) => (
                  <div
                    key={lm.id}
                    className="p-2.5 rounded-md bg-amber-50/70 border border-amber-300 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 truncate">{lm.name}</div>
                        <div className="text-[10px] font-mono text-amber-900 mt-0.5">
                          {lm.category} · {lm.offsetMeters ?? 0}m {lm.side} · near {lm.nearNodeId}
                        </div>
                      </div>
                      <span className="text-[9px] font-mono font-bold uppercase px-1.5 py-0.5 rounded bg-amber-200 text-amber-950 shrink-0">
                        suggested
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => onConfirmSuggestedLandmark(lm.id)}
                        className="inline-flex items-center justify-center gap-1 px-2 py-1 text-[11px] font-semibold bg-emerald-700 text-white rounded hover:bg-emerald-800"
                      >
                        <Plus className="w-3 h-3" />
                        Confirm Pin
                      </button>
                      <button
                        type="button"
                        onClick={() => onDismissSuggestedLandmark(lm.id)}
                        className="inline-flex items-center justify-center gap-1 px-2 py-1 text-[11px] font-semibold bg-white text-slate-700 border border-slate-300 rounded hover:bg-slate-50"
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
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                  : 'bg-rose-50 border-rose-200 text-rose-950'
              }`}
            >
              <div className="flex items-center gap-2 text-xs font-bold">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                {validation.passed ? 'Validation Gate Passed' : `${validation.failCount} Gate Failure(s)`}
              </div>
              <span className="font-mono text-[10px] font-bold">
                Drift {validation.lengthDriftPercent}%
              </span>
            </div>

            {validation.checks.map((chk) => (
              <div
                key={chk.id}
                className="p-2.5 rounded-md border border-slate-200 bg-white space-y-1"
              >
                <div className="flex items-start gap-2">
                  {chk.status === 'pass' ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                  ) : chk.status === 'fail' ? (
                    <XCircle className="w-3.5 h-3.5 text-rose-600 shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="text-[11px] font-bold text-slate-900">{chk.rule}</div>
                    <p className="text-[11px] text-slate-600 leading-snug mt-0.5">
                      {chk.message}
                    </p>
                    {chk.sheetNumber && (
                      <button
                        type="button"
                        onClick={() => onJumpToSheet(chk.sheetNumber!)}
                        className="mt-1 text-[10px] font-semibold text-blue-700 hover:underline"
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
      <div className="px-3.5 py-2.5 border-t border-slate-200 bg-slate-50 shrink-0">
        <div className="text-[11px] font-bold font-mono text-slate-900 truncate">
          {pkg.meta.fibreCode}
        </div>
        <div className="text-[10px] font-mono text-slate-500 mt-0.5">
          {pkg.landmarks.filter((l) => l.source !== 'suggested').length} pinned ·{' '}
          {pkg.tracedRoads?.length || 0} traced roads · {pkg.nodes.length} nodes
        </div>
      </div>
    </aside>
  );
};
