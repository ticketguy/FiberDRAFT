import React, { useEffect, useMemo, useState } from "react";
import type {
  EngineeringPackage,
  EngineeringParameterStatus,
  EngineeringRuleParameter,
  EngineeringRuleProfile,
} from "../types/engineering";
import {
  createEmptyEngineeringRuleProfile,
  validateEngineeringRuleProfile,
} from "../lib/engineeringRuleProfiles";
import { getSourceProject, sourceProjectIdForPackage, type SourceArtifactRegistryEntry } from "../lib/sourceIntakeStore";

type RuleGroup = keyof EngineeringRuleProfile["parameters"];
type NumericRulePath = { group: RuleGroup; key: string; label: string; unit: string };

const RULE_FIELDS: Record<RuleGroup, NumericRulePath[]> = {
  construction: [
    { group: "construction", key: "trenchWidthMm", label: "Trench width", unit: "mm" },
    { group: "construction", key: "trenchDepthMm", label: "Trench depth", unit: "mm" },
    { group: "construction", key: "hdpeDuctCount", label: "HDPE duct count", unit: "ducts" },
    { group: "construction", key: "fiberCount", label: "Fibre count", unit: "fibres" },
  ],
  cable: [
    { group: "cable", key: "nominalSpanMeters", label: "Nominal cable span", unit: "m" },
    { group: "cable", key: "effectiveTrenchSpacingMeters", label: "Effective trench spacing", unit: "m" },
    { group: "cable", key: "drumLengthMeters", label: "Cable drum length", unit: "m" },
    { group: "cable", key: "chamberSlackMeters", label: "Chamber slack", unit: "m" },
    { group: "cable", key: "slackEveryNChambers", label: "Apply chamber slack every", unit: "chambers" },
    { group: "cable", key: "jointSpliceSlackMeters", label: "Joint splice slack", unit: "m" },
    { group: "cable", key: "odfSiteSlackMeters", label: "ODF site slack", unit: "m" },
    { group: "cable", key: "trenchSagPercent", label: "Trench sag allowance", unit: "%" },
    { group: "cable", key: "drumSafetyReserveMeters", label: "Drum safety reserve", unit: "m" },
  ],
  optical: [
    { group: "optical", key: "attenuation1310DbPerKm", label: "Attenuation at 1310 nm", unit: "dB/km" },
    { group: "optical", key: "attenuation1550DbPerKm", label: "Attenuation at 1550 nm", unit: "dB/km" },
    { group: "optical", key: "spliceLossDb", label: "Fusion splice loss", unit: "dB/splice" },
    { group: "optical", key: "connectorLossDb", label: "Connector loss", unit: "dB/connector" },
    { group: "optical", key: "connectorPairsPerLink", label: "Connector pairs per link", unit: "pairs" },
    { group: "optical", key: "safetyMarginDb", label: "Optical design margin", unit: "dB" },
    { group: "optical", key: "maximumLoss1310Db", label: "Maximum loss at 1310 nm", unit: "dB" },
    { group: "optical", key: "maximumLoss1550Db", label: "Maximum loss at 1550 nm", unit: "dB" },
    { group: "optical", key: "fibersPerTube", label: "Fibres per tube", unit: "fibres/tube" },
    { group: "optical", key: "routeConnectionToleranceMeters", label: "Route connection tolerance", unit: "m" },
    { group: "optical", key: "ringClosureToleranceMeters", label: "Ring closure tolerance", unit: "m" },
  ],
  boq: [
    { group: "boq", key: "hdpeAllowancePercent", label: "HDPE allowance", unit: "%" },
    { group: "boq", key: "ductCouplerSpacingMeters", label: "Duct coupler spacing", unit: "m" },
    { group: "boq", key: "minimumDuctCouplers", label: "Minimum duct couplers", unit: "couplers" },
    { group: "boq", key: "ductEntriesPerChamber", label: "Duct entries per chamber", unit: "entries" },
    { group: "boq", key: "routeMarkerSpacingMeters", label: "Route marker spacing", unit: "m" },
    { group: "boq", key: "routeMarkersPerCrossing", label: "Markers per crossing", unit: "markers" },
    { group: "boq", key: "minimumRouteMarkers", label: "Minimum route markers", unit: "markers" },
    { group: "boq", key: "sandBeddingDepthMeters", label: "Sand bedding depth", unit: "m" },
  ],
};

