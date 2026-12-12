import React, { useState } from "react";
import { BrainCircuit, Check, Database, Info, Sliders } from "lucide-react";
import { SourceBackedDataPipelinePanel } from "./SourceBackedDataPipelinePanel";
import type { EngineeringPackage } from "../types/engineering";

interface TrainingStudioPanelProps {
  activePackage: EngineeringPackage;
  customModelId: string;
  onUpdateCustomModelId: (modelId: string) => void;
}

export const TrainingStudioPanel: React.FC<TrainingStudioPanelProps> = ({
  activePackage,
  customModelId,
  onUpdateCustomModelId,
}) => {
  const [modelDraft, setModelDraft] = useState(customModelId);
  const [savedEndpointNotice, setSavedEndpointNotice] = useState(false);

  const handleSaveModelEndpoint = (event: React.FormEvent) => {
    event.preventDefault();
    onUpdateCustomModelId(modelDraft.trim());
    setSavedEndpointNotice(true);
    window.setTimeout(() => setSavedEndpointNotice(false), 2400);
  };

  return (
    <div className="flex-1 min-h-0 overflow-y-auto bg-slate-50 p-5 md:p-6 space-y-5">
      <header className="rounded-lg border border-slate-200 bg-white p-5">
        <h2 className="text-base font-bold text-slate-900">Training Studio</h2>
        <p className="mt-1 max-w-4xl text-xs leading-relaxed text-slate-600">
          Three separate jobs happen here: FiberDraft prepares and verifies engineering data, Little Fig trains a model from that data, and Gemini currently handles live inference inside the app.
          Preparing data here does not start a training run.
        </p>
        <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-3">
          <div className="rounded-md border border-blue-200 bg-blue-50/50 p-3">
            <div className="flex items-center gap-2 text-xs font-bold text-blue-900"><Database className="h-4 w-4" />1. Prepare data · FiberDraft</div>
            <p className="mt-1 text-[11px] leading-relaxed text-slate-600">Use the open FiberDraft project, attach its original files, capture the examples and export a dataset for Little Fig.</p>
          </div>
          <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-900"><BrainCircuit className="h-4 w-4" />2. Train · Little Fig</div>
            <p className="mt-1 text-[11px] leading-relaxed text-slate-600">Load the exported train.jsonl in Little Fig Fine-tuning Studio and train a model/adapter.</p>
          </div>
          <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-900"><Sliders className="h-4 w-4" />3. Use the model · Inference</div>
            <p className="mt-1 text-[11px] leading-relaxed text-slate-600">Gemini remains FiberDraft's current live inference provider. A Little Fig model is not connected yet.</p>
          </div>
        </div>
      </header>

      <section className="space-y-3">
        <div className="flex items-start gap-3">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-blue-700 text-xs font-bold text-white">1</div>
          <div>
            <h3 className="text-sm font-bold text-slate-900">Prepare engineering data in FiberDraft</h3>
            <p className="mt-0.5 text-xs text-slate-600">The project details are filled from your current FiberDraft project. Add its source files, confirm the review and export the learning data. Specialist route-evidence tools are available under Advanced.</p>
          </div>
        </div>
        <SourceBackedDataPipelinePanel activePackage={activePackage} />
      </section>

      <section className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex items-start gap-3">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-800 text-xs font-bold text-white">2</div>
          <div>
            <h3 className="text-sm font-bold text-slate-900">Train with Little Fig</h3>
            <p className="mt-0.5 text-xs text-slate-600">Yes — FiberDraft's exported training data is compatible with Little Fig's current FigTrainer JSONL chat-message input.</p>
          </div>
        </div>

        <div className="rounded-md border border-emerald-200 bg-emerald-50/60 p-3">
          <div className="flex items-center gap-2 text-xs font-bold text-emerald-900"><Check className="h-4 w-4" />Compatible data format</div>
          <p className="mt-1 text-[11px] leading-relaxed text-emerald-900">
            Each JSONL row contains a messages array with user and assistant roles. Little Fig recognises this format and applies assistant-only training loss, so it learns from the approved engineering answer rather than being asked to reproduce the input prompt. The row's provenance metadata stays available in the file for traceability.
          </p>
        </div>

        <ol className="list-decimal space-y-2 pl-5 text-xs leading-relaxed text-slate-700">
          <li>In FiberDraft above, prepare all approved projects and export <strong>Export Little Fig training bundle (.zip)</strong>.</li>
          <li>Extract the ZIP on the machine or Colab runtime running Little Fig. The bundle contains the three JSONL splits and the original source/evidence records.</li>
          <li>In Little Fig Fine-tuning Studio, upload/select <strong>train.jsonl</strong> as the training dataset, then configure the base model and training settings there.</li>
        </ol>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div className="rounded-md border border-slate-200 p-3">
            <h4 className="text-xs font-bold text-slate-900">Keep the data splits separate</h4>
            <p className="mt-1 text-[11px] leading-relaxed text-slate-600"><strong>train.jsonl</strong> is the file to train on. Keep <strong>validation.jsonl</strong> and <strong>test.jsonl</strong> out of the training file; they are held back for model selection and independent checks. Little Fig's current basic training flow loads one dataset file, so do not combine these splits.</p>
          </div>
          <div className="rounded-md border border-slate-200 p-3">
            <h4 className="text-xs font-bold text-slate-900">Full engineering task coverage</h4>
            <p className="mt-1 text-[11px] leading-relaxed text-slate-600">The training bundle includes full project packages, project profiles, asset schedules, route and GIS geometry, CAD sheet layouts and scene graphs, cable/drum plans, network topology, optical loss budgets, BoQ and engineering QA. These are separate task-labelled examples in the same chat dataset.</p>
          </div>
        </div>

        <p className="flex items-start gap-2 border-t border-slate-100 pt-3 text-[11px] leading-relaxed text-slate-500">
          <Info className="mt-0.5 h-4 w-4 shrink-0" />
          This is a file handoff, not an automatic connection: FiberDraft prepares the ZIP; Little Fig consumes the extracted training JSONL and produces its model/adapter in the Little Fig runtime.
        </p>
      </section>

      <section className="rounded-lg border border-slate-200 bg-white p-5 space-y-3">
        <div className="flex items-start gap-3">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-800 text-xs font-bold text-white">3</div>
          <div>
            <h3 className="text-sm font-bold text-slate-900">Live inference in FiberDraft — Gemini for now</h3>
            <p className="mt-0.5 text-xs leading-relaxed text-slate-600">
              FiberDraft has not switched to a model trained with Little Fig yet. Its current live AI requests use the configured Gemini model. This setting only overrides the Gemini model ID used by the app; it does not start training or connect a local Little Fig adapter.
            </p>
          </div>
        </div>

        <form onSubmit={handleSaveModelEndpoint} className="max-w-3xl space-y-2">
          <label htmlFor="fibredraft-gemini-model-id" className="block text-[11px] font-semibold text-slate-700">Gemini model ID override (optional)</label>
          <div className="flex flex-wrap gap-2">
            <input
              id="fibredraft-gemini-model-id"
              type="text"
              value={modelDraft}
              onChange={(event) => setModelDraft(event.target.value)}
              placeholder="Leave blank to use FiberDraft's configured Gemini default"
              className="min-w-[240px] flex-1 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-800 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
            />
            <button type="submit" className="rounded-md bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800">
              {savedEndpointNotice ? <span className="inline-flex items-center gap-1"><Check className="h-3.5 w-3.5" />Saved</span> : "Save Gemini setting"}
            </button>
          </div>
          <p className="text-[11px] leading-relaxed text-slate-500">When our Little Fig-trained model is ready, it will need a separate inference/deployment integration and engineering evaluation before it replaces Gemini here.</p>
        </form>
      </section>
    </div>
  );
};
