import React, { useRef, useState } from 'react';
import {
  BookOpen,
  FileCode2,
  FileUp,
  FolderOpen,
  Layers,
  Lock,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { DesignStage, EngineeringPackage, ParsedKmzData } from '../types/engineering';
import { buildBaselineFromKmz, parseKmzOrKmlFile } from '../lib/kmzParser';
import {
  createBlankEngineeringPackage,
  OpenProjectTab,
  parseProjectArchiveJson,
} from '../lib/projectWorkspace';
import { NewReferenceInput } from '../lib/referenceLibrary';
import { saveImmutableReferenceBlob } from '../lib/referenceBlobStore';

interface AddReferenceModalProps {
  isOpen: boolean;
  openTabs: OpenProjectTab[];
  onClose: () => void;
  onAddReference: (input: NewReferenceInput) => void;
}

export const AddReferenceModal: React.FC<AddReferenceModalProps> = ({
  isOpen,
  openTabs,
  onClose,
  onAddReference,
}) => {
  const [sourceMode, setSourceMode] = useState<'files' | 'open-tab'>('files');
  const [selectedTabId, setSelectedTabId] = useState<string>(openTabs[0]?.tabId || '');

  // Paired KMZ file
  const kmzInputRef = useRef<HTMLInputElement | null>(null);
  const [parsedKmz, setParsedKmz] = useState<ParsedKmzData | null>(null);
  const [kmzError, setKmzError] = useState<string | null>(null);

  // Paired Reference Design file (.fibredraft.json, .pdf, .html, image) — stored verbatim
  const designInputRef = useRef<HTMLInputElement | null>(null);
  const [designRawFile, setDesignRawFile] = useState<File | null>(null);
  const [designFileName, setDesignFileName] = useState<string | undefined>(undefined);
  const [designAssetUrl, setDesignAssetUrl] = useState<string | undefined>(undefined);
  const [designJsonPkg, setDesignJsonPkg] = useState<EngineeringPackage | null>(null);
  const [designError, setDesignError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Metadata
  const [name, setName] = useState('');
  const [region, setRegion] = useState('');
  const [fibreCode, setFibreCode] = useState('');
  const [stage, setStage] = useState<DesignStage>('AS-BUILT');
  const [notes, setNotes] = useState('');
  const [isPermanent, setIsPermanent] = useState(false);

  React.useEffect(() => {
    if (isOpen) {
      setSelectedTabId(openTabs[0]?.tabId || '');
      setKmzError(null);
      setDesignError(null);
    }
  }, [isOpen, openTabs]);

  if (!isOpen) return null;

  const resetForm = () => {
    setParsedKmz(null);
    setKmzError(null);
    setDesignRawFile(null);
    setDesignFileName(undefined);
    setDesignAssetUrl(undefined);
    setDesignJsonPkg(null);
    setDesignError(null);
    setName('');
    setRegion('');
    setFibreCode('');
    setStage('AS-BUILT');
    setNotes('');
    setIsPermanent(false);
    setSaving(false);
  };

  const handleKmzUpload = async (file: File) => {
    setKmzError(null);
    try {
      const parsed = await parseKmzOrKmlFile(file);
      setParsedKmz(parsed);
      if (!name.trim()) {
        setName(parsed.documentName || file.name.replace(/\.(kmz|kml)$/i, ''));
      }
    } catch (err) {
      setParsedKmz(null);
      setKmzError(err instanceof Error ? err.message : 'Unable to parse KMZ/KML file.');
    }
  };

  const handleDesignUpload = async (file: File) => {
    setDesignError(null);
    const lower = file.name.toLowerCase();
    try {
      // Keep the exact original File object so unmodified bytes are archived in IndexedDB
      setDesignRawFile(file);
      if (lower.endsWith('.json')) {
        const raw = await file.text();
        const loadedPkg = parseProjectArchiveJson(raw);
        setDesignJsonPkg(loadedPkg);
        setDesignFileName(file.name);
        setDesignAssetUrl(undefined);
        if (!name.trim()) setName(loadedPkg.meta.projectTitle || file.name.replace(/\.json$/i, ''));
        if (!region.trim()) setRegion(loadedPkg.meta.region || '');
        if (!fibreCode.trim()) setFibreCode(loadedPkg.meta.fibreCode || '');
        setStage(loadedPkg.meta.stage);
      } else {
        // PDF, HTML, SVG, PNG, JPG reference blueprint stored byte-for-byte in IndexedDB
        setDesignJsonPkg(null);
        setDesignFileName(file.name);
        if (!name.trim()) {
          setName(file.name.replace(/\.[^.]+$/, ''));
        }
        // Keep lightweight inline dataUrl fallback only for very small files (<512KB);
        // full original file (any size) is always saved verbatim in IndexedDB on submit.
        if (file.size <= 512 * 1024) {
          const dataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () =>
              typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Read error'));
            reader.onerror = () => reject(new Error('Failed to read reference design file.'));
            reader.readAsDataURL(file);
          });
          setDesignAssetUrl(dataUrl);
        } else {
          setDesignAssetUrl(undefined);
        }
      }
    } catch (err) {
      setDesignRawFile(null);
      setDesignError(err instanceof Error ? err.message : 'Unable to read design file.');
    }
  };

  const canSubmit =
    sourceMode === 'open-tab'
      ? Boolean(openTabs.find((t) => t.tabId === selectedTabId))
      : Boolean(parsedKmz || designJsonPkg || designFileName);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit || saving) return;
    setSaving(true);

    try {
      let pkg: EngineeringPackage;
      if (sourceMode === 'open-tab') {
        const tab = openTabs.find((t) => t.tabId === selectedTabId);
        if (!tab) return;
        pkg = JSON.parse(JSON.stringify(tab.pkg));
      } else if (designJsonPkg) {
        // Keep the uploaded JSON package 100% untouched
        pkg = JSON.parse(JSON.stringify(designJsonPkg));
      } else if (parsedKmz) {
        pkg = buildBaselineFromKmz(parsedKmz, {
          stage,
          cableSpec: '',
          region: region.trim() || 'REFERENCE CORRIDOR',
          contractor: 'REFERENCE DESIGN',
          projectTitle:
            name.trim() || parsedKmz.documentName || parsedKmz.fileName.replace(/\.(kmz|kml)$/i, ''),
          clientName: 'REFERENCE',
          partnerName: 'REFERENCE DESIGN',
          drawnBy: 'REF',
          titleBlockStyle: 'CUSTOM',
          draftingStyle: 'VECTOR_URBAN',
          nodePrefix: 'HH',
          distributionStyle: 'INLINE',
        });
      } else {
        pkg = createBlankEngineeringPackage({
          projectTitle: name.trim() || designFileName || 'Reference Design',
          region: region.trim() || 'Reference Corridor',
          fibreCode: fibreCode.trim(),
          stage,
        });
      }

      // Persist the exact uploaded original file bytes in IndexedDB so it is never altered or dropped
      let designBlobId: string | undefined;
      let designMimeType: string | undefined;
      let designSha256: string | undefined;
      if (sourceMode === 'files' && designRawFile) {
        designBlobId = `ref-blob-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const stored = await saveImmutableReferenceBlob(designBlobId, designRawFile);
        designMimeType = stored.mimeType;
        designSha256 = stored.sha256;
      }

      onAddReference({
        name: name.trim() || pkg.meta.projectTitle || 'Custom Reference Design',
        region: region.trim() || pkg.meta.region,
        fibreCode: fibreCode.trim() || pkg.meta.fibreCode,
        stage,
        notes,
        isPermanent,
        pkg,
        kmzData: parsedKmz || undefined,
        kmzFileName: parsedKmz?.fileName,
        designFileName,
        designAssetUrl,
        designBlobId,
        designMimeType,
        designSha256,
      });

      resetForm();
      onClose();
    } finally {
      setSaving(false);
    }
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
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-900 flex items-center justify-center text-blue-600 dark:text-sky-400">
              <BookOpen className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-bold text-neutral-950 dark:text-white">
                Add Reference Design &amp; KMZ Pair
              </h2>
              <p className="text-xs text-neutral-500 dark:text-neutral-400">
                Uploaded reference designs are stored read-only and never modified — even when used in new projects.
              </p>
            </div>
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

        {/* Source Switch */}
        {openTabs.length > 0 && (
          <div className="px-5 pt-4">
            <div className="inline-flex p-1 rounded-xl bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
              <button
                type="button"
                onClick={() => setSourceMode('files')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  sourceMode === 'files'
                    ? 'bg-white dark:bg-neutral-800 text-neutral-950 dark:text-white shadow-xs'
                    : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-950 dark:hover:text-white'
                }`}
              >
                <Upload className="w-3.5 h-3.5" />
                Upload Design + KMZ
              </button>
              <button
                type="button"
                onClick={() => {
                  setSourceMode('open-tab');
                  const tab = openTabs.find((t) => t.tabId === selectedTabId) || openTabs[0];
                  if (tab && !name.trim()) {
                    setName(tab.pkg.meta.projectTitle);
                    setRegion(tab.pkg.meta.region);
                    setFibreCode(tab.pkg.meta.fibreCode);
                    setStage(tab.pkg.meta.stage);
                  }
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  sourceMode === 'open-tab'
                    ? 'bg-white dark:bg-neutral-800 text-neutral-950 dark:text-white shadow-xs'
                    : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-950 dark:hover:text-white'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                Save Open Project as Reference
              </button>
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-5 space-y-4">
          {sourceMode === 'open-tab' ? (
            <div>
              <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1.5">
                Choose Open Project Tab
              </label>
              <select
                value={selectedTabId}
                onChange={(e) => {
                  setSelectedTabId(e.target.value);
                  const found = openTabs.find((t) => t.tabId === e.target.value);
                  if (found) {
                    setName(found.pkg.meta.projectTitle);
                    setRegion(found.pkg.meta.region);
                    setFibreCode(found.pkg.meta.fibreCode);
                    setStage(found.pkg.meta.stage);
                  }
                }}
                className="w-full h-9 px-3 rounded-lg text-xs bg-white dark:bg-black border border-neutral-300 dark:border-neutral-800 text-neutral-900 dark:text-white"
              >
                {openTabs.map((tab) => (
                  <option key={tab.tabId} value={tab.tabId}>
                    {tab.pkg.meta.projectTitle} ({tab.pkg.meta.stage} · {tab.pkg.nodes.length} nodes)
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* Slot 1: Reference Design File */}
              <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-950 p-3.5 flex flex-col justify-between gap-2.5">
                <div>
                  <div className="text-xs font-bold text-neutral-900 dark:text-white flex items-center gap-1.5">
                    <FileCode2 className="w-3.5 h-3.5 text-violet-500" />
                    Reference Design File
                  </div>
                  <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5">
                    `.fibredraft.json`, `.pdf`, `.html`, or drawing image
                  </p>
                </div>

                {designFileName ? (
                  <div className="rounded-lg border border-violet-300 dark:border-violet-900/70 bg-violet-50/70 dark:bg-violet-950/30 p-2.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[11px] font-bold text-violet-900 dark:text-violet-200 truncate">
                        {designFileName}
                      </div>
                      <div className="text-[10px] text-violet-700 dark:text-violet-400">
                        {designJsonPkg
                          ? `${designJsonPkg.nodes.length} nodes loaded`
                          : 'Attached as reference sheet'}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setDesignRawFile(null);
                        setDesignFileName(undefined);
                        setDesignAssetUrl(undefined);
                        setDesignJsonPkg(null);
                      }}
                      className="p-1 rounded text-rose-600 dark:text-rose-400 hover:bg-rose-100 dark:hover:bg-rose-950/50"
                      title="Remove design file"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => designInputRef.current?.click()}
                    className="w-full py-2.5 px-3 rounded-lg border border-dashed border-neutral-300 dark:border-neutral-700 hover:border-neutral-400 dark:hover:border-neutral-600 text-xs font-semibold text-neutral-700 dark:text-neutral-300 flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    Attach Design File
                  </button>
                )}
                <input
                  ref={designInputRef}
                  type="file"
                  accept=".json,.pdf,.html,.htm,.svg,.png,.jpg,.jpeg"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleDesignUpload(f);
                    e.target.value = '';
                  }}
                />
                {designError && (
                  <p className="text-[11px] text-rose-600 dark:text-rose-400">{designError}</p>
                )}
              </div>

              {/* Slot 2: Paired KMZ / KML File */}
              <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-950 p-3.5 flex flex-col justify-between gap-2.5">
                <div>
                  <div className="text-xs font-bold text-neutral-900 dark:text-white flex items-center gap-1.5">
                    <FileUp className="w-3.5 h-3.5 text-emerald-500" />
                    Paired Route KMZ / KML
                  </div>
                  <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5">
                    Linked to this reference and removed with it
                  </p>
                </div>

                {parsedKmz ? (
                  <div className="rounded-lg border border-emerald-300 dark:border-emerald-900/70 bg-emerald-50/70 dark:bg-emerald-950/30 p-2.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[11px] font-bold text-emerald-900 dark:text-emerald-200 truncate">
                        {parsedKmz.fileName}
                      </div>
                      <div className="text-[10px] font-mono text-emerald-700 dark:text-emerald-400">
                        {(parsedKmz.totalLengthMeters / 1000).toFixed(2)} km ·{' '}
                        {parsedKmz.polylines.length} routes
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setParsedKmz(null);
                        setKmzError(null);
                      }}
                      className="p-1 rounded text-rose-600 dark:text-rose-400 hover:bg-rose-100 dark:hover:bg-rose-950/50"
                      title="Remove KMZ"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => kmzInputRef.current?.click()}
                    className="w-full py-2.5 px-3 rounded-lg border border-dashed border-neutral-300 dark:border-neutral-700 hover:border-neutral-400 dark:hover:border-neutral-600 text-xs font-semibold text-neutral-700 dark:text-neutral-300 flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    Attach KMZ / KML
                  </button>
                )}
                <input
                  ref={kmzInputRef}
                  type="file"
                  accept=".kmz,.kml"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleKmzUpload(f);
                    e.target.value = '';
                  }}
                />
                {kmzError && (
                  <p className="text-[11px] text-rose-600 dark:text-rose-400">{kmzError}</p>
                )}
              </div>
            </div>
          )}

          {/* Optional KMZ attachment when saving from Open Tab */}
          {sourceMode === 'open-tab' && (
            <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-950 p-3 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-neutral-900 dark:text-white">
                  {parsedKmz ? `Paired KMZ: ${parsedKmz.fileName}` : 'Attach paired KMZ / KML (optional)'}
                </div>
                <div className="text-[11px] text-neutral-500 dark:text-neutral-400">
                  {parsedKmz
                    ? `${(parsedKmz.totalLengthMeters / 1000).toFixed(2)} km · loads automatically on the 3D Globe`
                    : 'Bundle the raw KMZ alongside this project reference'}
                </div>
              </div>
              {parsedKmz ? (
                <button
                  type="button"
                  onClick={() => setParsedKmz(null)}
                  className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-900 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                >
                  Remove KMZ
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => kmzInputRef.current?.click()}
                  className="px-3 py-1.5 rounded-lg text-xs font-semibold border border-neutral-300 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-900"
                >
                  Pair KMZ
                </button>
              )}
              <input
                ref={kmzInputRef}
                type="file"
                accept=".kmz,.kml"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleKmzUpload(f);
                  e.target.value = '';
                }}
              />
            </div>
          )}

          {/* Reference Details */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                Reference Name
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Lagos Ring As-Built Standard"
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
            <div>
              <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                Region / Corridor
              </label>
              <input
                type="text"
                value={region}
                onChange={(e) => setRegion(e.target.value)}
                placeholder="e.g. Lagos / South-West"
                className="w-full h-9 px-3 rounded-lg text-xs bg-white dark:bg-black border border-neutral-300 dark:border-neutral-800 text-neutral-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                Route / Fibre Code
              </label>
              <input
                type="text"
                value={fibreCode}
                onChange={(e) => setFibreCode(e.target.value)}
                placeholder="e.g. LOS-01 TO LOS-08"
                className="w-full h-9 px-3 rounded-lg text-xs font-mono bg-white dark:bg-black border border-neutral-300 dark:border-neutral-800 text-neutral-900 dark:text-white"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
              Reference Notes (optional)
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Clean chamber labeling, dual-duct highway crossings, verified GPS"
              className="w-full h-9 px-3 rounded-lg text-xs bg-white dark:bg-black border border-neutral-300 dark:border-neutral-800 text-neutral-900 dark:text-white"
            />
          </div>

          <label className="flex items-start gap-2.5 p-3 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-950 cursor-pointer">
            <input
              type="checkbox"
              checked={isPermanent}
              onChange={(e) => setIsPermanent(e.target.checked)}
              className="mt-0.5 rounded"
            />
            <div>
              <div className="text-xs font-semibold text-neutral-900 dark:text-white flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 text-amber-500" />
                Lock as Permanent Reference
              </div>
              <div className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5">
                Prevents accidental deletion. You can unlock custom references anytime from the Reference Library.
              </div>
            </div>
          </label>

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
              disabled={!canSubmit || saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              <BookOpen className="w-3.5 h-3.5" />
              {saving ? 'Archiving Read-Only…' : 'Save Read-Only Reference'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
