import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronRight,
  Cpu,
  Download,
  ExternalLink,
  Eye,
  FileArchive,
  FileText,
  FolderPlus,
  GitCompareArrows,
  Layers,
  Loader2,
  Paperclip,
  Plus,
  RefreshCw,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import type { EngineeringPackage, SavedProjectRecord } from '../types/engineering';
import { REFERENCE_BLUEPRINTS } from '../data/referenceCorpus';
import {
  buildDirectTrainingDataset,
  diffEngineeringPackages,
  serializeDpoToJsonl,
  serializeSplitToJsonl,
  type DatasetSplit,
  type ModelDraftSnapshot,
  type ModelVsOriginalPair,
  type TrainingExportFormat,
  type TrainingProjectEntry,
  type TrainingTaskSelection,
} from '../lib/directTrainingExport';
import { extractSourceDocument, type ExtractedSourceDocument } from '../lib/routeSourceIngestion';
import {
  deleteSourceProject,
  getProjectSourceFiles,
  listSourceProjects,
  saveSourceProject,
  type StoredSourceProject,
} from '../lib/sourceIntakeStore';
import {
  buildExtractedSourceProjectRows,
  buildModelWorkZipBlob,
  buildOriginalGoldDataset,
  buildOriginalGoldZipBlob,
  summarizeExtractedReferencePdf,
  summarizeSourceProject,
  type ExtractedReferencePdfRecord,
} from '../lib/sourceDatasetExtractor';
import { SourceBackedDataPipelinePanel } from './SourceBackedDataPipelinePanel';

// Module-level cache so the 9 built-in reference PDFs are auto-extracted once per session
let cachedBuiltinReferenceDocs: Map<string, ExtractedSourceDocument> | null = null;

interface TrainingStudioPanelProps {
  activePackage: EngineeringPackage;
  savedProjects: SavedProjectRecord[];
  modelDrafts: ModelDraftSnapshot[];
  customModelId: string;
  onUpdateCustomModelId: (modelId: string) => void;
  onSaveCurrentProject?: () => void;
  onDeleteModelDraft?: (draftId: string) => void;
}

interface CustomComparisonSelection {
  id: string;
  modelEntryId: string;
  originalEntryId: string;
  split: DatasetSplit;
}

type StudioTrack = 'original_gold' | 'model_work';

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function getRouteLengthKm(pkg: EngineeringPackage): string {
  const meters =
    pkg.kmzOriginalLengthMeters ??
    pkg.routes.reduce((sum, r) => sum + (r.lengthMeters || 0), 0);
  return (meters / 1000).toFixed(2);
}

function safeProjectSlug(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return slug || `project-${Date.now().toString(36)}`;
}

function stripOriginalFile(
  doc: ExtractedSourceDocument
): Omit<ExtractedSourceDocument, 'original_file'> {
  const { original_file: _file, ...rest } = doc;
  return rest;
}

