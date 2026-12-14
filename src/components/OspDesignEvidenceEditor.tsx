import React, { useEffect, useMemo, useState } from "react";
import type {
  EngineeringPackage,
  EngineeringRuleEvidenceRef,
  FiberAllocationPlan,
  FiberAllocationRole,
  FiberCoreRange,
  FiberSpliceEvent,
  FiberSpliceOperation,
  RoadSurfaceSection,
  RoadSurfaceType,
} from "../types/engineering";
import { listSourceArtifactsForPackage, type SourceArtifactRegistryEntry } from "../lib/sourceIntakeStore";

interface Props {
  pkg: EngineeringPackage;
  onUpdatePackage: (nextPkg: EngineeringPackage, statusMsg?: string) => void;
}

interface AllocationDraft {
  id: string;
  routeId: string;
  siteId: string;
  role: FiberAllocationRole;
  portLabel: string;
  rangesText: string;
  sourceRef: string;
  note: string;
}

interface SpliceDraft {
  id: string;
  routeId: string;
  locationType: "ODF_SITE" | "JOINT_BOX";
  locationId: string;
  operation: FiberSpliceOperation;
  rangesText: string;
  spliceCount: string;
  sleeveCount: string;
  pigtailCount: string;
  sourceRef: string;
  note: string;
}

interface SurfaceDraft {
  id: string;
  routeId: string;
  chainageStartMeters: string;
  chainageEndMeters: string;
  surfaceType: RoadSurfaceType;
  reinstatementWidthMm: string;
  specification: string;
  sourceRef: string;
}

const SURFACE_TYPES: Array<{ value: RoadSurfaceType; label: string }> = [
  { value: "asphalt", label: "Asphalt" },
  { value: "concrete", label: "Concrete" },
  { value: "block_paving", label: "Block paving" },
  { value: "gravel", label: "Gravel" },
  { value: "earth", label: "Earth / laterite" },
  { value: "grass", label: "Grass / soft verge" },
  { value: "other", label: "Other (specify)" },
];

function parseRanges(text: string): FiberCoreRange[] {
  const tokens = text.split(",").map((item) => item.trim()).filter(Boolean);
  if (!tokens.length) throw new Error("Enter at least one fibre range, for example 1-12,25-36.");
  return tokens.map((token) => {
    const match = /^(\d+)\s*(?:-|–|to)\s*(\d+)$/i.exec(token);
    if (!match) throw new Error("Invalid fibre range '" + token + "'. Use start-end notation.");
    const start = Number(match[1]);
    const end = Number(match[2]);
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start) {
      throw new Error("Invalid fibre range '" + token + "'.");
    }
    return { start, end };
  });
}

function evidenceFor(
  artifact: SourceArtifactRegistryEntry | undefined,
  sourceRef: string,
  note: string,
): EngineeringRuleEvidenceRef[] {
  if (!artifact || !sourceRef.trim()) return [];
  return [{
    artifactId: artifact.id,
    sourceFile: artifact.name,
    sourceRef: sourceRef.trim(),
    sha256: artifact.sha256,
    note: note.trim() || undefined,
  }];
}

function toAllocationDraft(plan: FiberAllocationPlan | undefined): AllocationDraft[] {
  return (plan?.allocations ?? []).map((item) => ({
    id: item.id,
    routeId: item.routeId,
    siteId: item.siteId,
    role: item.role,
    portLabel: item.portLabel,
    rangesText: item.fiberRanges.map((range) => range.start + "-" + range.end).join(","),
    sourceRef: item.sourceEvidence[0]?.sourceRef ?? "",
    note: item.note ?? "",
  }));
}

function toSpliceDraft(plan: FiberAllocationPlan | undefined): SpliceDraft[] {
  return (plan?.spliceEvents ?? []).map((item) => ({
    id: item.id,
    routeId: item.routeId,
    locationType: item.locationType,
    locationId: item.locationId,
    operation: item.operation,
    rangesText: item.fiberRanges.map((range) => range.start + "-" + range.end).join(","),
    spliceCount: String(item.spliceCount),
    sleeveCount: String(item.sleeveCount),
    pigtailCount: String(item.pigtailCount),
    sourceRef: item.sourceEvidence[0]?.sourceRef ?? "",
    note: item.note ?? "",
  }));
}

