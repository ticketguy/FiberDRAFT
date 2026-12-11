import React, { useRef, useState } from 'react';
import {
  ArrowRight,
  FileUp,
  RotateCcw,
  Send,
  Sparkles,
  Upload,
} from 'lucide-react';
import {
  DesignStage,
  DistributionStyle,
  DraftingStyle,
  EngineeringPackage,
  NodePrefix,
  ParsedKmzData,
  TitleBlockStyle,
} from '../types/engineering';
import { parseKmzOrKmlFile, parseKmlString, SAMPLE_ENUGU_HLD_KML } from '../lib/kmzParser';
import { REFERENCE_BLUEPRINTS } from '../data/referenceCorpus';

export interface TemplateStylePatch {
  titleBlockStyle?: TitleBlockStyle;
  draftingStyle?: DraftingStyle;
  nodePrefix?: NodePrefix;
  distributionStyle?: DistributionStyle;
}

interface AiDirectorPanelProps {
  pkg: EngineeringPackage;
  isGenerating: boolean;
  isRefining: boolean;
  statusMessage: string | null;
  errorMessage: string | null;
  canUndo: boolean;
  onUndo: () => void;
  onGenerateFromKmz: (
    kmz: ParsedKmzData,
    options: {
      stage: DesignStage;
      spacingMeters: number;
      cableSpec: string;
      region: string;
      contractor: string;
      brief: string;
      titleBlockStyle: TitleBlockStyle;
      draftingStyle: DraftingStyle;
      nodePrefix: NodePrefix;
      distributionStyle: DistributionStyle;
    },
    sourceFile?: File
  ) => void;
  onRefineWithPrompt: (instruction: string) => void;
  onLoadReferencePackage: (pkg: EngineeringPackage, label: string) => void;
  onChangeStage: (stage: DesignStage) => void;
  onUpdateTemplateStyle: (patch: TemplateStylePatch) => void;
}

const QUICK_PROMPTS = [
  'Fix all QA discrepancies and standardize cover sheet region',
  'Switch to Bayobab + ICHIEM Highway Long-Haul template with stacked Sheet 4',
  'Add a 12m Culvert Crossing (Ø110mm GI Pipe) after the 2nd handhole',
  'Re-paginate strip maps to 3 handholes per sheet',
];