export const TrainingStudioPanel: React.FC<TrainingStudioPanelProps> = ({
  activePackage,
  savedProjects,
  modelDrafts,
  customModelId,
  onUpdateCustomModelId,
  onSaveCurrentProject,
  onDeleteModelDraft,
}) => {
  const [activeTrack, setActiveTrack] = useState<StudioTrack>('original_gold');
  const [exportFormat, setExportFormat] = useState<TrainingExportFormat>('chat_jsonl');

  // --- Track 1: Original Hand-Made Data (Uploaded Real Files + Built-In Reference Drawings) ---
  const [uploadedProjects, setUploadedProjects] = useState<StoredSourceProject[]>([]);
  const [uploadedSelectionOverrides, setUploadedSelectionOverrides] = useState<Record<string, boolean>>({});
  const [newProjectName, setNewProjectName] = useState('');
  const [newProjectSplit, setNewProjectSplit] = useState<DatasetSplit>('train');
  const [uploadingFiles, setUploadingFiles] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [expandedUploadId, setExpandedUploadId] = useState<string | null>(null);
  const [addFilesTargetId, setAddFilesTargetId] = useState<string | null>(null);
  const [showStrictAuditor, setShowStrictAuditor] = useState(false);

  const [refSelectionOverrides, setRefSelectionOverrides] = useState<Record<string, boolean>>({});
  const [refSplitOverrides, setRefSplitOverrides] = useState<Record<string, DatasetSplit>>({});
  const [refAttachedFiles, setRefAttachedFiles] = useState<Record<string, File[]>>({});

  // Auto-extracted real PDF documents from the 9 built-in uploaded reference drawings (/assets/aistudio/*.pdf)
  const [builtinRefDocs, setBuiltinRefDocs] = useState<Record<string, ExtractedSourceDocument>>(
    () => (cachedBuiltinReferenceDocs ? Object.fromEntries(cachedBuiltinReferenceDocs.entries()) : {})
  );
  const [extractingBuiltinPdfs, setExtractingBuiltinPdfs] = useState(false);
  const [builtinExtractProgress, setBuiltinExtractProgress] = useState<{ done: number; total: number }>({
    done: cachedBuiltinReferenceDocs ? cachedBuiltinReferenceDocs.size : 0,
    total: REFERENCE_BLUEPRINTS.filter((bp) => Boolean(bp.pdfAssetUrl)).length,
  });

  // Task toggles for built-in reference drawings & model work
  const [taskSelection, setTaskSelection] = useState<TrainingTaskSelection>({
    includeDesignAndAssets: true,
    includeCadDiagrams: true,
    includeEngineeringCalculations: true,
    includeDomainKnowledge: true,
  });

  // --- Track 2: FibreDraft Model Work & Comparisons (Strictly Separate) ---
  const [modelSelectionOverrides, setModelSelectionOverrides] = useState<Record<string, boolean>>({});
  const [modelSplitOverrides, setModelSplitOverrides] = useState<Record<string, DatasetSplit>>({});
  const [customPairs, setCustomPairs] = useState<CustomComparisonSelection[]>([]);
  const [dismissedAutoPairs, setDismissedAutoPairs] = useState<Record<string, boolean>>({});
  const [pickerModelId, setPickerModelId] = useState<string>('');
  const [pickerOriginalId, setPickerOriginalId] = useState<string>('');

  // Shared UI state
  const [exporting, setExporting] = useState(false);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewRowIdx, setPreviewRowIdx] = useState(0);
  const [modelDraftInput, setModelDraftInput] = useState(customModelId);
  const [savedEndpointNotice, setSavedEndpointNotice] = useState(false);

  const newProjectFileInputRef = useRef<HTMLInputElement | null>(null);
  const addMoreFilesInputRef = useRef<HTMLInputElement | null>(null);
  const refAttachTargetIdRef = useRef<string | null>(null);
  const refAttachInputRef = useRef<HTMLInputElement | null>(null);

  const refreshUploadedProjects = useCallback(async () => {
    try {
      const list = await listSourceProjects();
      setUploadedProjects(list);
    } catch {
      // IndexedDB unavailable in non-browser/restricted context
    }
  }, []);

  const extractAllBuiltinReferencePdfs = useCallback(async (forceRefresh = false) => {
    const blueprintsWithPdf = REFERENCE_BLUEPRINTS.filter((bp) => Boolean(bp.pdfAssetUrl));
    if (
      !forceRefresh &&
      cachedBuiltinReferenceDocs &&
      cachedBuiltinReferenceDocs.size >= blueprintsWithPdf.length
    ) {
      setBuiltinRefDocs(Object.fromEntries(cachedBuiltinReferenceDocs.entries()));
      setBuiltinExtractProgress({
        done: cachedBuiltinReferenceDocs.size,
        total: blueprintsWithPdf.length,
      });
      return;
    }

    setExtractingBuiltinPdfs(true);
    setBuiltinExtractProgress({ done: 0, total: blueprintsWithPdf.length });
    const extractedMap = new Map<string, ExtractedSourceDocument>();

    let completed = 0;
    for (const bp of blueprintsWithPdf) {
      try {
        const res = await fetch(bp.pdfAssetUrl!);
        if (res.ok) {
          const blob = await res.blob();
          const filename = bp.pdfAssetUrl!.split('/').pop() || `${bp.id}.pdf`;
          const file = new File([blob], filename, { type: 'application/pdf' });
          const doc = await extractSourceDocument(file);
          extractedMap.set(bp.id, doc);
          setBuiltinRefDocs((prev) => ({ ...prev, [bp.id]: doc }));
        }
      } catch {
        // Keep moving if any single PDF fails to fetch in an offline/test environment
      } finally {
        completed += 1;
        setBuiltinExtractProgress({ done: completed, total: blueprintsWithPdf.length });
      }
    }

    cachedBuiltinReferenceDocs = extractedMap;
    setExtractingBuiltinPdfs(false);
  }, []);

  useEffect(() => {
    void refreshUploadedProjects();
  }, [refreshUploadedProjects]);

  // Automatically extract all 9 built-in uploaded reference PDFs for training
  useEffect(() => {
    void extractAllBuiltinReferencePdfs(false);
  }, [extractAllBuiltinReferencePdfs]);

  useEffect(() => {
    setModelDraftInput(customModelId);
  }, [customModelId]);

  // --- Built-in Hand-Made Original Reference Entries (Structured CAD packages for 5/9 + auto-extracted PDFs for all 9/9) ---
  const referenceOriginalEntries = useMemo<TrainingProjectEntry[]>(() => {
    return REFERENCE_BLUEPRINTS.filter((bp) => Boolean(bp.loadablePackage)).map((bp, idx, arr) => {
      const pkg = bp.loadablePackage!;
      const defaultSplit: DatasetSplit =
        arr.length >= 4 && idx === arr.length - 1 ? 'validation' : 'train';
      return {
        id: bp.id,
        source: 'reference',
        originKind: 'hand_original',
        pkg,
        selected: refSelectionOverrides[bp.id] ?? true,
        split: refSplitOverrides[bp.id] ?? defaultSplit,
        attachedFiles: refAttachedFiles[bp.id] ?? [],
      };
    });
  }, [refSelectionOverrides, refSplitOverrides, refAttachedFiles]);

  const extractedBuiltinPdfRecords = useMemo<ExtractedReferencePdfRecord[]>(() => {
    return REFERENCE_BLUEPRINTS.flatMap((bp, idx) => {
      const doc = builtinRefDocs[bp.id];
      if (!doc) return [];
      const defaultSplit: DatasetSplit =
        idx === REFERENCE_BLUEPRINTS.length - 1
          ? 'test'
          : idx === REFERENCE_BLUEPRINTS.length - 2
            ? 'validation'
            : 'train';
      const selected = refSelectionOverrides[bp.id] ?? true;
      const split = refSplitOverrides[bp.id] ?? defaultSplit;
      return [summarizeExtractedReferencePdf(bp, doc, split, selected)];
    });
  }, [builtinRefDocs, refSelectionOverrides, refSplitOverrides]);

  const referenceOnlyDataset = useMemo(
    () => buildDirectTrainingDataset(referenceOriginalEntries, taskSelection, exportFormat, []),
    [referenceOriginalEntries, taskSelection, exportFormat]
  );

  const selectedUploadedIds = useMemo(() => {
    const ids = new Set<string>();
    for (const proj of uploadedProjects) {
      if (uploadedSelectionOverrides[proj.project_id] ?? true) {
        ids.add(proj.project_id);
      }
    }
    return ids;
  }, [uploadedProjects, uploadedSelectionOverrides]);

  const originalGoldDataset = useMemo(
    () =>
      buildOriginalGoldDataset(
        uploadedProjects,
        selectedUploadedIds,
        referenceOnlyDataset,
        exportFormat,
        extractedBuiltinPdfRecords
      ),
    [
      uploadedProjects,
      selectedUploadedIds,
      referenceOnlyDataset,
      exportFormat,
      extractedBuiltinPdfRecords,
    ]
  );

  // --- Track 2 Entries: FibreDraft Workspace & Model Work ONLY (Strictly Separate) ---
  const modelWorkEntries = useMemo<TrainingProjectEntry[]>(() => {
    const entries: TrainingProjectEntry[] = [];
    const seenIds = new Set<string>();
    const modelProjectIds = new Set(modelDrafts.map((d) => d.projectId));

    const addWorkspaceEntry = (
      id: string,
      source: 'active' | 'saved' | 'model_draft',
      originKind: TrainingProjectEntry['originKind'],
      pkg: EngineeringPackage,
      defaultSelected: boolean
    ) => {
      if (seenIds.has(id)) return;
      seenIds.add(id);
      entries.push({
        id,
        source,
        originKind,
        pkg,
        selected: modelSelectionOverrides[id] ?? defaultSelected,
        split: modelSplitOverrides[id] ?? 'train',
      });
    };

    // Only include active/saved workspace projects if they are NOT identical to an unmodified built-in reference
    const referenceIds = new Set(referenceOriginalEntries.map((r) => r.pkg.id));

    if (!referenceIds.has(activePackage.id)) {
      addWorkspaceEntry(
        activePackage.id,
        'active',
        modelProjectIds.has(activePackage.id) ? 'engineer_edited' : 'model_generated',
        activePackage,
        true
      );
    }

    for (const saved of savedProjects) {
      if (referenceIds.has(saved.id)) continue;
      addWorkspaceEntry(
        saved.id,
        'saved',
        modelProjectIds.has(saved.id) ? 'engineer_edited' : 'model_generated',
        saved.pkg,
        true
      );
    }

    for (const draft of modelDrafts) {
      addWorkspaceEntry(
        `draft_${draft.id}`,
        'model_draft',
        'model_generated',
        draft.draftPackage,
        false
      );
    }

    return entries;
  }, [
    activePackage,
    savedProjects,
    modelDrafts,
    referenceOriginalEntries,
    modelSelectionOverrides,
    modelSplitOverrides,
  ]);

  // Comparison picker lists: Left = Model Work, Right = Hand-Made Originals (or hand-edited)
  const modelSideCandidates = useMemo(() => {
    const list: Array<{ id: string; label: string; pkg: EngineeringPackage }> = [];
    for (const draft of modelDrafts) {
      list.push({
        id: `draft::${draft.id}`,
        label: `AI Draft · ${draft.projectTitle} (${draft.modelName})`,
        pkg: draft.draftPackage,
      });
    }
    for (const entry of modelWorkEntries) {
      if (entry.source === 'model_draft') continue;
      list.push({
        id: `workspace::${entry.id}`,
        label: `FibreDraft Workspace · ${entry.pkg.meta.projectTitle || entry.pkg.meta.fibreCode || entry.id}`,
        pkg: entry.pkg,
      });
    }
    return list;
  }, [modelDrafts, modelWorkEntries]);

  const originalSideCandidates = useMemo(() => {
    const list: Array<{ id: string; label: string; pkg: EngineeringPackage }> = [];
    for (const ref of referenceOriginalEntries) {
      list.push({
        id: `orig::${ref.id}`,
        label: `Original Drawing · ${ref.pkg.meta.projectTitle || ref.pkg.meta.fibreCode}`,
        pkg: ref.pkg,
      });
    }
    for (const entry of modelWorkEntries) {
      if (entry.source === 'model_draft') continue;
      list.push({
        id: `edited::${entry.id}`,
        label: `Your Hand-Edited Workspace · ${entry.pkg.meta.projectTitle || entry.pkg.meta.fibreCode || entry.id}`,
        pkg: entry.pkg,
      });
    }
    return list;
  }, [referenceOriginalEntries, modelWorkEntries]);

  const activeComparisonPairs = useMemo<ModelVsOriginalPair[]>(() => {
    const pairs: ModelVsOriginalPair[] = [];
    const workspaceById = new Map(modelWorkEntries.map((e) => [e.id, e]));
    const modelCandById = new Map(modelSideCandidates.map((c) => [c.id, c]));
    const origCandById = new Map(originalSideCandidates.map((c) => [c.id, c]));

    // Auto-captured pairs whenever user edits an AI-generated project by hand
    for (const draft of modelDrafts) {
      const pairId = `auto_${draft.id}`;
      if (dismissedAutoPairs[pairId]) continue;
      const currentEntry =
        workspaceById.get(draft.projectId) ??
        (activePackage.id === draft.projectId
          ? { pkg: activePackage, split: 'train' as DatasetSplit }
          : undefined);
      if (!currentEntry) continue;
      const diff = diffEngineeringPackages(draft.draftPackage, currentEntry.pkg);
      if (diff.totalDifferences === 0) continue;

      pairs.push({
        id: pairId,
        label: `${currentEntry.pkg.meta.projectTitle || draft.projectTitle} (AI Draft → Your Hand Fixes)`,
        autoCaptured: true,
        split: currentEntry.split,
        modelDraft: draft.draftPackage,
        handOriginal: currentEntry.pkg,
        modelSourceLabel: draft.modelName,
        originalSourceLabel: 'Your Hand Edits',
      });
    }

    for (const custom of customPairs) {
      const modelCand = modelCandById.get(custom.modelEntryId);
      const origCand = origCandById.get(custom.originalEntryId);
      if (!modelCand || !origCand) continue;

      pairs.push({
        id: custom.id,
        label: `${modelCand.pkg.meta.fibreCode || modelCand.pkg.meta.projectTitle} vs. ${origCand.pkg.meta.fibreCode || origCand.pkg.meta.projectTitle}`,
        autoCaptured: false,
        split: custom.split,
        modelDraft: modelCand.pkg,
        handOriginal: origCand.pkg,
        modelSourceLabel: modelCand.label,
        originalSourceLabel: origCand.label,
      });
    }

    return pairs;
  }, [
    modelDrafts,
    modelWorkEntries,
    activePackage,
    modelSideCandidates,
    originalSideCandidates,
    customPairs,
    dismissedAutoPairs,
  ]);

  const modelWorkDataset = useMemo(
    () =>
      buildDirectTrainingDataset(
        modelWorkEntries,
        {
          includeDesignAndAssets: taskSelection.includeDesignAndAssets,
          includeCadDiagrams: taskSelection.includeCadDiagrams,
          includeEngineeringCalculations: taskSelection.includeEngineeringCalculations,
          includeDomainKnowledge: false, // Domain knowledge belongs ONLY to Original Gold track
        },
        exportFormat,
        activeComparisonPairs
      ),
    [modelWorkEntries, taskSelection, exportFormat, activeComparisonPairs]
  );

  // --- File Extraction & IndexedDB Persistence Handlers for Original Hand-Made Files ---
  const handleExtractOriginalFiles = async (files: File[], existingProject?: StoredSourceProject) => {
    if (!files.length) return;
    setUploadingFiles(true);
    setUploadError(null);
    setExportNotice(null);

    try {
      const extractedDocs: ExtractedSourceDocument[] = [];
      for (const file of files) {
        const extracted = await extractSourceDocument(file);
        extractedDocs.push(extracted);
      }

      const now = new Date().toISOString();

      if (existingProject) {
        // Merge with existing files in IndexedDB
        const existingFiles = await getProjectSourceFiles(existingProject.project_id);
        const existingFullDocs: ExtractedSourceDocument[] = [];
        for (const docMeta of existingProject.source_documents) {
          const blobFile = existingFiles.get(docMeta.id);
          if (blobFile) {
            existingFullDocs.push({
              ...docMeta,
              visualAssets: (docMeta.visualAssets ?? []).map((asset) => ({
                ...asset,
                blob: existingFiles.get(asset.id) ?? new Blob([], { type: asset.mediaType }),
              })),
              original_file: blobFile,
            });
          }
        }
        const mergedDocs = [...existingFullDocs, ...extractedDocs];
        const updated: StoredSourceProject = {
          ...existingProject,
          source_documents: mergedDocs.map(stripOriginalFile),
          updated_at: now,
        };
        await saveSourceProject(updated, mergedDocs);
        setExpandedUploadId(updated.project_id);
        setExportNotice(
          `Extracted ${extractedDocs.length} original file${extractedDocs.length === 1 ? '' : 's'} into "${updated.project_name}".`
        );
      } else {
        const inferredName =
          newProjectName.trim() ||
          files[0].name.replace(/\.(vsdx|pdf|kmz|kml)$/i, '').replace(/[_-]+/g, ' ').trim() ||
          'Original Telecom Project';
        const baseSlug = safeProjectSlug(inferredName);
        const existingSlugs = new Set(uploadedProjects.map((p) => p.project_id));
        const projectId = existingSlugs.has(baseSlug)
          ? `${baseSlug}-${Date.now().toString(36).slice(-4)}`
          : baseSlug;

        const created: StoredSourceProject = {
          project_id: projectId,
          project_name: inferredName,
          split: newProjectSplit,
          reviewer: 'Engineer',
          example_slug: 'full_topology',
          engineering_observations: '',
          length_review_tolerance_m: '',
          manual_evidence: [],
          source_documents: extractedDocs.map(stripOriginalFile),
          segments: [],
          approved_examples: [],
          created_at: now,
          updated_at: now,
        };

        await saveSourceProject(created, extractedDocs);
        setNewProjectName('');
        setExpandedUploadId(created.project_id);
        setExportNotice(
          `Extracted ${extractedDocs.length} original file${extractedDocs.length === 1 ? '' : 's'} for "${created.project_name}" and saved to your browser archive.`
        );
      }

      await refreshUploadedProjects();
    } catch (err) {
      setUploadError((err as Error).message || 'Unable to extract one of the selected files.');
    } finally {
      setUploadingFiles(false);
    }
  };

  const handleChangeUploadedSplit = async (project: StoredSourceProject, split: DatasetSplit) => {
    try {
      const existingFiles = await getProjectSourceFiles(project.project_id);
      const docs: ExtractedSourceDocument[] = project.source_documents.flatMap((doc) => {
        const file = existingFiles.get(doc.id);
        return file ? [{
          ...doc,
          visualAssets: (doc.visualAssets ?? []).map((asset) => ({
            ...asset,
            blob: existingFiles.get(asset.id) ?? new Blob([], { type: asset.mediaType }),
          })),
          original_file: file,
        }] : [];
      });
      const updated: StoredSourceProject = {
        ...project,
        split,
        updated_at: new Date().toISOString(),
      };
      await saveSourceProject(updated, docs);
      await refreshUploadedProjects();
    } catch (err) {
      setUploadError((err as Error).message || 'Could not update project split.');
    }
  };

  const handleRemoveFileFromUploaded = async (project: StoredSourceProject, docId: string) => {
    try {
      const existingFiles = await getProjectSourceFiles(project.project_id);
      const remainingMeta = project.source_documents.filter((d) => d.id !== docId);
      const remainingDocs: ExtractedSourceDocument[] = remainingMeta.flatMap((doc) => {
        const file = existingFiles.get(doc.id);
        return file ? [{
          ...doc,
          visualAssets: (doc.visualAssets ?? []).map((asset) => ({
            ...asset,
            blob: existingFiles.get(asset.id) ?? new Blob([], { type: asset.mediaType }),
          })),
          original_file: file,
        }] : [];
      });
      const updated: StoredSourceProject = {
        ...project,
        source_documents: remainingMeta,
        updated_at: new Date().toISOString(),
      };
      await saveSourceProject(updated, remainingDocs);
      await refreshUploadedProjects();
    } catch (err) {
      setUploadError((err as Error).message || 'Could not remove file.');
    }
  };

  const handleDeleteUploadedProject = async (projectId: string) => {
    try {
      await deleteSourceProject(projectId);
      if (expandedUploadId === projectId) setExpandedUploadId(null);
      await refreshUploadedProjects();
    } catch (err) {
      setUploadError((err as Error).message || 'Could not delete uploaded project.');
    }
  };

  // --- Export Handlers (Strictly Separated) ---
  const handleDownloadOriginalGoldZip = async () => {
    if (originalGoldDataset.totalRows === 0) return;
    setExporting(true);
    setExportNotice(null);
    try {
      const selectedUploads = uploadedProjects.filter((p) => selectedUploadedIds.has(p.project_id));
      const fileBlobs = new Map<string, Map<string, File>>();
      for (const proj of selectedUploads) {
        fileBlobs.set(proj.project_id, await getProjectSourceFiles(proj.project_id));
      }
      const blob = await buildOriginalGoldZipBlob(
        originalGoldDataset,
        selectedUploads,
        fileBlobs,
        referenceOriginalEntries,
        extractedBuiltinPdfRecords
      );
      const stamp = new Date().toISOString().slice(0, 10);
      triggerDownload(blob, `original_gold_dataset_${stamp}.zip`);
      setExportNotice(
        `Downloaded Original Hand-Made Gold Pack (${originalGoldDataset.totalRows} pure original examples across ${originalGoldDataset.extractedReferencePdfCount} auto-extracted reference PDFs + ${originalGoldDataset.uploadedProjectCount} uploaded projects; 0 AI outputs mixed in).`
      );
    } finally {
      setExporting(false);
    }
  };

  const handleDownloadOriginalTrainJsonl = () => {
    const rows =
      originalGoldDataset.splits.train.length > 0
        ? originalGoldDataset.splits.train
        : [
            ...originalGoldDataset.splits.train,
            ...originalGoldDataset.splits.validation,
            ...originalGoldDataset.splits.test,
          ];
    if (!rows.length) return;
    const filename =
      exportFormat === 'gemini_sft' ? 'original_gold_gemini_train.jsonl' : 'original_gold_train.jsonl';
    triggerDownload(
      new Blob([serializeSplitToJsonl(rows)], { type: 'application/jsonl;charset=utf-8' }),
      filename
    );
    setExportNotice(`Downloaded ${filename} (${rows.length} pure original examples).`);
  };

  const handleDownloadModelWorkZip = async () => {
    if (modelWorkDataset.totalRows === 0 && modelWorkDataset.comparisonRows.length === 0) return;
    setExporting(true);
    setExportNotice(null);
    try {
      const blob = await buildModelWorkZipBlob(modelWorkDataset, modelWorkEntries);
      const stamp = new Date().toISOString().slice(0, 10);
      triggerDownload(blob, `fibredraft_model_work_${stamp}.zip`);
      setExportNotice(
        `Downloaded separate FibreDraft Model Work Pack (${modelWorkDataset.totalRows} rows, ${modelWorkDataset.comparisonRows.length} comparison pairs).`
      );
    } finally {
      setExporting(false);
    }
  };

  const handleDownloadRefinementSft = () => {
    if (!modelWorkDataset.comparisonRows.length) return;
    const jsonl = serializeSplitToJsonl(
      modelWorkDataset.comparisonRows.map((c) => c.refinementSftRow)
    );
    triggerDownload(
      new Blob([jsonl], { type: 'application/jsonl;charset=utf-8' }),
      'fibredraft_refinement_sft.jsonl'
    );
    setExportNotice(
      `Downloaded fibredraft_refinement_sft.jsonl (${modelWorkDataset.comparisonRows.length} AI-to-Original correction examples).`
    );
  };

  const handleDownloadDpoJsonl = () => {
    if (!modelWorkDataset.comparisonRows.length) return;
    const jsonl = serializeDpoToJsonl(modelWorkDataset.comparisonRows);
    triggerDownload(
      new Blob([jsonl], { type: 'application/jsonl;charset=utf-8' }),
      'fibredraft_preference_dpo.jsonl'
    );
    setExportNotice(
      `Downloaded fibredraft_preference_dpo.jsonl (${modelWorkDataset.comparisonRows.length} chosen-vs-rejected preference pairs).`
    );
  };

  const handleAddComparisonPair = () => {
    if (!pickerModelId || !pickerOriginalId) return;
    setCustomPairs((prev) => [
      ...prev,
      {
        id: `pair_${Date.now().toString(36)}`,
        modelEntryId: pickerModelId,
        originalEntryId: pickerOriginalId,
        split: 'train',
      },
    ]);
    setPickerModelId('');
    setPickerOriginalId('');
  };

  const handleRemoveComparisonPair = (pair: ModelVsOriginalPair) => {
    if (pair.autoCaptured) {
      setDismissedAutoPairs((prev) => ({ ...prev, [pair.id]: true }));
    } else {
      setCustomPairs((prev) => prev.filter((item) => item.id !== pair.id));
    }
  };

  const handleSaveModelEndpoint = (event: React.FormEvent) => {
    event.preventDefault();
    onUpdateCustomModelId(modelDraftInput.trim());
    setSavedEndpointNotice(true);
    window.setTimeout(() => setSavedEndpointNotice(false), 2400);
  };

  // Preview rows correspond to whichever track the user is currently viewing
  const previewRows = useMemo(() => {
    if (activeTrack === 'original_gold') {
      return [
        ...originalGoldDataset.splits.train,
        ...originalGoldDataset.splits.validation,
        ...originalGoldDataset.splits.test,
      ];
    }
    return [
      ...modelWorkDataset.splits.train,
      ...modelWorkDataset.splits.validation,
      ...modelWorkDataset.splits.test,
    ];
  }, [activeTrack, originalGoldDataset, modelWorkDataset]);

  const activePreviewRow =
    previewRows[Math.min(previewRowIdx, Math.max(0, previewRows.length - 1))];

  const activeIsSaved = savedProjects.some((s) => s.id === activePackage.id);

  return (
    <div className="flex-1 min-h-0 overflow-y-auto bg-slate-50 dark:bg-[#070b14] text-slate-900 dark:text-slate-100">
      {/* Hidden file inputs */}
      <input
        ref={newProjectFileInputRef}
        type="file"
        multiple
        accept=".vsdx,.pdf,.kmz,.kml"
        className="hidden"
        onChange={(e) => {
          const files = e.target.files ? Array.from(e.target.files) : [];
          e.target.value = '';
          if (files.length) void handleExtractOriginalFiles(files);
        }}
      />
      <input
        ref={addMoreFilesInputRef}
        type="file"
        multiple
        accept=".vsdx,.pdf,.kmz,.kml"
        className="hidden"
        onChange={(e) => {
          const files = e.target.files ? Array.from(e.target.files) : [];
          e.target.value = '';
          const target = uploadedProjects.find((p) => p.project_id === addFilesTargetId);
          setAddFilesTargetId(null);
          if (files.length && target) void handleExtractOriginalFiles(files, target);
        }}
      />
      <input
        ref={refAttachInputRef}
        type="file"
        multiple
        accept=".kmz,.kml,.pdf,.vsdx,.dxf"
        className="hidden"
        onChange={(e) => {
          const targetId = refAttachTargetIdRef.current;
          const files = e.target.files ? Array.from(e.target.files) : [];
          e.target.value = '';
          if (!targetId || !files.length) return;
          setRefAttachedFiles((prev) => ({
            ...prev,
            [targetId]: [...(prev[targetId] ?? []), ...files],
          }));
        }}
      />

      <div className="mx-auto max-w-6xl px-4 sm:px-6 py-6 space-y-6">
        {/* Top Studio Header */}
        <header className="flex flex-col gap-4 border-b border-slate-200 dark:border-slate-800 pb-5 lg:flex-row lg:items-end lg:justify-between">
          <div className="min-w-0">
            <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              Training Data Extractor
            </h2>
            <p className="mt-1 text-xs sm:text-sm text-slate-600 dark:text-slate-400 max-w-2xl leading-relaxed">
              Your real hand-made telecom files (<span className="font-mono">.vsdx</span>,{' '}
              <span className="font-mono">.pdf</span>, <span className="font-mono">.kmz</span>) are kept{' '}
              <strong className="text-slate-900 dark:text-slate-200">strictly separate</strong> from AI work generated inside FibreDraft so your gold training data stays clean.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div
              role="group"
              aria-label="Export JSONL Format"
              className="flex items-center gap-1 rounded-lg bg-slate-200/80 dark:bg-slate-900 p-1 border border-slate-200 dark:border-slate-800"
            >
              <button
                type="button"
                onClick={() => setExportFormat('chat_jsonl')}
                className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                  exportFormat === 'chat_jsonl'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Little Fig / Chat JSONL
              </button>
              <button
                type="button"
                onClick={() => setExportFormat('gemini_sft')}
                className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                  exportFormat === 'gemini_sft'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Gemini Format
              </button>
            </div>
          </div>
        </header>

        <section className="space-y-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">FiberDraft v2 — canonical engineering training pipeline</h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              Prepare source-backed, engineer-reviewed planning examples here. The model learns how to interpret evidence and plan OSP design; FiberDraft's deterministic tools remain responsible for geometry, cable/drum, optics, BoQ, CAD and QA calculations.
            </p>
          </div>
          <SourceBackedDataPipelinePanel activePackage={activePackage} />
        </section>

        <div className="rounded-lg border border-amber-300/70 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/25 px-4 py-3 text-xs leading-relaxed text-amber-900 dark:text-amber-200">
          <strong>Legacy archive tracks below.</strong> Original Gold and Model Work remain available for historical extraction and model-vs-original comparisons. Their old JSONL/ZIP exports are not FiberDraft v2 training data and must not be passed to the v2 trainer.
        </div>

        {/* Legacy exploratory archives — not eligible for v2 SFT */}
        <div
          role="tablist"
          aria-label="Dataset Track"
          className="grid grid-cols-1 sm:grid-cols-2 gap-3"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTrack === 'original_gold'}
            onClick={() => {
              setActiveTrack('original_gold');
              setPreviewRowIdx(0);
            }}
            className={`text-left rounded-xl border p-4 transition-all ${
              activeTrack === 'original_gold'
                ? 'border-emerald-500/70 bg-emerald-50/70 dark:bg-emerald-950/25 ring-1 ring-emerald-500/30'
                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d1322] hover:border-slate-300 dark:hover:border-slate-700'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span className="text-sm font-bold text-slate-900 dark:text-white">
                  Legacy: Original Hand-Made Archive
                </span>
              </div>
              <span className="font-mono text-xs font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                {originalGoldDataset.totalRows} examples
              </span>
            </div>
            <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Your real <span className="font-mono">.vsdx</span>, <span className="font-mono">.pdf</span>, and{' '}
              <span className="font-mono">.kmz</span> files plus built-in original drawings. Zero AI drafts mixed in.
            </p>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTrack === 'model_work'}
            onClick={() => {
              setActiveTrack('model_work');
              setPreviewRowIdx(0);
            }}
            className={`text-left rounded-xl border p-4 transition-all ${
              activeTrack === 'model_work'
                ? 'border-sky-500/70 bg-sky-50/70 dark:bg-sky-950/25 ring-1 ring-sky-500/30'
                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d1322] hover:border-slate-300 dark:hover:border-slate-700'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-sky-600 dark:text-sky-400 shrink-0" />
                <span className="text-sm font-bold text-slate-900 dark:text-white">
                  Legacy: Model Work &amp; Comparisons
                </span>
              </div>
              <span className="font-mono text-xs font-semibold tabular-nums text-sky-700 dark:text-sky-400">
                {modelWorkDataset.totalRows} rows · {modelWorkDataset.comparisonRows.length} pairs
              </span>
            </div>
            <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Designs generated by AI models inside FibreDraft, plus side-by-side AI-vs-Original corrections. Exported separately.
            </p>
          </button>
        </div>

        {/* Notices & Errors */}
        {uploadError && (
          <div className="flex items-start gap-2 rounded-lg border border-red-200 dark:border-red-900/70 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-xs text-red-800 dark:text-red-200">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-red-600 dark:text-red-400" />
            <span>{uploadError}</span>
          </div>
        )}
        {exportNotice && (
          <div className="flex items-center gap-2 rounded-lg border border-emerald-200 dark:border-emerald-900/70 bg-emerald-50 dark:bg-emerald-950/50 px-4 py-2.5 text-xs font-medium text-emerald-900 dark:text-emerald-200">
            <Check className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <span>{exportNotice}</span>
          </div>
        )}

        {/* =====================================================================
            LEGACY TRACK 1: ORIGINAL HAND-MADE WORK (ARCHIVE)
           ===================================================================== */}
        {activeTrack === 'original_gold' && (
          <div className="space-y-5">
            {/* Export Action Bar for Original Gold */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200/80 dark:border-emerald-900/50 bg-white dark:bg-[#0d1322] px-5 py-3.5">
              <div className="text-xs text-slate-600 dark:text-slate-400 font-mono tabular-nums flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="font-sans font-semibold text-emerald-700 dark:text-emerald-400">
                  Legacy Original Gold
                </span>
                <span aria-hidden="true">·</span>
                <span>{originalGoldDataset.extractedReferencePdfCount}/9 site reference PDFs extracted</span>
                <span aria-hidden="true">·</span>
                <span>{originalGoldDataset.uploadedProjectCount} new uploads</span>
                <span aria-hidden="true">·</span>
                <span className="text-slate-900 dark:text-slate-200 font-semibold">
                  {originalGoldDataset.splits.train.length} train /{' '}
                  {originalGoldDataset.splits.validation.length} val /{' '}
                  {originalGoldDataset.splits.test.length} test
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleDownloadOriginalTrainJsonl}
                  disabled={originalGoldDataset.totalRows === 0 || exporting}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap transition-colors"
                >
                  <Download className="h-3.5 w-3.5" />
                  legacy_original_train.jsonl
                </button>
                <button
                  type="button"
                  onClick={() => void handleDownloadOriginalGoldZip()}
                  disabled={originalGoldDataset.totalRows === 0 || exporting}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 px-4 py-1.5 text-xs font-semibold text-white disabled:opacity-40 whitespace-nowrap transition-colors"
                >
                  <FileArchive className="h-3.5 w-3.5" />
                  {exporting ? 'Building Pack…' : 'Download Legacy Original Gold Archive (.zip)'}
                </button>
              </div>
            </div>

            {/* Section 1A: Simple Original Source File Extractor (.vsdx, .pdf, .kmz, .kml) */}
            <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d1322] overflow-hidden">
              <div className="border-b border-slate-200 dark:border-slate-800 px-5 py-4">
                <div className="flex items-center gap-2">
                  <Upload className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    A. Extract From Your Real Telecom Files (.vsdx, .pdf, .kmz, .kml)
                  </h3>
                </div>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Drop your Visio drawings, PDF As-Builts, and Google Earth KMZ/KML files for a project. FibreDraft extracts route alignments, site IDs, drawing schedules, chambers, joints, and crossings automatically in your browser.
                </p>
              </div>

              <div className="p-5 space-y-4">
                {/* Fast Project Creation + Upload Row */}
                <div className="grid grid-cols-1 gap-3 md:grid-cols-[1fr_140px_auto] items-end rounded-lg border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/50 p-4">
                  <label className="block min-w-0">
                    <span className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      Original Project Name (e.g. Asaba As-Built, MTN Enugu, iChem Phase 2)
                    </span>
                    <input
                      type="text"
                      value={newProjectName}
                      onChange={(e) => setNewProjectName(e.target.value)}
                      placeholder="Leave blank to use filename…"
                      className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none"
                    />
                  </label>

                  <label className="block">
                    <span className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      Dataset Group
                    </span>
                    <select
                      value={newProjectSplit}
                      onChange={(e) => setNewProjectSplit(e.target.value as DatasetSplit)}
                      className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 focus:border-emerald-500 focus:outline-none"
                    >
                      <option value="train">Train</option>
                      <option value="validation">Validation</option>
                      <option value="test">Test (Held-Out)</option>
                    </select>
                  </label>

                  <button
                    type="button"
                    disabled={uploadingFiles}
                    onClick={() => newProjectFileInputRef.current?.click()}
                    className="inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 dark:bg-emerald-600 hover:bg-slate-800 dark:hover:bg-emerald-500 px-4 py-2 text-xs font-semibold text-white disabled:opacity-50 whitespace-nowrap transition-colors"
                  >
                    {uploadingFiles ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        Extracting…
                      </>
                    ) : (
                      <>
                        <FolderPlus className="h-3.5 w-3.5" />
                        Select .vsdx / .pdf / .kmz Files
                      </>
                    )}
                  </button>
                </div>

                {/* Extracted Uploaded Original Projects List */}
                {uploadedProjects.length > 0 ? (
                  <div className="divide-y divide-slate-200 dark:divide-slate-800 rounded-lg border border-slate-200 dark:border-slate-800">
                    {uploadedProjects.map((proj) => {
                      const insight = summarizeSourceProject(proj);
                      const rowCount = buildExtractedSourceProjectRows(proj, exportFormat).length;
                      const isSelected = selectedUploadedIds.has(proj.project_id);
                      const isExpanded = expandedUploadId === proj.project_id;

                      return (
                        <div
                          key={proj.project_id}
                          className={`p-4 transition-colors ${isSelected ? '' : 'opacity-55'}`}
                        >
                          <div className="flex flex-wrap items-center gap-3">
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() =>
                                setUploadedSelectionOverrides((prev) => ({
                                  ...prev,
                                  [proj.project_id]: !isSelected,
                                }))
                              }
                              aria-label={`Include uploaded project ${proj.project_name}`}
                              className="h-4 w-4 rounded border-slate-300 dark:border-slate-600 text-emerald-600 focus:ring-emerald-500"
                            />

                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-xs font-bold text-slate-900 dark:text-white">
                                  {proj.project_name || proj.project_id}
                                </span>
                                <span className="font-mono text-[10px] text-emerald-700 dark:text-emerald-400">
                                  {rowCount} example{rowCount === 1 ? '' : 's'} extracted
                                </span>
                              </div>
                              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                                <span>
                                  {insight.fileCounts.total} file{insight.fileCounts.total === 1 ? '' : 's'} (
                                  {[
                                    insight.fileCounts.vsdx ? `${insight.fileCounts.vsdx} VSDX` : null,
                                    insight.fileCounts.pdf ? `${insight.fileCounts.pdf} PDF` : null,
                                    insight.fileCounts.kmzKml ? `${insight.fileCounts.kmzKml} KMZ/KML` : null,
                                  ]
                                    .filter(Boolean)
                                    .join(', ') || 'none'}
                                  )
                                </span>
                                <span>· {insight.siteIds.length} sites</span>
                                {insight.alignmentCount > 0 && (
                                  <span>
                                    · {insight.alignmentCount} alignments (
                                    {(insight.totalGeodesicMeters / 1000).toFixed(2)} km)
                                  </span>
                                )}
                                {insight.fragmentCount > 0 && (
                                  <span>· {insight.fragmentCount} drawing fragments</span>
                                )}
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                              <select
                                value={proj.split}
                                onChange={(e) =>
                                  void handleChangeUploadedSplit(proj, e.target.value as DatasetSplit)
                                }
                                aria-label={`Split for ${proj.project_name}`}
                                className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-800 dark:text-slate-200 focus:border-emerald-500 focus:outline-none"
                              >
                                <option value="train">Train</option>
                                <option value="validation">Validation</option>
                                <option value="test">Test</option>
                              </select>

                              <button
                                type="button"
                                onClick={() => {
                                  setAddFilesTargetId(proj.project_id);
                                  addMoreFilesInputRef.current?.click();
                                }}
                                className="inline-flex items-center gap-1 rounded-md border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                              >
                                <Plus className="h-3 w-3" />
                                Add file
                              </button>

                              <button
                                type="button"
                                onClick={() => setExpandedUploadId(isExpanded ? null : proj.project_id)}
                                className="rounded-md border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                              >
                                {isExpanded ? 'Hide' : 'Inspect'}
                              </button>

                              <button
                                type="button"
                                onClick={() => void handleDeleteUploadedProject(proj.project_id)}
                                className="p-1.5 text-slate-400 hover:text-red-500 transition-colors"
                                title="Delete uploaded original project"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>

                          {isExpanded && (
                            <div className="mt-3 pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3 text-xs">
                              {/* Extracted Telecom Signals */}
                              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                                <div className="rounded-md bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 p-2.5">
                                  <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                                    Explicit A → B Links
                                  </div>
                                  <div className="mt-1 font-mono text-[11px] text-slate-800 dark:text-slate-200">
                                    {insight.explicitPairs.length > 0
                                      ? insight.explicitPairs
                                          .slice(0, 4)
                                          .map((p) => `${p.aEnd}→${p.bEnd}`)
                                          .join(', ')
                                      : 'None explicitly written yet'}
                                  </div>
                                </div>
                                <div className="rounded-md bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 p-2.5">
                                  <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                                    Chambers &amp; Joints
                                  </div>
                                  <div className="mt-1 font-mono text-[11px] text-slate-800 dark:text-slate-200">
                                    {insight.detectedChambers.length} HH/MH · {insight.detectedJoints.length} Joint markers
                                  </div>
                                </div>
                                <div className="rounded-md bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 p-2.5">
                                  <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                                    Crossings Detected
                                  </div>
                                  <div className="mt-1 font-mono text-[11px] text-slate-800 dark:text-slate-200 truncate">
                                    {insight.detectedCrossings.length > 0
                                      ? insight.detectedCrossings.slice(0, 4).join(', ')
                                      : 'None in text'}
                                  </div>
                                </div>
                                <div className="rounded-md bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 p-2.5">
                                  <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                                    Cable / Duct Specs
                                  </div>
                                  <div className="mt-1 font-mono text-[11px] text-slate-800 dark:text-slate-200 truncate">
                                    {insight.detectedCableSpecs.length > 0
                                      ? insight.detectedCableSpecs.slice(0, 4).join(', ')
                                      : 'None in text'}
                                  </div>
                                </div>
                              </div>

                              {/* Source Files List */}
                              <div className="space-y-1.5">
                                {proj.source_documents.map((doc) => (
                                  <div
                                    key={doc.id}
                                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 px-3 py-2 text-[11px]"
                                  >
                                    <div className="flex items-center gap-2 min-w-0">
                                      <FileText className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                                      <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                                        {doc.name}
                                      </span>
                                      <span className="font-mono uppercase text-[10px] text-slate-500">
                                        {doc.format}
                                      </span>
                                    </div>
                                    <div className="flex items-center gap-3 text-slate-500 dark:text-slate-400 font-mono">
                                      <span>{doc.schedules.length} fragments</span>
                                      <span>{doc.alignments.length} routes</span>
                                      <span>{doc.named_site_ids.length} sites</span>
                                      <button
                                        type="button"
                                        onClick={() => void handleRemoveFileFromUploaded(proj, doc.id)}
                                        className="text-slate-400 hover:text-red-500"
                                        title="Remove file from this project"
                                      >
                                        <Trash2 className="h-3.5 w-3.5" />
                                      </button>
                                    </div>
                                  </div>
                                ))}
                              </div>

                              {insight.warnings.length > 0 && (
                                <div className="rounded-md border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 p-2.5 text-[11px] text-amber-900 dark:text-amber-200">
                                  {insight.warnings.map((w, i) => (
                                    <div key={i}>• {w}</div>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    No original source files uploaded yet. Pair a project&apos;s raw <span className="font-mono">.kmz</span> with your finished <span className="font-mono">.vsdx</span> or <span className="font-mono">.pdf</span> for the highest-quality telecom As-Built training examples.
                  </p>
                )}
              </div>
            </section>

            {/* Section 1B: All 9 Previously Uploaded Reference PDFs (Auto-Extracted for Training!) */}
            <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d1322] overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 px-5 py-4">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    B. Your 9 Built-In Uploaded Reference Drawings (Auto-Extracted for Training)
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    All 9 of your previously uploaded original PDF drawings are stored on the site and automatically parsed into structured route, chamber, crossing, BoQ, and drafting examples. No AI drafts appear here.
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {extractingBuiltinPdfs ? (
                    <span className="inline-flex items-center gap-1.5 text-xs font-mono text-emerald-700 dark:text-emerald-400">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Extracting PDFs ({builtinExtractProgress.done}/{builtinExtractProgress.total})…
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void extractAllBuiltinReferencePdfs(true)}
                      className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 dark:border-slate-700 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                    >
                      <RefreshCw className="h-3 w-3" />
                      Re-extract 9 PDFs
                    </button>
                  )}
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full min-w-[700px] text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                      <th className="w-12 px-5 py-2.5">Use</th>
                      <th className="px-3 py-2.5">Uploaded Original Drawing (PDF)</th>
                      <th className="px-3 py-2.5">Extracted Signals</th>
                      <th className="px-3 py-2.5 text-right">Length</th>
                      <th className="px-3 py-2.5 text-right">Chambers</th>
                      <th className="px-3 py-2.5">Group</th>
                      <th className="px-5 py-2.5 text-right">Original File</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                    {REFERENCE_BLUEPRINTS.map((bp, idx) => {
                      const isSelected = refSelectionOverrides[bp.id] ?? true;
                      const defaultSplit: DatasetSplit =
                        idx === REFERENCE_BLUEPRINTS.length - 1
                          ? 'test'
                          : idx === REFERENCE_BLUEPRINTS.length - 2
                            ? 'validation'
                            : 'train';
                      const split = refSplitOverrides[bp.id] ?? defaultSplit;
                      const extractedRecord = extractedBuiltinPdfRecords.find(
                        (r) => r.blueprint.id === bp.id
                      );
                      const attachedCount = refAttachedFiles[bp.id]?.length ?? 0;
                      return (
                        <tr
                          key={bp.id}
                          className={`transition-colors hover:bg-slate-50/80 dark:hover:bg-slate-800/40 ${
                            isSelected ? '' : 'opacity-50'
                          }`}
                        >
                          <td className="px-5 py-3">
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() =>
                                setRefSelectionOverrides((prev) => ({
                                  ...prev,
                                  [bp.id]: !isSelected,
                                }))
                              }
                              aria-label={`Include reference drawing ${bp.name}`}
                              className="h-4 w-4 rounded border-slate-300 dark:border-slate-600 text-emerald-600 focus:ring-emerald-500"
                            />
                          </td>
                          <td className="px-3 py-3">
                            <div className="font-semibold text-slate-900 dark:text-slate-100">
                              {bp.name}
                            </div>
                            <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                              {bp.fibreCode} · {bp.stage} · {bp.sheetCount} sheets
                            </div>
                          </td>
                          <td className="px-3 py-3 font-mono text-[11px] text-slate-600 dark:text-slate-400">
                            {extractedRecord ? (
                              <div className="space-y-0.5">
                                <div className="text-emerald-700 dark:text-emerald-400 font-semibold">
                                  PDF Parsed · {extractedRecord.fragmentCount} text fragments
                                </div>
                                <div>
                                  {extractedRecord.siteIds.length} sites ·{' '}
                                  {extractedRecord.detectedChambers.length} HH/MH ·{' '}
                                  {bp.loadablePackage ? 'Full CAD + BoQ' : 'PDF Schedules'}
                                </div>
                              </div>
                            ) : (
                              <span>
                                {extractingBuiltinPdfs ? 'Parsing PDF…' : 'Metadata ready'}
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                            {(bp.totalRouteMeters / 1000).toFixed(2)} km
                          </td>
                          <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                            {bp.nodeCount}
                          </td>
                          <td className="px-3 py-3">
                            <select
                              value={split}
                              disabled={!isSelected}
                              onChange={(e) =>
                                setRefSplitOverrides((prev) => ({
                                  ...prev,
                                  [bp.id]: e.target.value as DatasetSplit,
                                }))
                              }
                              className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-800 dark:text-slate-200 disabled:opacity-50"
                            >
                              <option value="train">Train</option>
                              <option value="validation">Validation</option>
                              <option value="test">Test</option>
                            </select>
                          </td>
                          <td className="px-5 py-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-2.5">
                              {bp.pdfAssetUrl && (
                                <a
                                  href={bp.pdfAssetUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 hover:underline"
                                  title="Open original reference PDF"
                                >
                                  PDF
                                  <ExternalLink className="h-3 w-3" />
                                </a>
                              )}
                              {bp.loadablePackage && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    refAttachTargetIdRef.current = bp.id;
                                    refAttachInputRef.current?.click();
                                  }}
                                  className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                                  title="Attach matching .kmz or .vsdx file"
                                >
                                  <Paperclip className="h-3 w-3" />
                                  {attachedCount > 0 ? `+${attachedCount}` : 'KMZ'}
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Compact What-to-Extract Checkboxes */}
              <div className="border-t border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40 px-5 py-3.5">
                <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-300">
                    <Layers className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                    Extract into model data:
                  </span>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={taskSelection.includeDesignAndAssets}
                      onChange={(e) =>
                        setTaskSelection((p) => ({ ...p, includeDesignAndAssets: e.target.checked }))
                      }
                      className="h-3.5 w-3.5 rounded text-emerald-600"
                    />
                    Routes, Assets &amp; Globe Notes
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={taskSelection.includeCadDiagrams}
                      onChange={(e) =>
                        setTaskSelection((p) => ({ ...p, includeCadDiagrams: e.target.checked }))
                      }
                      className="h-3.5 w-3.5 rounded text-emerald-600"
                    />
                    CAD Diagrams &amp; Sheets
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={taskSelection.includeEngineeringCalculations}
                      onChange={(e) =>
                        setTaskSelection((p) => ({
                          ...p,
                          includeEngineeringCalculations: e.target.checked,
                        }))
                      }
                      className="h-3.5 w-3.5 rounded text-emerald-600"
                    />
                    Flexible Drums, Splicing &amp; Rich BoQ
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={taskSelection.includeDomainKnowledge}
                      onChange={(e) =>
                        setTaskSelection((p) => ({ ...p, includeDomainKnowledge: e.target.checked }))
                      }
                      className="h-3.5 w-3.5 rounded text-emerald-600"
                    />
                    OSP Rules &amp; All 9 PDF Patterns
                  </label>
                </div>
              </div>
            </section>


          </div>
        )}

        {/* =====================================================================
            LEGACY TRACK 2: MODEL WORK & COMPARISONS (ARCHIVE)
           ===================================================================== */}
        {activeTrack === 'model_work' && (
          <div className="space-y-5">
            {/* Export Action Bar for Model Work */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-sky-200/80 dark:border-sky-900/50 bg-white dark:bg-[#0d1322] px-5 py-3.5">
              <div className="text-xs text-slate-600 dark:text-slate-400 font-mono tabular-nums flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="font-sans font-semibold text-sky-700 dark:text-sky-400">
                  Legacy FibreDraft Model Track
                </span>
                <span aria-hidden="true">·</span>
                <span>{modelWorkEntries.filter((e) => e.selected).length} model projects</span>
                <span aria-hidden="true">·</span>
                <span className="text-slate-900 dark:text-slate-200 font-semibold">
                  {modelWorkDataset.comparisonRows.length} comparison pairs (SFT + DPO)
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {modelWorkDataset.comparisonRows.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={handleDownloadRefinementSft}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                    >
                      <Download className="h-3.5 w-3.5" />
                      refinement_sft.jsonl
                    </button>
                    <button
                      type="button"
                      onClick={handleDownloadDpoJsonl}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                    >
                      <Download className="h-3.5 w-3.5" />
                      preference_dpo.jsonl
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => void handleDownloadModelWorkZip()}
                  disabled={
                    (modelWorkDataset.totalRows === 0 &&
                      modelWorkDataset.comparisonRows.length === 0) ||
                    exporting
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 px-4 py-1.5 text-xs font-semibold text-white disabled:opacity-40 whitespace-nowrap transition-colors"
                >
                  <FileArchive className="h-3.5 w-3.5" />
                  {exporting ? 'Building Pack…' : 'Download Legacy Model Work Archive (.zip)'}
                </button>
              </div>
            </div>

            {/* Section 2A: Compare Model Work vs. Original Hand-Made Drawing */}
            <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d1322] p-5 space-y-4">
              <div>
                <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                  <GitCompareArrows className="h-4 w-4 text-sky-600 dark:text-sky-400" />
                  A. Compare AI Work vs. Your Hand-Made Original (Best Way to Use Model Output)
                </h3>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Instead of treating raw AI output as ground truth, pair what the model generated against your hand-made version. Exports both mistake-fixing SFT and chosen-vs-rejected DPO pairs.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-3 md:grid-cols-[1fr_1fr_auto] items-end rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-3.5">
                <label className="block min-w-0">
                  <span className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    FibreDraft AI Work (Rejected / Draft)
                  </span>
                  <select
                    value={pickerModelId}
                    onChange={(e) => setPickerModelId(e.target.value)}
                    className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-800 dark:text-slate-100 focus:border-sky-500 focus:outline-none"
                  >
                    <option value="">Pick an AI draft or workspace project…</option>
                    {modelSideCandidates.map((cand) => (
                      <option key={cand.id} value={cand.id}>
                        {cand.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block min-w-0">
                  <span className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Hand-Made Original (Chosen / Gold)
                  </span>
                  <select
                    value={pickerOriginalId}
                    onChange={(e) => setPickerOriginalId(e.target.value)}
                    className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-800 dark:text-slate-100 focus:border-sky-500 focus:outline-none"
                  >
                    <option value="">Pick your original drawing or hand edits…</option>
                    {originalSideCandidates.map((cand) => (
                      <option key={cand.id} value={cand.id}>
                        {cand.label}
                      </option>
                    ))}
                  </select>
                </label>

                <button
                  type="button"
                  onClick={handleAddComparisonPair}
                  disabled={!pickerModelId || !pickerOriginalId}
                  className="inline-flex items-center justify-center gap-1.5 rounded-md bg-slate-900 dark:bg-sky-500 hover:bg-slate-800 dark:hover:bg-sky-400 px-4 py-2 text-xs font-semibold text-white dark:text-slate-950 disabled:opacity-40 whitespace-nowrap transition-colors"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Compare &amp; Add
                </button>
              </div>

              {activeComparisonPairs.length > 0 ? (
                <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-lg border border-slate-200 dark:border-slate-800">
                  {activeComparisonPairs.map((pair) => {
                    const diff = diffEngineeringPackages(pair.modelDraft, pair.handOriginal);
                    return (
                      <div
                        key={pair.id}
                        className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {pair.label}
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                            {diff.totalDifferences} differences · {diff.countsByArea.node} chambers ·{' '}
                            {diff.countsByArea.crossing} crossings · {diff.countsByArea.landmark}{' '}
                            landmarks · {diff.countsByArea.cad_edit} drawing edits
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRemoveComparisonPair(pair)}
                          className="p-1.5 text-slate-400 hover:text-red-500 transition-colors"
                          aria-label={`Remove comparison ${pair.label}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  No comparison pairs yet. Generate a project with AI in FibreDraft and fix it by hand—it appears here automatically—or pick an AI draft and an original drawing above.
                </p>
              )}
            </section>

            {/* Section 2B: FibreDraft Workspace & Model-Generated Projects (Isolated Table) */}
            <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d1322] overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 px-5 py-4">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    B. FibreDraft Workspace Projects &amp; AI Drafts
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    Work created inside FibreDraft lives here—completely isolated from Original Hand-Made Gold exports.
                  </p>
                </div>
                {onSaveCurrentProject && !activeIsSaved && (
                  <button
                    type="button"
                    onClick={onSaveCurrentProject}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-600 dark:text-sky-400 hover:underline whitespace-nowrap"
                  >
                    <Save className="h-3.5 w-3.5" />
                    Save open project
                  </button>
                )}
              </div>

              {modelWorkEntries.length > 0 ? (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[600px] text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                        <th className="w-12 px-5 py-2.5">Use</th>
                        <th className="px-3 py-2.5">FibreDraft Project</th>
                        <th className="px-3 py-2.5">Source</th>
                        <th className="px-3 py-2.5 text-right">Length</th>
                        <th className="px-3 py-2.5 text-right">Chambers</th>
                        <th className="px-5 py-2.5">Group</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                      {modelWorkEntries.map((entry) => {
                        const sourceLabel =
                          entry.source === 'model_draft'
                            ? 'Raw AI Snapshot'
                            : entry.originKind === 'engineer_edited'
                              ? 'AI + Your Edits'
                              : entry.source === 'active'
                                ? 'Open Workspace'
                                : 'Saved Workspace';
                        return (
                          <tr
                            key={entry.id}
                            className={`transition-colors hover:bg-slate-50/80 dark:hover:bg-slate-800/40 ${
                              entry.selected ? '' : 'opacity-50'
                            }`}
                          >
                            <td className="px-5 py-3">
                              <input
                                type="checkbox"
                                checked={entry.selected}
                                onChange={() =>
                                  setModelSelectionOverrides((prev) => ({
                                    ...prev,
                                    [entry.id]: !entry.selected,
                                  }))
                                }
                                className="h-4 w-4 rounded border-slate-300 dark:border-slate-600 text-sky-600 focus:ring-sky-500"
                              />
                            </td>
                            <td className="px-3 py-3">
                              <div className="font-semibold text-slate-900 dark:text-slate-100">
                                {entry.pkg.meta.projectTitle || 'Untitled FibreDraft Project'}
                              </div>
                              <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                                {entry.pkg.meta.fibreCode || 'Custom route'}
                              </div>
                            </td>
                            <td className="px-3 py-3 text-[11px] text-slate-600 dark:text-slate-400">
                              {sourceLabel}
                            </td>
                            <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                              {getRouteLengthKm(entry.pkg)} km
                            </td>
                            <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                              {entry.pkg.nodes.length}
                            </td>
                            <td className="px-5 py-3">
                              <select
                                value={entry.split}
                                disabled={!entry.selected}
                                onChange={(e) =>
                                  setModelSplitOverrides((prev) => ({
                                    ...prev,
                                    [entry.id]: e.target.value as DatasetSplit,
                                  }))
                                }
                                className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-800 dark:text-slate-200 disabled:opacity-50"
                              >
                                <option value="train">Train</option>
                                <option value="validation">Validation</option>
                                <option value="test">Test</option>
                              </select>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="px-5 py-6 text-xs text-slate-500 dark:text-slate-400">
                  No FibreDraft AI-generated workspace projects saved yet. Upload a KMZ and run AI Design in the CAD Studio to capture model work here.
                </div>
              )}

              {modelDrafts.length > 0 && onDeleteModelDraft && (
                <div className="border-t border-slate-200 dark:border-slate-800 px-5 py-3">
                  <details className="text-xs text-slate-500 dark:text-slate-400">
                    <summary className="cursor-pointer font-medium hover:text-slate-900 dark:hover:text-white">
                      Manage captured AI draft snapshots ({modelDrafts.length})
                    </summary>
                    <div className="mt-2 divide-y divide-slate-100 dark:divide-slate-800 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50">
                      {modelDrafts.map((draft) => (
                        <div
                          key={draft.id}
                          className="flex items-center justify-between gap-2 px-3 py-2 text-[11px]"
                        >
                          <span className="truncate">
                            <strong className="text-slate-800 dark:text-slate-200">
                              {draft.projectTitle}
                            </strong>{' '}
                            · {draft.modelName} · {new Date(draft.capturedAt).toLocaleDateString()}
                          </span>
                          <button
                            type="button"
                            onClick={() => onDeleteModelDraft(draft.id)}
                            className="text-slate-400 hover:text-red-500 shrink-0"
                            title="Delete saved AI draft"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </details>
                </div>
              )}
            </section>
          </div>
        )}

        {/* Bottom Row: Preview Examples + Plug In Your Trained Model */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_360px]">
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d1322] overflow-hidden">
            <button
              type="button"
              onClick={() => setPreviewOpen((prev) => !prev)}
              className="flex w-full items-center justify-between px-5 py-3.5 text-left hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
            >
              <div className="flex items-center gap-2 min-w-0">
                <Eye className="h-4 w-4 text-slate-500 dark:text-slate-400 shrink-0" />
                <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                  Preview {activeTrack === 'original_gold' ? 'Original Gold' : 'Model Track'} Examples
                </span>
                <span className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums shrink-0">
                  · {previewRows.length}
                </span>
              </div>
              {previewOpen ? (
                <ChevronDown className="h-4 w-4 text-slate-400 shrink-0" />
              ) : (
                <ChevronRight className="h-4 w-4 text-slate-400 shrink-0" />
              )}
            </button>

            {previewOpen && (
              <div className="border-t border-slate-200 dark:border-slate-800 p-4 space-y-3">
                {previewRows.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Select or upload at least one project in this track to preview examples.
                  </p>
                ) : (
                  <>
                    <select
                      value={Math.min(previewRowIdx, previewRows.length - 1)}
                      onChange={(e) => setPreviewRowIdx(Number(e.target.value))}
                      className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs font-mono text-slate-800 dark:text-slate-200"
                    >
                      {previewRows.map((row, idx) => (
                        <option key={`${row.pairId}-${idx}`} value={idx}>
                          [{row.split}] {row.projectTitle} — {row.taskType}
                        </option>
                      ))}
                    </select>

                    {activePreviewRow && (
                      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                        <div className="min-w-0">
                          <div className="mb-1 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                            Input Given to Model
                          </div>
                          <pre className="max-h-60 overflow-auto rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 text-[11px] font-mono text-slate-800 dark:text-slate-200">
                            {JSON.stringify(activePreviewRow.prompt, null, 2)}
                          </pre>
                        </div>
                        <div className="min-w-0">
                          <div className="mb-1 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                            Answer Model Learns
                          </div>
                          <pre className="max-h-60 overflow-auto rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 text-[11px] font-mono text-slate-800 dark:text-slate-200">
                            {JSON.stringify(activePreviewRow.target, null, 2)}
                          </pre>
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </section>

          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d1322] p-4">
            <form onSubmit={handleSaveModelEndpoint} className="space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
                <Cpu className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
                <label htmlFor="fibredraft-model-override">Use Your Trained Model</label>
              </div>
              <div className="flex items-center gap-2">
                <input
                  id="fibredraft-model-override"
                  type="text"
                  value={modelDraftInput}
                  onChange={(event) => setModelDraftInput(event.target.value)}
                  placeholder="Model ID (blank = default)"
                  className="min-w-0 flex-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs font-mono text-slate-800 dark:text-slate-100 focus:border-blue-500 focus:outline-none"
                />
                <button
                  type="submit"
                  className="rounded-md bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 border border-slate-800 dark:border-slate-700 px-3.5 py-1.5 text-xs font-semibold text-white whitespace-nowrap transition-colors"
                >
                  {savedEndpointNotice ? (
                    <span className="inline-flex items-center gap-1 text-emerald-400">
                      <Check className="h-3.5 w-3.5" />
                      Saved
                    </span>
                  ) : (
                    'Save'
                  )}
                </button>
              </div>
            </form>
          </section>
        </div>
      </div>
    </div>
  );
};