function toSurfaceDraft(sections: RoadSurfaceSection[] | undefined): SurfaceDraft[] {
  return (sections ?? []).map((item) => ({
    id: item.id,
    routeId: item.routeId,
    chainageStartMeters: String(item.chainageStartMeters),
    chainageEndMeters: String(item.chainageEndMeters),
    surfaceType: item.surfaceType,
    reinstatementWidthMm: String(item.reinstatementWidthMm),
    specification: item.specification,
    sourceRef: item.sourceEvidence[0]?.sourceRef ?? "",
  }));
}

export const OspDesignEvidenceEditor: React.FC<Props> = ({ pkg, onUpdatePackage }) => {
  const [artifacts, setArtifacts] = useState<SourceArtifactRegistryEntry[]>([]);
  const [artifactId, setArtifactId] = useState("");
  const [reviewer, setReviewer] = useState("");
  const [approvalNote, setApprovalNote] = useState("");
  const [allocationRows, setAllocationRows] = useState<AllocationDraft[]>(() => toAllocationDraft(pkg.fiberAllocationPlan));
  const [spliceRows, setSpliceRows] = useState<SpliceDraft[]>(() => toSpliceDraft(pkg.fiberAllocationPlan));
  const [surfaceRows, setSurfaceRows] = useState<SurfaceDraft[]>(() => toSurfaceDraft(pkg.roadSurfaceSections));
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    void listSourceArtifactsForPackage(pkg).then((items) => {
      if (!cancelled) setArtifacts(items);
    }).catch((err) => {
      if (!cancelled) setError(err instanceof Error ? err.message : String(err));
    });
    return () => { cancelled = true; };
  }, [pkg.id, pkg.meta.fibreCode, pkg.meta.projectTitle]);

  useEffect(() => {
    setAllocationRows(toAllocationDraft(pkg.fiberAllocationPlan));
    setSpliceRows(toSpliceDraft(pkg.fiberAllocationPlan));
    setSurfaceRows(toSurfaceDraft(pkg.roadSurfaceSections));
  }, [pkg.id, pkg.updatedAt]);

  const selectedArtifact = useMemo(
    () => artifacts.find((item) => item.id === artifactId),
    [artifacts, artifactId],
  );
  const routes = pkg.routes;
  const odfSites = pkg.sites.filter((site) => site.hasOdf);
  const nodes = pkg.nodes;
  const routeGeometryIdFor = (routeId: string): string => {
    const route = pkg.routes.find((item) => item.routeId === routeId);
    if (!route?.routeGeometryId) {
      throw new Error("Route " + routeId + " needs an explicit route geometry association before evidence can be saved.");
    }
    return route.routeGeometryId;
  };

  const addAllocation = () => setAllocationRows((previous) => [...previous, {
    id: crypto.randomUUID(),
    routeId: routes[0]?.routeId ?? "",
    siteId: odfSites[0]?.siteId ?? "",
    role: "ODF_TERMINATION",
    portLabel: "",
    rangesText: "",
    sourceRef: "",
    note: "",
  }]);

  const addSpliceEvent = () => setSpliceRows((previous) => [...previous, {
    id: crypto.randomUUID(),
    routeId: routes[0]?.routeId ?? "",
    locationType: "ODF_SITE",
    locationId: odfSites[0]?.siteId ?? "",
    operation: "ODF_TERMINATION",
    rangesText: "",
    spliceCount: "",
    sleeveCount: "",
    pigtailCount: "",
    sourceRef: "",
    note: "",
  }]);

  const addSurfaceSection = () => setSurfaceRows((previous) => [...previous, {
    id: crypto.randomUUID(),
    routeId: routes[0]?.routeId ?? "",
    chainageStartMeters: "",
    chainageEndMeters: "",
    surfaceType: "asphalt",
    reinstatementWidthMm: "",
    specification: "",
    sourceRef: "",
  }]);

  const saveAllocationCandidate = () => {
    setError("");
    try {
      const profile = pkg.engineeringRuleProfile;
      if (!profile || profile.parameters.construction.fiberCount.value === null) {
        throw new Error("Approve the project fibre count in the engineering rule profile first.");
      }
      const plan: FiberAllocationPlan = {
        version: (pkg.fiberAllocationPlan?.version ?? 0) + 1,
        ruleProfileId: profile.profileId,
        ruleProfileVersion: profile.version,
        fiberCount: profile.parameters.construction.fiberCount.value,
        allocations: allocationRows.map((row) => ({
          id: row.id,
          routeId: row.routeId,
          routeGeometryId: routeGeometryIdFor(row.routeId),
          siteId: row.siteId,
          role: row.role,
          portLabel: row.portLabel.trim(),
          fiberRanges: parseRanges(row.rangesText),
          sourceEvidence: evidenceFor(selectedArtifact, row.sourceRef, row.note),
          note: row.note.trim() || undefined,
        })),
        spliceEvents: spliceRows.map((row) => {
          const ranges = parseRanges(row.rangesText);
          const spliceCount = Number(row.spliceCount);
          const sleeveCount = Number(row.sleeveCount);
          const pigtailCount = Number(row.pigtailCount);
          if (row.spliceCount.trim() === "" || !Number.isInteger(spliceCount) || spliceCount < 0) {
            throw new Error("Every splice event needs an explicit non-negative splice count, including 0 when none are required.");
          }
          if (row.sleeveCount.trim() === "" || !Number.isInteger(sleeveCount) || sleeveCount < 0) {
            throw new Error("Every splice event needs an explicit non-negative sleeve count, including 0 when none are required.");
          }
          if (row.pigtailCount.trim() === "" || !Number.isInteger(pigtailCount) || pigtailCount < 0) {
            throw new Error("Every splice event needs an explicit non-negative pigtail count, including 0 when none are required.");
          }
          return {
            id: row.id,
            routeId: row.routeId,
            routeGeometryId: routeGeometryIdFor(row.routeId),
            locationType: row.locationType,
            locationId: row.locationId,
            operation: row.operation,
            fiberRanges: ranges,
            spliceCount,
            sleeveCount,
            pigtailCount,
            sourceEvidence: evidenceFor(selectedArtifact, row.sourceRef, row.note),
            note: row.note.trim() || undefined,
          };
        }),
        sourceEvidence: [
          ...allocationRows.flatMap((row) => evidenceFor(selectedArtifact, row.sourceRef, row.note)),
          ...spliceRows.flatMap((row) => evidenceFor(selectedArtifact, row.sourceRef, row.note)),
        ],
        status: "candidate",
        approvalNote: undefined,
      };
      if (!plan.fiberCount) throw new Error("Approve the project fibre count in the engineering rule profile first.");
      onUpdatePackage({ ...pkg, fiberAllocationPlan: plan, updatedAt: new Date().toISOString() },
        "Saved a candidate fibre allocation/splice plan. Engineer approval is still required.");
      setMessage("Candidate fibre allocation plan saved. It is not yet used by the optical or BoQ calculators.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const approveAllocationPlan = () => {
    if (!reviewer.trim() || !approvalNote.trim()) {
      setError("Enter the responsible engineer and approval note.");
      return;
    }
    if (!pkg.fiberAllocationPlan) {
      setError("Save the candidate fibre allocation plan before approving it.");
      return;
    }
    const now = new Date().toISOString();
    onUpdatePackage({
      ...pkg,
      fiberAllocationPlan: {
        ...pkg.fiberAllocationPlan,
        status: "engineer_approved",
        approvedBy: reviewer.trim(),
        approvedAt: now,
        approvalNote: approvalNote.trim(),
        sourceEvidence: pkg.fiberAllocationPlan.sourceEvidence,
      },
      updatedAt: now,
    }, "Engineer-approved explicit site fibre allocations and splice events.");
    setMessage("Fibre allocation and splice plan approved.");
    setError("");
  };

  const saveSurfaceCandidate = () => {
    setError("");
    try {
      const profile = pkg.engineeringRuleProfile;
      if (!profile) throw new Error("An approved project rule profile is required before road-surface evidence can be saved.");
      const sections: RoadSurfaceSection[] = surfaceRows.map((row) => {
        const start = Number(row.chainageStartMeters);
        const end = Number(row.chainageEndMeters);
        const width = Number(row.reinstatementWidthMm);
        if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) {
          throw new Error("Every road-surface section needs valid start and end chainage.");
        }
        if (!Number.isFinite(width) || width <= 0) {
          throw new Error("Every road-surface section needs a measured/approved reinstatement width.");
        }
        if (!row.specification.trim()) throw new Error("Every road-surface section needs its approved reinstatement specification.");
        return {
          id: row.id,
          routeId: row.routeId,
          routeGeometryId: routeGeometryIdFor(row.routeId),
          ruleProfileId: profile.profileId,
          ruleProfileVersion: profile.version,
          chainageStartMeters: start,
          chainageEndMeters: end,
          surfaceType: row.surfaceType,
          reinstatementWidthMm: width,
          specification: row.specification.trim(),
          status: "candidate",
          sourceEvidence: evidenceFor(selectedArtifact, row.sourceRef, "Road surface classification and reinstatement width evidence."),
        };
      });
      onUpdatePackage({ ...pkg, roadSurfaceSections: sections, updatedAt: new Date().toISOString() },
        "Saved candidate road-surface sections. Surface BoQ quantities remain blocked until approval.");
      setMessage("Candidate road-surface sections saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const approveSurfaceSections = () => {
    if (!reviewer.trim() || !approvalNote.trim()) {
      setError("Enter the responsible engineer and approval note.");
      return;
    }
    if (!pkg.roadSurfaceSections?.length) {
      setError("Save the candidate road-surface sections before approving them.");
      return;
    }
    const now = new Date().toISOString();
    const nextSections = pkg.roadSurfaceSections.map((section) => ({
      ...section,
      status: "engineer_approved" as const,
      approvedBy: reviewer.trim(),
      approvedAt: now,
      approvalNote: approvalNote.trim(),
      sourceEvidence: section.sourceEvidence.length
        ? section.sourceEvidence
        : evidenceFor(selectedArtifact, section.sourceEvidence[0]?.sourceRef ?? "", approvalNote),
    }));
    onUpdatePackage({ ...pkg, roadSurfaceSections: nextSections, updatedAt: now },
      "Engineer-approved chainage-bounded surface sections and reinstatement widths.");
    setMessage("Road-surface sections approved.");
    setError("");
  };

  const updateAllocation = (id: string, patch: Partial<AllocationDraft>) =>
    setAllocationRows((previous) => previous.map((row) => row.id === id ? { ...row, ...patch } : row));
  const updateSplice = (id: string, patch: Partial<SpliceDraft>) =>
    setSpliceRows((previous) => previous.map((row) => row.id === id ? { ...row, ...patch } : row));
  const updateSurface = (id: string, patch: Partial<SurfaceDraft>) =>
    setSurfaceRows((previous) => previous.map((row) => row.id === id ? { ...row, ...patch } : row));

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-5">
      <div>
        <h3 className="text-sm font-bold text-slate-900">Explicit Fibre Allocation, Splice and Road-Surface Evidence</h3>
        <p className="mt-1 text-xs leading-relaxed text-slate-600">
          The optical budget will not divide cores equally between sites. Assign each route/site fibre range and every splice operation explicitly. Surface reinstatement is measured from chainage-bounded, classified road sections and approved reinstatement widths.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        <label className="text-xs text-slate-700">
          Source artifact
          <select className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-2" value={artifactId} onChange={(event) => setArtifactId(event.target.value)}>
            <option value="">No source selected — use engineer approval note</option>
            {artifacts.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.artifactRole}</option>)}
          </select>
        </label>
        <label className="text-xs text-slate-700">
          Responsible engineer
          <input className="mt-1 w-full rounded-md border border-slate-300 px-2 py-2" value={reviewer} onChange={(event) => setReviewer(event.target.value)} />
        </label>
        <label className="text-xs text-slate-700">
          Review / approval note
          <input className="mt-1 w-full rounded-md border border-slate-300 px-2 py-2" value={approvalNote} onChange={(event) => setApprovalNote(event.target.value)} placeholder="Design decision and evidence basis" />
        </label>
      </div>
      {selectedArtifact && (
        <p className="break-all text-[10px] text-slate-500">Selected source: {selectedArtifact.name} · {selectedArtifact.sha256}. Add the page/section/shape/placemark reference in the relevant row.</p>
      )}

      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-xs font-bold text-slate-900">A. Route / site fibre allocation</h4>
            <p className="text-[10px] text-slate-500">Ranges are explicit and may be non-contiguous, e.g. 1-12,25-36. They are not split equally by software.</p>
          </div>
          <button type="button" onClick={addAllocation} disabled={!routes.length || !odfSites.length} className="rounded-md border border-slate-300 px-3 py-2 text-[11px] font-semibold disabled:opacity-40">Add site allocation</button>
        </div>
        {allocationRows.map((row) => (
          <div key={row.id} className="grid grid-cols-1 gap-2 rounded-md border border-slate-200 p-3 md:grid-cols-6">
            <select className="rounded border px-2 py-1 text-xs" value={row.routeId} onChange={(event) => updateAllocation(row.id, { routeId: event.target.value })}>
              <option value="">Route</option>{routes.map((route) => <option key={route.routeId} value={route.routeId}>{route.routeId} · {route.routeName}</option>)}
            </select>
            <select className="rounded border px-2 py-1 text-xs" value={row.siteId} onChange={(event) => updateAllocation(row.id, { siteId: event.target.value })}>
              <option value="">ODF site</option>{odfSites.map((site) => <option key={site.siteId} value={site.siteId}>{site.siteId}</option>)}
            </select>
            <select className="rounded border px-2 py-1 text-xs" value={row.role} onChange={(event) => updateAllocation(row.id, { role: event.target.value as FiberAllocationRole })}>
              <option value="ODF_TERMINATION">ODF termination</option><option value="BRANCH_DROP">Branch drop</option><option value="PASS_THROUGH">Pass-through</option>
            </select>
            <input className="rounded border px-2 py-1 text-xs" value={row.portLabel} onChange={(event) => updateAllocation(row.id, { portLabel: event.target.value })} placeholder="Port / tray" />
            <input className="rounded border px-2 py-1 text-xs" value={row.rangesText} onChange={(event) => updateAllocation(row.id, { rangesText: event.target.value })} placeholder="Fibre ranges e.g. 1-24" />
            <input className="rounded border px-2 py-1 text-xs" value={row.sourceRef} onChange={(event) => updateAllocation(row.id, { sourceRef: event.target.value })} placeholder="Source page / row / ref" />
            <button type="button" onClick={() => setAllocationRows((previous) => previous.filter((item) => item.id !== row.id))} className="rounded border border-red-200 px-2 py-1 text-xs text-red-700">Remove</button>
          </div>
        ))}
        {allocationRows.length === 0 && <p className="text-[11px] text-amber-800">No site fibre allocations entered.</p>}
      </div>

      <div className="space-y-3 border-t border-slate-200 pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-xs font-bold text-slate-900">B. Explicit splice events</h4>
            <p className="text-[10px] text-slate-500">Fibre ranges, splice count, sleeve count and pigtail count are separate engineer-reviewed inputs; none is inferred from another.</p>
          </div>
          <button type="button" onClick={addSpliceEvent} disabled={!routes.length} className="rounded-md border border-slate-300 px-3 py-2 text-[11px] font-semibold disabled:opacity-40">Add splice event</button>
        </div>
        {spliceRows.map((row) => {
          const locationOptions = row.locationType === "ODF_SITE" ? odfSites.map((site) => site.siteId) : nodes.map((node) => node.id);
          return (
            <div key={row.id} className="grid grid-cols-1 gap-2 rounded-md border border-slate-200 p-3 md:grid-cols-9">
              <select className="rounded border px-2 py-1 text-xs" value={row.routeId} onChange={(event) => updateSplice(row.id, { routeId: event.target.value })}>
                <option value="">Route</option>{routes.map((route) => <option key={route.routeId} value={route.routeId}>{route.routeId}</option>)}
              </select>
              <select className="rounded border px-2 py-1 text-xs" value={row.locationType} onChange={(event) => updateSplice(row.id, { locationType: event.target.value as SpliceDraft["locationType"], locationId: "" })}>
                <option value="ODF_SITE">ODF site</option><option value="JOINT_BOX">Joint box / chamber</option>
              </select>
              <select className="rounded border px-2 py-1 text-xs" value={row.locationId} onChange={(event) => updateSplice(row.id, { locationId: event.target.value })}>
                <option value="">Location</option>{locationOptions.map((id) => <option key={id} value={id}>{id}</option>)}
              </select>
              <select className="rounded border px-2 py-1 text-xs" value={row.operation} onChange={(event) => updateSplice(row.id, { operation: event.target.value as FiberSpliceOperation })}>
                <option value="ODF_TERMINATION">ODF termination</option><option value="JOINT_STRAIGHT">Straight joint</option><option value="BRANCH_DROP">Branch drop</option><option value="REPAIR">Repair</option>
              </select>
              <input className="rounded border px-2 py-1 text-xs" value={row.rangesText} onChange={(event) => updateSplice(row.id, { rangesText: event.target.value })} placeholder="Fibre ranges" />
              <input type="number" min={0} className="rounded border px-2 py-1 text-xs" value={row.spliceCount} onChange={(event) => updateSplice(row.id, { spliceCount: event.target.value })} placeholder="Splices" />
              <input className="rounded border px-2 py-1 text-xs" value={row.sourceRef} onChange={(event) => updateSplice(row.id, { sourceRef: event.target.value })} placeholder="Source page / row / ref" />
              <input type="number" min={0} className="rounded border px-2 py-1 text-xs" value={row.sleeveCount} onChange={(event) => updateSplice(row.id, { sleeveCount: event.target.value })} placeholder="Sleeves" />
              <div className="flex gap-1">
                <input type="number" min={0} className="min-w-0 flex-1 rounded border px-2 py-1 text-xs" value={row.pigtailCount} onChange={(event) => updateSplice(row.id, { pigtailCount: event.target.value })} placeholder="Pigtails" />
                <button type="button" onClick={() => setSpliceRows((previous) => previous.filter((item) => item.id !== row.id))} className="rounded border border-red-200 px-2 text-xs text-red-700">×</button>
              </div>
              <div className="md:col-span-9 text-[10px] text-slate-500">{row.note}</div>
            </div>
          );
        })}
        {spliceRows.length === 0 && <p className="text-[11px] text-amber-800">No splice events entered.</p>}
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={saveAllocationCandidate} className="rounded-md border border-slate-300 px-3 py-2 text-[11px] font-semibold">Save fibre/splice candidate</button>
          <button type="button" disabled={!pkg.fiberAllocationPlan || !reviewer.trim() || !approvalNote.trim()} onClick={approveAllocationPlan} className="rounded-md bg-slate-900 px-3 py-2 text-[11px] font-semibold text-white disabled:opacity-40">Approve fibre/splice plan</button>
        </div>
        <p className="text-[10px] text-slate-500">Current plan status: {pkg.fiberAllocationPlan?.status ?? "not saved"} · {pkg.fiberAllocationPlan?.approvedBy ? "approved by " + pkg.fiberAllocationPlan.approvedBy : "not approved"}</p>
      </div>

      <div className="space-y-3 border-t border-slate-200 pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-xs font-bold text-slate-900">C. Road-surface sections and reinstatement widths</h4>
            <p className="text-[10px] text-slate-500">Each route must be fully classified from chainage 0 to its measured end, without gaps or overlaps.</p>
          </div>
          <button type="button" onClick={addSurfaceSection} disabled={!routes.length} className="rounded-md border border-slate-300 px-3 py-2 text-[11px] font-semibold disabled:opacity-40">Add surface section</button>
        </div>
        {surfaceRows.map((row) => (
          <div key={row.id} className="grid grid-cols-1 gap-2 rounded-md border border-slate-200 p-3 md:grid-cols-7">
            <select className="rounded border px-2 py-1 text-xs" value={row.routeId} onChange={(event) => updateSurface(row.id, { routeId: event.target.value })}>
              <option value="">Route</option>{routes.map((route) => <option key={route.routeId} value={route.routeId}>{route.routeId}</option>)}
            </select>
            <input type="number" min={0} className="rounded border px-2 py-1 text-xs" value={row.chainageStartMeters} onChange={(event) => updateSurface(row.id, { chainageStartMeters: event.target.value })} placeholder="Start chainage" />
            <input type="number" min={0} className="rounded border px-2 py-1 text-xs" value={row.chainageEndMeters} onChange={(event) => updateSurface(row.id, { chainageEndMeters: event.target.value })} placeholder="End chainage" />
            <select className="rounded border px-2 py-1 text-xs" value={row.surfaceType} onChange={(event) => updateSurface(row.id, { surfaceType: event.target.value as RoadSurfaceType })}>
              {SURFACE_TYPES.map((type) => <option key={type.value} value={type.value}>{type.label}</option>)}
            </select>
            <input type="number" min={1} className="rounded border px-2 py-1 text-xs" value={row.reinstatementWidthMm} onChange={(event) => updateSurface(row.id, { reinstatementWidthMm: event.target.value })} placeholder="Reinstatement width mm" />
            <input className="rounded border px-2 py-1 text-xs" value={row.specification} onChange={(event) => updateSurface(row.id, { specification: event.target.value })} placeholder="Authority / material detail" />
            <div className="flex gap-1">
              <input className="min-w-0 flex-1 rounded border px-2 py-1 text-xs" value={row.sourceRef} onChange={(event) => updateSurface(row.id, { sourceRef: event.target.value })} placeholder="Page / survey ref" />
              <button type="button" onClick={() => setSurfaceRows((previous) => previous.filter((item) => item.id !== row.id))} className="rounded border border-red-200 px-2 text-xs text-red-700">×</button>
            </div>
          </div>
        ))}
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={saveSurfaceCandidate} className="rounded-md border border-slate-300 px-3 py-2 text-[11px] font-semibold">Save surface sections</button>
          <button type="button" disabled={!pkg.roadSurfaceSections?.length || !reviewer.trim() || !approvalNote.trim()} onClick={approveSurfaceSections} className="rounded-md bg-slate-900 px-3 py-2 text-[11px] font-semibold text-white disabled:opacity-40">Approve surface sections</button>
        </div>
        <p className="text-[10px] text-slate-500">Saved sections: {pkg.roadSurfaceSections?.length ?? 0} · approval: {pkg.roadSurfaceSections?.every((section) => section.status === "engineer_approved") ? "approved" : "pending"}</p>
      </div>

      {(error || message) && (
        <div className="rounded-md border border-slate-200 bg-slate-50 p-3 text-[11px]">
          {error && <p className="text-red-700">{error}</p>}
          {message && <p className="text-slate-700">{message}</p>}
        </div>
      )}
    </section>
  );
};
