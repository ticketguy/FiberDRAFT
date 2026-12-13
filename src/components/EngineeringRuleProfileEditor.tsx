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
    { group: "optical", key: "minimumFibersPerSiteDrop", label: "Minimum fibres per site drop", unit: "fibres" },
    { group: "optical", key: "maximumFibersPerSiteDrop", label: "Maximum fibres per site drop", unit: "fibres" },
    { group: "optical", key: "endpointOdfSplicesPerLink", label: "Endpoint ODF splices per link", unit: "splices" },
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
    { group: "boq", key: "urbanReinstatementRatio", label: "Urban reinstatement ratio", unit: "0–1" },
    { group: "boq", key: "highwayReinstatementRatio", label: "Highway reinstatement ratio", unit: "0–1" },
    { group: "boq", key: "sandBeddingDepthMeters", label: "Sand bedding depth", unit: "m" },
    { group: "boq", key: "spliceSleeveAllowancePercent", label: "Splice sleeve allowance", unit: "%" },
    { group: "boq", key: "maximumPigtailsPerSite", label: "Maximum pigtails per site", unit: "pigtails" },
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
  const [artifactId, setArtifactId] = useState("");
  const [sourceFile, setSourceFile] = useState("");
  const [sourceSha256, setSourceSha256] = useState("");
  const [sourceRefs, setSourceRefs] = useState<Record<string, string>>({});

  useEffect(() => {
    setDraft(structuredClone(initialProfile));
  }, [initialProfile]);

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

    if (next.parameters.cable.jointPlacementMode.value === null) {
      next.parameters.cable.jointPlacementMode = {
        value: "auto",
        unit: "mode",
        status: "candidate_unapproved",
        sourceEvidence: [],
        note: "Suggested mode only; requires engineer approval.",
      };
    }

    for (const group of GROUPS) {
      for (const field of RULE_FIELDS[group]) {
        const parameter = parameterAt(next, group, field.key);
        if (parameter.value === null) continue;
        const fieldPath = group + "." + field.key;
        if (basis === "source_explicit") {
          const sourceRef = sourceRefs[fieldPath]?.trim();
          if (artifactId.trim() && sourceFile.trim() && sourceSha256.trim() && sourceRef) {
            parameter.status = "source_explicit";
            parameter.sourceEvidence = [{
              artifactId: artifactId.trim(),
              sourceFile: sourceFile.trim(),
              sourceRef,
              sha256: sourceSha256.trim(),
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
    if (mode.value !== null) {
      if (basis === "engineer_approved" && reviewer.trim() && approvalNote.trim()) {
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
    onUpdatePackage({
      ...pkg,
      engineeringRuleProfile: next,
      engineeringRuleProfileHistory: history,
      updatedAt: now,
    }, "Saved engineering rule profile revision " + next.version + ". Unapproved parameters remain blocked from calculations.");
    setDraft(next);
  };

  return (
    <section className="rounded-xl border border-amber-300/70 bg-amber-50/50 p-4 space-y-4">
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900">Project Engineering Rule Profile</h3>
          <span className="rounded bg-amber-100 px-2 py-1 text-[10px] font-semibold text-amber-900">
            {validation.valid ? "Approved parameters complete" : "Calculations blocked"}
          </span>
        </div>
        <p className="mt-1 text-xs leading-relaxed text-slate-700">
          Values are not prefilled with industry guesses. Enter them from the project/operator documents or approve them explicitly as the responsible engineer. A profile revision is retained whenever it is saved.
        </p>
        <p className="mt-1 text-[11px] text-slate-600">
          Profile: {draft.name} · Revision {draft.version} · {draft.scope.region} · {draft.scope.stage}
        </p>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <label className="text-xs text-slate-700">
          Approval basis
          <select className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-2" value={basis} onChange={(event) => setBasis(event.target.value as typeof basis)}>
            <option value="engineer_approved">Engineer-approved project value</option>
            <option value="source_explicit">Explicitly stated in source document</option>
          </select>
        </label>
        <label className="text-xs text-slate-700">
          Engineer / reviewer
          <input className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-2" value={reviewer} onChange={(event) => setReviewer(event.target.value)} placeholder="Reviewer identity" />
        </label>
        {basis === "source_explicit" && (
          <>
            <label className="text-xs text-slate-700">
              Source artifact ID
              <input className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-2" value={artifactId} onChange={(event) => setArtifactId(event.target.value)} placeholder="Artifact ID from source manifest" />
            </label>
            <label className="text-xs text-slate-700">
              Source file name
              <input className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-2" value={sourceFile} onChange={(event) => setSourceFile(event.target.value)} placeholder="e.g. operator specification.pdf" />
            </label>
            <label className="text-xs text-slate-700 md:col-span-2">
              Source SHA-256
              <input className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-2 font-mono text-[10px]" value={sourceSha256} onChange={(event) => setSourceSha256(event.target.value)} placeholder="SHA-256 fingerprint of the cited source file" />
            </label>
          </>
        )}
        {basis === "engineer_approved" && (
          <label className="text-xs text-slate-700 md:col-span-2">
            Approval basis / engineering note
            <textarea className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-2" rows={2} value={approvalNote} onChange={(event) => setApprovalNote(event.target.value)} placeholder="Identify the approved operator specification, project instruction or engineering decision." />
          </label>
        )}
        {basis === "source_explicit" && (
          <label className="text-xs text-slate-700 md:col-span-2">
            Review note (optional)
            <textarea className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-2" rows={2} value={approvalNote} onChange={(event) => setApprovalNote(event.target.value)} placeholder="Optional context for the source values." />
          </label>
        )}
        <label className="text-xs text-slate-700">
          Joint-box placement method
          <select className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-2" value={draft.parameters.cable.jointPlacementMode.value ?? ""} onChange={(event) => setDraft((previous) => ({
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

      {GROUPS.map((group) => (
        <details key={group} open={group === "construction"} className="rounded-lg border border-slate-200 bg-white px-3 py-2">
          <summary className="cursor-pointer text-xs font-semibold text-slate-900">{GROUP_LABELS[group]}</summary>
          <div className="mt-3 space-y-2">
            {RULE_FIELDS[group].map((field) => {
              const parameter = parameterAt(draft, group, field.key);
              const fieldPath = group + "." + field.key;
              return (
                <div key={field.key} className="grid grid-cols-1 gap-2 border-b border-slate-100 pb-2 md:grid-cols-[minmax(180px,1fr)_140px_minmax(180px,1.2fr)] md:items-center">
                  <div>
                    <div className="text-[11px] font-medium text-slate-800">{field.label}</div>
                    <div className="text-[10px] text-slate-500">{field.unit} · {parameter.status}</div>
                  </div>
                  <input
                    type="number"
                    step="any"
                    value={parameter.value ?? ""}
                    onChange={(event) => editParameter(field, event.target.value)}
                    className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-xs tabular-nums"
                    placeholder="Required value"
                  />
                  <input
                    type="text"
                    value={sourceRefs[fieldPath] ?? parameter.sourceEvidence[0]?.sourceRef ?? ""}
                    onChange={(event) => editSourceRef(field, event.target.value)}
                    className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-[10px]"
                    placeholder={basis === "source_explicit" ? "Page / section / shape / record reference" : "Optional source note reference"}
                  />
                </div>
              );
            })}
          </div>
        </details>
      ))}

      {!validation.valid && (
        <div className="rounded-md border border-amber-200 bg-white p-3">
          <div className="text-xs font-semibold text-slate-900">Outstanding profile requirements ({missingCount})</div>
          <ul className="mt-2 max-h-44 space-y-1 overflow-auto text-[10px] text-slate-700">
            {validation.issues.map((issue) => (
              <li key={issue.parameterPath + issue.message}><strong>{issue.parameterPath}:</strong> {issue.message}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-[10px] text-slate-500">Saving creates a new immutable profile revision. Candidate values do not authorize calculations.</div>
        <button type="button" onClick={saveProfileRevision} className="rounded-md bg-slate-900 px-3 py-2 text-xs font-semibold text-white">
          Save rule profile revision
        </button>
      </div>
    </section>
  );
};