export const AiDirectorPanel: React.FC<AiDirectorPanelProps> = ({
  pkg,
  isGenerating,
  isRefining,
  statusMessage,
  errorMessage,
  canUndo,
  onUndo,
  onGenerateFromKmz,
  onRefineWithPrompt,
  onLoadReferencePackage,
  onChangeStage,
  onUpdateTemplateStyle,
}) => {
  const [activeMode, setActiveMode] = useState<'director' | 'kmz'>('director');
  const [promptInput, setPromptInput] = useState('');

  // KMZ Generator intake state
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [parsedKmz, setParsedKmz] = useState<ParsedKmzData | null>(null);
  const [sourceKmzFile, setSourceKmzFile] = useState<File | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [targetStage, setTargetStage] = useState<DesignStage>('AS-BUILT');
  const [spacingMeters, setSpacingMeters] = useState<number>(500);
  const [cableSpec, setCableSpec] = useState<string>('GYFTY 96F G.652D');
  const [region, setRegion] = useState<string>('ASABA / DELTA REGION');
  const [contractor, setContractor] = useState<string>('ICHIEM Nigeria Limited');
  const [kmzTitleBlock, setKmzTitleBlock] = useState<TitleBlockStyle>('BAYOBAB_ICHIEM');
  const [kmzDraftingStyle, setKmzDraftingStyle] = useState<DraftingStyle>('VECTOR_URBAN');
  const [kmzNodePrefix, setKmzNodePrefix] = useState<NodePrefix>('MH');
  const [designBrief, setDesignBrief] = useState<string>('');
  const [isDragOver, setIsDragOver] = useState(false);

  const loadableRefs = REFERENCE_BLUEPRINTS.filter((b) => Boolean(b.loadablePackage));

  const handleFileSelected = async (file: File) => {
    setParseError(null);
    try {
      const data = await parseKmzOrKmlFile(file);
      setParsedKmz(data);
      setSourceKmzFile(file);
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Unable to parse file.');
      setParsedKmz(null);
      setSourceKmzFile(null);
    }
  };

  const handleLoadSampleKmz = () => {
    setParseError(null);
    setSourceKmzFile(null);
    const data = parseKmlString(SAMPLE_ENUGU_HLD_KML, 'Enugu_Cluster_4_HLD.kml');
    setParsedKmz(data);
    setRegion('ENUGU REGION');
    setDesignBrief(
      'Design full FTTS As-Built package matching Bayobab + ICHIEM standard with 500m spacing, joint closures every ~2.5km, and expressway thrustboring / culvert crossings.'
    );
  };

  const handleTriggerGenerate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!parsedKmz) return;
    onGenerateFromKmz(parsedKmz, {
      stage: targetStage,
      spacingMeters,
      cableSpec,
      region,
      contractor,
      brief: designBrief,
      titleBlockStyle: kmzTitleBlock,
      draftingStyle: kmzDraftingStyle,
      nodePrefix: kmzNodePrefix,
      distributionStyle:
        kmzDraftingStyle === 'HIGHWAY_LONGHAUL' ? 'STACKED_WITH_LENGTHS' : 'INLINE',
    }, sourceKmzFile || undefined);
  };

  const handleSendPrompt = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = promptInput.trim();
    if (!trimmed || isRefining) return;
    onRefineWithPrompt(trimmed);
    setPromptInput('');
  };

  const currentTitleBlock: TitleBlockStyle = pkg.meta.titleBlockStyle || 'MTN_BAYOBAB';
  const currentDraftingStyle: DraftingStyle = pkg.meta.draftingStyle || 'VECTOR_URBAN';
  const currentPrefix: NodePrefix = pkg.meta.nodePrefix || 'HH';

  return (
    <aside className="w-[348px] shrink-0 bg-white border-l border-slate-200 flex flex-col h-full overflow-hidden no-print">
      {/* Mode Switch Header */}
      <div className="p-3.5 border-b border-slate-200 shrink-0">
        <div className="grid grid-cols-2 p-0.5 bg-slate-100 rounded-md border border-slate-200">
          <button
            type="button"
            onClick={() => setActiveMode('director')}
            className={`px-2.5 py-1.5 text-xs font-semibold rounded transition-colors whitespace-nowrap ${
              activeMode === 'director'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            AI Design Director
          </button>
          <button
            type="button"
            onClick={() => setActiveMode('kmz')}
            className={`px-2.5 py-1.5 text-xs font-semibold rounded transition-colors whitespace-nowrap ${
              activeMode === 'kmz'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            New From KMZ
          </button>
        </div>
      </div>

      {/* Live Status / Error Banner */}
      {(statusMessage || errorMessage) && (
        <div
          className={`px-4 py-2.5 text-xs border-b shrink-0 ${
            errorMessage
              ? 'bg-red-50 text-red-800 border-red-200'
              : 'bg-blue-50 text-blue-900 border-blue-200'
          }`}
        >
          {errorMessage || statusMessage}
        </div>
      )}

      {/* MODE 1: AI Design Director */}
      {activeMode === 'director' ? (
        <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            {/* Active Stage Switch */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-semibold text-slate-800">
                  Drawing Package Stage
                </label>
                {canUndo && (
                  <button
                    type="button"
                    onClick={onUndo}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 hover:text-slate-900"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Undo
                  </button>
                )}
              </div>
              <div className="grid grid-cols-3 p-0.5 bg-slate-100 rounded-md border border-slate-200">
                {(['HLD', 'LLD', 'AS-BUILT'] as DesignStage[]).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => onChangeStage(st)}
                    className={`py-1.5 text-[11px] font-semibold rounded transition-colors whitespace-nowrap ${
                      pkg.meta.stage === st
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>

            {/* Live CAD Template Controls (Learned from the 9 Real Reference PDFs) */}
            <div className="border-t border-slate-200 pt-3.5 space-y-2.5">
              <span className="block text-xs font-semibold text-slate-800">
                CAD Template Standard
              </span>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10.5px] font-medium text-slate-500 mb-1">
                    Title Block
                  </label>
                  <select
                    value={currentTitleBlock}
                    onChange={(e) =>
                      onUpdateTemplateStyle({
                        titleBlockStyle: e.target.value as TitleBlockStyle,
                      })
                    }
                    className="w-full px-2 py-1.5 text-[11px] bg-white border border-slate-300 rounded-md font-medium"
                  >
                    <option value="MTN_BAYOBAB">MTN + Bayobab</option>
                    <option value="BAYOBAB_ICHIEM">Bayobab + ICHIEM</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[10.5px] font-medium text-slate-500 mb-1">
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
                    className="w-full px-2 py-1.5 text-[11px] bg-white border border-slate-300 rounded-md font-medium"
                  >
                    <option value="VECTOR_URBAN">Urban Vector</option>
                    <option value="HIGHWAY_LONGHAUL">Highway Long-Haul</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10.5px] font-medium text-slate-500 mb-1">
                    Chamber Prefix
                  </label>
                  <select
                    value={currentPrefix}
                    onChange={(e) =>
                      onUpdateTemplateStyle({ nodePrefix: e.target.value as NodePrefix })
                    }
                    className="w-full px-2 py-1.5 text-[11px] font-mono bg-white border border-slate-300 rounded-md"
                  >
                    <option value="HH">HH (Ogbaku/Umuahia)</option>
                    <option value="MH">MH (Kwale/Nkpor)</option>
                    <option value="EO-">EO- (Obiaruku)</option>
                    <option value="JE-">JE- (Warri Jeddo)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[10.5px] font-medium text-slate-500 mb-1">
                    Reference Blueprint
                  </label>
                  <select
                    value={pkg.id}
                    onChange={(e) => {
                      const found = loadableRefs.find(
                        (r) => r.loadablePackage?.id === e.target.value
                      );
                      if (found?.loadablePackage) {
                        onLoadReferencePackage(
                          found.loadablePackage,
                          `Switched canvas to ${found.name} reference template.`
                        );
                      }
                    }}
                    className="w-full px-2 py-1.5 text-[11px] bg-white border border-slate-300 rounded-md"
                  >
                    {!loadableRefs.some((r) => r.loadablePackage?.id === pkg.id) && (
                      <option value={pkg.id}>Custom KMZ Project</option>
                    )}
                    {loadableRefs.map((bp) => (
                      <option key={bp.id} value={bp.loadablePackage!.id}>
                        {bp.name.split('—')[1]?.trim() || bp.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            {/* Model Design Summary */}
            <div className="border-t border-slate-200 pt-3.5">
              <div className="flex items-center justify-between mb-1">
                <span className="text-xs font-semibold text-slate-900">
                  Latest Model Output
                </span>
                <span className="text-[11px] font-mono text-slate-500">
                  {pkg.nodes.length} nodes · {pkg.routes.length} leg{pkg.routes.length === 1 ? '' : 's'}
                </span>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                {pkg.aiSummary ||
                  'Package compiled and ready. Use the prompt box below to instruct the model to redesign crossings, templates, cable specs, or QA fixes.'}
              </p>
            </div>

            {/* Suggested One-Click Engineering Commands */}
            <div className="border-t border-slate-200 pt-3.5">
              <div className="text-xs font-semibold text-slate-800 mb-2">
                Engineering Commands
              </div>
              <div className="space-y-1.5">
                {QUICK_PROMPTS.map((cmd) => (
                  <button
                    key={cmd}
                    type="button"
                    disabled={isRefining}
                    onClick={() => onRefineWithPrompt(cmd)}
                    className="w-full text-left px-3 py-2 text-xs text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-md transition-colors flex items-center justify-between gap-2 disabled:opacity-50"
                  >
                    <span className="leading-snug">{cmd}</span>
                    <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Docked Natural-Language Engineering Prompt Bar */}
          <form
            onSubmit={handleSendPrompt}
            className="p-3.5 border-t border-slate-200 bg-slate-50 shrink-0"
          >
            <label
              htmlFor="ai-prompt"
              className="block text-xs font-semibold text-slate-800 mb-1.5"
            >
              Instruct Calibrated OSP Model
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
              placeholder="e.g. Switch to Bayobab-ICHIEM, add 43m highway road crossing after MH02, change cable to 144F…"
              className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 resize-none"
            />
            <button
              type="submit"
              disabled={!promptInput.trim() || isRefining}
              className="mt-2 w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-50 transition-colors"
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
        /* MODE 2: Upload KMZ / KML (HLD) -> Auto-Generate LLD or As-Built */
        <form
          onSubmit={handleTriggerGenerate}
          className="flex-1 overflow-y-auto p-4 space-y-4"
        >
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-xs font-semibold text-slate-900">
                1. Upload HLD File (.kmz or .kml)
              </span>
              <button
                type="button"
                onClick={handleLoadSampleKmz}
                className="text-[11px] font-semibold text-blue-700 hover:underline"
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
                  ? 'border-blue-600 bg-blue-50'
                  : 'border-slate-300 bg-slate-50 hover:border-slate-400'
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
                <div className="space-y-1">
                  <FileUp className="w-5 h-5 text-blue-700 mx-auto" />
                  <div className="text-xs font-semibold text-slate-900 truncate">
                    {parsedKmz.fileName}
                  </div>
                  <div className="text-[11px] font-mono text-slate-600 tabular-nums">
                    {(parsedKmz.totalLengthMeters / 1000).toFixed(2)} km ·{' '}
                    {parsedKmz.polylines.length} route{parsedKmz.polylines.length === 1 ? '' : 's'} ·{' '}
                    {parsedKmz.placemarks.length} pins
                  </div>
                  <div className="text-[10.5px] font-mono text-slate-500">
                    UTM {parsedKmz.coordinateSystem.utmZones.join('/')}
                    {parsedKmz.coordinateSystem.hemispheres.join('/')}
                    {parsedKmz.disconnectedRouteCount > 0
                      ? ` · ${parsedKmz.disconnectedRouteCount} disconnected leg${parsedKmz.disconnectedRouteCount === 1 ? '' : 's'}`
                      : ''}
                    {parsedKmz.parseDiagnostics.length > 0
                      ? ` · ${parsedKmz.parseDiagnostics.length} diagnostic${parsedKmz.parseDiagnostics.length === 1 ? '' : 's'}`
                      : ''}
                  </div>
                </div>
              ) : (
                <div className="space-y-1">
                  <Upload className="w-5 h-5 text-slate-400 mx-auto" />
                  <div className="text-xs font-medium text-slate-700">
                    Drop Google Earth KMZ / KML here
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Extracts true GPS polylines, sites, and manholes automatically
                  </div>
                </div>
              )}
            </div>
            {parseError && (
              <p className="text-[11px] text-red-700 mt-1.5">{parseError}</p>
            )}
          </div>

          <div className="space-y-3 border-t border-slate-200 pt-3.5">
            <span className="block text-xs font-semibold text-slate-900">
              2. Target CAD Template &amp; Standards
            </span>

            <div className="grid grid-cols-2 gap-1.5">
              {(['LLD', 'AS-BUILT'] as DesignStage[]).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setTargetStage(st)}
                  className={`py-1.5 text-xs font-semibold rounded border transition-colors ${
                    targetStage === st
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {st === 'LLD' ? 'LLD Drawing' : 'As-Built Package'}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Title Block
                </label>
                <select
                  value={kmzTitleBlock}
                  onChange={(e) => {
                    const tb = e.target.value as TitleBlockStyle;
                    setKmzTitleBlock(tb);
                    setContractor(
                      tb === 'BAYOBAB_ICHIEM'
                        ? 'ICHIEM Nigeria Limited'
                        : 'Epath Project Nigeria'
                    );
                  }}
                  className="w-full px-2 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                >
                  <option value="BAYOBAB_ICHIEM">Bayobab + ICHIEM</option>
                  <option value="MTN_BAYOBAB">MTN + Bayobab</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Strip Map Style
                </label>
                <select
                  value={kmzDraftingStyle}
                  onChange={(e) => setKmzDraftingStyle(e.target.value as DraftingStyle)}
                  className="w-full px-2 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                >
                  <option value="VECTOR_URBAN">Urban Vector</option>
                  <option value="HIGHWAY_LONGHAUL">Highway Long-Haul</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Spacing (m)
                </label>
                <select
                  value={spacingMeters}
                  onChange={(e) => setSpacingMeters(Number(e.target.value))}
                  className="w-full px-2 py-1.5 text-xs bg-white border border-slate-300 rounded-md font-mono"
                >
                  <option value={250}>250m (Dense Urban)</option>
                  <option value={500}>500m (Urban Standard)</option>
                  <option value={1000}>1000m (Suburban/Hwy)</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Chamber Prefix
                </label>
                <select
                  value={kmzNodePrefix}
                  onChange={(e) => setKmzNodePrefix(e.target.value as NodePrefix)}
                  className="w-full px-2 py-1.5 text-xs bg-white border border-slate-300 rounded-md font-mono"
                >
                  <option value="MH">MH (MH01..)</option>
                  <option value="HH">HH (HH01..)</option>
                  <option value="EO-">EO- (EO-01..)</option>
                  <option value="JE-">JE- (JE-01..)</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Region
                </label>
                <input
                  type="text"
                  value={region}
                  onChange={(e) => setRegion(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Cable Spec
                </label>
                <input
                  type="text"
                  value={cableSpec}
                  onChange={(e) => setCableSpec(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md font-mono"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Field Survey / Crossing Instructions (Optional)
              </label>
              <textarea
                rows={3}
                value={designBrief}
                onChange={(e) => setDesignBrief(e.target.value)}
                placeholder="e.g. Include culvert crossings with 110mm GI pipe at river bridges, joint boxes every 2.5km…"
                className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-md resize-none focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={!parsedKmz || isGenerating}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-50 transition-colors"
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
