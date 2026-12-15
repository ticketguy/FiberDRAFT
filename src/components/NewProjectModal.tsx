import React, { useRef, useState } from 'react';
import {
  FileJson,
  FilePlus2,
  FileUp,
  FolderOpen,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  DesignStage,
  DraftingStyle,
  EngineeringPackage,
  ParsedKmzData,
  TitleBlockStyle,
} from '../types/engineering';
import { parseKmzOrKmlFile, parseKmlString, SAMPLE_ENUGU_HLD_KML } from '../lib/kmzParser';
import { BlankProjectOptions, parseProjectArchiveJson } from '../lib/projectWorkspace';
import { KmzGenerationOptions } from './AiDirectorPanel';

type ModalMode = 'kmz' | 'blank' | 'archive';

interface NewProjectModalProps {
  isOpen: boolean;
  initialMode?: ModalMode;
  hasActiveProject: boolean;
  isGenerating: boolean;
  onClose: () => void;
  onCreateFromKmz: (
    kmz: ParsedKmzData,
    options: KmzGenerationOptions,
    openMode: 'new-tab' | 'replace-current',
    useAi: boolean
  ) => void;
  onCreateBlank: (options: BlankProjectOptions, openMode: 'new-tab' | 'replace-current') => void;
  onImportArchive: (pkg: EngineeringPackage, fileName: string, openMode: 'new-tab' | 'replace-current') => void;
}

