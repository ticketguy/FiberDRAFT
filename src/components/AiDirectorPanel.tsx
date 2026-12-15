import React, { useRef, useState } from 'react';
import {
  ArrowRight,
  FileUp,
  FolderKanban,
  RotateCcw,
  Save,
  Send,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  DesignStage,
  DistributionStyle,
  DraftingStyle,
  EngineeringPackage,
  NodePrefix,
  ParsedKmzData,
  SavedProjectRecord,
  TitleBlockStyle,
} from '../types/engineering';
import { parseKmzOrKmlFile, parseKmlString, SAMPLE_ENUGU_HLD_KML } from '../lib/kmzParser';
import { ManagedReferenceRecord } from '../lib/referenceLibrary';

export interface TemplateStylePatch {
  titleBlockStyle?: TitleBlockStyle;
  draftingStyle?: DraftingStyle;
  nodePrefix?: NodePrefix;
  distributionStyle?: DistributionStyle;
  projectTitle?: string;
  clientName?: string;
  partnerName?: string;
  contractorName?: string;
  region?: string;
  cableSpec?: string;
  drawnBy?: string;
}

export interface KmzGenerationOptions {
  stage: DesignStage;
  cableSpec: string;
  region: string;
  contractor: string;
  projectTitle: string;
  clientName: string;
  partnerName: string;
  drawnBy: string;
  brief: string;
  titleBlockStyle: TitleBlockStyle;
  draftingStyle: DraftingStyle;
  nodePrefix: NodePrefix;
  distributionStyle: DistributionStyle;
  targetSpacingMeters?: number;
  chambersPerSheet?: number;
  drumCapacityMeters?: number;
  selectedReferenceIds?: string[];
}

interface AiDirectorPanelProps {
  pkg: EngineeringPackage;
  savedProjects: SavedProjectRecord[];
  isGenerating: boolean;
  isRefining: boolean;
  statusMessage: string | null;
  errorMessage: string | null;
  canUndo: boolean;
  onUndo: () => void;
  onGenerateFromKmz: (kmz: ParsedKmzData, options: KmzGenerationOptions) => void;
  onRefineWithPrompt: (instruction: string) => void;
  onLoadReferencePackage: (pkg: EngineeringPackage, label: string) => void;
  onSaveProjectSnapshot: () => void;
  onLoadSavedProject: (record: SavedProjectRecord) => void;
  onDeleteSavedProject: (projectId: string) => void;
  onChangeStage: (stage: DesignStage) => void;
  onUpdateTemplateStyle: (patch: TemplateStylePatch) => void;
  managedReferences?: ManagedReferenceRecord[];
  onClearActiveKmz?: () => void;
  onClose?: () => void;
}

const QUICK_PROMPTS = [
  'Fix all QA discrepancies and standardize cover sheet region',
  'Switch to Highway Long-Haul strip style with stacked Sheet 4',
  'Add a 12m Culvert Crossing (Ø110mm GI Pipe) after the 2nd handhole',
  'Re-paginate strip maps to 3 handholes per sheet',
];

