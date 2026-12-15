import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  Check,
  CheckCircle2,
  FileJson,
  FilePlus2,
  FileUp,
  FolderOpen,
  Loader2,
  ShieldCheck,
  SlidersHorizontal,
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
import {
  buildDefaultDesignPlan,
  ChamberDesignStrategy,
  KmzDesignPlan,
  prepareReferencePayloadsForAi,
} from '../lib/kmzDesignEngine';
import type { ManagedReferenceRecord } from '../lib/referenceLibrary';

type ModalMode = 'kmz' | 'blank' | 'archive';
type KmzStep = 'intake' | 'review';

interface NewProjectModalProps {
  isOpen: boolean;
  initialMode?: ModalMode;
  initialKmz?: ParsedKmzData | null;
  hasActiveProject: boolean;
  isGenerating: boolean;
  managedReferences: ManagedReferenceRecord[];
  customModelId?: string;
  onClose: () => void;
  onCreateFromKmz: (
    kmz: ParsedKmzData,
    plan: KmzDesignPlan,
    openMode: 'new-tab' | 'replace-current',
    useAi: boolean
  ) => void;
  onCreateBlank: (options: BlankProjectOptions, openMode: 'new-tab' | 'replace-current') => void;
  onImportArchive: (pkg: EngineeringPackage, fileName: string, openMode: 'new-tab' | 'replace-current') => void;
}

