import React, { useState } from 'react';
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
}

export const TrainingStudioPanel: React.FC<TrainingStudioPanelProps> = ({
  activePkg,
  customTrainingPackages,
  customModelId,
  onUpdateCustomModelId,
  onAddCurrentToCorpus,
  onRemoveCustomPackage,
  onLoadPackage,
}) => {
  const [modelDraft, setModelDraft] = useState(customModelId);
  const [savedEndpointNotice, setSavedEndpointNotice] = useState(false);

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