const GROUP_LABELS: Record<RuleGroup, string> = {
  construction: "Construction and cable specification",
  cable: "Cable, slack and drum rules",
  optical: "Fibre allocation and optical budget",
  boq: "Bill of quantities and material allowances",
};

const GROUPS: RuleGroup[] = ["construction", "cable", "optical", "boq"];

function parameterAt(profile: EngineeringRuleProfile, group: RuleGroup, key: string): EngineeringRuleParameter<number> {
  return (profile.parameters[group] as unknown as Record<string, EngineeringRuleParameter<number>>)[key];
}

function updateParameter(
  profile: EngineeringRuleProfile,
  group: RuleGroup,
  key: string,
  parameter: EngineeringRuleParameter<number>,
): EngineeringRuleProfile {
  const next = structuredClone(profile);
  (next.parameters[group] as unknown as Record<string, EngineeringRuleParameter<number>>)[key] = parameter;
  return next;
}

function emptyProfile(pkg: EngineeringPackage): EngineeringRuleProfile {
  return createEmptyEngineeringRuleProfile({
    profileId: "rules-" + pkg.id,
    name: "Project engineering rules",
    region: pkg.meta.region,
    stage: pkg.meta.stage,
    createdBy: "Pending engineer review",
  });
}

interface EngineeringRuleProfileEditorProps {
  pkg: EngineeringPackage;
  onUpdatePackage: (nextPkg: EngineeringPackage, statusMsg?: string) => void;
}