export const NewProjectModal: React.FC<NewProjectModalProps> = ({
  isOpen,
  initialMode = 'kmz',
  hasActiveProject,
  isGenerating,
  onClose,
  onCreateFromKmz,
  onCreateBlank,
  onImportArchive,
}) => {
  const [mode, setMode] = useState<ModalMode>(initialMode);
  const [openMode, setOpenMode] = useState<'new-tab' | 'replace-current'>('new-tab');

  // KMZ state
  const kmzInputRef = useRef<HTMLInputElement | null>(null);
  const [parsedKmz, setParsedKmz] = useState<ParsedKmzData | null>(null);
  const [kmzError, setKmzError] = useState<string | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const [useAiDesign, setUseAiDesign] = useState(false);

  // Shared metadata fields (zero hardcoded client/contractor presets!)
  const [projectTitle, setProjectTitle] = useState('');
  const [clientName, setClientName] = useState('');
  const [contractorName, setContractorName] = useState('');
  const [region, setRegion] = useState('');
  const [fibreCode, setFibreCode] = useState('');
  const [cableSpec, setCableSpec] = useState('');
  const [stage, setStage] = useState<DesignStage>('LLD');
  const [draftingStyle, setDraftingStyle] = useState<DraftingStyle>('VECTOR_URBAN');
  const [titleBlockStyle, setTitleBlockStyle] = useState<TitleBlockStyle>('CUSTOM');
  const [nodePrefix, setNodePrefix] = useState('HH');
  const [brief, setBrief] = useState('');

  // Project Archive JSON state
  const archiveInputRef = useRef<HTMLInputElement | null>(null);
  const [archiveError, setArchiveError] = useState<string | null>(null);

  React.useEffect(() => {
    if (isOpen) {
      setMode(initialMode);
      setKmzError(null);
      setArchiveError(null);
    }
  }, [isOpen, initialMode]);

  if (!isOpen) return null;

  const handleKmzFile = async (file: File) => {
    setKmzError(null);
    try {
      const parsed = await parseKmzOrKmlFile(file);
      setParsedKmz(parsed);
      if (!projectTitle.trim()) {
        setProjectTitle(parsed.documentName || file.name.replace(/\.(kmz|kml)$/i, ''));
      }
    } catch (err) {
      setParsedKmz(null);
      setKmzError(err instanceof Error ? err.message : 'Unable to read KMZ/KML file.');
    }
  };

  const handleArchiveFile = async (file: File) => {
    setArchiveError(null);
    try {
      const raw = await file.text();
      const loadedPkg = parseProjectArchiveJson(raw);
      onImportArchive(loadedPkg, file.name, hasActiveProject ? openMode : 'new-tab');
      onClose();
    } catch (err) {
      setArchiveError(err instanceof Error ? err.message : 'Invalid project JSON file.');
    }
  };

  const handleSubmitKmz = (e: React.FormEvent) => {
    e.preventDefault();
    if (!parsedKmz) return;
    onCreateFromKmz(
      parsedKmz,
      {
        stage,
        cableSpec: cableSpec.trim(),
        region: region.trim() || 'PROJECT CORRIDOR',
        contractor: contractorName.trim() || 'OSP CONTRACTOR',
        projectTitle:
          projectTitle.trim() || parsedKmz.documentName || parsedKmz.fileName.replace(/\.(kmz|kml)$/i, ''),
        clientName: clientName.trim() || 'CLIENT',
        partnerName: contractorName.trim() || 'OSP CONTRACTOR',
        drawnBy: (contractorName.trim().split(/\s+/)[0] || 'ENG').toUpperCase(),
        brief: brief.trim(),
        titleBlockStyle,
        draftingStyle,
        nodePrefix: nodePrefix.trim() || 'HH',
        distributionStyle: draftingStyle === 'HIGHWAY_LONGHAUL' ? 'STACKED_WITH_LENGTHS' : 'INLINE',
      },
      hasActiveProject ? openMode : 'new-tab',
      useAiDesign
    );
    setParsedKmz(null);
    onClose();
  };

  const handleSubmitBlank = (e: React.FormEvent) => {
    e.preventDefault();
    onCreateBlank(
      {
        projectTitle,
        clientName,
        contractorName,
        region,
        fibreCode,
        stage,
        cableSpec,
      },
      hasActiveProject ? openMode : 'new-tab'
    );
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-3 sm:p-5"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0a0a0a] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-neutral-200 dark:border-neutral-800">
          <div>
            <h2 className="text-base font-bold text-neutral-900 dark:text-white">
              New Project or Import
            </h2>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
              Start fresh, load a KMZ/KML corridor, or restore a FibreDraft backup.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-900 dark:hover:text-white transition-colors"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode Tabs */}
        <div className="px-5 pt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex p-1 rounded-xl bg-neutral-100 dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800">
            <button
              type="button"
              onClick={() => setMode('kmz')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                mode === 'kmz'
                  ? 'bg-white dark:bg-neutral-800 text-neutral-900 dark:text-white shadow-xs'
                  : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
              }`}
            >
              <Upload className="w-3.5 h-3.5" />
              Import KMZ / KML
            </button>
            <button
              type="button"
              onClick={() => setMode('blank')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                mode === 'blank'
                  ? 'bg-white dark:bg-neutral-800 text-neutral-900 dark:text-white shadow-xs'
                  : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
              }`}
            >
              <FilePlus2 className="w-3.5 h-3.5" />
              Blank Workspace
            </button>
            <button
              type="button"
              onClick={() => setMode('archive')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                mode === 'archive'
                  ? 'bg-white dark:bg-neutral-800 text-neutral-900 dark:text-white shadow-xs'
                  : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
              }`}
            >
              <FileJson className="w-3.5 h-3.5" />
              Open Backup (.json)
            </button>
          </div>

          {hasActiveProject && (
            <div className="inline-flex items-center gap-1 text-[11px] bg-neutral-100 dark:bg-neutral-900 p-0.5 rounded-lg border border-neutral-200 dark:border-neutral-800">
              <button
                type="button"
                onClick={() => setOpenMode('new-tab')}
                className={`px-2 py-1 rounded-md font-semibold transition-colors ${
                  openMode === 'new-tab'
                    ? 'bg-white dark:bg-neutral-800 text-neutral-900 dark:text-white'
                    : 'text-neutral-500 dark:text-neutral-400'
                }`}
              >
                New Tab
              </button>
              <button
                type="button"
                onClick={() => setOpenMode('replace-current')}
                className={`px-2 py-1 rounded-md font-semibold transition-colors ${
                  openMode === 'replace-current'
                    ? 'bg-white dark:bg-neutral-800 text-neutral-900 dark:text-white'
                    : 'text-neutral-500 dark:text-neutral-400'
                }`}
              >
                Replace Active
              </button>
            </div>
          )}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5">
          {mode === 'kmz' && (
            <form onSubmit={handleSubmitKmz} className="space-y-4">
              {/* Drop Zone OR Loaded KMZ Card with instant Remove button */}
              {!parsedKmz ? (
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
                    if (file) void handleKmzFile(file);
                  }}
                  className={`rounded-xl border-2 border-dashed p-6 text-center transition-colors ${
                    isDragOver
                      ? 'border-blue-500 bg-blue-50/70 dark:bg-blue-950/30'
                      : 'border-neutral-300 dark:border-neutral-700 bg-neutral-50/80 dark:bg-neutral-950'
                  }`}
                >
                  <FileUp className="w-8 h-8 mx-auto text-neutral-400 mb-2" />
                  <p className="text-sm font-semibold text-neutral-800 dark:text-neutral-100">
                    Drop your Google Earth `.kmz` or `.kml` file here
                  </p>
                  <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">
                    Routes, sites, traced roads, crossings, and pinned landmarks are parsed independently.
                  </p>
                  <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => kmzInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-neutral-900 text-white hover:bg-neutral-800 dark:bg-white dark:text-black dark:hover:bg-neutral-200 transition-colors"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      Browse File
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const data = parseKmlString(SAMPLE_ENUGU_HLD_KML, 'Enugu_Cluster_4_HLD.kml');
                        setParsedKmz(data);
                        setProjectTitle('ENUGU CLUSTER 4 FIBER ROUTE');
                        setRegion('ENUGU REGION');
                      }}
                      className="px-3 py-2 rounded-lg text-xs font-semibold text-neutral-700 dark:text-neutral-300 border border-neutral-300 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors"
                    >
                      Try Sample KML
                    </button>
                  </div>
                  <input
                    ref={kmzInputRef}
                    type="file"
                    accept=".kmz,.kml"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleKmzFile(f);
                      e.target.value = '';
                    }}
                  />
                </div>
              ) : (
                <div className="rounded-xl border border-emerald-300 dark:border-emerald-900/70 bg-emerald-50/70 dark:bg-emerald-950/30 p-3.5 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-emerald-900 dark:text-emerald-300 truncate">
                      {parsedKmz.fileName}
                    </div>
                    <div className="text-[11px] font-mono text-emerald-800/80 dark:text-emerald-400/90 mt-1">
                      {(parsedKmz.totalLengthMeters / 1000).toFixed(2)} km · {parsedKmz.polylines.length} route
                      {parsedKmz.polylines.length === 1 ? '' : 's'} · {parsedKmz.placemarks.length} placemarks ·{' '}
                      {parsedKmz.roads.length} traced roads
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setParsedKmz(null);
                      setKmzError(null);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold text-rose-700 dark:text-rose-300 bg-white dark:bg-black border border-rose-200 dark:border-rose-900 hover:bg-rose-50 dark:hover:bg-rose-950/50 shrink-0 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Remove KMZ
                  </button>
                </div>
              )}

              {kmzError && (
                <div className="rounded-lg border border-rose-300 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
                  {kmzError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                    Project Title
                  </label>
                  <input
                    type="text"
                    value={projectTitle}
                    onChange={(e) => setProjectTitle(e.target.value)}
                    placeholder="e.g. Metro Ring Phase 2"
                    className="w-full h-9 px-3 rounded-lg text-xs bg-white dark:bg-black border border-neutral-300 dark:border-neutral-800 text-neutral-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                    Stage
                  </label>
                  <select
                    value={stage}
                    onChange={(e) => setStage(e.target.value as DesignStage)}
                    className="w-full h-9 px-3 rounded-lg text-xs bg-white dark:bg-black border border-neutral-300 dark:border-neutral-800 text-neutral-900 dark:text-white"
                  >
                    <option value="HLD">HLD (High-Level Design)</option>
                    <option value="LLD">LLD (Low-Level Design)</option>
                    <option value="AS-BUILT">AS-BUILT</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                    Client / Network Owner
                  </label>
                  <input
                    type="text"
                    value={clientName}
                    onChange={(e) => setClientName(e.target.value)}
                    placeholder="Optional client name"
                    className="w-full h-9 px-3 rounded-lg text-xs bg-white dark:bg-black border border-neutral-300 dark:border-neutral-800 text-neutral-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                    Contractor / Drawn By
                  </label>
                  <input
                    type="text"
                    value={contractorName}
                    onChange={(e) => setContractorName(e.target.value)}
                    placeholder="Optional contractor name"
                    className="w-full h-9 px-3 rounded-lg text-xs bg-white dark:bg-black border border-neutral-300 dark:border-neutral-800 text-neutral-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                    Region / Corridor
                  </label>
                  <input
                    type="text"
                    value={region}
                    onChange={(e) => setRegion(e.target.value)}
                    placeholder="e.g. Lagos Metro"
                    className="w-full h-9 px-3 rounded-lg text-xs bg-white dark:bg-black border border-neutral-300 dark:border-neutral-800 text-neutral-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                    Cable Spec (optional)
                  </label>
                  <input
                    type="text"
                    value={cableSpec}
                    onChange={(e) => setCableSpec(e.target.value)}
                    placeholder="Leave blank until approved, or specify"
                    className="w-full h-9 px-3 rounded-lg text-xs bg-white dark:bg-black border border-neutral-300 dark:border-neutral-800 text-neutral-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                    Drafting Style
                  </label>
                  <select
                    value={draftingStyle}
                    onChange={(e) => setDraftingStyle(e.target.value as DraftingStyle)}
                    className="w-full h-9 px-3 rounded-lg text-xs bg-white dark:bg-black border border-neutral-300 dark:border-neutral-800 text-neutral-900 dark:text-white"
                  >
                    <option value="VECTOR_URBAN">Urban Vector Corridor</option>
                    <option value="HIGHWAY_LONGHAUL">Highway Long-Haul</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                    Title Block &amp; Node Prefix
                  </label>
                  <div className="flex gap-2">
                    <select
                      value={titleBlockStyle}
                      onChange={(e) => setTitleBlockStyle(e.target.value as TitleBlockStyle)}
                      className="flex-1 h-9 px-2.5 rounded-lg text-xs bg-white dark:bg-black border border-neutral-300 dark:border-neutral-800 text-neutral-900 dark:text-white"
                    >
                      <option value="CUSTOM">Custom Clean</option>
                      <option value="MTN_BAYOBAB">MTN / Bayobab</option>
                      <option value="BAYOBAB_ICHIEM">Bayobab / ICHIEM</option>
                    </select>
                    <input
                      type="text"
                      value={nodePrefix}
                      onChange={(e) => setNodePrefix(e.target.value)}
                      className="w-16 h-9 px-2 rounded-lg text-xs font-mono text-center bg-white dark:bg-black border border-neutral-300 dark:border-neutral-800 text-neutral-900 dark:text-white"
                      aria-label="Node prefix"
                    />
                  </div>
                </div>
              </div>

              <label className="flex items-start gap-2.5 p-3 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-950 cursor-pointer">
                <input
                  type="checkbox"
                  checked={useAiDesign}
                  onChange={(e) => setUseAiDesign(e.target.checked)}
                  className="mt-0.5 rounded"
                />
                <div>
                  <div className="text-xs font-semibold text-neutral-900 dark:text-white flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-violet-500" />
                    Also run AI Director design pass on import
                  </div>
                  <div className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5">
                    Leave unchecked for instant 100% deterministic KMZ loading (recommended for clean raw imports).
                  </div>
                </div>
              </label>

              {useAiDesign && (
                <textarea
                  rows={2}
                  value={brief}
                  onChange={(e) => setBrief(e.target.value)}
                  placeholder="Optional design instructions for the AI pass..."
                  className="w-full p-3 rounded-lg text-xs bg-white dark:bg-black border border-neutral-300 dark:border-neutral-800 text-neutral-900 dark:text-white"
                />
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3.5 py-2 rounded-lg text-xs font-semibold text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!parsedKmz || isGenerating}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                >
                  <Upload className="w-3.5 h-3.5" />
                  {openMode === 'replace-current' && hasActiveProject
                    ? 'Load into Active Tab'
                    : 'Open Project in New Tab'}
                </button>
              </div>
            </form>
          )}

          {mode === 'blank' && (
            <form onSubmit={handleSubmitBlank} className="space-y-4">
              <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-950 p-3.5 text-xs text-neutral-600 dark:text-neutral-400">
                Creates an empty project tab with zero preloaded KMZ or demo routes. You can draw on the 3D Globe, import a KMZ later, or configure your Engineering Rule Profile first.
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                    Project Name
                  </label>
                  <input
                    type="text"
                    value={projectTitle}
                    onChange={(e) => setProjectTitle(e.target.value)}
                    placeholder="Untitled Fiber Project"
                    className="w-full h-9 px-3 rounded-lg text-xs bg-white dark:bg-black border border-neutral-300 dark:border-neutral-800 text-neutral-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                    Fibre / Route Code
                  </label>
                  <input
                    type="text"
                    value={fibreCode}
                    onChange={(e) => setFibreCode(e.target.value)}
                    placeholder="e.g. ROUTE-01"
                    className="w-full h-9 px-3 rounded-lg text-xs font-mono bg-white dark:bg-black border border-neutral-300 dark:border-neutral-800 text-neutral-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                    Client
                  </label>
                  <input
                    type="text"
                    value={clientName}
                    onChange={(e) => setClientName(e.target.value)}
                    placeholder="Client name"
                    className="w-full h-9 px-3 rounded-lg text-xs bg-white dark:bg-black border border-neutral-300 dark:border-neutral-800 text-neutral-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                    Contractor
                  </label>
                  <input
                    type="text"
                    value={contractorName}
                    onChange={(e) => setContractorName(e.target.value)}
                    placeholder="Contractor / Engineering team"
                    className="w-full h-9 px-3 rounded-lg text-xs bg-white dark:bg-black border border-neutral-300 dark:border-neutral-800 text-neutral-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                    Region
                  </label>
                  <input
                    type="text"
                    value={region}
                    onChange={(e) => setRegion(e.target.value)}
                    placeholder="Corridor region"
                    className="w-full h-9 px-3 rounded-lg text-xs bg-white dark:bg-black border border-neutral-300 dark:border-neutral-800 text-neutral-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                    Stage
                  </label>
                  <select
                    value={stage}
                    onChange={(e) => setStage(e.target.value as DesignStage)}
                    className="w-full h-9 px-3 rounded-lg text-xs bg-white dark:bg-black border border-neutral-300 dark:border-neutral-800 text-neutral-900 dark:text-white"
                  >
                    <option value="HLD">HLD</option>
                    <option value="LLD">LLD</option>
                    <option value="AS-BUILT">AS-BUILT</option>
                  </select>
                </div>
              </div>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3.5 py-2 rounded-lg text-xs font-semibold text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-neutral-900 text-white hover:bg-neutral-800 dark:bg-white dark:text-black dark:hover:bg-neutral-200 transition-colors"
                >
                  <FilePlus2 className="w-3.5 h-3.5" />
                  Create Blank Project
                </button>
              </div>
            </form>
          )}

          {mode === 'archive' && (
            <div className="space-y-4">
              <div className="rounded-xl border-2 border-dashed border-neutral-300 dark:border-neutral-700 bg-neutral-50/80 dark:bg-neutral-950 p-8 text-center">
                <FileJson className="w-8 h-8 mx-auto text-neutral-400 mb-2" />
                <p className="text-sm font-semibold text-neutral-900 dark:text-white">
                  Open a saved FibreDraft project backup (`.json`)
                </p>
                <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">
                  Restores all sheets, CAD edits, globe notes, rule profiles, and routes intact.
                </p>
                <button
                  type="button"
                  onClick={() => archiveInputRef.current?.click()}
                  className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-neutral-900 text-white hover:bg-neutral-800 dark:bg-white dark:text-black dark:hover:bg-neutral-200 transition-colors"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  Choose .json Backup
                </button>
                <input
                  ref={archiveInputRef}
                  type="file"
                  accept=".json,application/json"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleArchiveFile(f);
                    e.target.value = '';
                  }}
                />
              </div>
              {archiveError && (
                <div className="rounded-lg border border-rose-300 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
                  {archiveError}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