export const NewProjectModal: React.FC<NewProjectModalProps> = ({
  isOpen,
  initialMode = 'kmz',
  initialKmz = null,
  hasActiveProject,
  isGenerating,
  managedReferences,
  customModelId,
  onClose,
  onCreateFromKmz,
  onCreateBlank,
  onImportArchive,
}) => {
  const [mode, setMode] = useState<ModalMode>(initialMode);
  const [openMode, setOpenMode] = useState<'new-tab' | 'replace-current'>('new-tab');

  // KMZ 2-Step Design Studio state
  const kmzInputRef = useRef<HTMLInputElement | null>(null);
  const [kmzStep, setKmzStep] = useState<KmzStep>('intake');
  const [parsedKmz, setParsedKmz] = useState<ParsedKmzData | null>(null);
  const [kmzError, setKmzError] = useState<string | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);

  // Step 1 inputs (clean, zero hardcoded client/contractor defaults)
  const [projectTitle, setProjectTitle] = useState('');
  const [clientName, setClientName] = useState('');
  const [contractorName, setContractorName] = useState('');
  const [region, setRegion] = useState('');
  const [fibreCode, setFibreCode] = useState('');
  const [cableSpec, setCableSpec] = useState('');
  const [stage, setStage] = useState<DesignStage>('LLD');
  const [brief, setBrief] = useState('');
  const [selectedRefIds, setSelectedRefIds] = useState<string[]>([]);

  // Step 2: AI Analysis & Editable Engineering Plan
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const [aiPlanUsed, setAiPlanUsed] = useState(false);
  const [analyzedModelName, setAnalyzedModelName] = useState<string | null>(null);
  const [designPlan, setDesignPlan] = useState<KmzDesignPlan | null>(null);

  // Project Archive JSON state
  const archiveInputRef = useRef<HTMLInputElement | null>(null);
  const [archiveError, setArchiveError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setMode(initialMode);
      setKmzError(null);
      setAnalyzeError(null);
      setArchiveError(null);
      setKmzStep('intake');
      setDesignPlan(null);
      setAiPlanUsed(false);
      setAnalyzedModelName(null);
      if (initialKmz) {
        setParsedKmz(initialKmz);
        setProjectTitle(
          (initialKmz.documentName || initialKmz.fileName.replace(/\.(kmz|kml)$/i, ''))
            .replace(/[_]+/g, ' ')
            .trim()
        );
      } else {
        setParsedKmz(null);
        setProjectTitle('');
      }
      // Pre-select up to 2 uploaded references if available
      setSelectedRefIds(managedReferences.slice(0, 2).map((r) => r.id));
    }
  }, [isOpen, initialMode, initialKmz, managedReferences]);

  const kmzStats = useMemo(() => {
    if (!parsedKmz) return null;
    const sites = parsedKmz.placemarks.filter((p) => p.inferredType === 'site');
    const manholes = parsedKmz.placemarks.filter((p) => p.inferredType === 'manhole');
    const landmarks = parsedKmz.placemarks.filter((p) => p.inferredType === 'landmark');
    return {
      totalKm: parsedKmz.totalLengthMeters / 1000,
      routes: parsedKmz.polylines.length,
      sites: sites.length,
      siteNames: sites.slice(0, 5).map((s) => s.name),
      manholes: manholes.length,
      roads: parsedKmz.roads.length,
      crossings: parsedKmz.crossings.length,
      landmarks: landmarks.length,
    };
  }, [parsedKmz]);

  const estimatedCounts = useMemo(() => {
    if (!parsedKmz || !designPlan) return null;
    const suppliedCount = parsedKmz.placemarks.filter((p) => p.inferredType === 'manhole').length;
    const spacing = Math.max(50, designPlan.targetSpacingMeters || 480);
    let estNodes = suppliedCount;
    if (
      designPlan.chamberStrategy === 'auto-space' ||
      (designPlan.chamberStrategy === 'hybrid' && suppliedCount === 0)
    ) {
      estNodes = parsedKmz.polylines.reduce((acc, pl) => {
        const len = pl.lengthMeters || 0;
        if (len <= 40) return acc + 1;
        return acc + Math.max(2, Math.floor(len / spacing) + 1);
      }, 0);
    } else if (designPlan.chamberStrategy === 'hybrid') {
      estNodes = Math.max(suppliedCount, Math.ceil(parsedKmz.totalLengthMeters / spacing) + 1);
    }
    const perSheet = Math.max(2, Math.min(4, designPlan.chambersPerSheet || 3));
    const estStripSheets = Math.max(1, Math.ceil(Math.max(1, estNodes) / perSheet));
    const drumLimit = Math.max(500, (designPlan.drumCapacityMeters || 3000) - 150);
    const estJoints = Math.floor((parsedKmz.totalLengthMeters * 1.06) / drumLimit);
    return { estNodes, estStripSheets, estJoints };
  }, [parsedKmz, designPlan]);

  if (!isOpen) return null;

  const handleKmzFile = async (file: File) => {
    setKmzError(null);
    setAnalyzeError(null);
    try {
      const parsed = await parseKmzOrKmlFile(file);
      setParsedKmz(parsed);
      setProjectTitle(
        (parsed.documentName || file.name.replace(/\.(kmz|kml)$/i, ''))
          .replace(/[_]+/g, ' ')
          .trim()
      );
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

  const toggleReferenceSelection = (id: string) => {
    setSelectedRefIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const buildLocalPlan = (): KmzDesignPlan => {
    if (!parsedKmz) {
      throw new Error('No KMZ loaded.');
    }
    return buildDefaultDesignPlan(parsedKmz, {
      projectTitle:
        projectTitle.trim() ||
        (parsedKmz.documentName || parsedKmz.fileName.replace(/\.(kmz|kml)$/i, ''))
          .replace(/[_]+/g, ' ')
          .trim(),
      clientName: clientName.trim(),
      contractorName: contractorName.trim(),
      region: region.trim(),
      stage,
      cableSpec: cableSpec.trim() || 'GYFTY 96F G.652D',
      brief: brief.trim(),
      selectedReferenceIds: selectedRefIds,
    });
  };

  const handleAnalyzeWithAi = async () => {
    if (!parsedKmz) return;
    setIsAnalyzing(true);
    setAnalyzeError(null);

    const localBaselinePlan = buildLocalPlan();

    try {
      const chosenRefs = managedReferences.filter((r) => selectedRefIds.includes(r.id));
      const referencePayloads = await prepareReferencePayloadsForAi(chosenRefs);

      const kmzInventory = {
        fileName: parsedKmz.fileName,
        documentName: parsedKmz.documentName,
        totalLengthMeters: Math.round(parsedKmz.totalLengthMeters),
        routeLegs: parsedKmz.polylines.map((pl) => ({
          name: pl.name,
          lengthMeters: Math.round(pl.lengthMeters),
          vertexCount: pl.points.length,
          connectedToPrevious: pl.connectedToPrevious,
        })),
        sites: parsedKmz.placemarks
          .filter((p) => p.inferredType === 'site')
          .map((s) => ({ name: s.name, lat: s.lat, lon: s.lon })),
        suppliedManholesCount: parsedKmz.placemarks.filter((p) => p.inferredType === 'manhole').length,
        suppliedManholeNames: parsedKmz.placemarks
          .filter((p) => p.inferredType === 'manhole')
          .slice(0, 20)
          .map((m) => m.name),
        tracedRoadNames: parsedKmz.roads.map((r) => r.name),
        pinnedCrossings: parsedKmz.crossings.map((c) => ({
          name: c.name,
          method: c.method,
          lengthMeters: c.lengthMeters,
        })),
        pinnedLandmarksCount: parsedKmz.placemarks.filter((p) => p.inferredType === 'landmark').length,
        folderSummary: parsedKmz.folderSummary,
      };

      const res = await fetch('/api/design/analyze-kmz', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kmzInventory,
          userMetadata: {
            projectTitle: projectTitle.trim() || undefined,
            clientName: clientName.trim() || undefined,
            contractorName: contractorName.trim() || undefined,
            region: region.trim() || undefined,
            stage,
            cableSpec: cableSpec.trim() || undefined,
          },
          brief: brief.trim() || undefined,
          referenceDesigns: referencePayloads,
          modelOverride: customModelId || undefined,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'AI analysis failed.');
      }

      const ai = data.plan || {};
      const validStrategy = (
        ['keep-supplied', 'auto-space', 'hybrid'] as ChamberDesignStrategy[]
      ).includes(ai.chamberStrategy)
        ? (ai.chamberStrategy as ChamberDesignStrategy)
        : localBaselinePlan.chamberStrategy;

      const validStage: DesignStage =
        ai.stage === 'HLD' || ai.stage === 'LLD' || ai.stage === 'AS-BUILT'
          ? ai.stage
          : stage;

      const validDrafting: DraftingStyle =
        ai.draftingStyle === 'HIGHWAY_LONGHAUL' ? 'HIGHWAY_LONGHAUL' : 'VECTOR_URBAN';

      const mergedPlan: KmzDesignPlan = {
        ...localBaselinePlan,
        corridorUnderstanding:
          ai.corridorUnderstanding || localBaselinePlan.corridorUnderstanding,
        referencePatternsApplied: Array.isArray(ai.referencePatternsApplied)
          ? ai.referencePatternsApplied
          : [],
        questionsOrWarnings: Array.isArray(ai.questionsOrWarnings)
          ? ai.questionsOrWarnings
          : localBaselinePlan.questionsOrWarnings,
        projectTitle: projectTitle.trim() || ai.projectTitle || localBaselinePlan.projectTitle,
        region: region.trim() || ai.region || localBaselinePlan.region,
        fibreCode: ai.fibreCode || localBaselinePlan.fibreCode,
        stage: validStage,
        draftingStyle: validDrafting,
        nodePrefix: (ai.nodePrefix || localBaselinePlan.nodePrefix).toString().trim().toUpperCase() || 'HH',
        cableSpec: cableSpec.trim() || ai.cableSpec || localBaselinePlan.cableSpec,
        fiberCount: Number(ai.fiberCount) > 0 ? Math.round(Number(ai.fiberCount)) : localBaselinePlan.fiberCount,
        hdpeSpec: ai.hdpeSpec || localBaselinePlan.hdpeSpec,
        hdpeDuctCount:
          Number(ai.hdpeDuctCount) > 0
            ? Math.round(Number(ai.hdpeDuctCount))
            : localBaselinePlan.hdpeDuctCount,
        trenchDepthMm:
          Number(ai.trenchDepthMm) >= 400
            ? Math.round(Number(ai.trenchDepthMm))
            : localBaselinePlan.trenchDepthMm,
        trenchWidthMm:
          Number(ai.trenchWidthMm) >= 150
            ? Math.round(Number(ai.trenchWidthMm))
            : localBaselinePlan.trenchWidthMm,
        chamberStrategy: validStrategy,
        targetSpacingMeters:
          Number(ai.targetSpacingMeters) >= 50
            ? Math.round(Number(ai.targetSpacingMeters))
            : localBaselinePlan.targetSpacingMeters,
        chambersPerSheet: Math.max(
          2,
          Math.min(4, Math.round(Number(ai.chambersPerSheet) || localBaselinePlan.chambersPerSheet))
        ),
        drumCapacityMeters:
          Number(ai.drumCapacityMeters) >= 500
            ? Math.round(Number(ai.drumCapacityMeters))
            : localBaselinePlan.drumCapacityMeters,
        slackLoopMeters:
          Number.isFinite(Number(ai.slackLoopMeters)) && Number(ai.slackLoopMeters) >= 0
            ? Math.round(Number(ai.slackLoopMeters))
            : localBaselinePlan.slackLoopMeters,
        jointSpliceSlackMeters:
          Number.isFinite(Number(ai.jointSpliceSlackMeters)) && Number(ai.jointSpliceSlackMeters) >= 0
            ? Math.round(Number(ai.jointSpliceSlackMeters))
            : localBaselinePlan.jointSpliceSlackMeters,
        plannedCrossings: Array.isArray(ai.plannedCrossings) ? ai.plannedCrossings : undefined,
      };

      setDesignPlan(mergedPlan);
      setAiPlanUsed(true);
      setAnalyzedModelName(data.modelUsed || customModelId || 'gemini-4-hydrogen');
      setKmzStep('review');
    } catch (err) {
      setAnalyzeError(
        err instanceof Error
          ? `${err.message} You can still click "Configure Plan Manually" below to customize and build cleanly.`
          : 'Unable to reach AI analyzer. Use "Configure Plan Manually" below.'
      );
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleOpenManualReview = () => {
    if (!parsedKmz) return;
    setAnalyzeError(null);
    setDesignPlan(buildLocalPlan());
    setAiPlanUsed(false);
    setAnalyzedModelName(null);
    setKmzStep('review');
  };

  const handleConfirmBuildDesign = (e: React.FormEvent) => {
    e.preventDefault();
    if (!parsedKmz || !designPlan) return;
    onCreateFromKmz(
      parsedKmz,
      designPlan,
      hasActiveProject ? openMode : 'new-tab',
      aiPlanUsed
    );
    setParsedKmz(null);
    setDesignPlan(null);
    setKmzStep('intake');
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-3 sm:p-5"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl max-h-[92vh] flex flex-col rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#080808] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-neutral-200 dark:border-neutral-800">
          <div>
            <h2 className="text-base font-bold text-neutral-900 dark:text-white">
              {mode === 'kmz' && kmzStep === 'review'
                ? 'Review & Approve Fiber Design Plan'
                : 'New Project & KMZ Design Studio'}
            </h2>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
              {mode === 'kmz' && kmzStep === 'review'
                ? 'Inspect how the corridor was understood and adjust chambers, sheets, drums, and specs before generating CAD sheets.'
                : 'Inspect your KMZ first, attach read-only Reference Designs for the AI to study, and review the plan before sheets are drawn.'}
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

        {/* Mode Tabs (hidden while in KMZ Step 2 review to keep focus clean) */}
        {kmzStep === 'intake' && (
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
                Design from KMZ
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
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5">
          {/* KMZ STEP 1: INTAKE, LIVE INVENTORY & REFERENCE PICKER */}
          {mode === 'kmz' && kmzStep === 'intake' && (
            <div className="space-y-4">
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
                  className={`rounded-xl border-2 border-dashed p-7 text-center transition-colors ${
                    isDragOver
                      ? 'border-blue-500 bg-blue-50/70 dark:bg-blue-950/30'
                      : 'border-neutral-300 dark:border-neutral-700 bg-neutral-50/80 dark:bg-black'
                  }`}
                >
                  <FileUp className="w-8 h-8 mx-auto text-neutral-400 mb-2" />
                  <p className="text-sm font-semibold text-neutral-800 dark:text-neutral-100">
                    Drop your Google Earth `.kmz` or `.kml` file here
                  </p>
                  <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1 max-w-md mx-auto">
                    Nothing is auto-dumped. We parse what is inside your KMZ first so you and the AI can plan the chambers, sheets, and style together.
                  </p>
                  <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => kmzInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-neutral-900 text-white hover:bg-neutral-800 dark:bg-white dark:text-black dark:hover:bg-neutral-200 transition-colors"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      Browse KMZ / KML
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
                /* Parsed KMZ Live Inventory Card */
                <div className="rounded-xl border border-emerald-300 dark:border-emerald-900/70 bg-emerald-50/50 dark:bg-emerald-950/20 p-4 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                        <span className="text-xs font-bold text-neutral-900 dark:text-white truncate">
                          {parsedKmz.fileName}
                        </span>
                      </div>
                      <p className="text-[11px] text-neutral-600 dark:text-neutral-400 mt-0.5">
                        Parsed cleanly in UTM Zone {parsedKmz.coordinateSystem.utmZones.join('/') || 'Auto'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setParsedKmz(null);
                        setKmzError(null);
                        setAnalyzeError(null);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold text-rose-700 dark:text-rose-300 bg-white dark:bg-black border border-rose-200 dark:border-rose-900 hover:bg-rose-50 dark:hover:bg-rose-950/50 shrink-0 transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Remove
                    </button>
                  </div>

                  {kmzStats && (
                    <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                      <div className="rounded-lg bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 px-2.5 py-1.5">
                        <div className="text-[9.5px] uppercase text-neutral-500">Length</div>
                        <div className="text-xs font-mono font-bold text-neutral-900 dark:text-white">
                          {kmzStats.totalKm.toFixed(2)} km
                        </div>
                      </div>
                      <div className="rounded-lg bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 px-2.5 py-1.5">
                        <div className="text-[9.5px] uppercase text-neutral-500">Routes</div>
                        <div className="text-xs font-mono font-bold text-neutral-900 dark:text-white">
                          {kmzStats.routes}
                        </div>
                      </div>
                      <div className="rounded-lg bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 px-2.5 py-1.5">
                        <div className="text-[9.5px] uppercase text-neutral-500">Sites</div>
                        <div className="text-xs font-mono font-bold text-neutral-900 dark:text-white">
                          {kmzStats.sites}
                        </div>
                      </div>
                      <div className="rounded-lg bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 px-2.5 py-1.5">
                        <div className="text-[9.5px] uppercase text-neutral-500">Manholes</div>
                        <div
                          className={`text-xs font-mono font-bold ${
                            kmzStats.manholes === 0
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-neutral-900 dark:text-white'
                          }`}
                        >
                          {kmzStats.manholes}
                        </div>
                      </div>
                      <div className="rounded-lg bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 px-2.5 py-1.5">
                        <div className="text-[9.5px] uppercase text-neutral-500">Roads</div>
                        <div className="text-xs font-mono font-bold text-neutral-900 dark:text-white">
                          {kmzStats.roads}
                        </div>
                      </div>
                      <div className="rounded-lg bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 px-2.5 py-1.5">
                        <div className="text-[9.5px] uppercase text-neutral-500">Crossings</div>
                        <div className="text-xs font-mono font-bold text-neutral-900 dark:text-white">
                          {kmzStats.crossings}
                        </div>
                      </div>
                    </div>
                  )}

                  {kmzStats && kmzStats.manholes === 0 && (
                    <p className="text-[11px] text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      This KMZ has no chamber pins yet — the planner will engineer proper chamber spacing, joint boxes, and 2–4 chamber Strip Map sheets along your exact route.
                    </p>
                  )}
                </div>
              )}

              {kmzError && (
                <div className="rounded-lg border border-rose-300 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
                  {kmzError}
                </div>
              )}

              {/* Reference Designs Picker (Read-Only) */}
              <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/60 dark:bg-[#050505] p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-neutral-900 dark:text-white">
                    <BookOpen className="w-3.5 h-3.5 text-sky-500" />
                    Reference Designs for AI to Study (Read-Only)
                  </div>
                  <span className="text-[10.5px] font-mono text-neutral-500">
                    {selectedRefIds.length} selected
                  </span>
                </div>

                {managedReferences.length === 0 ? (
                  <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
                    No Reference Designs uploaded yet. You can still analyze and design this KMZ now, or upload your clean reference designs in Project Hub anytime so the AI matches your exact drawing style.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-36 overflow-y-auto pr-1">
                    {managedReferences.map((ref) => {
                      const checked = selectedRefIds.includes(ref.id);
                      return (
                        <button
                          key={ref.id}
                          type="button"
                          onClick={() => toggleReferenceSelection(ref.id)}
                          className={`text-left rounded-lg border p-2.5 transition-colors flex items-start gap-2 ${
                            checked
                              ? 'border-blue-500 bg-blue-50/70 dark:bg-blue-950/30'
                              : 'border-neutral-200 dark:border-neutral-800 bg-white dark:bg-black hover:border-neutral-300 dark:hover:border-neutral-700'
                          }`}
                        >
                          <div
                            className={`mt-0.5 w-4 h-4 rounded flex items-center justify-center border shrink-0 ${
                              checked
                                ? 'bg-blue-600 border-blue-600 text-white'
                                : 'border-neutral-300 dark:border-neutral-700'
                            }`}
                          >
                            {checked && <Check className="w-3 h-3" />}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="text-[11.5px] font-semibold text-neutral-900 dark:text-white truncate">
                              {ref.name}
                            </div>
                            <div className="text-[10px] font-mono text-neutral-500 truncate">
                              {ref.stage} · {ref.designFileName || `${ref.sheetCount} sheets`}
                            </div>
                          </div>
                          <span title="Read-only untouched original" className="shrink-0 mt-0.5">
                            <ShieldCheck className="w-3.5 h-3.5 text-sky-500" />
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Project Brief & Optional Details */}
              <div className="space-y-3">
                <div>
                  <label className="block text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                    Design Instructions / Brief for the AI
                  </label>
                  <textarea
                    rows={3}
                    value={brief}
                    onChange={(e) => setBrief(e.target.value)}
                    placeholder="Describe how you want this route designed — e.g. 'Design as-built with 480m spacing, 96F cable on 3km drums, 3 chambers per strip sheet, thrustboring at main asphalt junctions, follow my uploaded reference style.'"
                    className="w-full p-3 rounded-xl text-xs bg-white dark:bg-black border border-neutral-300 dark:border-neutral-800 text-neutral-900 dark:text-white placeholder:text-neutral-400 focus:outline-none focus:border-blue-500"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                      Project Title
                    </label>
                    <input
                      type="text"
                      value={projectTitle}
                      onChange={(e) => setProjectTitle(e.target.value)}
                      placeholder="Auto from KMZ"
                      className="w-full h-9 px-3 rounded-lg text-xs bg-white dark:bg-black border border-neutral-300 dark:border-neutral-800 text-neutral-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                      Design Stage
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
                      Region / City
                    </label>
                    <input
                      type="text"
                      value={region}
                      onChange={(e) => setRegion(e.target.value)}
                      placeholder="Optional"
                      className="w-full h-9 px-3 rounded-lg text-xs bg-white dark:bg-black border border-neutral-300 dark:border-neutral-800 text-neutral-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                      Client (Optional)
                    </label>
                    <input
                      type="text"
                      value={clientName}
                      onChange={(e) => setClientName(e.target.value)}
                      placeholder="Leave blank if none"
                      className="w-full h-9 px-3 rounded-lg text-xs bg-white dark:bg-black border border-neutral-300 dark:border-neutral-800 text-neutral-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                      Contractor / Firm
                    </label>
                    <input
                      type="text"
                      value={contractorName}
                      onChange={(e) => setContractorName(e.target.value)}
                      placeholder="Leave blank if none"
                      className="w-full h-9 px-3 rounded-lg text-xs bg-white dark:bg-black border border-neutral-300 dark:border-neutral-800 text-neutral-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                      Cable Spec (Optional)
                    </label>
                    <input
                      type="text"
                      value={cableSpec}
                      onChange={(e) => setCableSpec(e.target.value)}
                      placeholder="e.g. GYFTY 96F G.652D"
                      className="w-full h-9 px-3 rounded-lg text-xs font-mono bg-white dark:bg-black border border-neutral-300 dark:border-neutral-800 text-neutral-900 dark:text-white"
                    />
                  </div>
                </div>
              </div>

              {analyzeError && (
                <div className="rounded-xl border border-rose-300 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300">
                  {analyzeError}
                </div>
              )}

              {/* Step 1 Footer Buttons */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-neutral-200 dark:border-neutral-800">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3.5 py-2 rounded-lg text-xs font-semibold text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors"
                >
                  Cancel
                </button>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={!parsedKmz || isAnalyzing}
                    onClick={handleOpenManualReview}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold border border-neutral-300 dark:border-neutral-700 text-neutral-800 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-900 disabled:opacity-40 transition-colors"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    Configure Plan Manually
                  </button>
                  <button
                    type="button"
                    disabled={!parsedKmz || isAnalyzing}
                    onClick={() => void handleAnalyzeWithAi()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-40 transition-colors"
                  >
                    {isAnalyzing ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        Analyzing KMZ &amp; References…
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-3.5 h-3.5" />
                        Analyze &amp; Plan with AI
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* KMZ STEP 2: REVIEW & EDIT ENGINEERING PLAN BEFORE DRAWING */}
          {mode === 'kmz' && kmzStep === 'review' && designPlan && parsedKmz && (
            <form onSubmit={handleConfirmBuildDesign} className="space-y-4">
              {/* Understanding & Reference Patterns Summary */}
              <div className="rounded-xl border border-blue-200 dark:border-blue-900/70 bg-blue-50/50 dark:bg-blue-950/20 p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-bold text-blue-900 dark:text-sky-300 flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5" />
                    {aiPlanUsed
                      ? `AI Corridor Understanding (${analyzedModelName || 'Gemini'})`
                      : 'Corridor Analysis Summary'}
                  </div>
                  <span className="text-[10.5px] font-mono text-neutral-500 dark:text-neutral-400">
                    {parsedKmz.fileName}
                  </span>
                </div>
                <p className="text-xs leading-relaxed text-neutral-800 dark:text-neutral-200">
                  {designPlan.corridorUnderstanding}
                </p>

                {designPlan.referencePatternsApplied.length > 0 && (
                  <div className="pt-2 border-t border-blue-200/70 dark:border-blue-900/50">
                    <div className="text-[10.5px] font-bold uppercase tracking-wider text-blue-800 dark:text-sky-400 mb-1">
                      Patterns Learned From Your Reference Design(s)
                    </div>
                    <ul className="space-y-1 text-[11.5px] text-neutral-700 dark:text-neutral-300 list-disc pl-4">
                      {designPlan.referencePatternsApplied.map((pat, i) => (
                        <li key={i}>{pat}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {designPlan.questionsOrWarnings.length > 0 && (
                  <div className="pt-2 border-t border-blue-200/70 dark:border-blue-900/50 space-y-1">
                    {designPlan.questionsOrWarnings.map((w, i) => (
                      <div
                        key={i}
                        className="text-[11px] text-amber-800 dark:text-amber-300 flex items-start gap-1.5"
                      >
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        <span>{w}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Editable Engineering Plan Controls */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                    Chamber Placement Strategy
                  </label>
                  <select
                    value={designPlan.chamberStrategy}
                    onChange={(e) =>
                      setDesignPlan((p) =>
                        p ? { ...p, chamberStrategy: e.target.value as ChamberDesignStrategy } : p
                      )
                    }
                    className="w-full h-9 px-3 rounded-lg text-xs bg-white dark:bg-black border border-neutral-300 dark:border-neutral-800 text-neutral-900 dark:text-white"
                  >
                    <option value="auto-space">Auto-Space Chambers Along Exact KMZ Route</option>
                    <option value="hybrid">Hybrid — Keep KMZ Manholes &amp; Fill Long Gaps</option>
                    <option value="keep-supplied">Keep Supplied KMZ Manholes Only</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                    Target Spacing (m)
                  </label>
                  <input
                    type="number"
                    min={50}
                    max={2500}
                    step={10}
                    value={designPlan.targetSpacingMeters}
                    onChange={(e) =>
                      setDesignPlan((p) =>
                        p ? { ...p, targetSpacingMeters: Number(e.target.value) || 480 } : p
                      )
                    }
                    className="w-full h-9 px-3 rounded-lg text-xs font-mono bg-white dark:bg-black border border-neutral-300 dark:border-neutral-800 text-neutral-900 dark:text-white"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                    Chambers per Strip Sheet
                  </label>
                  <select
                    value={designPlan.chambersPerSheet}
                    onChange={(e) =>
                      setDesignPlan((p) =>
                        p ? { ...p, chambersPerSheet: Number(e.target.value) } : p
                      )
                    }
                    className="w-full h-9 px-3 rounded-lg text-xs font-mono bg-white dark:bg-black border border-neutral-300 dark:border-neutral-800 text-neutral-900 dark:text-white"
                  >
                    <option value={2}>2 chambers / sheet</option>
                    <option value={3}>3 chambers / sheet (Recommended)</option>
                    <option value={4}>4 chambers / sheet</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                    Cable Drum Length (m)
                  </label>
                  <input
                    type="number"
                    min={500}
                    max={6000}
                    step={500}
                    value={designPlan.drumCapacityMeters}
                    onChange={(e) =>
                      setDesignPlan((p) =>
                        p ? { ...p, drumCapacityMeters: Number(e.target.value) || 3000 } : p
                      )
                    }
                    className="w-full h-9 px-3 rounded-lg text-xs font-mono bg-white dark:bg-black border border-neutral-300 dark:border-neutral-800 text-neutral-900 dark:text-white"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                    Chamber Prefix
                  </label>
                  <input
                    type="text"
                    value={designPlan.nodePrefix}
                    onChange={(e) =>
                      setDesignPlan((p) => (p ? { ...p, nodePrefix: e.target.value } : p))
                    }
                    className="w-full h-9 px-3 rounded-lg text-xs font-mono bg-white dark:bg-black border border-neutral-300 dark:border-neutral-800 text-neutral-900 dark:text-white"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                    Cable Specification
                  </label>
                  <input
                    type="text"
                    value={designPlan.cableSpec}
                    onChange={(e) =>
                      setDesignPlan((p) => (p ? { ...p, cableSpec: e.target.value } : p))
                    }
                    className="w-full h-9 px-3 rounded-lg text-xs font-mono bg-white dark:bg-black border border-neutral-300 dark:border-neutral-800 text-neutral-900 dark:text-white"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                    HDPE Duct Spec
                  </label>
                  <input
                    type="text"
                    value={designPlan.hdpeSpec}
                    onChange={(e) =>
                      setDesignPlan((p) => (p ? { ...p, hdpeSpec: e.target.value } : p))
                    }
                    className="w-full h-9 px-3 rounded-lg text-xs font-mono bg-white dark:bg-black border border-neutral-300 dark:border-neutral-800 text-neutral-900 dark:text-white"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                    Trench Size (W × D mm)
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      min={150}
                      max={1000}
                      value={designPlan.trenchWidthMm}
                      onChange={(e) =>
                        setDesignPlan((p) =>
                          p ? { ...p, trenchWidthMm: Number(e.target.value) || 300 } : p
                        )
                      }
                      aria-label="Trench width mm"
                      className="w-full h-9 px-2 rounded-lg text-xs font-mono bg-white dark:bg-black border border-neutral-300 dark:border-neutral-800 text-neutral-900 dark:text-white"
                    />
                    <span className="text-xs text-neutral-400">×</span>
                    <input
                      type="number"
                      min={400}
                      max={2500}
                      value={designPlan.trenchDepthMm}
                      onChange={(e) =>
                        setDesignPlan((p) =>
                          p ? { ...p, trenchDepthMm: Number(e.target.value) || 900 } : p
                        )
                      }
                      aria-label="Trench depth mm"
                      className="w-full h-9 px-2 rounded-lg text-xs font-mono bg-white dark:bg-black border border-neutral-300 dark:border-neutral-800 text-neutral-900 dark:text-white"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                    Drafting Style
                  </label>
                  <select
                    value={designPlan.draftingStyle}
                    onChange={(e) =>
                      setDesignPlan((p) =>
                        p ? { ...p, draftingStyle: e.target.value as DraftingStyle } : p
                      )
                    }
                    className="w-full h-9 px-3 rounded-lg text-xs bg-white dark:bg-black border border-neutral-300 dark:border-neutral-800 text-neutral-900 dark:text-white"
                  >
                    <option value="VECTOR_URBAN">Urban Vector Corridor</option>
                    <option value="HIGHWAY_LONGHAUL">Highway Long-Haul</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                    Title Block Layout
                  </label>
                  <select
                    value={designPlan.titleBlockStyle}
                    onChange={(e) =>
                      setDesignPlan((p) =>
                        p ? { ...p, titleBlockStyle: e.target.value as TitleBlockStyle } : p
                      )
                    }
                    className="w-full h-9 px-3 rounded-lg text-xs bg-white dark:bg-black border border-neutral-300 dark:border-neutral-800 text-neutral-900 dark:text-white"
                  >
                    <option value="CUSTOM">Custom Clean</option>
                    <option value="MTN_BAYOBAB">Compact Dual-Logo Layout</option>
                    <option value="BAYOBAB_ICHIEM">Page X of N Layout</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                    Approved By (for BoQ)
                  </label>
                  <input
                    type="text"
                    value={designPlan.approvedBy}
                    onChange={(e) =>
                      setDesignPlan((p) => (p ? { ...p, approvedBy: e.target.value } : p))
                    }
                    placeholder="Engineer name"
                    className="w-full h-9 px-3 rounded-lg text-xs bg-white dark:bg-black border border-neutral-300 dark:border-neutral-800 text-neutral-900 dark:text-white"
                  />
                </div>
              </div>

              {/* Approve Engineering Rule Profile Toggle + Live Output Preview */}
              <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-[#050505] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <label className="flex items-center gap-2 text-xs text-neutral-800 dark:text-neutral-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={designPlan.approveRuleProfile}
                    onChange={(e) =>
                      setDesignPlan((p) =>
                        p ? { ...p, approveRuleProfile: e.target.checked } : p
                      )
                    }
                    className="rounded"
                  />
                  <span>Approve these specs for BoQ, Drum Plan &amp; Optical Budget</span>
                </label>

                {estimatedCounts && (
                  <div className="text-[11px] font-mono text-emerald-700 dark:text-emerald-400 shrink-0">
                    ~{estimatedCounts.estNodes} chambers · ~{estimatedCounts.estStripSheets} strip sheets · ~{estimatedCounts.estJoints} joint box{estimatedCounts.estJoints === 1 ? '' : 'es'}
                  </div>
                )}
              </div>

              {/* Step 2 Footer */}
              <div className="flex items-center justify-between gap-2 pt-3 border-t border-neutral-200 dark:border-neutral-800">
                <button
                  type="button"
                  onClick={() => setKmzStep('intake')}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Back
                </button>
                <button
                  type="submit"
                  disabled={isGenerating}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-40 transition-colors"
                >
                  {isGenerating ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Generating Design…
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-3.5 h-3.5" />
                      {openMode === 'replace-current' && hasActiveProject
                        ? 'Generate into Active Tab'
                        : 'Generate Design Package'}
                    </>
                  )}
                </button>
              </div>
            </form>
          )}

          {/* BLANK WORKSPACE MODE */}
          {mode === 'blank' && (
            <form onSubmit={handleSubmitBlank} className="space-y-4">
              <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-black p-3.5 text-xs text-neutral-600 dark:text-neutral-400">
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

          {/* ARCHIVE JSON MODE */}
          {mode === 'archive' && (
            <div className="space-y-4">
              <div className="rounded-xl border-2 border-dashed border-neutral-300 dark:border-neutral-700 bg-neutral-50/80 dark:bg-black p-8 text-center">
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
