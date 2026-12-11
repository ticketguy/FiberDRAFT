import React, { useEffect, useState } from 'react';
import {
  Check,
  Database,
  Download,
  ExternalLink,
  FolderPlus,
  Layers,
  Sliders,
  Trash2,
} from 'lucide-react';
import { EngineeringPackage } from '../types/engineering';
import {
  getTrainingCloudStatus,
  listTrainingRevisions,
  downloadApprovedTrainingPairs,
  TrainingApprovalRecord,
  TrainingCloudStatus,
  TrainingRevisionRecord,
  TrainingRootReference,
} from '../lib/trainingLedgerClient';
import {
  buildGeminiSftJsonl,
  buildTrainingCorpusJson,
  REFERENCE_BLUEPRINTS,
} from '../data/referenceCorpus';

interface TrainingStudioPanelProps {
  activePkg: EngineeringPackage;
  customTrainingPackages: EngineeringPackage[];
  customModelId: string;
  onUpdateCustomModelId: (modelId: string) => void;
  onAddCurrentToCorpus: () => void;
  onRemoveCustomPackage: (id: string) => void;
  onLoadPackage: (pkg: EngineeringPackage, label: string) => void;
  trainingWriteToken: string;
  onTrainingWriteTokenChange: (token: string) => void;
  projectId: string;
  rootReferenceId?: string;
  headRevisionId?: string;
  onRegisterManualReference: (file: File) => Promise<TrainingRootReference>;
  onLinkActivePackageAsReference: (rootReferenceId: string, sourceFileName?: string) => Promise<string>;
  onApproveTrainingRevision: (
    revisionId: string,
    approvedBy: string,
    status: 'approved' | 'rejected',
    qaSummary?: string
  ) => Promise<TrainingApprovalRecord>;
}

