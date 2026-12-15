import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  BookOpen,
  Check,
  Clock,
  Copy,
  Eye,
  FileJson,
  FilePlus2,
  FolderOpen,
  Layers,
  Lock,
  MapPin,
  Paperclip,
  Plus,
  RotateCcw,
  Route,
  Search,
  ShieldCheck,
  Trash2,
  Unlock,
  Upload,
  X,
} from 'lucide-react';
import {
  DesignStage,
  EngineeringPackage,
  ParsedKmzData,
  SavedProjectRecord,
} from '../types/engineering';
import { parseKmzOrKmlFile } from '../lib/kmzParser';
import { OpenProjectTab, parseProjectArchiveJson } from '../lib/projectWorkspace';
import { ManagedReferenceRecord } from '../lib/referenceLibrary';
import { getImmutableReferenceBlob } from '../lib/referenceBlobStore';

interface ProjectHubViewProps {
  openTabs: OpenProjectTab[];
  activeTabId: string | null;
  savedProjects: SavedProjectRecord[];
  managedReferences: ManagedReferenceRecord[];
  hiddenBuiltInRefCount: number;
  onOpenNewProjectModal: (mode: 'kmz' | 'blank' | 'archive') => void;
  onOpenAddReferenceModal: () => void;
  onSelectTab: (tabId: string) => void;
  onCloseTab: (tabId: string) => void;
  onOpenSavedProject: (record: SavedProjectRecord) => void;
  onDuplicateSavedProject: (record: SavedProjectRecord) => void;
  onExportSavedProjectJson: (record: SavedProjectRecord) => void;
  onDeleteSavedProject: (projectId: string) => void;
  onOpenReferenceRecord: (record: ManagedReferenceRecord) => void;
  onRemoveReference: (id: string) => void;
  onToggleReferencePermanent: (id: string) => void;
  onAttachKmzToReference: (id: string, kmz: ParsedKmzData) => void;
  onRemoveKmzFromReference: (id: string) => void;
  onRestoreDefaultReferences: () => void;
  onClearAllReferences?: () => void;
  onQuickDropKmz: (kmz: ParsedKmzData) => void;
  onQuickDropArchive: (pkg: EngineeringPackage, fileName: string) => void;
}

function formatRelativeDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Recently';
  const diffMs = Date.now() - date.getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export const ProjectHubView: React.FC<ProjectHubViewProps> = ({
  openTabs,
  activeTabId,
  savedProjects,
  managedReferences,
  hiddenBuiltInRefCount,
  onOpenNewProjectModal,
  onOpenAddReferenceModal,
  onSelectTab,
  onCloseTab,
  onOpenSavedProject,
  onDuplicateSavedProject,
  onExportSavedProjectJson,
  onDeleteSavedProject,
  onOpenReferenceRecord,
  onRemoveReference,
  onToggleReferencePermanent,
  onAttachKmzToReference,
  onRemoveKmzFromReference,
  onRestoreDefaultReferences,
  onClearAllReferences,
  onQuickDropKmz,
  onQuickDropArchive,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [stageFilter, setStageFilter] = useState<'ALL' | DesignStage>('ALL');
  const [refFilter, setRefFilter] = useState<'ALL' | 'PERMANENT' | 'REMOVABLE'>('ALL');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmDeleteRefId, setConfirmDeleteRefId] = useState<string | null>(null);
  const [confirmClearAllRefs, setConfirmClearAllRefs] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const [dropError, setDropError] = useState<string | null>(null);
  const [previewRef, setPreviewRef] = useState<ManagedReferenceRecord | null>(null);
  const [previewBlobUrl, setPreviewBlobUrl] = useState<string | null>(null);
  const [previewMimeType, setPreviewMimeType] = useState<string | null>(null);
  const [previewJsonText, setPreviewJsonText] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;
    setPreviewBlobUrl(null);
    setPreviewMimeType(null);
    setPreviewJsonText(null);

    if (!previewRef) return;

    const loadOriginal = async () => {
      if (previewRef.designBlobId) {
        const stored = await getImmutableReferenceBlob(previewRef.designBlobId);
        if (!active) return;
        if (stored) {
          setPreviewMimeType(stored.mimeType);
          if (
            stored.mimeType.includes('json') ||
            previewRef.designFileName?.toLowerCase().endsWith('.json')
          ) {
            const text = await stored.blob.text();
            if (active) setPreviewJsonText(text);
            return;
          }
          createdUrl = URL.createObjectURL(stored.blob);
          setPreviewBlobUrl(createdUrl);
          return;
        }
      }
      if (previewRef.designAssetUrl && active) {
        setPreviewBlobUrl(previewRef.designAssetUrl);
        setPreviewMimeType(previewRef.designMimeType || null);
      }
    };

    void loadOriginal();

    return () => {
      active = false;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [previewRef]);

  const quickFileRef = useRef<HTMLInputElement | null>(null);
  const pairKmzInputRef = useRef<HTMLInputElement | null>(null);
  const [pairingRefId, setPairingRefId] = useState<string | null>(null);

  const filteredProjects = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return savedProjects.filter((rec) => {
      if (stageFilter !== 'ALL' && rec.stage !== stageFilter) return false;
      if (!q) return true;
      return (
        rec.projectTitle.toLowerCase().includes(q) ||
        rec.clientName.toLowerCase().includes(q) ||
        rec.region.toLowerCase().includes(q) ||
        rec.stage.toLowerCase().includes(q)
      );
    });
  }, [savedProjects, searchQuery, stageFilter]);

  const filteredReferences = useMemo(() => {
    return managedReferences.filter((rec) => {
      if (refFilter === 'PERMANENT') return rec.isPermanent;
      if (refFilter === 'REMOVABLE') return !rec.isPermanent;
      return true;
    });
  }, [managedReferences, refFilter]);

  const handleQuickFile = async (file: File) => {
    setDropError(null);
    const lower = file.name.toLowerCase();
    try {
      if (lower.endsWith('.kmz') || lower.endsWith('.kml')) {
        const parsed = await parseKmzOrKmlFile(file);
        onQuickDropKmz(parsed);
      } else if (lower.endsWith('.json')) {
        const raw = await file.text();
        const pkg = parseProjectArchiveJson(raw);
        onQuickDropArchive(pkg, file.name);
      } else {
        setDropError('Unsupported file type. Drop a .kmz, .kml, or .fibredraft.json backup file.');
      }
    } catch (err) {
      setDropError(err instanceof Error ? err.message : 'Unable to read dropped file.');
    }
  };

  const handlePairKmzFile = async (file: File) => {
    if (!pairingRefId) return;
    setDropError(null);
    try {
      const parsed = await parseKmzOrKmlFile(file);
      onAttachKmzToReference(pairingRefId, parsed);
    } catch (err) {
      setDropError(err instanceof Error ? err.message : 'Unable to parse KMZ/KML file.');
    } finally {
      setPairingRefId(null);
    }
  };

  return (
    <div className="flex-1 h-full overflow-y-auto bg-neutral-50 dark:bg-black text-neutral-900 dark:text-neutral-100">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-9 space-y-8">
        {/* Top Hero & Quick Start Actions */}
        <section className="flex flex-col lg:flex-row lg:items-end justify-between gap-5 pb-6 border-b border-neutral-200 dark:border-neutral-900">
          <div>
            <p className="text-[11px] font-mono uppercase tracking-[0.2em] text-blue-600 dark:text-sky-400 font-semibold mb-1.5">
              FibreDraft Workspace
            </p>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-neutral-950 dark:text-white font-[Plus_Jakarta_Sans]">
              Projects &amp; CAD Studio
            </h1>
            <p className="text-xs sm:text-sm text-neutral-600 dark:text-neutral-400 mt-1.5 max-w-2xl">
              Manage multiple fiber corridors in parallel tabs, import fresh KMZ/KML files, save or restore project backups, and curate your own reference design + KMZ library.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => onOpenNewProjectModal('kmz')}
              className="inline-flex items-center gap-2 h-10 px-4 rounded-xl text-xs font-semibold bg-blue-600 text-white hover:bg-blue-500 shadow-sm transition-colors"
            >
              <Upload className="w-4 h-4" />
              Import KMZ / KML
            </button>
            <button
              type="button"
              onClick={() => onOpenNewProjectModal('blank')}
              className="inline-flex items-center gap-2 h-10 px-4 rounded-xl text-xs font-semibold bg-neutral-900 text-white hover:bg-neutral-800 dark:bg-white dark:text-black dark:hover:bg-neutral-200 transition-colors"
            >
              <FilePlus2 className="w-4 h-4" />
              New Blank Project
            </button>
            <button
              type="button"
              onClick={() => onOpenNewProjectModal('archive')}
              className="inline-flex items-center gap-2 h-10 px-3.5 rounded-xl text-xs font-semibold bg-white dark:bg-[#0c0c0c] text-neutral-800 dark:text-neutral-200 border border-neutral-200 dark:border-neutral-800 hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors"
            >
              <FileJson className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              Open .json Backup
            </button>
          </div>
        </section>

        {/* Instant Drag-and-Drop Strip */}
        <section>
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
              if (file) void handleQuickFile(file);
            }}
            className={`rounded-2xl border border-dashed px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
              isDragOver
                ? 'border-blue-500 bg-blue-50/80 dark:bg-blue-950/30'
                : 'border-neutral-300 dark:border-neutral-800 bg-white dark:bg-[#080808]'
            }`}
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 flex items-center justify-center shrink-0">
                <FolderOpen className="w-4 h-4 text-neutral-600 dark:text-neutral-300" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-neutral-900 dark:text-white">
                  Quick Drop — Open `.kmz`, `.kml`, or `.fibredraft.json` directly in a new tab
                </div>
                <div className="text-[11px] text-neutral-500 dark:text-neutral-400">
                  Zero locked defaults. Every file opens in its own independent tab you can edit, clear, or close anytime.
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => quickFileRef.current?.click()}
              className="self-start sm:self-auto shrink-0 px-3 py-1.5 rounded-lg text-xs font-semibold border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 text-neutral-800 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
            >
              Browse File
            </button>
            <input
              ref={quickFileRef}
              type="file"
              accept=".kmz,.kml,.json,application/json"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleQuickFile(f);
                e.target.value = '';
              }}
            />
          </div>
          {dropError && (
            <div className="mt-2 rounded-xl border border-rose-300 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 px-3.5 py-2 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between gap-2">
              <span>{dropError}</span>
              <button
                type="button"
                onClick={() => setDropError(null)}
                className="p-0.5 hover:opacity-75"
                aria-label="Dismiss error"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </section>

        {/* Open Workspace Tabs */}
        {openTabs.length > 0 && (
          <section className="space-y-3">
            <h2 className="text-xs font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 flex items-center gap-2">
              <Layers className="w-3.5 h-3.5" />
              Open Tabs ({openTabs.length})
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {openTabs.map((tab) => {
                const isCurrent = tab.tabId === activeTabId;
                const km =
                  (tab.pkg.kmzOriginalLengthMeters ??
                    tab.pkg.routes.reduce((s, r) => s + (r.lengthMeters || 0), 0)) / 1000;
                return (
                  <div
                    key={tab.tabId}
                    className={`group rounded-2xl border p-4 transition-colors flex flex-col justify-between gap-3 ${
                      isCurrent
                        ? 'border-blue-500/70 bg-blue-50/40 dark:bg-blue-950/20'
                        : 'border-neutral-200 dark:border-neutral-800/90 bg-white dark:bg-[#0a0a0a] hover:border-neutral-300 dark:hover:border-neutral-700'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => onSelectTab(tab.tabId)}
                        className="text-left min-w-0 flex-1"
                      >
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-bold text-neutral-950 dark:text-white truncate">
                            {tab.pkg.meta.projectTitle || 'Untitled Project'}
                          </span>
                          {tab.isDirty && (
                            <span
                              className="w-2 h-2 rounded-full bg-amber-500 shrink-0"
                              title="Unsaved changes"
                            />
                          )}
                        </div>
                        <div className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate mt-0.5">
                          {tab.pkg.meta.clientName || 'Custom'} · {tab.pkg.meta.region || 'Unassigned'}
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => onCloseTab(tab.tabId)}
                        title="Close project tab"
                        aria-label="Close project tab"
                        className="p-1.5 rounded-lg text-neutral-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 dark:hover:text-rose-400 transition-colors shrink-0"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-neutral-100 dark:border-neutral-900">
                      <div className="flex items-center gap-2 text-[11px] font-mono text-neutral-600 dark:text-neutral-400">
                        <span className="px-1.5 py-0.5 rounded bg-neutral-100 dark:bg-neutral-900 font-bold text-[10px] text-neutral-800 dark:text-neutral-200">
                          {tab.pkg.meta.stage}
                        </span>
                        <span>{km.toFixed(2)} km</span>
                        <span>·</span>
                        <span>{tab.pkg.nodes.length} nodes</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => onSelectTab(tab.tabId)}
                        className="text-xs font-semibold text-blue-600 dark:text-sky-400 hover:underline"
                      >
                        Resume →
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Saved Projects Library */}
        <section className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <h2 className="text-xs font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
              Saved Projects ({savedProjects.length})
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 sm:flex-initial">
                <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search saved projects..."
                  className="h-9 w-full sm:w-56 pl-8 pr-3 rounded-xl text-xs bg-white dark:bg-[#0a0a0a] border border-neutral-200 dark:border-neutral-800 text-neutral-900 dark:text-white placeholder:text-neutral-400 focus:outline-none focus:border-blue-500"
                />
              </div>
              <div className="inline-flex p-0.5 rounded-xl bg-neutral-200/70 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
                {(['ALL', 'HLD', 'LLD', 'AS-BUILT'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStageFilter(st)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors ${
                      stageFilter === st
                        ? 'bg-white dark:bg-neutral-800 text-neutral-950 dark:text-white shadow-xs'
                        : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-950 dark:hover:text-white'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {filteredProjects.length === 0 ? (
            <div className="rounded-2xl border border-neutral-200 dark:border-neutral-900 bg-white dark:bg-[#080808] p-10 text-center">
              <p className="text-sm font-semibold text-neutral-800 dark:text-neutral-200">
                {savedProjects.length === 0
                  ? 'No saved projects in your library yet'
                  : 'No projects match your filter'}
              </p>
              <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1 max-w-md mx-auto">
                {savedProjects.length === 0
                  ? 'Import a KMZ or start a blank workspace, then hit Save (Ctrl+S) anytime to keep snapshots here.'
                  : 'Try clearing the search query or switching the stage filter back to ALL.'}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
              {filteredProjects.map((rec) => {
                const isConfirming = confirmDeleteId === rec.id;
                return (
                  <div
                    key={rec.id}
                    className="rounded-2xl border border-neutral-200 dark:border-neutral-800/90 bg-white dark:bg-[#0a0a0a] p-4 flex flex-col justify-between gap-3.5 hover:border-neutral-300 dark:hover:border-neutral-700 transition-colors"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="text-sm font-bold text-neutral-950 dark:text-white leading-snug line-clamp-2">
                          {rec.projectTitle}
                        </h3>
                        <span className="shrink-0 px-2 py-0.5 rounded-md text-[10px] font-mono font-bold bg-neutral-100 dark:bg-neutral-900 text-neutral-700 dark:text-neutral-300 border border-neutral-200 dark:border-neutral-800">
                          {rec.stage}
                        </span>
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-neutral-500 dark:text-neutral-400">
                        <span className="truncate">{rec.clientName}</span>
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="w-3 h-3" />
                          {rec.region}
                        </span>
                      </div>
                      <div className="mt-3 grid grid-cols-3 gap-2 rounded-xl bg-neutral-50 dark:bg-black border border-neutral-100 dark:border-neutral-900 px-3 py-2 text-[11px] font-mono">
                        <div>
                          <div className="text-[9.5px] uppercase text-neutral-400">Route</div>
                          <div className="font-bold text-neutral-900 dark:text-neutral-100">
                            {(rec.routeMeters / 1000).toFixed(2)} km
                          </div>
                        </div>
                        <div>
                          <div className="text-[9.5px] uppercase text-neutral-400">Nodes</div>
                          <div className="font-bold text-neutral-900 dark:text-neutral-100">
                            {rec.nodeCount}
                          </div>
                        </div>
                        <div>
                          <div className="text-[9.5px] uppercase text-neutral-400">Saved</div>
                          <div className="font-semibold text-neutral-700 dark:text-neutral-300 truncate">
                            {formatRelativeDate(rec.updatedAt)}
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-neutral-100 dark:border-neutral-900">
                      <button
                        type="button"
                        onClick={() => onOpenSavedProject(rec)}
                        className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-neutral-900 text-white hover:bg-neutral-800 dark:bg-white dark:text-black dark:hover:bg-neutral-200 transition-colors"
                      >
                        Open in Tab
                      </button>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => onDuplicateSavedProject(rec)}
                          title="Duplicate project"
                          aria-label="Duplicate project"
                          className="p-1.5 rounded-lg text-neutral-500 hover:text-neutral-900 hover:bg-neutral-100 dark:text-neutral-400 dark:hover:text-white dark:hover:bg-neutral-900 transition-colors"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onExportSavedProjectJson(rec)}
                          title="Export .fibredraft.json backup"
                          aria-label="Export project JSON"
                          className="p-1.5 rounded-lg text-neutral-500 hover:text-neutral-900 hover:bg-neutral-100 dark:text-neutral-400 dark:hover:text-white dark:hover:bg-neutral-900 transition-colors"
                        >
                          <Archive className="w-3.5 h-3.5" />
                        </button>

                        {isConfirming ? (
                          <div className="inline-flex items-center gap-1 bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-800 rounded-lg px-1.5 py-0.5">
                            <button
                              type="button"
                              onClick={() => {
                                onDeleteSavedProject(rec.id);
                                setConfirmDeleteId(null);
                              }}
                              className="inline-flex items-center gap-0.5 text-[10.5px] font-bold text-rose-700 dark:text-rose-300 px-1"
                            >
                              <Check className="w-3 h-3" />
                              Delete
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="text-neutral-500 hover:text-neutral-900 dark:hover:text-white p-0.5"
                              aria-label="Cancel delete"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(rec.id)}
                            title="Delete saved project"
                            aria-label="Delete saved project"
                            className="p-1.5 rounded-lg text-neutral-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:text-rose-400 dark:hover:bg-rose-950/50 transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Reference Designs & Paired KMZs Library (Permanent Core + Removable/Custom) */}
        <section className="space-y-4 pt-4 border-t border-neutral-200 dark:border-neutral-900">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-xs font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 flex items-center gap-2">
                <BookOpen className="w-3.5 h-3.5" />
                Reference Designs &amp; Paired KMZs ({managedReferences.length})
              </h2>
              <p className="text-[11px] text-neutral-500 dark:text-neutral-500 mt-0.5">
                Every uploaded reference design is preserved verbatim (read-only) and never modified when used in new designs.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex p-0.5 rounded-xl bg-neutral-200/70 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
                {(
                  [
                    { id: 'ALL', label: 'All' },
                    { id: 'PERMANENT', label: 'Permanent' },
                    { id: 'REMOVABLE', label: 'Removable' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setRefFilter(tab.id)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors ${
                      refFilter === tab.id
                        ? 'bg-white dark:bg-neutral-800 text-neutral-950 dark:text-white shadow-xs'
                        : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-950 dark:hover:text-white'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {hiddenBuiltInRefCount > 0 && (
                <button
                  type="button"
                  onClick={onRestoreDefaultReferences}
                  className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-[11px] font-semibold border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0c0c0c] text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors"
                  title="Restore removed built-in reference samples"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Restore ({hiddenBuiltInRefCount})
                </button>
              )}

              {onClearAllReferences && managedReferences.length > 0 && (
                confirmClearAllRefs ? (
                  <div className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-800">
                    <span className="text-[11px] font-semibold text-rose-700 dark:text-rose-300">
                      Delete all {managedReferences.length}?
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        onClearAllReferences();
                        setConfirmClearAllRefs(false);
                      }}
                      className="inline-flex items-center gap-0.5 text-[11px] font-bold text-rose-700 dark:text-rose-200 px-1.5 py-0.5 rounded bg-rose-200/70 dark:bg-rose-900/70 hover:bg-rose-300/70"
                    >
                      <Check className="w-3 h-3" />
                      Confirm
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClearAllRefs(false)}
                      className="text-neutral-500 hover:text-neutral-900 dark:hover:text-white p-0.5"
                      aria-label="Cancel delete all references"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmClearAllRefs(true)}
                    className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-[11px] font-semibold border border-rose-200 dark:border-rose-900/70 bg-white dark:bg-[#0c0c0c] text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
                    title="Delete all uploaded references and their paired KMZs"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete All
                  </button>
                )
              )}

              <button
                type="button"
                onClick={onOpenAddReferenceModal}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-semibold bg-neutral-900 text-white hover:bg-neutral-800 dark:bg-white dark:text-black dark:hover:bg-neutral-200 transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Reference
              </button>
            </div>
          </div>

          {/* Hidden shared file input for 1-click pairing a KMZ onto any reference card */}
          <input
            ref={pairKmzInputRef}
            type="file"
            accept=".kmz,.kml"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handlePairKmzFile(f);
              e.target.value = '';
            }}
          />

          {filteredReferences.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-neutral-300 dark:border-neutral-800 bg-white dark:bg-[#080808] p-10 text-center space-y-3">
              <div className="mx-auto w-10 h-10 rounded-xl bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 flex items-center justify-center">
                <BookOpen className="w-5 h-5 text-neutral-500 dark:text-neutral-400" />
              </div>
              <div>
                <p className="text-sm font-semibold text-neutral-900 dark:text-white">
                  {managedReferences.length === 0
                    ? 'Reference Library is empty'
                    : 'No references match this filter'}
                </p>
                <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1 max-w-md mx-auto">
                  {managedReferences.length === 0
                    ? 'All previous references have been deleted. Upload your clean, uncorrupted reference designs (PDF, HTML, JSON, images) and optional paired KMZ files — every upload is locked read-only verbatim.'
                    : 'Switch the filter back to All to see your uploaded references.'}
                </p>
              </div>
              {managedReferences.length === 0 && (
                <button
                  type="button"
                  onClick={onOpenAddReferenceModal}
                  className="inline-flex items-center gap-2 h-9 px-4 rounded-xl text-xs font-semibold bg-blue-600 text-white hover:bg-blue-500 transition-colors"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Upload New Reference Design
                </button>
              )}
            </div>
          ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
            {filteredReferences.map((ref) => {
              const isConfirmingRef = confirmDeleteRefId === ref.id;
              const canDelete = !ref.isPermanent;

              return (
                <div
                  key={ref.id}
                  className="rounded-2xl border border-neutral-200/90 dark:border-neutral-800/90 bg-white dark:bg-[#090909] p-4 flex flex-col justify-between gap-3 hover:border-neutral-300 dark:hover:border-neutral-700 transition-colors"
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-neutral-950 dark:text-white leading-snug line-clamp-2">
                          {ref.name}
                        </div>
                        <div className="text-[10.5px] text-neutral-500 dark:text-neutral-400 mt-0.5 truncate">
                          {ref.region} · {ref.fibreCode}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {ref.isPermanent && (
                          <span
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[9.5px] font-bold uppercase tracking-wide bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-900"
                            title={
                              ref.isBuiltIn
                                ? 'Permanent core reference standard'
                                : 'Locked custom reference (click unlock to make removable)'
                            }
                          >
                            <Lock className="w-2.5 h-2.5" />
                            Permanent
                          </span>
                        )}
                        <span className="px-1.5 py-0.5 rounded-md text-[9.5px] font-mono font-bold bg-neutral-100 dark:bg-neutral-900 text-neutral-600 dark:text-neutral-300">
                          {ref.stage}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 text-[11px] font-mono text-neutral-500 dark:text-neutral-400">
                      <Route className="w-3 h-3 shrink-0" />
                      <span>{(ref.totalRouteMeters / 1000).toFixed(2)} km</span>
                      <span>·</span>
                      <span>{ref.nodeCount} nodes</span>
                      <span>·</span>
                      <span>{ref.sheetCount} sheets</span>
                    </div>

                    {/* Paired KMZ Status Strip */}
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      {ref.kmzFileName ? (
                        <span className="inline-flex items-center gap-1 max-w-full px-2 py-0.5 rounded-md text-[10.5px] font-mono bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-900/70">
                          <Paperclip className="w-3 h-3 shrink-0" />
                          <span className="truncate max-w-[150px]" title={ref.kmzFileName}>
                            {ref.kmzFileName}
                          </span>
                          <button
                            type="button"
                            onClick={() => onRemoveKmzFromReference(ref.id)}
                            title="Unpair KMZ from this reference"
                            aria-label="Unpair KMZ"
                            className="ml-0.5 text-emerald-700/70 hover:text-rose-600 dark:text-emerald-300/70 dark:hover:text-rose-400"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setPairingRefId(ref.id);
                            pairKmzInputRef.current?.click();
                          }}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] font-semibold border border-dashed border-neutral-300 dark:border-neutral-700 text-neutral-600 dark:text-neutral-400 hover:border-blue-500 hover:text-blue-600 dark:hover:text-sky-400 transition-colors"
                        >
                          <Paperclip className="w-3 h-3" />
                          Pair KMZ
                        </button>
                      )}

                      {(ref.designBlobId || ref.designAssetUrl) && (
                        <button
                          type="button"
                          onClick={() => setPreviewRef(ref)}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] font-semibold bg-neutral-100 dark:bg-neutral-900 text-neutral-700 dark:text-neutral-300 hover:bg-neutral-200 dark:hover:bg-neutral-800 transition-colors"
                          title={`Preview exact untouched original: ${ref.designFileName || 'reference drawing'}`}
                        >
                          <Eye className="w-3 h-3" />
                          View Original
                        </button>
                      )}

                      <span
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-900/70"
                        title={
                          ref.designSha256
                            ? `Immutable original file · SHA-256 ${ref.designSha256.slice(0, 12)}…`
                            : 'Stored read-only — never edited or overwritten'
                        }
                      >
                        <ShieldCheck className="w-2.5 h-2.5" />
                        Read-Only
                      </span>
                    </div>
                  </div>

                  {/* Card Footer Actions */}
                  <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-neutral-100 dark:border-neutral-900">
                    <button
                      type="button"
                      onClick={() => onOpenReferenceRecord(ref)}
                      title="Creates a separate working copy in a new tab — this original reference stays 100% untouched"
                      className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-neutral-900 text-white hover:bg-neutral-800 dark:bg-neutral-100 dark:text-black dark:hover:bg-white transition-colors"
                    >
                      Use Copy in New Tab
                    </button>

                    <div className="flex items-center gap-1">
                      {/* Allow locking / unlocking custom references */}
                      {!ref.isBuiltIn && (
                        <button
                          type="button"
                          onClick={() => onToggleReferencePermanent(ref.id)}
                          title={
                            ref.isPermanent
                              ? 'Unlock so this reference can be removed'
                              : 'Lock as permanent reference'
                          }
                          aria-label={ref.isPermanent ? 'Unlock reference' : 'Lock reference'}
                          className="p-1.5 rounded-lg text-neutral-400 hover:text-amber-600 hover:bg-amber-50 dark:hover:text-amber-300 dark:hover:bg-amber-950/50 transition-colors"
                        >
                          {ref.isPermanent ? (
                            <Unlock className="w-3.5 h-3.5" />
                          ) : (
                            <Lock className="w-3.5 h-3.5" />
                          )}
                        </button>
                      )}

                      {canDelete ? (
                        isConfirmingRef ? (
                          <div className="inline-flex items-center gap-1 bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-800 rounded-lg px-1.5 py-0.5">
                            <button
                              type="button"
                              onClick={() => {
                                onRemoveReference(ref.id);
                                setConfirmDeleteRefId(null);
                              }}
                              className="inline-flex items-center gap-0.5 text-[10.5px] font-bold text-rose-700 dark:text-rose-300 px-1"
                              title="Removes reference design and its paired KMZ together"
                            >
                              <Check className="w-3 h-3" />
                              Remove
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteRefId(null)}
                              className="text-neutral-500 hover:text-neutral-900 dark:hover:text-white p-0.5"
                              aria-label="Cancel remove"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteRefId(ref.id)}
                            title="Remove reference design and its paired KMZ together"
                            aria-label="Remove reference"
                            className="p-1.5 rounded-lg text-neutral-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:text-rose-400 dark:hover:bg-rose-950/50 transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )
                      ) : (
                        <span
                          className="inline-flex items-center gap-1 text-[10px] text-neutral-400 px-1"
                          title="Core permanent reference"
                        >
                          <Clock className="w-3 h-3" />
                          Core
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
          )}
        </section>
      </div>

      {/* In-App Read-Only Reference Original Preview Modal (exact unmodified file, avoids window.open) */}
      {previewRef && (previewBlobUrl || previewJsonText) && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-3 sm:p-6"
          onClick={() => setPreviewRef(null)}
        >
          <div
            className="w-full max-w-5xl h-[85vh] flex flex-col rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0a0a0a] overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-neutral-200 dark:border-neutral-800">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold text-neutral-950 dark:text-white truncate">
                    {previewRef.name}
                  </span>
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-900 shrink-0">
                    <ShieldCheck className="w-3 h-3" />
                    Untouched Original · Read-Only
                  </span>
                </div>
                <div className="text-[11px] font-mono text-neutral-500 truncate mt-0.5">
                  {previewRef.designFileName || previewRef.fibreCode}
                  {previewRef.designSha256 ? ` · SHA-256 ${previewRef.designSha256.slice(0, 12)}` : ''}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPreviewRef(null)}
                className="p-1.5 rounded-lg text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-900"
                aria-label="Close preview"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 bg-neutral-100 dark:bg-black overflow-hidden">
              {previewJsonText !== null ? (
                <pre className="w-full h-full overflow-auto p-4 text-[11px] font-mono text-neutral-800 dark:text-neutral-200 bg-neutral-50 dark:bg-[#050505]">
                  {previewJsonText}
                </pre>
              ) : previewBlobUrl &&
                (previewMimeType?.startsWith('image/') ||
                  previewBlobUrl.startsWith('data:image/')) ? (
                <div className="w-full h-full flex items-center justify-center p-4 overflow-auto">
                  <img
                    src={previewBlobUrl}
                    alt={previewRef.name}
                    className="max-w-full max-h-full object-contain rounded-lg shadow-lg"
                  />
                </div>
              ) : previewBlobUrl ? (
                <iframe
                  src={previewBlobUrl}
                  title={previewRef.name}
                  className="w-full h-full border-0 bg-white"
                />
              ) : null}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
