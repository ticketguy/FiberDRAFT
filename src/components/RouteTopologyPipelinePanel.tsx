import React, { useMemo, useState } from "react";
import JSZip from "jszip";
import { AlertCircle, CheckCircle2, Database, Download, FileJson2, Play, ShieldAlert, XCircle } from "lucide-react";
import {
  buildRouteTopologyDataset, evaluateRouteTopologyPredictions, parseRouteTopologyJsonl,
  PreparedRouteTopologyDataset, RouteTopologyRow, RouteTopologySplit,
} from "../lib/routeTopologyPipeline";

type Picked = { file: File | null; name: string };
const emptyPicked = (): Picked => ({ file: null, name: "" });
const jsonlText = (rows: RouteTopologyRow[]) => rows.map((row) => JSON.stringify(row)).join("\n") + (rows.length ? "\n" : "");
function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url; anchor.download = filename; anchor.click(); URL.revokeObjectURL(url);
}
function auditReasons(item: PreparedRouteTopologyDataset["audit"][number]): string[] {
  const reasons: string[] = [];
  const audit = item.audit;
  const missing = audit.model_target_fields.nodeDesigns.filter((x) => !x.present_in_source);
  if (missing.length) reasons.push("Site IDs absent from source: " + missing.map((x) => x.site_id ?? "unknown").join(", "));
  for (const route of audit.model_target_fields.routeUpdates) {
    if (!route.directed_pair_present) reasons.push("Segment " + route.sequence + ": no explicit directed A/B pair");
    if (route.route_name && !route.route_name_present) reasons.push("Segment " + route.sequence + ": route name not present");
    if (!route.scheduled_length_present) reasons.push("Segment " + route.sequence + ": scheduled length not present");
    for (const ref of route.alignment_refs ?? []) {
      if (!ref.name_present) reasons.push("Segment " + route.sequence + ": alignment name not present");
      if (!ref.source_file_present) reasons.push("Segment " + route.sequence + ": source filename not present");
      if (!ref.association_exact_for_route) reasons.push("Segment " + route.sequence + ": alignment endpoint association unresolved/mismatched");
    }
  }
  return [...new Set(reasons)];
}