export const TrainingStudioPanel: React.FC<TrainingStudioPanelProps> = ({
  activePkg,
  customTrainingPackages,
  customModelId,
  onUpdateCustomModelId,
  onAddCurrentToCorpus,
  onRemoveCustomPackage,
  onLoadPackage,
  trainingWriteToken,
  onTrainingWriteTokenChange,
  projectId,
  rootReferenceId,
  headRevisionId,
  onRegisterManualReference,
  onLinkActivePackageAsReference,
  onApproveTrainingRevision,
}) => {
  const [modelDraft, setModelDraft] = useState(customModelId);
  const [savedEndpointNotice, setSavedEndpointNotice] = useState(false);
  const [trainingCloudStatus, setTrainingCloudStatus] = useState<TrainingCloudStatus | null>(null);
  const [trainingHistory, setTrainingHistory] = useState<TrainingRevisionRecord[]>([]);
  const [trainingApprovals, setTrainingApprovals] = useState<TrainingApprovalRecord[]>([]);
  const [trainingPanelError, setTrainingPanelError] = useState<string | null>(null);
  const [trainingPanelNotice, setTrainingPanelNotice] = useState<string | null>(null);
  const [originalFile, setOriginalFile] = useState<File | null>(null);
  const [registeredReference, setRegisteredReference] = useState<TrainingRootReference | null>(null);
  const [isRegisteringReference, setIsRegisteringReference] = useState(false);
  const [isLinkingReference, setIsLinkingReference] = useState(false);
  const [confirmedOriginalSnapshot, setConfirmedOriginalSnapshot] = useState(false);
  const [reviewerName, setReviewerName] = useState('');
  const [qaSummary, setQaSummary] = useState('');
  const [busyRevisionId, setBusyRevisionId] = useState<string | null>(null);

  useEffect(() => {
    getTrainingCloudStatus()
      .then(setTrainingCloudStatus)
      .catch((err) =>
        setTrainingPanelError(err instanceof Error ? err.message : 'Unable to check training storage status.')
      );
  }, []);

  useEffect(() => {
    if (!trainingWriteToken.trim()) {
      setTrainingHistory([]);
      setTrainingApprovals([]);
      return;
    }
    listTrainingRevisions(projectId, trainingWriteToken)
      .then((data) => {
        setTrainingHistory(data.revisions);
        setTrainingApprovals(data.approvals);
        setTrainingPanelError(null);
      })
      .catch((err) =>
        setTrainingPanelError(err instanceof Error ? err.message : 'Unable to load revision history.')
      );
  }, [projectId, trainingWriteToken, rootReferenceId, headRevisionId]);

  const handleRegisterOriginal = async () => {
    if (!originalFile) {
      setTrainingPanelError('Choose the exact original hand-designed drawing first.');
      return;
    }
    setIsRegisteringReference(true);
    setTrainingPanelError(null);
    setTrainingPanelNotice(null);
    try {
      const reference = await onRegisterManualReference(originalFile);
      setRegisteredReference(reference);
      setConfirmedOriginalSnapshot(false);
      setTrainingPanelNotice(
        `Original stored immutably. SHA-256: ${reference.sha256}`
      );
    } catch (err) {
      setTrainingPanelError(err instanceof Error ? err.message : 'Unable to register original drawing.');
    } finally {
      setIsRegisteringReference(false);
    }
  };

  const handleLinkOriginalSnapshot = async () => {
    const referenceId = registeredReference?.rootReferenceId || rootReferenceId;
    if (!referenceId) {
      setTrainingPanelError('Register the exact original drawing before linking its package snapshot.');
      return;
    }
    if (!confirmedOriginalSnapshot) {
      setTrainingPanelError('Confirm that the active package exactly represents the original hand-designed drawing before linking it.');
      return;
    }
    setIsLinkingReference(true);
    setTrainingPanelError(null);
    try {
      const revisionId = await onLinkActivePackageAsReference(referenceId, registeredReference?.sourceFileName || originalFile?.name || '');
      setTrainingPanelNotice(`Locked original package snapshot: ${revisionId}`);
    } catch (err) {
      setTrainingPanelError(err instanceof Error ? err.message : 'Unable to link original package snapshot.');
    } finally {
      setIsLinkingReference(false);
    }
  };

  const handleReviewRevision = async (
    revisionId: string,
    status: 'approved' | 'rejected'
  ) => {
    if (!reviewerName.trim()) {
      setTrainingPanelError('Enter the engineer/reviewer name or ID before approving a revision.');
      return;
    }
    setBusyRevisionId(revisionId);
    setTrainingPanelError(null);
    try {
      const approval = await onApproveTrainingRevision(
        revisionId,
        reviewerName.trim(),
        status,
        qaSummary.trim() || undefined
      );
      setTrainingApprovals((previous) => [...previous, approval]);
      setTrainingPanelNotice(
        status === 'approved'
          ? approval.pairCreated
            ? `Engineer approval recorded and training pair created: ${approval.pairObjectUri || 'stored in Cloud Storage'}.`
            : `Engineer approval recorded, but no training pair was created: ${approval.pairReason || 'the source/input lineage is incomplete'}.`
          : 'Revision rejection recorded. It remains in history but is excluded from the approved training dataset.'
      );
    } catch (err) {
      setTrainingPanelError(err instanceof Error ? err.message : 'Unable to save engineer review.');
    } finally {
      setBusyRevisionId(null);
    }
  };

  const latestApprovalFor = (revisionId: string) =>
    trainingApprovals
      .filter((approval) => approval.revisionId === revisionId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];

  const isCurrentInCustom = customTrainingPackages.some((p) => p.id === activePkg.id);
  const totalTrainingExamples =
    REFERENCE_BLUEPRINTS.length +
    customTrainingPackages.filter(
      (cp) => !REFERENCE_BLUEPRINTS.some((rb) => rb.loadablePackage?.id === cp.id)
    ).length;

  const handleDownloadJsonl = () => {
    const jsonl = buildGeminiSftJsonl(customTrainingPackages);
    const blob = new Blob([jsonl], { type: 'application/jsonl;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `fibredraft_ftts_sft_${totalTrainingExamples}_examples.jsonl`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadCorpusJson = () => {
    const json = buildTrainingCorpusJson(customTrainingPackages);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `fibredraft_osp_corpus_${totalTrainingExamples}_blueprints.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSaveModelEndpoint = (e: React.FormEvent) => {
    e.preventDefault();
    onUpdateCustomModelId(modelDraft.trim());
    setSavedEndpointNotice(true);
    setTimeout(() => setSavedEndpointNotice(false), 2400);
  };

  return (
    <div className="flex-1 min-h-0 overflow-y-auto bg-slate-50 p-6 space-y-6">
      {/* Header & SFT Dataset Export Row */}
      <div className="bg-white border border-slate-200 rounded-lg p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <div className="flex items-center gap-2 text-slate-900">
              <Database className="w-4 h-4 text-blue-700" />
              <h2 className="text-base font-bold font-[Plus_Jakarta_Sans]">
                Reference Blueprint Corpus &amp; Model Fine-Tuning Studio
              </h2>
            </div>
            <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
              Generic text-to-image prompts cannot draft accurate CAD drawings. FibreDraft pairs a{' '}
              <span className="font-semibold text-slate-800">
                9-reference calibrated OSP engineering model
              </span>{' '}
              (KMZ &rarr; strict JSON engineering spec) with a{' '}
              <span className="font-semibold text-slate-800">
                deterministic GPS-true CAD vector compiler
              </span>
              . Export your verified corpus below as a Gemini Supervised Fine-Tuning (.jsonl)
              dataset to train your own dedicated company model in Vertex AI or Google AI Studio.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onAddCurrentToCorpus}
              disabled={isCurrentInCustom}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-50 transition-colors"
            >
              <FolderPlus className="w-3.5 h-3.5 text-blue-700" />
              {isCurrentInCustom
                ? 'Active Package Saved'
                : 'Add Active Package to Training Set'}
            </button>
            <button
              type="button"
              onClick={handleDownloadCorpusJson}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 rounded-md hover:bg-slate-50 transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              Export Corpus (.json)
            </button>
            <button
              type="button"
              onClick={handleDownloadJsonl}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 rounded-md hover:bg-blue-800 transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              Export Gemini SFT Dataset (.jsonl)
            </button>
          </div>
        </div>

        {/* Summary Metrics Bar */}
        <div className="grid grid-cols-4 gap-3 mt-5 pt-4 border-t border-slate-200">
          <div className="bg-slate-50 border border-slate-200 rounded-md px-3.5 py-2.5">
            <div className="text-[11px] font-medium text-slate-500">Reference Blueprints</div>
            <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">
              {REFERENCE_BLUEPRINTS.length} PDFs
            </div>
          </div>
          <div className="bg-slate-50 border border-slate-200 rounded-md px-3.5 py-2.5">
            <div className="text-[11px] font-medium text-slate-500">CAD Templates Distilled</div>
            <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">
              4 Variants
            </div>
          </div>
          <div className="bg-slate-50 border border-slate-200 rounded-md px-3.5 py-2.5">
            <div className="text-[11px] font-medium text-slate-500">Total SFT Examples</div>
            <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">
              {totalTrainingExamples} Rows
            </div>
          </div>
          <div className="bg-slate-50 border border-slate-200 rounded-md px-3.5 py-2.5">
            <div className="text-[11px] font-medium text-slate-500">Active Inference Model</div>
            <div className="text-xs font-bold font-mono text-blue-700 mt-1.5 truncate">
              {customModelId || 'gemini-4-hydrogen (9-ref calibrated)'}
            </div>
          </div>
        </div>
      </div>


      {/* Immutable original reference and append-only design revision ledger */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900">Training Data Ledger &amp; Original Reference</h3>
            <p className="text-xs text-slate-600 mt-1 max-w-3xl">
              Register the exact drawing you designed by hand as the locked root. Gemini edits and future FiberDraft outputs are stored as separate revisions. Nothing becomes a supervised target until an engineer approves it.
            </p>
          </div>
          <span className={`text-[11px] font-semibold px-2 py-1 rounded border ${trainingCloudStatus?.configured && trainingCloudStatus.writeEnabled ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-amber-50 text-amber-800 border-amber-200'}`}>
            {trainingCloudStatus?.configured
              ? trainingCloudStatus.writeEnabled
                ? 'Cloud storage configured'
                : 'Cloud writes not enabled'
              : 'Cloud storage not configured'}
          </span>
        </div>

        {trainingCloudStatus && (
          <p className="text-[11px] text-slate-500">
            {trainingCloudStatus.message} {trainingCloudStatus.bucket ? `Bucket: ${trainingCloudStatus.bucket}` : ''}
          </p>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-slate-800">Server training-write token</label>
            <input
              type="password"
              autoComplete="off"
              value={trainingWriteToken}
              onChange={(event) => onTrainingWriteTokenChange(event.target.value)}
              placeholder="Enter FIBREDRAFT_TRAINING_WRITE_TOKEN"
              className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md"
            />
            <p className="text-[11px] text-slate-500">
              Set this same value as a server-side secret. It stays in this page's memory and is not saved to Local Storage.
            </p>
          </div>
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-slate-800">Current FiberDraft project</label>
            <div className="px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md break-all">
              {projectId}
            </div>
            <div className="text-[11px] text-slate-500">
              Root reference: {rootReferenceId || 'not registered'} · Current head: {headRevisionId || 'not saved yet'}
            </div>
          </div>
        </div>

        <div className="border-t border-slate-200 pt-4 space-y-3">
          <div>
            <label className="block text-xs font-semibold text-slate-800 mb-1.5">
              1. Upload the exact original hand-designed drawing
            </label>
            <input
              type="file"
              accept=".pdf,.dwg,.dxf,.vsdx,.svg,.kml,.kmz,.zip"
              onChange={(event) => setOriginalFile(event.target.files?.[0] || null)}
              className="block w-full text-xs text-slate-600 file:mr-3 file:px-3 file:py-2 file:border file:border-slate-300 file:rounded-md file:bg-white"
            />
            <p className="text-[11px] text-slate-500 mt-1">
              The uploaded bytes are fingerprinted and stored as a create-only object. This does not replace or modify any existing reference.
            </p>
          </div>
          <button
            type="button"
            onClick={handleRegisterOriginal}
            disabled={!originalFile || !trainingWriteToken.trim() || isRegisteringReference}
            className="px-3 py-2 text-xs font-semibold text-white bg-slate-900 rounded-md disabled:opacity-40"
          >
            {isRegisteringReference ? 'Registering original…' : 'Register immutable original'}
          </button>
          {(registeredReference || rootReferenceId) && (
            <div className="rounded-md border border-emerald-200 bg-emerald-50/60 p-3 space-y-1">
              <div className="text-xs font-semibold text-emerald-900">Original file registered</div>
              <div className="text-[11px] font-mono text-slate-700 break-all">
                {(registeredReference?.sourceFileName || 'Registered reference')}: {registeredReference?.sha256 || registeredReference?.rootReferenceId || rootReferenceId}
              </div>
              <label className="flex items-start gap-2 text-xs text-slate-700 pt-2">
                <input
                  type="checkbox"
                  checked={confirmedOriginalSnapshot}
                  onChange={(event) => setConfirmedOriginalSnapshot(event.target.checked)}
                  className="mt-0.5"
                />
                I confirm the active FiberDraft package below represents the original hand-designed drawing, before Gemini edits.
              </label>
              <button
                type="button"
                onClick={handleLinkOriginalSnapshot}
                disabled={!confirmedOriginalSnapshot || isLinkingReference || !trainingWriteToken.trim()}
                className="px-3 py-2 text-xs font-semibold text-white bg-emerald-700 rounded-md disabled:opacity-40"
              >
                {isLinkingReference ? 'Linking snapshot…' : 'Link active package as locked original snapshot'}
              </button>
            </div>
          )}
        </div>

        <div className="border-t border-slate-200 pt-4 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h4 className="text-xs font-bold text-slate-900">Project revision history</h4>
            <span className="text-[11px] text-slate-500">{trainingHistory.length} revisions · {trainingApprovals.length} review events</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={async () => {
                setTrainingPanelError(null);
                setTrainingPanelNotice(null);
                try {
                  await downloadApprovedTrainingPairs(trainingWriteToken);
                  setTrainingPanelNotice('Downloaded the current approved training-pair dataset.');
                } catch (err) {
                  setTrainingPanelError(err instanceof Error ? err.message : 'Unable to export training dataset.');
                }
              }}
              disabled={!trainingWriteToken.trim()}
              className="px-3 py-2 text-xs font-semibold text-white bg-blue-700 rounded-md disabled:opacity-40"
            >
              Export approved training pairs (.jsonl)
            </button>
            <span className="text-[11px] text-slate-500">Only revisions with a latest approval status of approved and complete source lineage are exported.</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-800 mb-1">Engineer / reviewer</label>
              <input
                value={reviewerName}
                onChange={(event) => setReviewerName(event.target.value)}
                placeholder="Name or engineer ID"
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-800 mb-1">QA review note (optional)</label>
              <input
                value={qaSummary}
                onChange={(event) => setQaSummary(event.target.value)}
                placeholder="QA evidence, check reference, or correction note"
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
              />
            </div>
          </div>
          {trainingHistory.length === 0 ? (
            <p className="text-xs text-slate-500">
              No cloud revisions loaded for this project yet. Once the write token and bucket are configured, subsequent generation, Gemini edits and FiberDraft edits will be recorded here.
            </p>
          ) : (
            <div className="divide-y divide-slate-200 border border-slate-200 rounded-md">
              {[...trainingHistory].reverse().map((revision) => {
                const approval = latestApprovalFor(revision.revisionId);
                const isLockedReference = revision.revisionKind === 'manual_reference';
                return (
                  <div key={revision.revisionId} className="p-3 flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-semibold text-slate-900">{revision.revisionKind.replace(/_/g, ' ')}</span>
                        <span className={`text-[10px] px-2 py-0.5 rounded border ${isLockedReference ? 'bg-slate-100 border-slate-300 text-slate-700' : approval?.status === 'approved' ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : approval?.status === 'rejected' ? 'bg-red-50 border-red-200 text-red-800' : 'bg-amber-50 border-amber-200 text-amber-800'}`}>
                          {isLockedReference ? 'locked reference' : approval?.status || 'candidate / unreviewed'}
                        </span>
                      </div>
                      <div className="text-[10px] text-slate-500 font-mono break-all">{revision.revisionId}</div>
                      <div className="text-[10px] text-slate-500">
                        {new Date(revision.createdAt).toLocaleString()} · parent: {revision.parentRevisionId || 'none'}
                      </div>
                      {approval && <div className="text-[10px] text-slate-600">Reviewed by {approval.approvedBy}</div>}
                    </div>
                    {!isLockedReference && (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleReviewRevision(revision.revisionId, 'approved')}
                          disabled={!trainingWriteToken.trim() || !reviewerName.trim() || busyRevisionId === revision.revisionId || approval?.status === 'approved'}
                          className="px-2.5 py-1.5 text-[10px] font-semibold rounded border border-emerald-300 text-emerald-800 hover:bg-emerald-50 disabled:opacity-40"
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          onClick={() => handleReviewRevision(revision.revisionId, 'rejected')}
                          disabled={!trainingWriteToken.trim() || !reviewerName.trim() || busyRevisionId === revision.revisionId || approval?.status === 'rejected'}
                          className="px-2.5 py-1.5 text-[10px] font-semibold rounded border border-red-200 text-red-700 hover:bg-red-50 disabled:opacity-40"
                        >
                          Reject
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
        {(trainingPanelError || trainingPanelNotice) && (
          <div className={`text-xs rounded-md border p-3 ${trainingPanelError ? 'bg-red-50 border-red-200 text-red-800' : 'bg-emerald-50 border-emerald-200 text-emerald-800'}`}>
            {trainingPanelError || trainingPanelNotice}
          </div>
        )}
      </div>

      {/* Custom Fine-Tuned Model Endpoint & Fine-Tuning Workflow */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <form
          onSubmit={handleSaveModelEndpoint}
          className="bg-white border border-slate-200 rounded-lg p-5 space-y-3"
        >
          <div className="flex items-center gap-2">
            <Sliders className="w-4 h-4 text-slate-700" />
            <h3 className="text-sm font-bold text-slate-900">
              Bind Your Fine-Tuned Model Endpoint
            </h3>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            Once you run Supervised Fine-Tuning on the exported <code className="font-mono text-[11px] bg-slate-100 px-1 py-0.5 rounded">.jsonl</code> file in Vertex AI or Google AI Studio, paste your tuned model ID below to switch live generation, refinement, and QA auditing onto your trained weights. Leave blank to use the default 9-reference calibrated Gemini model.
          </p>
          <div className="flex gap-2">
            <input
              type="text"
              value={modelDraft}
              onChange={(e) => setModelDraft(e.target.value)}
              placeholder="e.g. tunedModels/ftts-osp-cad-v1 (leave blank for default)"
              className="flex-1 px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
            />
            <button
              type="submit"
              className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-md hover:bg-slate-800 transition-colors whitespace-nowrap"
            >
              {savedEndpointNotice ? (
                <span className="inline-flex items-center gap-1">
                  <Check className="w-3.5 h-3.5" /> Saved
                </span>
              ) : (
                'Save Model'
              )}
            </button>
          </div>
        </form>

        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-2.5">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-slate-700" />
            <h3 className="text-sm font-bold text-slate-900">
              How to Train Your Dedicated FTTS CAD Model
            </h3>
          </div>
          <ol className="text-xs text-slate-600 space-y-1.5 list-decimal list-inside leading-relaxed">
            <li>
              Upload additional KMZ HLD files in <span className="font-semibold text-slate-800">New From KMZ</span>, verify or fix their As-Built sheets, and click <span className="font-semibold text-slate-800">Add Active Package to Training Set</span> (target 30–100 verified routes for high accuracy).
            </li>
            <li>
              Click <span className="font-semibold text-slate-800">Export Gemini SFT Dataset (.jsonl)</span> to download paired KMZ-input &rarr; CAD-JSON-output training rows formatted directly for Gemini Supervised Fine-Tuning.
            </li>
            <li>
              Upload the <code className="font-mono text-[11px] bg-slate-100 px-1 py-0.5 rounded">.jsonl</code> in Vertex AI Model Tuning (Gemini SFT) and paste the resulting tuned model ID on the left.
            </li>
          </ol>
        </div>
      </div>

      {/* 9-Blueprint Reference Corpus Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              9 Learned Reference Blueprints (Uploaded CAD Corpus)
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Every drafting rule, title block, crossing detail, and QA signature distilled from your 9 real PDFs.
            </p>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                <th className="py-2.5 px-4">Project / Fibre Code</th>
                <th className="py-2.5 px-3">Title Block &amp; Style</th>
                <th className="py-2.5 px-3">Prefix</th>
                <th className="py-2.5 px-3 text-right">Route</th>
                <th className="py-2.5 px-3 text-right">Sheets</th>
                <th className="py-2.5 px-4">Distilled CAD Patterns &amp; QA Signature</th>
                <th className="py-2.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-xs">
              {REFERENCE_BLUEPRINTS.map((bp) => {
                const isLoaded = bp.loadablePackage?.id === activePkg.id;
                return (
                  <tr key={bp.id} className={isLoaded ? 'bg-blue-50/40' : 'hover:bg-slate-50'}>
                    <td className="py-3 px-4 align-top">
                      <div className="font-semibold text-slate-900">{bp.name}</div>
                      <div className="font-mono text-[11px] text-slate-600 mt-0.5">
                        {bp.fibreCode} · {bp.stage}
                      </div>
                    </td>
                    <td className="py-3 px-3 align-top">
                      <div className="font-mono text-[11px] font-semibold text-slate-800">
                        {bp.titleBlockStyle === 'BAYOBAB_ICHIEM'
                          ? 'Bayobab + ICHIEM'
                          : 'MTN + Bayobab'}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        {bp.draftingStyle === 'HIGHWAY_LONGHAUL'
                          ? 'Highway Long-Haul'
                          : 'Urban Vector'}
                      </div>
                    </td>
                    <td className="py-3 px-3 align-top font-mono text-[11px] font-bold text-slate-800">
                      {bp.nodePrefix}
                    </td>
                    <td className="py-3 px-3 align-top text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                      {(bp.totalRouteMeters / 1000).toFixed(2)} km
                    </td>
                    <td className="py-3 px-3 align-top text-right font-mono tabular-nums text-slate-700">
                      {bp.sheetCount}
                    </td>
                    <td className="py-3 px-4 align-top max-w-md">
                      <div className="text-[11px] text-slate-700 leading-snug">
                        {bp.keyPatterns.join(' · ')}
                      </div>
                      <div className="text-[11px] text-amber-800 mt-1 leading-snug">
                        <span className="font-semibold">QA Rule:</span> {bp.qaSignature}
                      </div>
                    </td>
                    <td className="py-3 px-4 align-top text-right whitespace-nowrap space-x-2">
                      {bp.loadablePackage ? (
                        <button
                          type="button"
                          onClick={() =>
                            onLoadPackage(
                              bp.loadablePackage!,
                              `Loaded ${bp.name} (${bp.titleBlockStyle}, ${bp.draftingStyle}) template onto CAD canvas.`
                            )
                          }
                          className={`px-2.5 py-1 text-[11px] font-semibold rounded border transition-colors ${
                            isLoaded
                              ? 'bg-blue-700 text-white border-blue-700'
                              : 'bg-white text-blue-700 border-blue-200 hover:bg-blue-50'
                          }`}
                        >
                          {isLoaded ? 'Active' : 'Load Template'}
                        </button>
                      ) : (
                        <span className="text-[11px] text-slate-400 font-mono">
                          In SFT Corpus
                        </span>
                      )}
                      <a
                        href={bp.pdfAssetUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-600 hover:text-slate-900 border border-slate-200 rounded bg-white hover:bg-slate-50"
                      >
                        PDF
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* User-Approved Custom Training Examples */}
      {customTrainingPackages.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3 border-b border-slate-200">
            <h3 className="text-sm font-bold text-slate-900">
              Your Saved Custom Training Examples ({customTrainingPackages.length})
            </h3>
          </div>
          <div className="divide-y divide-slate-200">
            {customTrainingPackages.map((cp) => (
              <div
                key={cp.id}
                className="px-5 py-3 flex items-center justify-between gap-4 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-semibold text-slate-900 truncate">
                    {cp.meta.fibreCode} — {cp.meta.projectTitle}
                  </div>
                  <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                    {cp.meta.stage} · {cp.nodes.length} nodes ·{' '}
                    {cp.meta.titleBlockStyle || 'MTN_BAYOBAB'} ·{' '}
                    {cp.meta.draftingStyle || 'VECTOR_URBAN'}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      onLoadPackage(cp, `Loaded custom training package ${cp.meta.fibreCode}.`)
                    }
                    className="px-2.5 py-1 text-[11px] font-semibold text-blue-700 border border-blue-200 rounded hover:bg-blue-50"
                  >
                    Inspect
                  </button>
                  <button
                    type="button"
                    onClick={() => onRemoveCustomPackage(cp.id)}
                    className="p-1.5 text-slate-400 hover:text-red-700 rounded hover:bg-red-50"
                    aria-label="Remove from training set"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