export const EngineeringRuleProfileEditor: React.FC<EngineeringRuleProfileEditorProps> = ({
  pkg,
  onUpdatePackage,
}) => {
  const initialProfile = useMemo(
    () => pkg.engineeringRuleProfile ?? emptyProfile(pkg),
    [pkg.id, pkg.engineeringRuleProfile?.profileId, pkg.engineeringRuleProfile?.version],
  );
  const [draft, setDraft] = useState<EngineeringRuleProfile>(() => structuredClone(initialProfile));
  const [basis, setBasis] = useState<"source_explicit" | "engineer_approved">("engineer_approved");
  const [reviewer, setReviewer] = useState("");
  const [approvalNote, setApprovalNote] = useState("");
  const [sourceArtifacts, setSourceArtifacts] = useState<SourceArtifactRegistryEntry[]>([]);
  const [sourceArtifactId, setSourceArtifactId] = useState("");
  const [sourceRefs, setSourceRefs] = useState<Record<string, string>>({});
  const [manualJointSelection, setManualJointSelection] = useState<string[]>(
    pkg.manualJointPlacementDecision?.nodeIds ?? pkg.nodes.filter((node) => node.isJointBox).map((node) => node.id)
  );

  useEffect(() => {
    setDraft(structuredClone(initialProfile));
    setManualJointSelection(
      pkg.manualJointPlacementDecision?.nodeIds ?? pkg.nodes.filter((node) => node.isJointBox).map((node) => node.id)
    );
  }, [initialProfile, pkg.manualJointPlacementDecision?.nodeIds, pkg.nodes]);

  useEffect(() => {
    let cancelled = false;
    const loadArtifacts = async () => {
      const record = await getSourceProject(sourceProjectIdForPackage(pkg));
      if (!cancelled) {
        const evidenceRoles = new Set(["design_input", "change_request", "survey_evidence", "reference_standard"]);
        const items = (record?.source_documents ?? [])
          .filter((document) => document.artifactRole && evidenceRoles.has(document.artifactRole))
          .map((document) => ({
            id: document.id,
            name: document.name,
            format: document.format,
            size_bytes: document.size_bytes,
            sha256: document.sha256,
            artifactRole: document.artifactRole,
          }));
        setSourceArtifacts(items);
        if (sourceArtifactId && !items.some((item) => item.id === sourceArtifactId)) setSourceArtifactId("");
      }
    };
    void loadArtifacts().catch(() => { if (!cancelled) setSourceArtifacts([]); });
    return () => { cancelled = true; };
  }, [pkg.id, pkg.meta.fibreCode, pkg.meta.projectTitle]);

  const validation = useMemo(() => validateEngineeringRuleProfile(draft), [draft]);
  const missingCount = validation.issues.length;

  const editParameter = (field: NumericRulePath, rawValue: string) => {
    const current = parameterAt(draft, field.group, field.key);
    const value = rawValue.trim() === "" ? null : Number(rawValue);
    const nextParameter: EngineeringRuleParameter<number> = {
      ...current,
      value: value !== null && Number.isFinite(value) ? value : null,
      status: value === null ? "missing" : "candidate_unapproved",
      sourceEvidence: [],
      approvedBy: undefined,
      approvedAt: undefined,
      note: undefined,
    };
    setDraft((previous) => updateParameter(previous, field.group, field.key, nextParameter));
  };

  const editSourceRef = (field: NumericRulePath, ref: string) => {
    setSourceRefs((previous) => ({ ...previous, [field.group + "." + field.key]: ref }));
    const current = parameterAt(draft, field.group, field.key);
    if (current.value !== null) {
      setDraft((previous) => updateParameter(previous, field.group, field.key, {
        ...current,
        status: "candidate_unapproved",
        sourceEvidence: [],
      }));
    }
  };

  const updateManualJointSelection = (nodeId: string, selected: boolean) => {
    const nextIds = selected
      ? [...new Set([...manualJointSelection, nodeId])]
      : manualJointSelection.filter((id) => id !== nodeId);
    setManualJointSelection(nextIds);
    const now = new Date().toISOString();
    onUpdatePackage({
      ...pkg,
      manualJointPlacementDecision: {
        nodeIds: nextIds,
        status: "candidate",
        proposedBy: reviewer.trim() || undefined,
        proposedAt: now,
        note: "Selection changed; engineer approval is required before cable/drum calculation.",
      },
      updatedAt: now,
    }, "Manual joint locations changed. Re-approve the exact chamber list before calculation.");
  };

  const approveManualJointPlacement = () => {
    if (!reviewer.trim() || !approvalNote.trim()) return;
    if (!manualJointSelection.length) return;
    const now = new Date().toISOString();
    onUpdatePackage({
      ...pkg,
      manualJointPlacementDecision: {
        nodeIds: [...manualJointSelection],
        status: "engineer_approved",
        proposedBy: reviewer.trim(),
        proposedAt: now,
        approvedBy: reviewer.trim(),
        approvedAt: now,
        note: approvalNote.trim(),
      },
      updatedAt: now,
    }, "Manual joint placement approved for " + manualJointSelection.length + " chamber(s).");
  };

  const saveProfileRevision = () => {
    const now = new Date().toISOString();
    const next = structuredClone(draft);
    next.version = (pkg.engineeringRuleProfile?.version ?? 0) + 1;
    next.createdBy = reviewer.trim() || "Pending engineer review";
    next.createdAt = now;
    next.scope = {
      ...next.scope,
      region: pkg.meta.region,
      stage: pkg.meta.stage,
      clientName: pkg.meta.clientName || undefined,
      partnerName: pkg.meta.partnerName || undefined,
    };

    for (const group of GROUPS) {
      for (const field of RULE_FIELDS[group]) {
        const parameter = parameterAt(next, group, field.key);
        if (parameter.value === null) continue;
        const fieldPath = group + "." + field.key;
        if (parameter.status !== "candidate_unapproved" && parameter.status !== "missing") continue;
        if (basis === "source_explicit") {
          const sourceRef = sourceRefs[fieldPath]?.trim();
          const sourceArtifact = sourceArtifacts.find((item) => item.id === sourceArtifactId);
          if (sourceArtifact && sourceRef) {
            parameter.status = "source_explicit";
            parameter.sourceEvidence = [{
              artifactId: sourceArtifact.id,
              sourceFile: sourceArtifact.name,
              sourceRef,
              sha256: sourceArtifact.sha256,
              note: approvalNote.trim() || undefined,
            }];
          } else {
            parameter.status = "candidate_unapproved";
            parameter.sourceEvidence = [];
          }
          parameter.approvedBy = undefined;
          parameter.approvedAt = undefined;
        } else if (reviewer.trim() && approvalNote.trim()) {
          parameter.status = "engineer_approved";
          parameter.approvedBy = reviewer.trim();
          parameter.approvedAt = now;
          parameter.note = approvalNote.trim();
          parameter.sourceEvidence = [];
        } else {
          parameter.status = "candidate_unapproved";
          parameter.approvedBy = undefined;
          parameter.approvedAt = undefined;
        }
      }
    }

    const mode = next.parameters.cable.jointPlacementMode;
    if (mode.status === "candidate_unapproved" || mode.status === "missing") {
      if (basis === "engineer_approved" && reviewer.trim() && approvalNote.trim() && mode.value !== null) {
        mode.status = "engineer_approved";
        mode.approvedBy = reviewer.trim();
        mode.approvedAt = now;
        mode.note = approvalNote.trim();
      } else {
        mode.status = "candidate_unapproved";
      }
    }

    const history = [...(pkg.engineeringRuleProfileHistory ?? [])];
    if (pkg.engineeringRuleProfile) history.push(structuredClone(pkg.engineeringRuleProfile));
    const jointDecision = next.parameters.cable.jointPlacementMode.value === "manual"
      ? {
          ...(pkg.manualJointPlacementDecision ?? { nodeIds: manualJointSelection }),
          nodeIds: [...manualJointSelection],
          status: "candidate" as const,
          approvedBy: undefined,
          approvedAt: undefined,
          note: "Rule profile revised; manual joint placement must be reviewed again against this profile version.",
        }
      : pkg.manualJointPlacementDecision;
    onUpdatePackage({
      ...pkg,
      engineeringRuleProfile: next,
      engineeringRuleProfileHistory: history,
      manualJointPlacementDecision: jointDecision,
      updatedAt: now,
    }, "Saved engineering rule profile revision " + next.version + ". Manual joint locations require a separate approval.");
    setDraft(next);
  };

  return (
    <section className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0a0a0a] p-4 sm:p-5 space-y-4 text-neutral-900 dark:text-neutral-100">
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-neutral-950 dark:text-white">Project Engineering Rule Profile</h3>
          <span
            className={`rounded-md px-2 py-1 text-[10px] font-semibold border ${
              validation.valid
                ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-900'
                : 'bg-amber-50 dark:bg-amber-950/50 text-amber-900 dark:text-amber-300 border-amber-200 dark:border-amber-900'
            }`}
          >
            {validation.valid ? "Approved parameters complete" : "Calculations blocked"}
          </span>
        </div>
        <p className="mt-1 text-xs leading-relaxed text-neutral-600 dark:text-neutral-400">
          Values are not prefilled with industry guesses. Enter them from the project/operator documents or approve them explicitly as the responsible engineer. A profile revision is retained whenever it is saved.
        </p>
        <p className="mt-1 text-[11px] font-mono text-neutral-500 dark:text-neutral-400">
          Profile: {draft.name} · Revision {draft.version} · {draft.scope.region} · {draft.scope.stage}
        </p>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <label className="text-xs text-neutral-700 dark:text-neutral-300">
          Approval basis
          <select className="mt-1 w-full rounded-lg border border-neutral-300 dark:border-neutral-800 bg-white dark:bg-black text-neutral-900 dark:text-white px-2.5 py-2 text-xs" value={basis} onChange={(event) => setBasis(event.target.value as typeof basis)}>
            <option value="engineer_approved">Engineer-approved project value</option>
            <option value="source_explicit">Explicitly stated in source document</option>
          </select>
        </label>
        <label className="text-xs text-neutral-700 dark:text-neutral-300">
          Engineer / reviewer
          <input className="mt-1 w-full rounded-lg border border-neutral-300 dark:border-neutral-800 bg-white dark:bg-black text-neutral-900 dark:text-white px-2.5 py-2 text-xs placeholder:text-neutral-500" value={reviewer} onChange={(event) => setReviewer(event.target.value)} placeholder="Reviewer identity" />
        </label>
        {basis === "source_explicit" && (
          <div className="md:col-span-2 space-y-2 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#050505] p-3">
            <label className="block text-xs text-neutral-700 dark:text-neutral-300">
              Select a source from this project's uploaded-artifact registry
              <select className="mt-1 w-full rounded-lg border border-neutral-300 dark:border-neutral-800 bg-white dark:bg-black text-neutral-900 dark:text-white px-2.5 py-2 text-xs" value={sourceArtifactId} onChange={(event) => setSourceArtifactId(event.target.value)}>
                <option value="">Choose an uploaded source…</option>
                {sourceArtifacts.map((artifact) => (
                  <option key={artifact.id} value={artifact.id}>
                    {artifact.name} · {artifact.format.toUpperCase()} · {artifact.artifactRole}
                  </option>
                ))}
              </select>
            </label>
            {sourceArtifacts.length === 0 && (
              <p className="text-[10px] text-amber-800 dark:text-amber-300">No classified source artifacts are registered for this project yet. Upload and classify the operator/project source files in Training Studio first.</p>
            )}
            {sourceArtifactId && (
              <p className="break-all text-[10px] font-mono text-neutral-500 dark:text-neutral-400">
                Registry ID: {sourceArtifacts.find((item) => item.id === sourceArtifactId)?.id} · SHA-256: {sourceArtifacts.find((item) => item.id === sourceArtifactId)?.sha256}
              </p>
            )}
          </div>
        )}
        {basis === "engineer_approved" && (
          <label className="text-xs text-neutral-700 dark:text-neutral-300 md:col-span-2">
            Approval basis / engineering note
            <textarea className="mt-1 w-full rounded-lg border border-neutral-300 dark:border-neutral-800 bg-white dark:bg-black text-neutral-900 dark:text-white px-2.5 py-2 text-xs placeholder:text-neutral-500" rows={2} value={approvalNote} onChange={(event) => setApprovalNote(event.target.value)} placeholder="Identify the approved operator specification, project instruction or engineering decision." />
          </label>
        )}
        {basis === "source_explicit" && (
          <label className="text-xs text-neutral-700 dark:text-neutral-300 md:col-span-2">
            Review note (optional)
            <textarea className="mt-1 w-full rounded-lg border border-neutral-300 dark:border-neutral-800 bg-white dark:bg-black text-neutral-900 dark:text-white px-2.5 py-2 text-xs placeholder:text-neutral-500" rows={2} value={approvalNote} onChange={(event) => setApprovalNote(event.target.value)} placeholder="Optional context for the source values." />
          </label>
        )}
        <label className="text-xs text-neutral-700 dark:text-neutral-300">
          Joint-box placement method
          <select className="mt-1 w-full rounded-lg border border-neutral-300 dark:border-neutral-800 bg-white dark:bg-black text-neutral-900 dark:text-white px-2.5 py-2 text-xs" value={draft.parameters.cable.jointPlacementMode.value ?? ""} onChange={(event) => setDraft((previous) => ({
            ...previous,
            parameters: {
              ...previous.parameters,
              cable: {
                ...previous.parameters.cable,
                jointPlacementMode: {
                  ...previous.parameters.cable.jointPlacementMode,
                  value: event.target.value === "auto" || event.target.value === "manual" ? event.target.value : null,
                  status: "candidate_unapproved",
                  sourceEvidence: [],
                  approvedBy: undefined,
                  approvedAt: undefined,
                },
              },
            },
          }))}>
            <option value="">Select a method…</option>
            <option value="auto">Calculate drum-boundary joints</option>
            <option value="manual">Use engineer-selected joint locations</option>
          </select>
        </label>
      </div>

      {draft.parameters.cable.jointPlacementMode.value === "manual" && (
        <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-[#050505] p-3.5 space-y-3">
          <div>
            <div className="text-xs font-semibold text-neutral-900 dark:text-white">Manual joint-box placement</div>
            <p className="mt-1 text-[10px] text-neutral-600 dark:text-neutral-400">
              Select the exact chambers to use as joint boxes. Changing the selection returns it to candidate status. The selected IDs must be separately approved before cable/drum calculations can run.
            </p>
            <div className="mt-1 text-[10px] text-neutral-600 dark:text-neutral-400">
              Placement status: <strong className="text-neutral-900 dark:text-white">{pkg.manualJointPlacementDecision?.status ?? "not selected"}</strong>
              {pkg.manualJointPlacementDecision?.approvedBy ? " · approved by " + pkg.manualJointPlacementDecision.approvedBy : ""}
            </div>
          </div>
          {pkg.nodes.length === 0 ? (
            <p className="text-xs text-amber-800 dark:text-amber-300">Import and review the route chambers before selecting joint locations.</p>
          ) : (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 max-h-56 overflow-auto">
              {pkg.nodes.map((node) => (
                <label key={node.id} className="flex items-center gap-2 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-black px-2.5 py-1.5 text-[11px] text-neutral-700 dark:text-neutral-200">
                  <input
                    type="checkbox"
                    checked={manualJointSelection.includes(node.id)}
                    onChange={(event) => updateManualJointSelection(node.id, event.target.checked)}
                  />
                  <span className="font-mono font-semibold">{node.id}</span>
                  <span className="truncate text-neutral-500 dark:text-neutral-400">{node.roadName || node.nodeType}</span>
                </label>
              ))}
            </div>
          )}
          <button
            type="button"
            disabled={!manualJointSelection.length || !reviewer.trim() || !approvalNote.trim()}
            onClick={approveManualJointPlacement}
            className="rounded-lg bg-neutral-900 dark:bg-white px-3 py-2 text-xs font-semibold text-white dark:text-black hover:bg-neutral-800 dark:hover:bg-neutral-200 disabled:opacity-40 transition-colors"
          >
            Approve selected joint locations
          </button>
        </div>
      )}

      {GROUPS.map((group) => (
        <details key={group} open={group === "construction"} className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-[#050505] px-3.5 py-2.5">
          <summary className="cursor-pointer text-xs font-semibold text-neutral-900 dark:text-white">{GROUP_LABELS[group]}</summary>
          <div className="mt-3 space-y-2">
            {RULE_FIELDS[group].map((field) => {
              const parameter = parameterAt(draft, group, field.key);
              const fieldPath = group + "." + field.key;
              return (
                <div key={field.key} className="grid grid-cols-1 gap-2 border-b border-neutral-200/70 dark:border-neutral-900 pb-2 md:grid-cols-[minmax(180px,1fr)_140px_minmax(180px,1.2fr)] md:items-center">
                  <div>
                    <div className="text-[11px] font-medium text-neutral-800 dark:text-neutral-200">{field.label}</div>
                    <div className="text-[10px] font-mono text-neutral-500 dark:text-neutral-400">{field.unit} · {parameter.status}</div>
                  </div>
                  <input
                    type="number"
                    step="any"
                    value={parameter.value ?? ""}
                    onChange={(event) => editParameter(field, event.target.value)}
                    className="w-full rounded-lg border border-neutral-300 dark:border-neutral-800 bg-white dark:bg-black text-neutral-900 dark:text-white px-2.5 py-1.5 text-xs tabular-nums placeholder:text-neutral-500"
                    placeholder="Required value"
                  />
                  <input
                    type="text"
                    value={sourceRefs[fieldPath] ?? parameter.sourceEvidence[0]?.sourceRef ?? ""}
                    onChange={(event) => editSourceRef(field, event.target.value)}
                    className="w-full rounded-lg border border-neutral-300 dark:border-neutral-800 bg-white dark:bg-black text-neutral-900 dark:text-white px-2.5 py-1.5 text-[10px] placeholder:text-neutral-500"
                    placeholder={basis === "source_explicit" ? "Page / section / shape / record reference" : "Optional source note reference"}
                  />
                </div>
              );
            })}
          </div>
        </details>
      ))}

      {!validation.valid && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-900/70 bg-amber-50/50 dark:bg-amber-950/20 p-3">
          <div className="text-xs font-semibold text-neutral-900 dark:text-amber-200">Outstanding profile requirements ({missingCount})</div>
          <ul className="mt-2 max-h-44 space-y-1 overflow-auto text-[10px] text-neutral-700 dark:text-amber-200/80">
            {validation.issues.map((issue) => (
              <li key={issue.parameterPath + issue.message}><strong className="text-neutral-900 dark:text-amber-100">{issue.parameterPath}:</strong> {issue.message}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <div className="text-[10px] text-neutral-500 dark:text-neutral-400">Saving creates a new immutable profile revision. Candidate values do not authorize calculations.</div>
        <button type="button" onClick={saveProfileRevision} className="rounded-lg bg-blue-600 hover:bg-blue-500 px-3.5 py-2 text-xs font-semibold text-white transition-colors">
          Save rule profile revision
        </button>
      </div>
    </section>
  );
};