export const RouteTopologyPipelinePanel: React.FC = () => {
  const [train, setTrain] = useState<Picked>(emptyPicked);
  const [validation, setValidation] = useState<Picked>(emptyPicked);
  const [test, setTest] = useState<Picked>(emptyPicked);
  const [additional, setAdditional] = useState<Picked>(emptyPicked);
  const [additionalSplit, setAdditionalSplit] = useState<RouteTopologySplit>("train");
  const [strictEvidence, setStrictEvidence] = useState(true);
  const [prepared, setPrepared] = useState<PreparedRouteTopologyDataset | null>(null);
  const [predictions, setPredictions] = useState<File | null>(null);
  const [evaluation, setEvaluation] = useState<any>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const incomplete = useMemo(() => prepared?.audit.filter((x) => !x.complete) ?? [], [prepared]);
  const trainComplete = Boolean(prepared && prepared.audit.filter((x) => x.split === "train").every((x) => x.complete));
  const allComplete = Boolean(prepared && incomplete.length === 0);

  const picker = (setter: React.Dispatch<React.SetStateAction<Picked>>) =>
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0] ?? null;
      setter({ file, name: file?.name ?? "" });
      setPrepared(null); setEvaluation(null); setError(""); setNotice("");
    };
  const readRequired = async (picked: Picked, name: string) => {
    if (!picked.file) throw new Error("Choose " + name + ".jsonl.");
    return parseRouteTopologyJsonl(await picked.file.text(), name + ".jsonl");
  };

  const prepare = async () => {
    setBusy(true); setError(""); setNotice(""); setPrepared(null); setEvaluation(null);
    try {
      const splits: Record<RouteTopologySplit, RouteTopologyRow[]> = {
        train: await readRequired(train, "train"),
        validation: await readRequired(validation, "validation"),
        test: await readRequired(test, "test"),
      };
      if (additional.file) {
        const rows = parseRouteTopologyJsonl(await additional.file.text(), "additional approved projects");
        for (const row of rows) {
          const meta = row.metadata ?? {};
          if (meta.approval_status !== "approved" || !String(meta.approved_by ?? "").trim() ||
              !Array.isArray(meta.source_files) || !meta.source_files.length) {
            throw new Error("Additional rows require metadata.approval_status='approved', approved_by and source_files[].");
          }
        }
        splits[additionalSplit].push(...rows);
      }
      const result = await buildRouteTopologyDataset(splits);
      setPrepared(result);
      const notComplete = result.audit.filter((x) => !x.complete).length;
      setNotice(
        "Dataset structure and engineering target validation passed. Source evidence complete: " +
        (result.audit.length - notComplete) + "/" + result.audit.length + "." +
        (strictEvidence && notComplete ? " Strict evidence gate remains closed; inspect the audit before exporting the training split." : ""),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally { setBusy(false); }
  };

  const exportBundle = async () => {
    if (!prepared) return;
    setBusy(true); setError("");
    try {
      const zip = new JSZip();
      for (const split of ["train", "validation", "test"] as const) zip.file(split + ".jsonl", jsonlText(prepared.splits[split]));
      zip.file("manifest.json", JSON.stringify(prepared.manifest, null, 2) + "\n");
      zip.file("source_evidence_audit.json", JSON.stringify(prepared.audit, null, 2) + "\n");
      saveBlob(await zip.generateAsync({ type: "blob", compression: "DEFLATE" }), "fibredraft_route_topology_v3_dataset.zip");
      setNotice("Diagnostic bundle exported with the three splits, manifest and source-evidence audit.");
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
    finally { setBusy(false); }
  };

  const exportTrain = () => {
    if (!prepared) return;
    if (strictEvidence && !trainComplete) {
      setError("Training export is blocked: the train split contains targets not fully supported by their source prompts.");
      return;
    }
    saveBlob(new Blob([jsonlText(prepared.splits.train)], { type: "application/jsonl;charset=utf-8" }), "fibredraft_route_topology_train.jsonl");
    setNotice("Training JSONL exported. Upload it through Outerflow or place it in the Little Fig runtime's accessible folder.");
  };
  const exportSplit = (split: RouteTopologySplit) => {
    if (prepared) saveBlob(new Blob([jsonlText(prepared.splits[split])], { type: "application/jsonl;charset=utf-8" }), "fibredraft_route_topology_" + split + ".jsonl");
  };

  const runEvaluation = async () => {
    if (!prepared || !predictions) return;
    setBusy(true); setError(""); setEvaluation(null);
    try {
      const rows: Array<Record<string, any>> = [];
      for (const [index, raw] of (await predictions.text()).split(/\r?\n/).entries()) {
        if (!raw.trim()) continue;
        let row: any;
        try { row = JSON.parse(raw); } catch { throw new Error("Prediction JSONL line " + (index + 1) + " is invalid JSON."); }
        if (!row || typeof row !== "object" || typeof row.pair_id !== "string") throw new Error("Prediction JSONL line " + (index + 1) + " requires pair_id.");
        if (row.prediction !== undefined && (!row.prediction || typeof row.prediction !== "object" || Array.isArray(row.prediction))) {
          throw new Error("Prediction for " + row.pair_id + " must be a JSON object.");
        }
        rows.push(row);
      }
      const result = await evaluateRouteTopologyPredictions(prepared.splits.test, rows);
      setEvaluation(result);
      setNotice("Held-out test evaluation completed. Engineering passes: " + result.summary.engineering_pass_count + "/" + result.summary.examples + ".");
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
    finally { setBusy(false); }
  };

  const exportEvaluation = () => {
    if (!evaluation) return;
    saveBlob(new Blob([JSON.stringify(evaluation, null, 2) + "\n"], { type: "application/json;charset=utf-8" }), "fibredraft_route_topology_engineering_evaluation.json");
  };

  const labelClass = "block text-[11px] font-semibold text-slate-700 mb-1.5";
  const fileClass = "block w-full text-xs border border-slate-300 rounded-md bg-white px-3 py-2 file:mr-2 file:border-0 file:bg-slate-100 file:px-2 file:py-1.5 file:rounded file:text-slate-700";

  return (
    <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-slate-900"><Database className="w-4 h-4 text-blue-700" /><h3 className="text-sm font-bold">Route Topology Data Pipeline</h3></div>
          <p className="text-xs text-slate-600 mt-1 max-w-3xl">
            Import existing project-level splits, normalize Visio/KMZ evidence, validate engineering targets, separate deterministic QA from model supervision, and export model-ready JSONL. Model choice and training controls stay in Little Fig or Outerflow.
          </p>
        </div>
        <span className="text-[10px] font-semibold px-2 py-1 rounded border bg-blue-50 text-blue-800 border-blue-200">Browser-side · no cloud bucket required</span>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <label><span className={labelClass}>Existing train.jsonl</span><input type="file" accept=".jsonl" className={fileClass} onChange={picker(setTrain)} /><span className="text-[10px] text-slate-500">{train.name || "Training split"}</span></label>
        <label><span className={labelClass}>Existing validation.jsonl</span><input type="file" accept=".jsonl" className={fileClass} onChange={picker(setValidation)} /><span className="text-[10px] text-slate-500">{validation.name || "Validation split"}</span></label>
        <label><span className={labelClass}>Existing held-out test.jsonl</span><input type="file" accept=".jsonl" className={fileClass} onChange={picker(setTest)} /><span className="text-[10px] text-slate-500">{test.name || "Keep held-out projects out of training"}</span></label>
      </div>

      <div className="border-t border-slate-200 pt-4 space-y-2">
        <h4 className="text-xs font-bold text-slate-900">Add a new approved project batch (optional)</h4>
        <p className="text-[11px] text-slate-500">All examples from a new project must be assigned to one split. A project already in another split cannot be moved.</p>
        <div className="grid grid-cols-1 md:grid-cols-[1fr_180px] gap-3 items-end">
          <label><span className={labelClass}>Additional approved examples JSONL</span><input type="file" accept=".jsonl" className={fileClass} onChange={picker(setAdditional)} /><span className="text-[10px] text-slate-500">{additional.name || "Optional project batch"}</span></label>
          <label><span className={labelClass}>Assign the whole batch to</span><select value={additionalSplit} onChange={(event) => { setAdditionalSplit(event.target.value as RouteTopologySplit); setPrepared(null); }} disabled={!additional.file} className="w-full text-xs border border-slate-300 rounded-md px-3 py-2 bg-white"><option value="train">Training</option><option value="validation">Validation</option><option value="test">Held-out test</option></select></label>
        </div>
        <p className="text-[10px] text-amber-700">Additional rows require metadata.approval_status='approved', approved_by and source_files[].</p>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4">
        <label className="inline-flex items-center gap-2 text-[11px] text-slate-700"><input type="checkbox" checked={strictEvidence} onChange={(event) => setStrictEvidence(event.target.checked)} />Require complete source evidence for training export</label>
        <button type="button" onClick={() => void prepare()} disabled={busy || !train.file || !validation.file || !test.file} className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-50"><Play className="w-3.5 h-3.5" />{busy ? "Processing…" : "Run pipeline"}</button>
      </div>

      {error && <div className="flex items-start gap-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded-md p-3"><XCircle className="w-4 h-4 shrink-0" />{error}</div>}
      {notice && <div className="flex items-start gap-2 text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-md p-3"><CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />{notice}</div>}

      {prepared && <>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
          {(["train","validation","test"] as const).map((split) => <div key={split} className="bg-slate-50 border border-slate-200 rounded-md p-3"><div className="text-[10px] uppercase tracking-wide font-semibold text-slate-500">{split}</div><div className="text-xl font-bold font-mono text-slate-900">{prepared.splits[split].length}</div><div className="text-[10px] text-slate-500">{prepared.manifest.project_groups[split].length} projects</div></div>)}
          <div className="bg-slate-50 border border-slate-200 rounded-md p-3"><div className="text-[10px] uppercase tracking-wide font-semibold text-slate-500">Source complete</div><div className="text-xl font-bold font-mono text-slate-900">{prepared.manifest.source_evidence_complete_examples}/{prepared.audit.length}</div><div className="text-[10px] text-slate-500">{incomplete.length} need review</div></div>
        </div>
        <div className={"flex items-start gap-2 rounded-md border p-3 text-xs " + (allComplete ? "bg-emerald-50 border-emerald-200 text-emerald-800" : "bg-amber-50 border-amber-200 text-amber-900")}>
          {allComplete ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <ShieldAlert className="w-4 h-4 shrink-0" />}
          <div><strong>{allComplete ? "Source evidence complete across all splits." : "Source evidence review required."}</strong><p className="mt-1">Engineering target validation passed. The evidence audit independently checks whether approved answer facts are actually supported by the source prompt. It never copies target facts into the prompt or guesses A-end/B-end associations.</p></div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => void exportBundle()} disabled={busy} className="inline-flex items-center gap-2 px-3 py-2 text-xs font-semibold border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-50"><Download className="w-3.5 h-3.5" />Export diagnostic bundle</button>
          <button type="button" onClick={exportTrain} disabled={(strictEvidence && !trainComplete) || busy} title={!trainComplete ? "Training data includes unsupported target facts." : "Export training data"} className="inline-flex items-center gap-2 px-3 py-2 text-xs font-semibold text-white bg-emerald-700 rounded-md hover:bg-emerald-800 disabled:opacity-40"><FileJson2 className="w-3.5 h-3.5" />Export train.jsonl for engine</button>
          <button type="button" onClick={() => exportSplit("validation")} className="px-3 py-2 text-xs font-semibold border border-slate-300 rounded-md hover:bg-slate-50">Export validation.jsonl</button>
          <button type="button" onClick={() => exportSplit("test")} className="px-3 py-2 text-xs font-semibold border border-slate-300 rounded-md hover:bg-slate-50">Export test.jsonl</button>
        </div>
        {!trainComplete && <p className="text-[11px] text-amber-800">{strictEvidence ? "Engine export is disabled because the training split includes targets not fully supported by their source prompts. Repair the source record or add a separately reviewed source-evidence overlay, then run the pipeline again." : "Warning: you have disabled the strict source-evidence gate. The training export is available for diagnostic experiments only; do not treat unsupported targets as verified supervision."}</p>}

        <div className="border-t border-slate-200 pt-4 space-y-2">
          <h4 className="text-xs font-bold text-slate-900">Source evidence audit</h4><p className="text-[11px] text-slate-500">Expand an example to inspect missing or ambiguous facts.</p>
          <div className="max-h-72 overflow-y-auto border border-slate-200 rounded-md divide-y divide-slate-100">
            {prepared.audit.map((item) => {
              const reasons = auditReasons(item), open = expanded === item.pair_id;
              return <div key={item.pair_id}>
                <button type="button" onClick={() => setExpanded(open ? null : item.pair_id)} className="w-full text-left px-3 py-2 flex items-center gap-2 hover:bg-slate-50">
                  {item.complete ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> : <AlertCircle className="w-3.5 h-3.5 text-amber-600" />}
                  <span className="text-[11px] font-mono text-slate-800 flex-1">{item.pair_id}</span><span className="text-[10px] text-slate-500">{item.split} · {item.project_id}</span><span className="text-[10px] text-slate-500">{open ? "−" : "+"}</span>
                </button>
                {open && <div className="px-8 pb-3 space-y-1 bg-slate-50">{reasons.length ? reasons.map((reason) => <div key={reason} className="text-[10px] text-amber-800">• {reason}</div>) : <div className="text-[10px] text-emerald-700">All audited target facts are present in source evidence.</div>}</div>}
              </div>;
            })}
          </div>
        </div>

        <div className="border-t border-slate-200 pt-4 space-y-3">
          <div><h4 className="text-xs font-bold text-slate-900">Evaluate predictions against the held-out test set</h4><p className="text-[11px] text-slate-500 mt-1">Upload predictions.jsonl with one row per pair: <code>{"{ pair_id, prediction: { nodeDesigns, intermediateSites, routeUpdates } }"}</code>. The held-out test project stays outside the training split.</p></div>
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex-1 min-w-[220px]"><span className={labelClass}>Predictions JSONL</span><input type="file" accept=".jsonl" className={fileClass} onChange={(event) => { setPredictions(event.target.files?.[0] ?? null); setEvaluation(null); }} /></label>
            <button type="button" onClick={() => void runEvaluation()} disabled={!predictions || busy} className="inline-flex items-center gap-2 px-3 py-2 text-xs font-semibold text-white bg-slate-900 rounded-md disabled:opacity-50"><Play className="w-3.5 h-3.5" />Evaluate</button>
          </div>
          {evaluation && <div className="border border-slate-200 rounded-md p-3 space-y-3">
            <div className="flex items-center justify-between"><div><div className="text-xs font-bold text-slate-900">Held-out evaluation</div><div className="text-[10px] text-slate-500">{evaluation.summary.examples} examples · {evaluation.summary.engineering_pass_count} engineering passes</div></div><button type="button" onClick={exportEvaluation} className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[10px] font-semibold border border-slate-300 rounded hover:bg-slate-50"><Download className="w-3 h-3" />Export report</button></div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
              {[
                ["Node order",evaluation.summary.node_order_exact],["Node roles",evaluation.summary.node_role_accuracy],
                ["Intermediate sites",evaluation.summary.intermediate_sites_exact],["Route endpoints",evaluation.summary.route_endpoint_accuracy],
                ["Route names",evaluation.summary.route_name_accuracy],["Alignment refs",evaluation.summary.alignment_reference_accuracy],
                ["Scheduled length",evaluation.summary.scheduled_length_accuracy],["Reference evidence",evaluation.summary.source_evidence_complete_rate],
              ].map(([label,value]) => <div key={String(label)} className="bg-slate-50 rounded p-2"><div className="text-[10px] text-slate-500">{label}</div><div className="text-sm font-bold font-mono text-slate-900">{(Number(value)*100).toFixed(1)}%</div></div>)}
            </div>
            <div className="overflow-x-auto"><table className="w-full text-[10px] border-collapse"><thead><tr className="text-left text-slate-500 border-b border-slate-200"><th className="py-1.5 pr-3">Pair</th><th className="py-1.5 pr-3">Prediction</th><th className="py-1.5 pr-3">Evidence</th><th className="py-1.5">Engineering pass</th></tr></thead><tbody>{evaluation.results.map((row:any)=><tr key={row.pair_id} className="border-b border-slate-100"><td className="py-1.5 pr-3 font-mono">{row.pair_id}</td><td className="py-1.5 pr-3">{row.prediction_found?(row.metrics.model_prediction_pass?"Pass":"Fail"):"Missing"}</td><td className="py-1.5 pr-3">{row.source_evidence_support.complete?"Complete":"Incomplete"}</td><td className="py-1.5">{row.metrics.engineering_pass?"Pass":"Fail"}</td></tr>)}</tbody></table></div>
            <p className="text-[10px] text-slate-500">Calculated geographic discrepancy and length-review QA remain deterministic post-processing, not language-model pass/fail criteria.</p>
          </div>}
        </div>
      </>}
      <div className="border-t border-slate-200 pt-3 text-[10px] text-slate-500">
        This stage processes existing source-linked route-topology chat examples. It normalizes evidence already embedded in each prompt; it does not yet parse raw Visio .vsdx or PDF files into complete training examples. Ambiguous schedule rows and alignment-to-segment mappings require explicit engineer review.
      </div>
    </section>
  );
};