export const AiDirectorPanel: React.FC<AiDirectorPanelProps> = ({
  pkg,
  savedProjects,
  isGenerating,
  isRefining,
  statusMessage,
  errorMessage,
  canUndo,
  onUndo,
  onGenerateFromKmz,
  onRefineWithPrompt,
  onLoadReferencePackage,
  onSaveProjectSnapshot,
  onLoadSavedProject,
  onDeleteSavedProject,
  onChangeStage,
  onUpdateTemplateStyle,
  managedReferences,
  onClearActiveKmz,
  onClose,
}) => {
  const [activeMode, setActiveMode] = useState<'director' | 'kmz'>('director');
  const [promptInput, setPromptInput] = useState('');
  const [prefixDraft, setPrefixDraft] = useState<string>(pkg.meta.nodePrefix || 'HH');

  // KMZ Generator intake state — ZERO hardcoded MTN / ICHIEM defaults!
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [parsedKmz, setParsedKmz] = useState<ParsedKmzData | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [targetStage, setTargetStage] = useState<DesignStage>('LLD');
  const [projectTitle, setProjectTitle] = useState<string>('');
  const [clientName, setClientName] = useState<string>('');
  const [contractor, setContractor] = useState<string>('');
  const [region, setRegion] = useState<string>('');
  const [cableSpec, setCableSpec] = useState<string>('GYFTY 96F G.652D');
  const [kmzTitleBlock, setKmzTitleBlock] = useState<TitleBlockStyle>('CUSTOM');
  const [kmzDraftingStyle, setKmzDraftingStyle] = useState<DraftingStyle>('VECTOR_URBAN');
  const [kmzNodePrefix, setKmzNodePrefix] = useState<string>('HH');
  const [kmzSpacingMeters, setKmzSpacingMeters] = useState<number>(480);
  const [kmzChambersPerSheet, setKmzChambersPerSheet] = useState<number>(3);
  const [kmzDrumMeters, setKmzDrumMeters] = useState<number>(3000);
  const [designBrief, setDesignBrief] = useState<string>('');
  const [isDragOver, setIsDragOver] = useState(false);

  const loadableRefs = (managedReferences ?? []).map((r) => ({
    id: r.id,
    name: r.name,
    loadablePackage: r.pkg,
  }));

  const handleFileSelected = async (file: File) => {
    setParseError(null);
    try {
      const data = await parseKmzOrKmlFile(file);
      setParsedKmz(data);
      if (!projectTitle.trim()) {
        setProjectTitle(`${data.documentName.toUpperCase()} FIBER PROJECT`);
      }
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Unable to parse file.');
      setParsedKmz(null);
    }
  };

  const handleLoadSampleKmz = () => {
    setParseError(null);
    const data = parseKmlString(SAMPLE_ENUGU_HLD_KML, 'Enugu_Cluster_4_HLD.kml');
    setParsedKmz(data);
    setProjectTitle('ENUGU CLUSTER 4 FIBER ROUTE');
    setClientName('METRO FIBER CLIENT');
    setContractor('OSP ENGINEERING TEAM');
    setRegion('ENUGU REGION');
    setDesignBrief(
      'Design full LLD package with 480m trench spacing (representing 500m cable span), 3,000m cable drums, deterministic joint boxes, and road crossings.'
    );
  };

  const handleTriggerGenerate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!parsedKmz) return;

    onGenerateFromKmz(parsedKmz, {
      stage: targetStage,
      cableSpec: cableSpec.trim() || 'GYFTY 96F G.652D',
      region: region.trim(),
      contractor: contractor.trim(),
      projectTitle:
        projectTitle.trim() || parsedKmz.documentName || parsedKmz.fileName.replace(/\.(kmz|kml)$/i, ''),
      clientName: clientName.trim(),
      partnerName: contractor.trim(),
      drawnBy: contractor.trim() ? contractor.trim().split(/\s+/)[0].toUpperCase() : '',
      brief: designBrief,
      titleBlockStyle: kmzTitleBlock,
      draftingStyle: kmzDraftingStyle,
      nodePrefix: kmzNodePrefix.trim() || 'HH',
      distributionStyle:
        kmzDraftingStyle === 'HIGHWAY_LONGHAUL' ? 'STACKED_WITH_LENGTHS' : 'INLINE',
      targetSpacingMeters: kmzSpacingMeters,
      chambersPerSheet: kmzChambersPerSheet,
      drumCapacityMeters: kmzDrumMeters,
      selectedReferenceIds: (managedReferences ?? []).slice(0, 2).map((r) => r.id),
    });
  };

  const handleSendPrompt = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = promptInput.trim();
    if (!trimmed || isRefining) return;
    onRefineWithPrompt(trimmed);
    setPromptInput('');
  };

  const currentTitleBlock: TitleBlockStyle = pkg.meta.titleBlockStyle || 'CUSTOM';
  const currentDraftingStyle: DraftingStyle = pkg.meta.draftingStyle || 'VECTOR_URBAN';

  return (
    <aside className="workspace-drawer-panel w-[356px] sm:w-[384px] max-w-[92vw] shrink-0 bg-white dark:bg-[#080808] border-l border-neutral-200 dark:border-neutral-800 flex flex-col h-full overflow-hidden no-print shadow-2xl shadow-black/20 dark:shadow-black/70">
      {/* Mode Switch Header */}
      <div className="p-3 border-b border-neutral-200 dark:border-neutral-800 shrink-0 flex items-center gap-2 bg-neutral-50/90 dark:bg-[#050505]">
        <div className="grid grid-cols-2 flex-1 p-0.5 bg-neutral-200/70 dark:bg-neutral-900 rounded-lg border border-neutral-200 dark:border-neutral-800">
          <button
            type="button"
            onClick={() => setActiveMode('director')}
            className={`px-2 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              activeMode === 'director'
                ? 'bg-white dark:bg-neutral-800 text-neutral-950 dark:text-white shadow-xs'
                : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-950 dark:hover:text-white'
            }`}
          >
            AI Director
          </button>
          <button
            type="button"
            onClick={() => setActiveMode('kmz')}
            className={`px-2 py-1.5 text-xs font-semibold rounded transition-colors whitespace-nowrap ${
              activeMode === 'kmz'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            New Project (KMZ)
          </button>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors shrink-0"
            title="Hide Project & AI Director sidebar"
            aria-label="Hide Project & AI Director sidebar"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Live Status / Error Banner */}
      {(statusMessage || errorMessage) && (
        <div
          className={`px-4 py-2.5 text-xs border-b shrink-0 ${
            errorMessage
              ? 'bg-rose-50 dark:bg-rose-950/50 text-rose-800 dark:text-rose-200 border-rose-200 dark:border-rose-800'
              : 'bg-blue-50 dark:bg-blue-950/40 text-blue-900 dark:text-sky-200 border-blue-200 dark:border-blue-800'
          }`}
        >
          {errorMessage || statusMessage}
        </div>
      )}

      {/* MODE 1: Project Profile, Disposable Workspace & AI Design Director */}
      {activeMode === 'director' ? (
        <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            {/* Active Stage Switch */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Drawing Package Stage
                </label>
                {canUndo && (
                  <button
                    type="button"
                    onClick={onUndo}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Undo
                  </button>
                )}
              </div>
              <div className="grid grid-cols-3 p-0.5 bg-slate-100 dark:bg-slate-950 rounded-md border border-slate-200 dark:border-slate-800">
                {(['HLD', 'LLD', 'AS-BUILT'] as DesignStage[]).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => onChangeStage(st)}
                    className={`py-1.5 text-[11px] font-semibold rounded transition-colors whitespace-nowrap ${
                      pkg.meta.stage === st
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>

            {/* Per-Project Custom Profile (No fixed MTN/ICHIEM lock!) */}
            <div className="border-t border-slate-200 dark:border-slate-800 pt-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Active Project Profile
                </span>
                <div className="flex items-center gap-2.5">
                  {onClearActiveKmz && (pkg.nodes.length > 0 || pkg.polyline.length > 0) && (
                    <button
                      type="button"
                      onClick={onClearActiveKmz}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-rose-600 dark:text-rose-400 hover:underline"
                      title="Remove loaded KMZ route geometry from this project tab"
                    >
                      <Trash2 className="w-3 h-3" />
                      Clear KMZ
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onSaveProjectSnapshot}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 dark:text-sky-400 hover:underline"
                  >
                    <Save className="w-3 h-3" />
                    Save
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10.5px] font-medium text-slate-500 dark:text-slate-400 mb-0.5">
                    Client / Owner
                  </label>
                  <input
                    type="text"
                    value={pkg.meta.clientName}
                    onChange={(e) =>
                      onUpdateTemplateStyle({
                        clientName: e.target.value,
                        titleBlockStyle: 'CUSTOM',
                      })
                    }
                    className="w-full px-2 py-1 text-[11px] bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-[10.5px] font-medium text-slate-500 dark:text-slate-400 mb-0.5">
                    Contractor / Partner
                  </label>
                  <input
                    type="text"
                    value={pkg.meta.contractorName}
                    onChange={(e) =>
                      onUpdateTemplateStyle({
                        contractorName: e.target.value,
                        partnerName: e.target.value,
                        titleBlockStyle: 'CUSTOM',
                      })
                    }
                    className="w-full px-2 py-1 text-[11px] bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-blue-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10.5px] font-medium text-slate-500 dark:text-slate-400 mb-0.5">
                    Title Block Layout
                  </label>
                  <select
                    value={currentTitleBlock}
                    onChange={(e) =>
                      onUpdateTemplateStyle({
                        titleBlockStyle: e.target.value as TitleBlockStyle,
                      })
                    }
                    className="w-full px-2 py-1.5 text-[11px] bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md font-medium text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-blue-500"
                  >
                    <option value="CUSTOM">Custom Project (Dynamic)</option>
                    <option value="MTN_BAYOBAB">Ref Layout A (MTN/BYB)</option>
                    <option value="BAYOBAB_ICHIEM">Ref Layout B (BYB/ICHIEM)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[10.5px] font-medium text-slate-500 dark:text-slate-400 mb-0.5">
                    Strip Map Style
                  </label>
                  <select
                    value={currentDraftingStyle}
                    onChange={(e) => {
                      const nextStyle = e.target.value as DraftingStyle;
                      onUpdateTemplateStyle({
                        draftingStyle: nextStyle,
                        distributionStyle:
                          nextStyle === 'HIGHWAY_LONGHAUL'
                            ? 'STACKED_WITH_LENGTHS'
                            : 'INLINE',
                      });
                    }}
                    className="w-full px-2 py-1.5 text-[11px] bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md font-medium text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-blue-500"
                  >
                    <option value="VECTOR_URBAN">Urban Vector</option>
                    <option value="HIGHWAY_LONGHAUL">Highway Long-Haul</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10.5px] font-medium text-slate-500 dark:text-slate-400 mb-0.5">
                    Chamber Prefix (Any)
                  </label>
                  <div className="flex gap-1">
                    <input
                      type="text"
                      value={prefixDraft}
                      onChange={(e) => setPrefixDraft(e.target.value)}
                      placeholder="HH, MH, CH-…"
                      className="w-full px-2 py-1 text-[11px] font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const clean = prefixDraft.trim();
                        if (clean) onUpdateTemplateStyle({ nodePrefix: clean });
                      }}
                      className="px-2 py-1 text-[10.5px] font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 rounded hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors"
                    >
                      Set
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block text-[10.5px] font-medium text-slate-500 dark:text-slate-400 mb-0.5">
                    Reference Samples (Learn)
                  </label>
                  <select
                    value={
                      loadableRefs.some((r) => r.loadablePackage?.id === pkg.id) ? pkg.id : ''
                    }
                    onChange={(e) => {
                      const found = loadableRefs.find(
                        (r) => r.loadablePackage?.id === e.target.value
                      );
                      if (found?.loadablePackage) {
                        onLoadReferencePackage(
                          found.loadablePackage,
                          `Loaded ${found.name} reference sample (read-only inspiration).`
                        );
                      }
                    }}
                    className="w-full px-2 py-1.5 text-[11px] bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-blue-500"
                  >
                    <option value="">
                      {loadableRefs.length === 0
                        ? 'No references uploaded yet'
                        : 'Active Custom Project'}
                    </option>
                    {loadableRefs.map((bp) => (
                      <option key={bp.id} value={bp.loadablePackage!.id}>
                        Ref: {bp.name.split('—')[1]?.trim() || bp.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            {/* Disposable Multi-Project Workspace ("if I'm done with it, it is gone") */}
            {savedProjects.length > 0 && (
              <div className="border-t border-slate-200 dark:border-slate-800 pt-3.5 space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
                  <FolderKanban className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                  Saved Projects ({savedProjects.length})
                </div>
                <div className="space-y-1.5 max-h-32 overflow-y-auto pr-0.5">
                  {savedProjects.map((rec) => {
                    const isCurrent = rec.id === pkg.id;
                    return (
                      <div
                        key={rec.id}
                        className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded border text-[11px] transition-colors ${
                          isCurrent
                            ? 'bg-blue-50 dark:bg-blue-950/50 border-blue-200 dark:border-blue-800'
                            : 'bg-slate-50 dark:bg-slate-900/60 border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800/70'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => onLoadSavedProject(rec)}
                          className="text-left min-w-0 flex-1"
                        >
                          <div className="font-semibold text-slate-900 dark:text-white truncate">
                            {rec.projectTitle}
                          </div>
                          <div className="text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400 truncate">
                            {rec.clientName} · {rec.stage} · {(rec.routeMeters / 1000).toFixed(2)}km
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteSavedProject(rec.id)}
                          title="Done with project — delete permanently"
                          className="p-1 text-slate-400 dark:text-slate-500 hover:text-rose-600 dark:hover:text-rose-400 rounded transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Model Design Summary */}
            <div className="border-t border-slate-200 dark:border-slate-800 pt-3.5">
              <div className="flex items-center justify-between mb-1">
                <span className="text-xs font-semibold text-slate-900 dark:text-white">
                  Latest Model Output
                </span>
                <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {pkg.nodes.length} nodes · {pkg.routes.length} leg
                  {pkg.routes.length === 1 ? '' : 's'}
                </span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                {pkg.aiSummary ||
                  'Package ready. Use the prompt box below or the Engineering & BoQ tab to calculate drums, slacks, joint boxes, and QA fixes.'}
              </p>
            </div>

            {/* Suggested One-Click Engineering Commands */}
            <div className="border-t border-slate-200 dark:border-slate-800 pt-3.5">
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 mb-2">
                Engineering Commands
              </div>
              <div className="space-y-1.5">
                {QUICK_PROMPTS.map((cmd) => (
                  <button
                    key={cmd}
                    type="button"
                    disabled={isRefining}
                    onClick={() => onRefineWithPrompt(cmd)}
                    className="w-full text-left px-3 py-2 text-xs text-slate-700 dark:text-slate-200 bg-slate-50 dark:bg-slate-900/70 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-800 rounded-md transition-colors flex items-center justify-between gap-2 disabled:opacity-50"
                  >
                    <span className="leading-snug">{cmd}</span>
                    <ArrowRight className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 shrink-0" />
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Docked Natural-Language Engineering Prompt Bar */}
          <form
            onSubmit={handleSendPrompt}
            className="p-3.5 border-t border-slate-200 dark:border-slate-800/90 bg-slate-50 dark:bg-slate-900/60 shrink-0"
          >
            <label
              htmlFor="ai-prompt"
              className="block text-xs font-semibold text-slate-800 dark:text-slate-200 mb-1.5"
            >
              Instruct OSP Design Model
            </label>
            <textarea
              id="ai-prompt"
              rows={3}
              value={promptInput}
              onChange={(e) => setPromptInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSendPrompt(e);
                }
              }}
              placeholder="e.g. Add 32m thrustboring after HH03, change cable to 144F, set 3 chambers per sheet…"
              className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500 resize-none"
            />
            <button
              type="submit"
              disabled={!promptInput.trim() || isRefining}
              className="mt-2 w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 rounded-md hover:bg-blue-500 disabled:opacity-50 transition-colors"
            >
              {isRefining ? (
                <>
                  <Sparkles className="w-3.5 h-3.5 animate-spin" />
                  Designing Revision…
                </>
              ) : (
                <>
                  <Send className="w-3.5 h-3.5" />
                  Apply Design Instruction
                </>
              )}
            </button>
          </form>
        </div>
      ) : (
        /* MODE 2: Start Fresh Disposable Custom Project From KMZ / KML */
        <form
          onSubmit={handleTriggerGenerate}
          className="flex-1 overflow-y-auto p-4 space-y-4"
        >
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-xs font-semibold text-slate-900 dark:text-white">
                1. Upload Route File (.kmz or .kml)
              </span>
              <button
                type="button"
                onClick={handleLoadSampleKmz}
                className="text-[11px] font-semibold text-blue-700 dark:text-sky-400 hover:underline"
              >
                Load Sample KML
              </button>
            </div>

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragOver(true);
              }}
              onDragLeave={() => setIsDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragOver(false);
                const file = e.dataTransfer.files?.[0];
                if (file) handleFileSelected(file);
              }}
              onClick={() => fileInputRef.current?.click()}
              className={`border border-dashed rounded-lg p-4 text-center cursor-pointer transition-colors ${
                isDragOver
                  ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/40'
                  : 'border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 hover:border-slate-400 dark:hover:border-slate-500'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".kmz,.kml"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handleFileSelected(file);
                }}
              />
              {parsedKmz ? (
                <div className="space-y-1.5">
                  <FileUp className="w-5 h-5 text-blue-600 dark:text-sky-400 mx-auto" />
                  <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                    {parsedKmz.fileName}
                  </div>
                  <div className="text-[11px] font-mono text-slate-600 dark:text-slate-300 tabular-nums">
                    {(parsedKmz.totalLengthMeters / 1000).toFixed(2)} km ·{' '}
                    {parsedKmz.polylines.length} route
                    {parsedKmz.polylines.length === 1 ? '' : 's'} · {parsedKmz.placemarks.length}{' '}
                    pins
                  </div>
                  <div className="text-[10.5px] font-mono text-slate-500 dark:text-slate-400">
                    UTM {parsedKmz.coordinateSystem.utmZones.join('/')}
                    {parsedKmz.coordinateSystem.hemispheres.join('/')}
                    {parsedKmz.disconnectedRouteCount > 0
                      ? ` · ${parsedKmz.disconnectedRouteCount} disconnected`
                      : ''}
                  </div>
                  <div className="pt-1 flex items-center justify-center">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setParsedKmz(null);
                        setParseError(null);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-900 hover:bg-rose-100 dark:hover:bg-rose-900/60 transition-colors"
                    >
                      <X className="w-3 h-3" />
                      Remove KMZ
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-1">
                  <Upload className="w-5 h-5 text-slate-400 dark:text-slate-500 mx-auto" />
                  <div className="text-xs font-medium text-slate-700 dark:text-slate-200">
                    Drop Google Earth KMZ / KML here
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Clean per-project setup — zero fixed MTN/ICHIEM presets
                  </div>
                </div>
              )}
            </div>
            {parseError && (
              <p className="text-[11px] text-rose-700 dark:text-rose-400 mt-1.5">{parseError}</p>
            )}
          </div>

          <div className="space-y-3 border-t border-slate-200 dark:border-slate-800 pt-3.5">
            <span className="block text-xs font-semibold text-slate-900 dark:text-white">
              2. Custom Project Details &amp; Cable Spacing
            </span>

            <div className="grid grid-cols-2 gap-1.5">
              {(['LLD', 'AS-BUILT'] as DesignStage[]).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setTargetStage(st)}
                  className={`py-1.5 text-xs font-semibold rounded border transition-colors ${
                    targetStage === st
                      ? 'bg-slate-900 dark:bg-blue-600 text-white border-slate-900 dark:border-blue-600'
                      : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  {st === 'LLD' ? 'LLD Drawing' : 'As-Built Package'}
                </button>
              ))}
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                Project Title
              </label>
              <input
                type="text"
                value={projectTitle}
                onChange={(e) => setProjectTitle(e.target.value)}
                placeholder="e.g. Victoria Island Metro Backbone"
                className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Client / Operator
                </label>
                <input
                  type="text"
                  value={clientName}
                  onChange={(e) => setClientName(e.target.value)}
                  placeholder="Enter client name"
                  className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Contractor / Firm
                </label>
                <input
                  type="text"
                  value={contractor}
                  onChange={(e) => setContractor(e.target.value)}
                  placeholder="Enter contractor"
                  className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Spacing (m)
                </label>
                <input
                  type="number"
                  min={50}
                  max={2500}
                  step={10}
                  value={kmzSpacingMeters}
                  onChange={(e) => setKmzSpacingMeters(Number(e.target.value) || 480)}
                  className="w-full px-2 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md font-mono text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Per Sheet
                </label>
                <select
                  value={kmzChambersPerSheet}
                  onChange={(e) => setKmzChambersPerSheet(Number(e.target.value))}
                  className="w-full px-2 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md font-mono text-slate-900 dark:text-slate-100"
                >
                  <option value={2}>2</option>
                  <option value={3}>3</option>
                  <option value={4}>4</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Drum (m)
                </label>
                <input
                  type="number"
                  min={500}
                  max={6000}
                  step={500}
                  value={kmzDrumMeters}
                  onChange={(e) => setKmzDrumMeters(Number(e.target.value) || 3000)}
                  className="w-full px-2 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md font-mono text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Region / City
                </label>
                <input
                  type="text"
                  value={region}
                  onChange={(e) => setRegion(e.target.value)}
                  placeholder="Optional"
                  className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Chamber Prefix
                </label>
                <input
                  type="text"
                  value={kmzNodePrefix}
                  onChange={(e) => setKmzNodePrefix(e.target.value)}
                  placeholder="HH or MH"
                  className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md font-mono text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                Cable Specification
              </label>
              <input
                type="text"
                value={cableSpec}
                onChange={(e) => setCableSpec(e.target.value)}
                placeholder="e.g. GYFTY 96F G.652D"
                className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Title Block
                </label>
                <select
                  value={kmzTitleBlock}
                  onChange={(e) => setKmzTitleBlock(e.target.value as TitleBlockStyle)}
                  className="w-full px-2 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-blue-500"
                >
                  <option value="CUSTOM">Custom (Dynamic)</option>
                  <option value="MTN_BAYOBAB">Ref Layout A</option>
                  <option value="BAYOBAB_ICHIEM">Ref Layout B</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Strip Map Style
                </label>
                <select
                  value={kmzDraftingStyle}
                  onChange={(e) => setKmzDraftingStyle(e.target.value as DraftingStyle)}
                  className="w-full px-2 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-blue-500"
                >
                  <option value="VECTOR_URBAN">Urban Vector</option>
                  <option value="HIGHWAY_LONGHAUL">Highway Long-Haul</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                Field Survey / Crossing Notes (Optional)
              </label>
              <textarea
                rows={2}
                value={designBrief}
                onChange={(e) => setDesignBrief(e.target.value)}
                placeholder="e.g. Culvert GI crossings at river bridges, extra slack at highway junctions…"
                className="w-full px-2.5 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 resize-none focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={!parsedKmz || isGenerating}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-blue-600 rounded-md hover:bg-blue-500 disabled:opacity-50 transition-colors"
          >
            {isGenerating ? (
              <>
                <Sparkles className="w-4 h-4 animate-spin" />
                Generating GPS-True Package…
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" />
                Generate {targetStage} Drawing Package
              </>
            )}
          </button>
        </form>
      )}
    </aside>
  );
};
