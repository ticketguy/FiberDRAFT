import React, { useEffect, useMemo, useState } from "react";
import type { EngineeringPackage } from "../types/engineering";
import JSZip from "jszip";
import {
  AlertCircle, CheckCircle2, Database, Download, FileArchive, FileText, FolderOpen,
  LoaderCircle, Plus, Save, ShieldCheck, Trash2, Upload, XCircle,
} from "lucide-react";
import {
  AlignmentSourceRecord, buildRouteTopologyPromptEvidence, extractSourceDocument,
  extractSuggestedDirectedPairs, ExtractedSourceDocument, ScheduleFragment,
  computeScheduledGeographicQa,
} from "../lib/routeSourceIngestion";
import {
  auditTargetEvidence, buildRouteTopologyDataset, evaluateRouteTopologyPredictions,
  PreparedRouteTopologyDataset, RouteTopologyRow, RouteTopologySplit,
} from "../lib/routeTopologyPipeline";
import { buildEngineeringTrainingDataset, buildFullEngineeringTaskRows } from "../lib/engineeringTrainingPipeline";
import {
  SOURCE_ARTIFACT_ROLE_LABELS,
  SOURCE_ARTIFACT_ROLES,
  getArtifactRole,
  getModelInputDocuments,
  validateFullWorkflowArtifactRoles,
} from "../lib/trainingDataContract";
import type { SourceArtifactRole } from "../lib/routeSourceIngestion";
import {
  deleteSourceProject, getProjectSourceFiles, getSourceProject, listSourceProjects,
  RouteSegmentDraft, saveSourceProject, StoredSourceProject, sourceProjectIdForPackage,
} from "../lib/sourceIntakeStore";

type ProjectWorkspace = Omit<StoredSourceProject, "source_documents"> & {
  source_documents: ExtractedSourceDocument[];
};
const blankProject = (activePackage?: EngineeringPackage): ProjectWorkspace => {
  const projectName = activePackage?.meta.projectTitle?.trim() || activePackage?.meta.fibreCode?.trim() || "FiberDraft engineering project";
  const projectId = activePackage ? sourceProjectIdForPackage(activePackage) : safeSlug(projectName) || "fibredraft_engineering_project";
  return ({
  project_id: projectId,
  project_name: projectName,
  split: "train",
  reviewer: "",
  example_slug: "full_topology",
  engineering_observations: "",
  length_review_tolerance_m: "",
  manual_evidence: [],
  source_documents: [],
  segments: [],
  approved_examples: [],
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
  });
};
function safeSlug(value: string): string {
  return value.toLowerCase().trim().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 90);
}
function fileJsonl(rows: RouteTopologyRow[]): string {
  return rows.map((row) => JSON.stringify(row)).join("\n") + (rows.length ? "\n" : "");
}
function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}
function getAllAlignments(documents: ExtractedSourceDocument[]): AlignmentSourceRecord[] {
  return getModelInputDocuments(documents).flatMap((document) => document.alignments);
}
type ScheduleChoice = { id: string; fileName: string; fragment: ScheduleFragment; isManual: boolean };
function scheduleChoiceId(documentId: string, fragment: ScheduleFragment): string {
  return documentId + "::" + (fragment.page ?? 0) + "::" + (fragment.row_index ?? 0) + "::" + (fragment.shape_id ?? "");
}
function sourcePairInText(text: string, aEnd: string, bEnd: string): boolean {
  const pattern = /\b((?:IMO|AN|DL|IM|T)\s*[-:]?\s*\d+[A-Z]?)\s*(TO|->|→)\s*((?:IMO|AN|DL|IM|T)\s*[-:]?\s*\d+[A-Z]?)\b/gi;
  const normal = (value: string) => value.replace(/\s+/g, "").replace(/[:\-]/g, "").toUpperCase();
  return [...text.matchAll(pattern)].some((match) =>
    normal(match[1]) === normal(aEnd) && normal(match[3]) === normal(bEnd)
  );
}
function sourceNumberTokens(text: string): number[] {
  return [...text.matchAll(/(?<![A-Za-z])\d[\d,]*(?:\.\d+)?/g)]
    .map((match) => Number(match[0].replace(/,/g, "")))
    .filter((value) => Number.isFinite(value));
}
function sourceContainsSite(text: string, siteId: string): boolean {
  const normal = (value: string) => value.replace(/\s+/g, "").replace(/[:\-]/g, "").toUpperCase();
  return [...text.matchAll(/\b(?:IMO|AN|DL|IM|T)\s*[-:]?\s*\d+[A-Z]?\b/gi)]
    .some((match) => normal(match[0]) === normal(siteId));
}
function getAllSiteIds(documents: ExtractedSourceDocument[]): string[] {
  const ids = documents.flatMap((document) => [
    ...document.named_site_ids,
    ...document.schedules.flatMap((fragment) => [...fragment.text.matchAll(/\b(?:IMO|AN|DL|IM|T)\s*[-:]?\s*\d+[A-Z]?\b/gi)].map((match) =>
      match[0].replace(/\s+/g, "").replace(/[:\-]/g, "").toUpperCase()
    )),
  ]);
  return [...new Set(ids)];
}
function expectedExactPair(alignment: AlignmentSourceRecord | undefined, aEnd: string, bEnd: string): boolean {
  return Boolean(
    alignment?.explicit_endpoint_pair &&
    alignment.explicit_endpoint_pair.a_end_site_id === aEnd.trim().toUpperCase() &&
    alignment.explicit_endpoint_pair.b_end_site_id === bEnd.trim().toUpperCase()
  );
}
function auditFailureReasons(audit: ReturnType<typeof auditTargetEvidence>): string[] {
  const reasons: string[] = [];
  for (const node of audit.model_target_fields.nodeDesigns) {
    if (!node.present_in_source) reasons.push("Site " + (node.site_id ?? "unknown") + " is absent from uploaded source evidence.");
  }
  for (const route of audit.model_target_fields.routeUpdates) {
    if (!route.directed_pair_present) reasons.push("Segment " + route.sequence + " has no explicit or engineer-reviewed A/B direction.");
    if (route.route_name && !route.route_name_present) reasons.push("Route name for segment " + route.sequence + " is not found in source evidence.");
    if (!route.scheduled_length_present) reasons.push("Scheduled length for segment " + route.sequence + " is not found in source evidence.");
    for (const ref of route.alignment_refs ?? []) {
      if (!ref.name_present) reasons.push("Alignment name is not found in its source document.");
      if (!ref.source_file_present) reasons.push("Alignment source filename is missing from the evidence.");
      if (!ref.association_exact_for_route) reasons.push("Alignment association for segment " + route.sequence + " remains unresolved or conflicting.");
    }
  }
  return [...new Set(reasons)];
}
function removeFileFromProject(project: ProjectWorkspace, documentId: string): ProjectWorkspace {
  return {
    ...project,
    source_documents: project.source_documents.filter((item) => item.id !== documentId),
    segments: project.segments.map((segment) =>
      segment.alignmentId && project.source_documents.find((item) => item.id === documentId)?.alignments.some((a) => a.id === segment.alignmentId)
        ? { ...segment, alignmentId: "", alignmentAssociationConfirmed: false }
        : segment
    ),
  };
}
function toStoredProject(project: ProjectWorkspace): StoredSourceProject {
  return {
    ...project,
    source_documents: project.source_documents.map(({ original_file: _file, visualAssets, ...metadata }) => ({
      ...metadata,
      visualAssets: visualAssets?.map(({ blob: _blob, ...asset }) => asset),
    })),
    updated_at: new Date().toISOString(),
  };
}
async function restoreProject(project: StoredSourceProject): Promise<ProjectWorkspace> {
  const fileMap = await getProjectSourceFiles(project.project_id);
  const documents: ExtractedSourceDocument[] = project.source_documents.map((document) => ({
    ...document,
    artifactRole: document.artifactRole ?? "unassigned",
    original_file: fileMap.get(document.id) ?? new File([], document.name, { type: "application/octet-stream" }),
    visualAssets: (document.visualAssets ?? []).map((asset) => ({
      ...asset,
      blob: fileMap.get(asset.id) ?? new Blob([], { type: asset.mediaType }),
    })),
    warnings: fileMap.has(document.id) ? document.warnings : [...document.warnings, "Original file bytes are missing from this browser's source archive."],
  }));
  return { ...project, source_documents: documents, manual_evidence: project.manual_evidence ?? [] };
}

interface SourceBackedDataPipelinePanelProps {
  activePackage: EngineeringPackage;
}

export const SourceBackedDataPipelinePanel: React.FC<SourceBackedDataPipelinePanelProps> = ({ activePackage }) => {
  const [project, setProject] = useState<ProjectWorkspace>(() => blankProject(activePackage));
  const [savedProjects, setSavedProjects] = useState<StoredSourceProject[]>([]);
  const [selectedSavedProject, setSelectedSavedProject] = useState("");
  const [manualText, setManualText] = useState("");
  const [manualSource, setManualSource] = useState("");
  const [manualPage, setManualPage] = useState("1");
  const [predictionFile, setPredictionFile] = useState<File | null>(null);
  const [evaluation, setEvaluation] = useState<any>(null);
  const [prepared, setPrepared] = useState<PreparedRouteTopologyDataset | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [expandedDocument, setExpandedDocument] = useState<string | null>(null);
  const [expandedExample, setExpandedExample] = useState<string | null>(null);
  const [uploadInputKey, setUploadInputKey] = useState(0);
  const [confirmActivePackage, setConfirmActivePackage] = useState(false);
  const [fullWorkflowTaskCount, setFullWorkflowTaskCount] = useState(0);
  const [taskReviewChecks, setTaskReviewChecks] = useState<Record<string, boolean>>({});

  const modelInputDocuments = useMemo(() => getModelInputDocuments(project.source_documents), [project.source_documents]);
  const artifactRoleValidation = useMemo(() => validateFullWorkflowArtifactRoles(project.source_documents), [project.source_documents]);
  const candidateTaskRows = useMemo(
    () => project.approved_examples.filter((row) => row.metadata.dataset_version === "full_engineering_workflow_v2" && row.metadata.approval_status === "candidate"),
    [project.approved_examples],
  );
  const allAlignments = useMemo(() => getAllAlignments(modelInputDocuments), [modelInputDocuments]);
  const allScheduleFragments = useMemo<ScheduleChoice[]>(() => [
    ...modelInputDocuments.flatMap((document) => document.schedules.map((fragment) => ({
      id: scheduleChoiceId(document.id, fragment), fileName: document.name, fragment, isManual: false,
    }))),
    ...project.manual_evidence.map((fragment, index) => ({
      id: "manual::" + index, fileName: fragment.source_file, fragment, isManual: true,
    })),
  ], [modelInputDocuments, project.manual_evidence]);
  const siteIds = useMemo(() => getAllSiteIds(modelInputDocuments), [modelInputDocuments]);
  const sourceWarnings = useMemo(
    () => project.source_documents.flatMap((document) => document.warnings.map((warning) => document.name + ": " + warning)),
    [project.source_documents],
  );

  const refreshSavedProjects = async () => {
    try { setSavedProjects(await listSourceProjects()); }
    catch (err) { setSaveState("error"); setError(err instanceof Error ? err.message : "Could not list saved projects."); }
  };

  useEffect(() => { void refreshSavedProjects(); }, []);

  useEffect(() => {
    setConfirmActivePackage(false);
    setFullWorkflowTaskCount(0);
    setTaskReviewChecks({});
  }, [activePackage.id, activePackage.updatedAt]);

  useEffect(() => {
    const hasWorkspaceContent = project.source_documents.length > 0 ||
      project.approved_examples.length > 0 || project.segments.length > 0 || project.manual_evidence.length > 0;
    if (!project.project_id || !project.project_name || !hasWorkspaceContent) return;
    const timeout = window.setTimeout(() => {
      setSaveState("saving");
      saveSourceProject(toStoredProject(project), project.source_documents)
        .then(() => setSaveState("saved"))
        .catch((err) => {
          setSaveState("error");
          setError(err instanceof Error ? err.message : "Unable to save source project in browser storage.");
        });
    }, 650);
    return () => window.clearTimeout(timeout);
  }, [project]);

  const updateProject = (patch: Partial<ProjectWorkspace>) => {
    setProject((previous) => ({ ...previous, ...patch, updated_at: new Date().toISOString() }));
    setPrepared(null);
    setEvaluation(null);
  };

  const updateVisualSequence = (
    documentId: string,
    patch: Partial<NonNullable<ExtractedSourceDocument["visualSequence"]>>,
  ) => {
    setProject((previous) => ({
      ...previous,
      source_documents: previous.source_documents.map((document) => {
        if (document.id !== documentId) return document;
        const existing = document.visualSequence ?? {
          groupId: previous.project_id + "-google-earth",
          index: previous.source_documents.filter((item) => item.format === "image").findIndex((item) => item.id === documentId) + 1,
          viewKind: "google_earth_overview" as const,
        };
        const next = { ...existing, ...patch };
        return {
          ...document,
          visualSequence: next,
          visualAssets: document.visualAssets?.map((asset) => ({
            ...asset,
            sequenceGroupId: next.groupId,
            sequenceIndex: next.index,
            relatedOutputArtifactId: next.relatedOutputArtifactId,
            relatedOutputPage: next.relatedOutputPage,
          })),
        };
      }),
      updated_at: new Date().toISOString(),
    }));
    setPrepared(null);
    setEvaluation(null);
  };

  const loadSavedProject = async (id: string) => {
    if (!id) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const record = await getSourceProject(id);
      if (!record) throw new Error("Saved project was not found.");
      const restored = await restoreProject(record);
      setProject(restored);
      setSelectedSavedProject(id);
      setConfirmActivePackage(false);
      setFullWorkflowTaskCount(0);
      setTaskReviewChecks({});
      setPrepared(null); setEvaluation(null);
      setNotice("Loaded " + restored.project_name + " with " + restored.source_documents.length + " source document(s) and " + restored.approved_examples.length + " approved example(s).");
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
    finally { setBusy(false); }
  };

  const startNewProject = () => {
    setProject(blankProject(activePackage));
    setSelectedSavedProject("");
    setManualText(""); setManualSource(""); setManualPage("1");
    setConfirmActivePackage(false);
    setFullWorkflowTaskCount(0);
    setTaskReviewChecks({});
    setPrepared(null); setEvaluation(null); setError(""); setNotice("New project workspace.");
  };

  const handleSourceFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    if (!project.project_id) { setError("Create or load a project before importing source documents."); return; }
    setBusy(true); setError(""); setNotice("");
    const extracted: ExtractedSourceDocument[] = [];
    const failures: string[] = [];
    for (const file of Array.from(files)) {
      try { extracted.push(await extractSourceDocument(file)); }
      catch (err) { failures.push(file.name + ": " + (err instanceof Error ? err.message : String(err))); }
    }
    if (extracted.length) {
      setProject((previous) => ({
        ...previous,
        source_documents: [...previous.source_documents.filter((item) => !extracted.some((next) => next.sha256 === item.sha256)), ...extracted],
        updated_at: new Date().toISOString(),
      }));
      setNotice("Extracted " + extracted.length + " document(s)." + (failures.length ? " " + failures.length + " could not be read." : ""));
    }
    if (failures.length) setError(failures.join("\n"));
    setUploadInputKey((value) => value + 1);
    setBusy(false);
  };

  const addSuggestedSegments = () => {
    const suggestions = extractSuggestedDirectedPairs(modelInputDocuments);
    if (!suggestions.length) {
      setError("No explicit site-to-site TO/arrow pairs were found. Add route segments manually from the reviewed source records.");
      return;
    }
    const next = suggestions.map((suggestion) => {
      const document = modelInputDocuments.find((item) => item.name === suggestion.source_ref.split("#")[0]);
      const pageMatch = /#page=(\\d+)/.exec(suggestion.source_ref);
      const page = pageMatch ? Number(pageMatch[1]) : undefined;
      const fragment = document?.schedules.find((item) =>
        item.text === suggestion.source_text && (page === undefined || item.page === page)
      );
      return {
        id: crypto.randomUUID(),
        aEndSiteId: suggestion.a_end_site_id,
        bEndSiteId: suggestion.b_end_site_id,
        routeName: "",
        scheduledLengthM: "",
        alignmentId: "",
        alignmentAssociationConfirmed: false,
        scheduleRefId: document && fragment ? scheduleChoiceId(document.id, fragment) : "",
        scheduleAssociationConfirmed: true,
        scheduleReviewNote: "",
        reviewNote: "Candidate extracted from " + suggestion.source_ref,
      };
    });
    updateProject({ segments: [...project.segments, ...next] });
    setNotice("Added " + next.length + " directed route candidate(s). Confirm route name, scheduled length, order and alignment association before approval.");
  };

  const addSegment = () => {
    updateProject({
      segments: [...project.segments, {
        id: crypto.randomUUID(), aEndSiteId: "", bEndSiteId: "", routeName: "",
        scheduledLengthM: "", alignmentId: "", alignmentAssociationConfirmed: false,
        scheduleRefId: "", scheduleAssociationConfirmed: false, scheduleReviewNote: "", reviewNote: "",
      }],
    });
  };

  const updateSegment = (id: string, patch: Partial<RouteSegmentDraft>) => {
    updateProject({ segments: project.segments.map((item) => item.id === id ? { ...item, ...patch } : item) });
  };
  const removeSegment = (id: string) => updateProject({ segments: project.segments.filter((item) => item.id !== id) });

  const addManualEvidence = () => {
    const text = manualText.trim();
    if (!project.project_id || !text) { setError("Create a project and enter the transcribed source text."); return; }
    const source = manualSource.trim() || "Engineer-transcribed source evidence";
    const fragment: ScheduleFragment = {
      text,
      page: Number(manualPage) > 0 ? Number(manualPage) : undefined,
      row_index: project.manual_evidence.length + 1,
      source_file: source,
      source_format: "pdf",
      shape_name: project.reviewer.trim(),
    };
    updateProject({ manual_evidence: [...project.manual_evidence, fragment] });
    setManualText("");
    setNotice("Manual transcription added as a separately identified evidence record. It does not replace the original source file.");
  };
  const removeManualEvidence = (index: number) => updateProject({ manual_evidence: project.manual_evidence.filter((_, itemIndex) => itemIndex !== index) });

  const buildApprovedRow = async (): Promise<RouteTopologyRow> => {
    if (!project.project_id || !project.project_name) throw new Error("Create or load the project first.");
    if (!modelInputDocuments.some((document) => ["design_input", "change_request", "survey_evidence"].includes(getArtifactRole(document)))) throw new Error("Assign at least one HLD/design-input, change-request or survey-evidence file before approving this route-topology example.");
    if (!project.reviewer.trim()) throw new Error("Enter the engineer/reviewer identity before approving an example.");
    if (!/^[a-z0-9][a-z0-9._-]{0,119}$/.test(project.project_id)) throw new Error("Invalid project ID.");
    if (!project.segments.length) throw new Error("Add at least one route segment.");

    const nodeIds: string[] = [];
    const routeUpdates: Array<Record<string, any>> = [];
    const alignmentOverlays: Array<{
      alignment_id: string; a_end_site_id: string; b_end_site_id: string;
      review_status: "approved"; reviewer: string; reviewed_at: string; review_note: string;
    }> = [];
    const scheduleOverlays: Array<{
      source_ref: string; source_file: string; a_end_site_id: string; b_end_site_id: string;
      review_status: "approved"; reviewer: string; reviewed_at: string; review_note: string;
    }> = [];
    const deterministicLengthQa: Array<Record<string, any>> = [];
    const toleranceText = project.length_review_tolerance_m.trim();
    const lengthTolerance = toleranceText ? Number(toleranceText) : undefined;
    if (toleranceText && (!Number.isFinite(lengthTolerance) || Number(lengthTolerance) < 0)) {
      throw new Error("Length review tolerance must be a finite, non-negative number of metres.");
    }
    const sourceEvidenceLinks: Record<string, any> = {};

    for (const [index, segment] of project.segments.entries()) {
      const sequence = index + 1;
      const a = segment.aEndSiteId.trim().toUpperCase();
      const b = segment.bEndSiteId.trim().toUpperCase();
      const routeName = segment.routeName.trim();
      const scheduledLength = Number(segment.scheduledLengthM);
      if (!a || !b || a === b) throw new Error("Segment " + sequence + " requires two different site identifiers.");
      if (!routeName) throw new Error("Enter the source route name for segment " + sequence + ".");
      if (!Number.isFinite(scheduledLength) || scheduledLength <= 0) throw new Error("Segment " + sequence + " requires a positive scheduled length in metres.");
      if (index > 0 && a !== nodeIds[index]) throw new Error("Route discontinuity at segment " + sequence + ": its A-end must equal the previous segment's B-end (" + nodeIds[index] + ").");

      const schedule = allScheduleFragments.find((item) => item.id === segment.scheduleRefId);
      if (!schedule) throw new Error("Choose the exact source schedule row/page for segment " + sequence + ".");
      const scheduleText = [schedule.fragment.text, schedule.fragment.shape_name].filter(Boolean).join(" | ");
      if (!sourceContainsSite(scheduleText, a) || !sourceContainsSite(scheduleText, b)) {
        throw new Error("The selected schedule row for segment " + sequence + " does not contain both endpoint site IDs. Select a row/page that contains them, or transcribe the complete source row.");
      }
      if (!scheduleText.toLowerCase().includes(routeName.toLowerCase())) {
        throw new Error("Route name for segment " + sequence + " is not present in its selected source row. Do not approve a name from another unrelated page.");
      }
      const lengthTokens = sourceNumberTokens(scheduleText);
      if (!lengthTokens.some((value) => value === scheduledLength)) {
        throw new Error("Scheduled length for segment " + sequence + " is not present in its selected source row. Check units and exact value.");
      }
      const schedulePairExact = sourcePairInText(scheduleText, a, b);
      if (!schedulePairExact) {
        if (!segment.scheduleAssociationConfirmed || !segment.scheduleReviewNote.trim()) {
          throw new Error("The selected schedule row does not explicitly show A → B direction. Review the row, confirm its direction and add a review note for segment " + sequence + ".");
        }
        scheduleOverlays.push({
          source_ref: schedule.id,
          source_file: schedule.fileName,
          a_end_site_id: a,
          b_end_site_id: b,
          review_status: "approved",
          reviewer: project.reviewer.trim(),
          reviewed_at: new Date().toISOString(),
          review_note: segment.scheduleReviewNote.trim(),
        });
      }

      const alignment = allAlignments.find((item) => item.id === segment.alignmentId);
      if (!alignment) throw new Error("Choose a named KMZ/KML alignment for segment " + sequence + ".");
      const alignmentPairExact = expectedExactPair(alignment, a, b);
      const lengthQa = computeScheduledGeographicQa(scheduledLength, alignment.coordinate_parts, lengthTolerance);
      deterministicLengthQa.push({
        sequence,
        route_name: alignment.name,
        source_file: alignment.source_file,
        a_end_site_id: a,
        b_end_site_id: b,
        ...lengthQa,
      });
      if (!alignmentPairExact) {
        if (!segment.alignmentAssociationConfirmed || !segment.reviewNote.trim()) {
          throw new Error("Segment " + sequence + " has no source-explicit alignment endpoints. Inspect the endpoint candidates, confirm the association and enter a review note.");
        }
        alignmentOverlays.push({
          alignment_id: alignment.id,
          a_end_site_id: a,
          b_end_site_id: b,
          review_status: "approved",
          reviewer: project.reviewer.trim(),
          reviewed_at: new Date().toISOString(),
          review_note: segment.reviewNote.trim(),
        });
      }

      if (index === 0) nodeIds.push(a);
      nodeIds.push(b);
      routeUpdates.push({
        sequence,
        aEndSiteId: a,
        bEndSiteId: b,
        routeName,
        scheduledLengthM: scheduledLength,
        roadAlignmentRefs: [{ name: alignment.name, source_file: alignment.source_file }],
      });
      sourceEvidenceLinks[String(sequence)] = {
        schedule: {
          source_file: schedule.fileName,
          source_format: schedule.fragment.source_format,
          source_ref: schedule.id,
          page: schedule.fragment.page ?? null,
          row_index: schedule.fragment.row_index ?? null,
          shape_id: schedule.fragment.shape_id ?? null,
          exact_source_text: schedule.fragment.text,
        },
        schedule_direction_review: schedulePairExact ? "explicit_in_source" : {
          review_status: "approved",
          reviewer: project.reviewer.trim(),
          note: segment.scheduleReviewNote.trim(),
        },
        alignment: {
          name: alignment.name,
          source_file: alignment.source_file,
          folder_path: alignment.folder_path,
          explicit_endpoint_pair: alignment.explicit_endpoint_pair ?? null,
          start_site_candidates: alignment.start_site_candidates,
          end_site_candidates: alignment.end_site_candidates,
        },
        alignment_association_review: alignmentPairExact ? "explicit_in_source" : {
          review_status: "approved",
          reviewer: project.reviewer.trim(),
          note: segment.reviewNote.trim(),
        },
      };
    }
    if (new Set(nodeIds).size !== nodeIds.length) throw new Error("The route chain contains a repeated site ID. Split branches/loops into separate topology examples rather than forcing them into one linear chain.");
    const slug = safeSlug(project.example_slug || "full_topology");
    if (!slug) throw new Error("Enter an example identifier.");
    const pairId = project.project_id + "-" + slug + "-full_topology";
    if (project.approved_examples.some((row) => row.metadata.pair_id === pairId)) {
      throw new Error("This project already has an approved example with ID " + pairId + ".");
    }

    const manualInputEvidence = project.manual_evidence.filter((fragment) =>
      modelInputDocuments.some((document) => document.name === fragment.source_file)
    );
    const prompt = buildRouteTopologyPromptEvidence(
      project.project_id,
      modelInputDocuments,
      alignmentOverlays,
      manualInputEvidence,
      scheduleOverlays,
    );
    const target: Record<string, any> = {
      projectTitle: project.project_name,
      nodeDesigns: nodeIds.map((nodeId, index) => ({
        nodeId,
        sequence: index + 1,
        routeRole: index === 0 ? "origin" : index === nodeIds.length - 1 ? "destination" : "intermediate",
      })),
      intermediateSites: nodeIds.slice(1, -1),
      routeUpdates,
    };
    if (project.engineering_observations.trim()) {
      target.engineeringObservations = project.engineering_observations.split(/\r?\n/).map((value) => value.trim()).filter(Boolean);
    }
    const audit = auditTargetEvidence(prompt, target);
    const failures = auditFailureReasons(audit);
    if (!audit.complete || failures.length) {
      throw new Error("This label is not source-complete yet:\n- " + failures.join("\n- ") + "\n\nAdd the missing source text or resolve the relevant source association. The app will not create or infer these facts for you.");
    }

    const sourceFiles = project.source_documents.map((document) => ({
      source_file: document.name,
      source_format: document.format,
      sha256: document.sha256,
      size_bytes: document.size_bytes,
    }));
    const approvedAt = new Date().toISOString();
    const row: RouteTopologyRow = {
      messages: [
        { role: "user", content: JSON.stringify(prompt) },
        { role: "assistant", content: JSON.stringify(target) },
      ],
      metadata: {
        pair_id: pairId,
        project_id: project.project_id,
        project_name: project.project_name,
        task_type: "hld_to_lld",
        dataset_version: "route_topology_v3_model_target_v2",
        approval_status: "approved",
        approved_by: project.reviewer.trim(),
        approved_at: approvedAt,
        source_files: sourceFiles,
        source_artifact_roles: modelInputDocuments.map((document) => getArtifactRole(document)),
        source_artifact_manifest: modelInputDocuments.map((document) => ({
          artifact_id: document.id,
          filename: document.name,
          format: document.format,
          role: getArtifactRole(document),
          sha256: document.sha256,
          size_bytes: document.size_bytes,
        })),
        source_evidence_links: sourceEvidenceLinks,
        source_evidence_audit: audit,
        source_evidence_complete: true,
        deterministic_qa_reference: { route_updates: deterministicLengthQa },
        split: project.split,
      },
    };
    const oneProject: Record<RouteTopologySplit, RouteTopologyRow[]> = {
      train: project.split === "train" ? [row] : [],
      validation: project.split === "validation" ? [row] : [],
      test: project.split === "test" ? [row] : [],
    };
    const checked = await buildRouteTopologyDataset(oneProject, { requireCompleteEvidence: true });
    return checked.splits[project.split][0];
  };

  const approveExample = async () => {
    setBusy(true); setError(""); setNotice("");
    try {
      const row = await buildApprovedRow();
      const next = { ...project, approved_examples: [...project.approved_examples, row] };
      setProject(next);
      setNotice("Engineer-approved source-backed example added to " + project.split + ". The original source files, extracted evidence, reviewer identity and approval record are retained in this browser.");
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
    finally { setBusy(false); }
  };

  const removeApprovedExample = (pairId: string) => {
    updateProject({ approved_examples: project.approved_examples.filter((row) => row.metadata.pair_id !== pairId) });
  };

  const approveFullEngineeringWorkflow = async () => {
    setBusy(true); setError(""); setNotice(""); setPrepared(null); setEvaluation(null);
    try {
      if (!project.project_id || !project.project_name) throw new Error("Create or load the source project first.");
      const roleCheck = validateFullWorkflowArtifactRoles(project.source_documents);
      if (roleCheck.errors.length) throw new Error(roleCheck.errors.join("\n"));
      if (!project.reviewer.trim()) throw new Error("Enter the engineer/reviewer identity first.");
      if (!confirmActivePackage) throw new Error("Confirm that the active FiberDraft package is the approved design output for this source project.");
      const built = buildFullEngineeringTaskRows({
        projectId: project.project_id,
        projectName: project.project_name,
        split: project.split,
        reviewer: project.reviewer.trim(),
        approvedAt: new Date().toISOString(),
        package: activePackage,
        sourceDocuments: project.source_documents,
        manualEvidence: project.manual_evidence,
        engineeringObservations: project.engineering_observations.split(/\r?\n/).map((value) => value.trim()).filter(Boolean),
      });
      const existing = new Set(project.approved_examples.map((row) => String(row.metadata.pair_id)));
      const newRows = built.rows.filter((row) => !existing.has(String(row.metadata.pair_id)));
      if (!newRows.length) throw new Error("This active package revision has already been captured. Update the design or start a new source project revision before capturing it again.");
      setProject({ ...project, approved_examples: [...project.approved_examples, ...newRows] });
      setFullWorkflowTaskCount(newRows.length);
      setTaskReviewChecks({});
      setNotice(
        "Captured " + newRows.length + " candidate planning examples in the " + project.split +
        " group. Review each task's input/target pair below and approve it individually before dataset export."
      );
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
    finally { setBusy(false); }
  };

  const approveCandidateTask = (pairId: string) => {
    const row = project.approved_examples.find((item) => item.metadata.pair_id === pairId);
    if (!row) { setError("Candidate training task was not found."); return; }
    if (!taskReviewChecks[pairId]) { setError("Review and confirm this task's exact source-to-target mapping before approval."); return; }
    if (!project.reviewer.trim()) { setError("Enter the engineer/reviewer identity before approving a task."); return; }
    const sourceIds = row.metadata.source_artifact_ids;
    const targetIds = row.metadata.target_artifact_ids;
    if (!Array.isArray(sourceIds) || !sourceIds.length || !Array.isArray(targetIds) || !targetIds.length) {
      setError("This task is missing its source or design-output artifact manifest.");
      return;
    }
    if (targetIds.some((id: string) => sourceIds.includes(id)) || row.metadata.target_input_leakage_check !== "passed") {
      setError("This task failed source/target separation and cannot be approved.");
      return;
    }
    const approvedAt = new Date().toISOString();
    const nextRow: RouteTopologyRow = {
      ...row,
      metadata: {
        ...row.metadata,
        approval_status: "approved",
        approved_by: project.reviewer.trim(),
        approved_at: approvedAt,
        source_evidence_complete: true,
        reviewed_task_scope: true,
        review_status: "engineer_approved",
        approval_basis: "task_scoped_engineer_review",
        source_evidence_audit: {
          schema: "fibredraft.task_scoped_source_target_review.v2",
          reviewer: project.reviewer.trim(),
          reviewed_at: approvedAt,
          task_type: row.metadata.task_type,
          source_artifact_ids: sourceIds,
          target_artifact_ids: targetIds,
          source_target_ids_disjoint: true,
          reviewer_attested_exact_target_revision: true,
          engineering_validation: "not_run",
        },
      },
    };
    setProject((previous) => ({
      ...previous,
      approved_examples: previous.approved_examples.map((item) => item.metadata.pair_id === pairId ? nextRow : item),
      updated_at: approvedAt,
    }));
    setTaskReviewChecks((previous) => ({ ...previous, [pairId]: false }));
    setPrepared(null);
    setEvaluation(null);
    setNotice("Engineer-approved " + String(row.metadata.task_type).replaceAll("_", " ") + ". Deterministic engineering validation remains a separate execution gate.");
    setError("");
  };

  const collectAllRows = async () => {
    const projects = await listSourceProjects();
    const rows: Record<RouteTopologySplit, RouteTopologyRow[]> = { train: [], validation: [], test: [] };
    for (const saved of projects) {
      const stored = await getSourceProject(saved.project_id);
      if (!stored) continue;
      for (const row of stored.approved_examples ?? []) {
        if (row.metadata.approval_status === "approved" && row.metadata.source_evidence_complete === true) {
          rows[stored.split].push(row);
        }
      }
    }
    for (const split of ["train", "validation", "test"] as const) {
      rows[split].push(...project.approved_examples.filter((row) =>
        row.metadata.approval_status === "approved" &&
        row.metadata.source_evidence_complete === true &&
        !rows[split].some((existing) => existing.metadata.pair_id === row.metadata.pair_id)
      ));
    }
    return rows;
  };

  const prepareAll = async () => {
    setBusy(true); setError(""); setNotice(""); setPrepared(null); setEvaluation(null);
    try {
      const hasWorkspaceContent = project.source_documents.length > 0 ||
        project.approved_examples.length > 0 || project.segments.length > 0 || project.manual_evidence.length > 0;
      if (hasWorkspaceContent) {
        await saveSourceProject(toStoredProject(project), project.source_documents);
      }
      const rows = await collectAllRows();
      const result = await buildEngineeringTrainingDataset(rows, { requireCompleteEvidence: true });
      const total = result.splits.train.length + result.splits.validation.length + result.splits.test.length;
      if (!total) throw new Error("No approved examples are available. Capture this project or open a saved project with approved examples first.");
      setPrepared(result);
      setNotice("All approved examples passed source-evidence and engineering-target validation. Project-level split integrity is verified.");
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
    finally { setBusy(false); }
  };

  const exportDatasetBundle = async () => {
    if (!prepared) return;
    setBusy(true); setError("");
    try {
      const zip = new JSZip();
      for (const split of ["train", "validation", "test"] as const) {
        zip.file(split + ".jsonl", fileJsonl(prepared.splits[split]));
      }
      zip.file("manifest.json", JSON.stringify(prepared.manifest, null, 2) + "\n");
      zip.file("source_evidence_audit.json", JSON.stringify(prepared.audit, null, 2) + "\n");
      const projects = await listSourceProjects();
      const sourceManifest: any[] = [];
      const sourceFolder = zip.folder("source_files");
      const mediaFolder = zip.folder("media");
      const evidenceFolder = zip.folder("extracted_evidence");
      const visualSequenceManifest: any[] = [];
      for (const saved of projects) {
        const stored = await getSourceProject(saved.project_id);
        if (!stored) continue;
        const approvedExamples = (stored.approved_examples ?? []).filter((row) =>
          row.metadata.approval_status === "approved" && row.metadata.source_evidence_complete === true
        );
        if (!approvedExamples.length) continue;
        const files = await getProjectSourceFiles(saved.project_id);
        const projectEvidence = {
          project_id: saved.project_id,
          project_name: saved.project_name,
          split: saved.split,
          manual_evidence: saved.manual_evidence ?? [],
          source_documents: saved.source_documents,
          approved_example_ids: approvedExamples.map((row) => row.metadata.pair_id),
          excluded_candidate_example_ids: (stored.approved_examples ?? []).filter((row) => row.metadata.approval_status !== "approved").map((row) => row.metadata.pair_id),
          visual_sequence_metadata: saved.source_documents.filter((document) => document.visualSequence || (document.visualAssets ?? []).length > 0).map((document) => ({
            source_artifact_id: document.id,
            source_filename: document.name,
            artifact_role: document.artifactRole ?? "unassigned",
            sequence: document.visualSequence ?? null,
            visual_assets: (document.visualAssets ?? []).map((asset) => ({
              ...asset,
              blob: undefined,
              bundle_path: "media/" + saved.project_id + "/" + asset.sha256.slice(0, 12) + "_" + asset.name.replace(/[^a-zA-Z0-9._-]/g, "_"),
            })),
          })),
        };
        evidenceFolder?.file(saved.project_id + ".json", JSON.stringify(projectEvidence, null, 2));
        for (const document of saved.source_documents) {
          const blob = files.get(document.id);
          sourceManifest.push({
            project_id: saved.project_id,
            split: saved.split,
            source_artifact_id: document.id,
            source_file: document.name,
            source_format: document.format,
            artifact_role: document.artifactRole ?? "unassigned",
            size_bytes: document.size_bytes,
            sha256: document.sha256,
            original_file_in_bundle: blob ? "source_files/" + saved.project_id + "/" + document.sha256.slice(0, 12) + "_" + document.name.replace(/[^a-zA-Z0-9._-]/g, "_") : null,
          });
          if (blob) {
            const folder = sourceFolder?.folder(saved.project_id);
            folder?.file(document.sha256.slice(0, 12) + "_" + document.name.replace(/[^a-zA-Z0-9._-]/g, "_"), blob);
          }
          const visualAssetEntries = (document.visualAssets ?? []).map((asset) => {
            const assetBlob = files.get(asset.id);
            const bundlePath = "media/" + saved.project_id + "/" + asset.sha256.slice(0, 12) + "_" + asset.name.replace(/[^a-zA-Z0-9._-]/g, "_");
            if (assetBlob) mediaFolder?.file(saved.project_id + "/" + asset.sha256.slice(0, 12) + "_" + asset.name.replace(/[^a-zA-Z0-9._-]/g, "_"), assetBlob);
            return {
              ...asset,
              blob: undefined,
              bundle_path: assetBlob ? bundlePath : null,
              source_artifact_id: document.id,
              artifact_role: document.artifactRole ?? "unassigned",
            };
          });
          if (visualAssetEntries.length || document.visualSequence) {
            const relatedOutputArtifactId = document.visualSequence?.relatedOutputArtifactId ?? null;
            const relatedOutputPage = document.visualSequence?.relatedOutputPage ?? null;
            const targetDocument = relatedOutputArtifactId
              ? saved.source_documents.find((item) => item.id === relatedOutputArtifactId)
              : undefined;
            const targetPageAsset = targetDocument?.visualAssets?.find((asset) =>
              asset.kind === "drawing_page_render" && asset.pageNumber === relatedOutputPage
            );
            const targetPagePath = targetDocument && targetPageAsset
              ? "media/" + saved.project_id + "/" + targetPageAsset.sha256.slice(0, 12) + "_" + targetPageAsset.name.replace(/[^a-zA-Z0-9._-]/g, "_")
              : null;
            const sequenceRecord = {
              project_id: saved.project_id,
              split: saved.split,
              source_artifact_id: document.id,
              source_file: document.name,
              artifact_role: document.artifactRole ?? "unassigned",
              sequence: document.visualSequence ?? null,
              related_output_artifact_id: relatedOutputArtifactId,
              related_output_page: relatedOutputPage,
              target_drawing_page: targetPageAsset ? {
                artifact_id: relatedOutputArtifactId,
                artifact_role: targetDocument?.artifactRole ?? "unknown",
                page_number: relatedOutputPage,
                bundle_path: targetPagePath,
                included: Boolean(targetPageAsset && files.has(targetPageAsset.id)),
              } : null,
              visual_assets: visualAssetEntries,
            };
            visualSequenceManifest.push(sequenceRecord);
          }
        }
      }
      const visualPairGroups = new Map<string, any>();
      for (const record of visualSequenceManifest) {
        if (!["design_input", "change_request", "survey_evidence"].includes(record.artifact_role) ||
            !record.sequence?.groupId || !record.related_output_artifact_id ||
            !record.target_drawing_page?.included || !record.target_drawing_page?.bundle_path) continue;
        const key = [
          record.project_id,
          record.sequence.groupId,
          record.related_output_artifact_id,
          record.related_output_page,
        ].join("::");
        const group = visualPairGroups.get(key) ?? {
          schema: "fibredraft.visual_sequence_to_drawing_page_pair.v1",
          project_id: record.project_id,
          split: record.split,
          sequence_group_id: record.sequence.groupId,
          source_sequence: [],
          target_drawing_page: record.target_drawing_page,
        };
        for (const asset of record.visual_assets ?? []) {
          if (asset.bundle_path) group.source_sequence.push({
            artifact_id: record.source_artifact_id,
            asset_id: asset.id,
            filename: asset.name,
            media_path: asset.bundle_path,
            view_kind: record.sequence.viewKind ?? asset.kind,
            sequence_index: record.sequence.index ?? asset.sequenceIndex ?? 1,
            width: asset.width,
            height: asset.height,
          });
        }
        visualPairGroups.set(key, group);
      }
      const visualPairs = [...visualPairGroups.values()]
        .map((group) => ({
          ...group,
          source_sequence: group.source_sequence.sort((a: any, b: any) => a.sequence_index - b.sequence_index),
        }))
        .filter((group) => group.source_sequence.length > 0);
      zip.file("source_manifest.json", JSON.stringify(sourceManifest, null, 2) + "\n");
      zip.file("visual_sequence_manifest.json", JSON.stringify(visualSequenceManifest, null, 2) + "\n");
      zip.file("visual_pairs.jsonl", visualPairs.map((pair) => JSON.stringify(pair)).join("\n") + (visualPairs.length ? "\n" : ""));
      zip.file("README.txt",
        "FiberDraft Model Planning Workflow v2 dataset\n\n" +
        "LITTLE FIG: Extract this ZIP, then select train.jsonl as the local JSONL training file in Little Fig Fine-tuning Studio. Do not combine validation.jsonl or test.jsonl with train.jsonl.\n\n" +
        "The model-supervised tasks are project-profile interpretation, route-topology planning, asset-design planning, sheet-composition planning, and source-backed HLD-to-LLD topology interpretation. Each full-workflow task starts as a candidate and is exported only after task-scoped engineer approval.\n\n" +
        "The model is not the calculator of record. Coordinates, CRS transforms, chainage, cable and drum calculations, splice allocation, optical budgets, BoQ quantities, CAD compilation and engineering QA are deterministic FiberDraft operations, not assistant-generated calculation targets.\n\n" +
        "Source artifacts have explicit roles. Only design inputs, change requests, survey evidence and approved reference standards are allowed into model prompts. Approved LLD/As-Built outputs are retained as target evidence and are excluded from prompt content. Candidate rows are excluded from JSONL exports.\n\n" +
        "The ZIP contains approved train/validation/test JSONL splits, source files, rendered PDF page images, ordered screenshot media, a visual sequence manifest and visual_pairs.jsonl. The local Transformers/PEFT SFT runner accepts text plus image content blocks and loads media paths relative to the extracted ZIP. Little Fig's current chat fine-tuning handoff is text-only; use the local SFT runner for screenshot/PDF multimodal examples.\n"
      );
      const blob = await zip.generateAsync({ type: "blob", compression: "DEFLATE" });
      download(blob, "fibredraft_full_engineering_training_dataset.zip");
      setNotice("Exported full engineering training bundle: task-labelled splits, task coverage manifest, evidence audit, extracted source records and original uploaded source files.");
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
    finally { setBusy(false); }
  };

  const exportSplit = (split: RouteTopologySplit) => {
    if (!prepared) return;
    download(new Blob([fileJsonl(prepared.splits[split])], { type: "application/jsonl;charset=utf-8" }), "fibredraft_" + split + ".jsonl");
  };

  const runEvaluation = async () => {
    if (!prepared || !predictionFile) return;
    setBusy(true); setError(""); setEvaluation(null);
    try {
      const predictions: Array<Record<string, any>> = [];
      for (const [index, line] of (await predictionFile.text()).split(/\r?\n/).entries()) {
        if (!line.trim()) continue;
        let item: any;
        try { item = JSON.parse(line); } catch { throw new Error("Prediction file line " + (index + 1) + " is invalid JSON."); }
        if (!item || typeof item.pair_id !== "string" || !item.prediction || typeof item.prediction !== "object" || Array.isArray(item.prediction)) {
          throw new Error("Each prediction line must contain pair_id and a prediction JSON object.");
        }
        predictions.push(item);
      }
      const routeTopologyTestRows = prepared.splits.test.filter((row) =>
        row.metadata?.task_type === "hld_to_lld" || row.metadata?.task_type === "model_inference_review"
      );
      if (!routeTopologyTestRows.length) {
        throw new Error("The held-out test group has no route-topology examples. Add and approve a route-topology example before using this route-specific evaluator.");
      }
      const result = await evaluateRouteTopologyPredictions(routeTopologyTestRows, predictions);
      setEvaluation(result);
      setNotice("Held-out engineering evaluation completed: " + result.summary.engineering_pass_count + "/" + result.summary.examples + " engineering passes.");
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
    finally { setBusy(false); }
  };
  const exportEvaluation = () => {
    if (!evaluation) return;
    download(new Blob([JSON.stringify(evaluation, null, 2) + "\n"], { type: "application/json;charset=utf-8" }), "fibredraft_engineering_evaluation.json");
  };

  const labelClass = "block text-[11px] font-semibold text-slate-700 mb-1";
  const inputClass = "w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-800";
  const fileInputClass = "block w-full text-xs text-slate-700 file:mr-2 file:rounded file:border-0 file:bg-slate-100 file:px-3 file:py-2";

  return (
    <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-5">
      <div className="space-y-3">
        <div className="rounded-lg border border-blue-200 bg-blue-50/50 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-bold text-slate-900">Current FiberDraft project</div>
              <p className="mt-1 text-[11px] leading-relaxed text-slate-600">This information comes from the project already open in FiberDraft. You do not need to re-enter its routes, sites, nodes or drawing data.</p>
            </div>
            <span className="rounded bg-blue-100 px-2 py-1 text-[10px] font-semibold text-blue-800">Using active project</span>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-4">
            <div><div className="text-[10px] text-slate-500">Project</div><div className="text-xs font-semibold text-slate-900">{activePackage.meta.projectTitle || "Untitled project"}</div></div>
            <div><div className="text-[10px] text-slate-500">Fibre code</div><div className="text-xs font-semibold text-slate-900">{activePackage.meta.fibreCode || "Not set"}</div></div>
            <div><div className="text-[10px] text-slate-500">Design stage</div><div className="text-xs font-semibold text-slate-900">{activePackage.meta.stage}</div></div>
            <div><div className="text-[10px] text-slate-500">Project contents</div><div className="text-xs font-semibold text-slate-900">{activePackage.routes.length} routes · {activePackage.sites.length} sites · {activePackage.nodes.length} nodes</div></div>
          </div>
          <p className="mt-3 border-t border-blue-100 pt-2 text-[11px] text-slate-700">Make sure the source files you add below belong to this exact project. Do not mix documents from different jobs.</p>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <label>
            <span className={labelClass}>Reviewed by</span>
            <input className={inputClass} value={project.reviewer} onChange={(event) => updateProject({ reviewer: event.target.value })} placeholder="Your name or initials" />
            <span className="mt-1 block text-[10px] text-slate-500">Recorded as the person approving these learning examples.</span>
          </label>
          <div className="rounded-md border border-slate-200 bg-white p-3">
            <div className="text-[11px] font-semibold text-slate-800">Dataset group</div>
            <div className="mt-1 text-xs font-semibold text-blue-800">Training (default)</div>
            <p className="mt-1 text-[10px] leading-relaxed text-slate-500">Use this for your first run. Validation and test are for separate projects and can be changed under Advanced options.</p>
          </div>
        </div>

        <details className="rounded-md border border-slate-200 bg-white px-3 py-2">
          <summary className="cursor-pointer text-[11px] font-semibold text-slate-600">Advanced: project identity, dataset split and saved projects</summary>
          <div className="mt-3 space-y-3">
            <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
              <label><span className={labelClass}>Project name</span><input className={inputClass} value={project.project_name} onChange={(event) => updateProject({ project_name: event.target.value })} /></label>
              <label><span className={labelClass}>Stable project ID</span><input className={inputClass} value={project.project_id} disabled={project.approved_examples.length > 0 || project.source_documents.length > 0} onChange={(event) => updateProject({ project_id: safeSlug(event.target.value) })} /></label>
              <label><span className={labelClass}>Dataset group</span><select className={inputClass} value={project.split} disabled={project.approved_examples.length > 0} onChange={(event) => updateProject({ split: event.target.value as RouteTopologySplit })}><option value="train">Training</option><option value="validation">Validation</option><option value="test">Held-out test</option></select></label>
            </div>
            <p className="text-[10px] leading-relaxed text-slate-500">Keep all examples from one real project in one group. For validation or test, use a different project rather than splitting one project across groups.</p>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={startNewProject} className="rounded-md border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700">Start a different project</button>
              <div className="flex min-w-[240px] flex-1 items-center gap-2">
                <select className={inputClass} value={selectedSavedProject} onChange={(event) => { setSelectedSavedProject(event.target.value); void loadSavedProject(event.target.value); }}>
                  <option value="">Open a saved project…</option>
                  {savedProjects.map((saved) => <option key={saved.project_id} value={saved.project_id}>{saved.project_name} · {saved.split}</option>)}
                </select>
                <button type="button" title="Refresh saved projects" onClick={() => void refreshSavedProjects()} className="rounded-md border border-slate-300 p-2"><FolderOpen className="h-4 w-4" /></button>
              </div>
              <span className="inline-flex items-center gap-1 text-[10px] text-slate-500">
                {saveState === "saving" ? <LoaderCircle className="h-3 w-3 animate-spin" /> : saveState === "saved" ? <CheckCircle2 className="h-3 w-3 text-emerald-600" /> : saveState === "error" ? <XCircle className="h-3 w-3 text-red-600" /> : <Save className="h-3 w-3" />}
                {saveState === "saving" ? "Saving" : saveState === "saved" ? "Saved in this browser" : saveState === "error" ? "Save error" : "Browser save"}
              </span>
            </div>
          </div>
        </details>
      </div>

      <div className="border-t border-slate-200 pt-4 space-y-3">
        <div className="rounded-md border border-slate-200 bg-slate-50 p-3 text-[11px] text-slate-700">
          <strong>Artifact-role gate:</strong> {artifactRoleValidation.errors.length ? artifactRoleValidation.errors.join(" ") : "Input and target roles are present. Only design inputs, change requests, survey evidence and approved standards enter model prompts; design outputs remain target/evaluation evidence."}
        </div>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h4 className="text-xs font-bold text-slate-900">1. Add the original project files</h4>
            <p className="mt-1 max-w-3xl text-[11px] leading-relaxed text-slate-500">Upload HLD/design inputs, change requests, survey evidence, operator standards, LLD/As-Built drawings and KMZ/KML route sources. KMZ/KML is the preferred geospatial input: FiberDRAFT reads route geometry, folder hierarchy, sites, manholes, traced roads, landmarks, crossings and ExtendedData directly. Screenshots (PNG/JPG/WEBP) are optional supporting evidence when the geographic source is incomplete or unavailable, not a substitute for route geometry. Finished drawings remain target/evaluation evidence and never enter the same project's model prompt.</p>
          </div>
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-md bg-blue-700 px-3 py-2 text-xs font-semibold text-white">
            <Upload className="h-3.5 w-3.5" /> Choose project files
            <input key={uploadInputKey} type="file" multiple accept=".vsdx,.pdf,.kmz,.kml,.png,.jpg,.jpeg,.webp" className="hidden" disabled={!project.project_id || busy} onChange={(event) => void handleSourceFiles(event.target.files)} />
          </label>
        </div>
        {!project.project_id && <p className="rounded-md border border-amber-200 bg-amber-50 p-3 text-[11px] text-amber-900">A project identity could not be created from the active FiberDraft project. Open a named project or set its project name under Advanced options.</p>}
        {busy && <div className="flex items-center gap-2 text-xs text-blue-700"><LoaderCircle className="h-4 w-4 animate-spin" />Processing source documents or dataset…</div>}
        {project.source_documents.length > 0 && (
          <div className="space-y-2">
            {project.source_documents.map((document) => (
              <div key={document.id} className="rounded-md border border-slate-200 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <FileText className="h-4 w-4 text-blue-700" />
                  <span className="flex-1 text-xs font-semibold text-slate-900">{document.name}</span>
                  <span className="rounded bg-slate-100 px-2 py-1 text-[10px] uppercase text-slate-600">{document.format}</span>
                  <span className="text-[10px] text-slate-500">{(document.size_bytes / 1024 / 1024).toFixed(2)} MB</span>
                  <select aria-label={"Artifact role for " + document.name} className="rounded-md border border-slate-300 bg-white px-2 py-1 text-[10px] text-slate-700" value={getArtifactRole(document)} onChange={(event) => updateProject({ source_documents: project.source_documents.map((item) => item.id === document.id ? { ...item, artifactRole: event.target.value as SourceArtifactRole } : item) })}>
                    {SOURCE_ARTIFACT_ROLES.map((role) => <option key={role} value={role}>{SOURCE_ARTIFACT_ROLE_LABELS[role]}</option>)}
                  </select>
                  <button type="button" onClick={() => setExpandedDocument(expandedDocument === document.id ? null : document.id)} className="rounded border border-slate-300 px-2 py-1 text-[10px]">{expandedDocument === document.id ? "Hide" : "Inspect"}</button>
                  <button type="button" onClick={() => updateProject({ source_documents: removeFileFromProject(project, document.id).source_documents, segments: removeFileFromProject(project, document.id).segments })} className="rounded border border-red-200 p-1 text-red-600" title="Remove source file"><Trash2 className="h-3.5 w-3.5" /></button>
                </div>
                                <div className="mt-2 flex flex-wrap gap-3 text-[10px] text-slate-600">
                  <span>{document.schedules.length} text fragments</span><span>{document.named_site_ids.length} named site IDs</span><span>{document.alignments.length} geographic alignments</span>{document.kmz_inventory && <><span>{document.kmz_inventory.manholes.length} MH/HH assets</span><span>{document.kmz_inventory.roads.length} traced roads</span><span>{document.kmz_inventory.crossings.length} crossings</span></>}
                </div>
                {expandedDocument === document.id && (
                  <div className="mt-3 space-y-2 border-t border-slate-100 pt-3">
                    <div className="text-[10px] font-semibold text-slate-700">Artifact role: {SOURCE_ARTIFACT_ROLE_LABELS[getArtifactRole(document)]}</div>
                    <div className="break-all text-[9px] text-slate-400">Source fingerprint: {document.sha256}</div>
                    {document.visualAssets && document.visualAssets.length > 0 && (
                      <div className="rounded-md border border-slate-200 bg-slate-50 p-2 text-[10px] text-slate-600">
                        <strong>{document.visualAssets.length} visual asset(s)</strong>
                        <span className="ml-2">{document.visualAssets.filter((asset) => asset.kind === "drawing_page_render").length} rendered PDF page(s)</span>
                      </div>
                    )}
                    {document.kmz_inventory && (
                      <div className="rounded-md border border-emerald-200 bg-emerald-50/50 p-3 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <strong className="text-[10px] text-slate-800">Native KMZ geospatial inventory</strong>
                          <span className={document.kmz_inventory.coordinate_system.valid ? "text-[10px] font-semibold text-emerald-700" : "text-[10px] font-semibold text-amber-800"}>
                            {document.kmz_inventory.coordinate_system.valid ? "Coordinate validation passed" : "Coordinate review required"}
                          </span>
                        </div>
                        <div className="grid grid-cols-2 gap-2 md:grid-cols-4 text-[10px] text-slate-700">
                          <div><strong>{document.kmz_inventory.total_length_m.toLocaleString()} m</strong><span className="block text-slate-500">KMZ route length</span></div>
                          <div><strong>{document.kmz_inventory.routes.length}</strong><span className="block text-slate-500">Route geometries</span></div>
                          <div><strong>{document.kmz_inventory.sites.length}</strong><span className="block text-slate-500">Sites</span></div>
                          <div><strong>{document.kmz_inventory.manholes.length}</strong><span className="block text-slate-500">Manholes / handholes</span></div>
                          <div><strong>{document.kmz_inventory.roads.length}</strong><span className="block text-slate-500">Traced roads</span></div>
                          <div><strong>{document.kmz_inventory.landmarks.length}</strong><span className="block text-slate-500">Landmarks</span></div>
                          <div><strong>{document.kmz_inventory.crossings.length}</strong><span className="block text-slate-500">Crossings</span></div>
                          <div><strong>{document.kmz_inventory.disconnected_route_count}</strong><span className="block text-slate-500">Disconnected route parts</span></div>
                          <div><strong>{document.kmz_inventory.duplicate_asset_groups.length}</strong><span className="block text-slate-500">Duplicate labels to review</span></div>
                        </div>
                        <div className="space-y-1 text-[10px]">
                          {document.kmz_inventory.routes.map((route) => (
                            <div key={route.id} className="rounded bg-white px-2 py-1 text-slate-700">
                              <strong>{route.name}</strong> · {route.length_m.toLocaleString()} m · {route.vertex_count} vertices
                              <span className="block text-slate-500">{route.folder_path.join(" / ")} · {route.geometry_source === "synthesized" ? "provisional corridor synthesized from ordered placemarks" : "native KMZ LineString"} · {route.connected_to_previous ? "connected to prior geometry" : "connection needs review"}</span>
                            </div>
                          ))}
                        </div>
                        {document.kmz_inventory.duplicate_asset_groups.length > 0 && (
                          <div className="rounded border border-amber-200 bg-amber-50 p-2 text-[10px] text-amber-900">
                            <strong>Repeated asset labels — review, do not auto-merge</strong>
                            {document.kmz_inventory.duplicate_asset_groups.map((duplicate, index) => (
                              <div key={index} className="mt-1">{duplicate.asset_type.toUpperCase()} · {duplicate.normalized_label} · {duplicate.source_refs.length} records · {duplicate.coordinate_relation} · max separation {duplicate.max_separation_m.toFixed(2)} m</div>
                            ))}
                          </div>
                        )}
                        <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                          <div className="rounded bg-white p-2 text-[10px] text-slate-700">
                            <strong>MH / HH inventory</strong>
                            {document.kmz_inventory.manholes.slice(0, 12).map((asset) => <div key={asset.id}>{asset.name} · {asset.latitude.toFixed(6)}, {asset.longitude.toFixed(6)} · {asset.lifecycle_status}</div>)}
                            {document.kmz_inventory.manholes.length > 12 && <div className="text-slate-500">+{document.kmz_inventory.manholes.length - 12} more</div>}
                          </div>
                          <div className="rounded bg-white p-2 text-[10px] text-slate-700">
                            <strong>Traced roads and crossings</strong>
                            {document.kmz_inventory.roads.slice(0, 8).map((road) => <div key={road.id}>{road.name} · {road.vertex_count} vertices</div>)}
                            {document.kmz_inventory.crossings.slice(0, 8).map((crossing) => <div key={crossing.id}>{crossing.name} · {crossing.method} · {crossing.length_m} m
                              <span className="block text-slate-500">Method: {crossing.method_basis} · Length: {crossing.length_basis} · Sleeve: {crossing.sleeve_basis}</span></div>)}
                          </div>
                        </div>
                        {document.kmz_inventory.parse_diagnostics.slice(0, 8).map((issue, index) => (
                          <div key={index} className={issue.severity === "error" ? "text-[10px] text-red-700" : "text-[10px] text-amber-800"}>
                            {issue.severity.toUpperCase()} · {issue.code}: {issue.message}
                          </div>
                        ))}
                        {document.kmz_inventory.parse_diagnostics.length > 8 && <div className="text-[10px] text-slate-500">Showing first 8 of {document.kmz_inventory.parse_diagnostics.length} parser diagnostics.</div>}
                        <div className="text-[9px] text-slate-500">The original KMZ remains the source of record. Structured features retain their source references, folder paths, coordinates and lifecycle metadata.</div>
                      </div>
                    )}
                    {document.format === "image" && (
                      <div className="rounded-md border border-slate-200 bg-white p-3 space-y-2">
                        <div className="text-[10px] font-semibold text-slate-800">Google Earth / visual sequence metadata</div>
                        <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
                          <label className="text-[10px] text-slate-600">Sequence group
                            <input className="mt-1 w-full rounded border px-2 py-1 text-xs" value={document.visualSequence?.groupId ?? project.project_id + "-google-earth"} onChange={(event) => updateVisualSequence(document.id, { groupId: event.target.value })} />
                          </label>
                          <label className="text-[10px] text-slate-600">Sequence order
                            <input type="number" min={1} className="mt-1 w-full rounded border px-2 py-1 text-xs" value={document.visualSequence?.index ?? project.source_documents.filter((item) => item.format === "image").findIndex((item) => item.id === document.id) + 1} onChange={(event) => updateVisualSequence(document.id, { index: Math.max(1, Number(event.target.value) || 1) })} />
                          </label>
                          <label className="text-[10px] text-slate-600">View type
                            <select className="mt-1 w-full rounded border px-2 py-1 text-xs" value={document.visualSequence?.viewKind ?? "google_earth_overview"} onChange={(event) => updateVisualSequence(document.id, { viewKind: event.target.value as NonNullable<ExtractedSourceDocument["visualSequence"]>["viewKind"] })}>
                              <option value="google_earth_overview">Google Earth overview</option>
                              <option value="google_earth_closeup">Successive close-up</option>
                              <option value="ground_level">Ground-level / street view</option>
                              <option value="other">Other visual evidence</option>
                            </select>
                          </label>
                          <label className="text-[10px] text-slate-600 md:col-span-2">Related approved drawing output
                            <select className="mt-1 w-full rounded border px-2 py-1 text-xs" value={document.visualSequence?.relatedOutputArtifactId ?? ""} onChange={(event) => updateVisualSequence(document.id, { relatedOutputArtifactId: event.target.value || undefined })}>
                              <option value="">Not mapped yet</option>
                              {project.source_documents.filter((item) => getArtifactRole(item) === "design_output").map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                            </select>
                          </label>
                          <label className="text-[10px] text-slate-600">Related drawing page
                            <input type="number" min={1} className="mt-1 w-full rounded border px-2 py-1 text-xs" value={document.visualSequence?.relatedOutputPage ?? ""} onChange={(event) => updateVisualSequence(document.id, { relatedOutputPage: event.target.value.trim() ? Math.max(1, Number(event.target.value) || 1) : undefined })} />
                          </label>
                        </div>
                        <p className="text-[9px] text-slate-500">The screenshot order and drawing-page relationship are stored as evaluation metadata. The approved output page itself is never attached to the model prompt.</p>
                      </div>
                    )}
                    {document.warnings.map((warning, index) => <p key={index} className="text-[10px] text-amber-800">Warning: {warning}</p>)}
                    {document.alignments.map((alignment) => (
                      <div key={alignment.id} className="rounded bg-slate-50 p-2 text-[10px]">
                        <div className="font-semibold text-slate-800">{alignment.name}</div>
                        <div className="text-slate-500">{alignment.source_file} · {alignment.folder_path.join(" / ")} · {alignment.length_m.toLocaleString()} m</div>
                        <div className="mt-1 text-slate-600">Start candidates: {alignment.start_site_candidates.map((item) => item.site_id + " (" + item.distance_m + "m)").join(", ") || "none"} </div>
                        <div className="text-slate-600">End candidates: {alignment.end_site_candidates.map((item) => item.site_id + " (" + item.distance_m + "m)").join(", ") || "none"}</div>
                        {alignment.explicit_endpoint_pair && <div className="mt-1 font-semibold text-emerald-700">Source explicitly records {alignment.explicit_endpoint_pair.a_end_site_id} → {alignment.explicit_endpoint_pair.b_end_site_id}</div>}
                      </div>
                    ))}
                    <div className="max-h-44 overflow-y-auto rounded border border-slate-200 bg-white p-2">
                      {document.schedules.slice(0, 120).map((fragment, index) => (
                        <div key={index} className="border-b border-slate-100 py-1 text-[10px] text-slate-700">
                          <span className="mr-2 text-slate-400">{fragment.page ? "p." + fragment.page : "shape"}{fragment.shape_id ? " #" + fragment.shape_id : ""}</span>{fragment.text}
                        </div>
                      ))}
                      {document.schedules.length > 120 && <div className="pt-2 text-[10px] text-slate-500">Showing first 120 of {document.schedules.length} fragments.</div>}
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
        {sourceWarnings.length > 0 && <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-[10px] text-amber-900">{sourceWarnings.map((warning, index) => <div key={index}>{warning}</div>)}</div>}
        <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
          <div className="rounded-md bg-slate-50 p-3 text-[11px] text-slate-600"><strong>Extracted site identifiers (model inputs only):</strong> {siteIds.length ? siteIds.join(", ") : "None yet."}</div>
          <div className="rounded-md bg-slate-50 p-3 text-[11px] text-slate-600"><strong>Model-input alignments:</strong> {allAlignments.length} named LineStrings from role-approved input files. Output drawings and rendered verification files are excluded.</div>
        </div>
      </div>

      <details className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
        <summary className="cursor-pointer text-xs font-semibold text-slate-700">Advanced: build a route-topology training example manually</summary>
        <div className="mt-3 space-y-4">
      <div className="border-t border-slate-200 pt-4 space-y-3">
        <div>
          <h4 className="text-xs font-bold text-slate-900">2. Review route schedule evidence and define the ordered engineering chain</h4>
          <p className="mt-1 text-[11px] text-slate-500">The app suggests directed pairs only when the source text explicitly contains TO, an arrow, or structured A/B fields. Route name and scheduled length must be checked against the source document.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={addSuggestedSegments} disabled={!project.source_documents.length} className="rounded-md border border-blue-300 px-3 py-2 text-xs font-semibold text-blue-800 disabled:opacity-40">Add explicit TO / arrow pairs</button>
          <button type="button" onClick={addSegment} disabled={!project.project_id} className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 disabled:opacity-40"><Plus className="h-3.5 w-3.5" />Add segment manually</button>
        </div>
        {project.segments.map((segment, index) => {
          const alignment = allAlignments.find((item) => item.id === segment.alignmentId);
          const exact = expectedExactPair(alignment, segment.aEndSiteId, segment.bEndSiteId);
          const scheduleChoice = allScheduleFragments.find((item) => item.id === segment.scheduleRefId);
          const scheduleText = scheduleChoice ? [scheduleChoice.fragment.text, scheduleChoice.fragment.shape_name].filter(Boolean).join(" | ") : "";
          const schedulePairExact = scheduleText ? sourcePairInText(scheduleText, segment.aEndSiteId, segment.bEndSiteId) : false;
          const scheduleSitesPresent = scheduleText && sourceContainsSite(scheduleText, segment.aEndSiteId) && sourceContainsSite(scheduleText, segment.bEndSiteId);
          let lengthQaPreview: Record<string, any> | null = null;
          const scheduledForPreview = Number(segment.scheduledLengthM);
          const toleranceForPreview = project.length_review_tolerance_m.trim()
            ? Number(project.length_review_tolerance_m)
            : undefined;
          if (alignment && Number.isFinite(scheduledForPreview) && scheduledForPreview > 0 &&
              (!project.length_review_tolerance_m.trim() ||
               (Number.isFinite(toleranceForPreview) && Number(toleranceForPreview) >= 0))) {
            try {
              lengthQaPreview = computeScheduledGeographicQa(
                scheduledForPreview,
                alignment.coordinate_parts,
                toleranceForPreview,
              );
            } catch {
              lengthQaPreview = null;
            }
          }
          const candidates = alignment
            ? "Start: " + alignment.start_site_candidates.map((item) => item.site_id + " " + item.distance_m + "m").join(", ") +
              " · End: " + alignment.end_site_candidates.map((item) => item.site_id + " " + item.distance_m + "m").join(", ")
            : "Select an alignment to inspect its nearest named site candidates.";
          return (
            <div key={segment.id} className="rounded-md border border-slate-200 p-3 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-900">Segment {index + 1}</span>
                <button type="button" onClick={() => removeSegment(segment.id)} className="rounded p-1 text-red-600 hover:bg-red-50"><Trash2 className="h-3.5 w-3.5" /></button>
              </div>
              <div className="grid grid-cols-1 gap-2 md:grid-cols-4">
                <label><span className={labelClass}>A-end site ID</span><input className={inputClass} value={segment.aEndSiteId} list="fibredraft-site-ids" onChange={(event) => updateSegment(segment.id, { aEndSiteId: event.target.value.toUpperCase(), alignmentAssociationConfirmed: false, scheduleAssociationConfirmed: false })} placeholder="e.g. T2778" /></label>
                <label><span className={labelClass}>B-end site ID</span><input className={inputClass} value={segment.bEndSiteId} list="fibredraft-site-ids" onChange={(event) => updateSegment(segment.id, { bEndSiteId: event.target.value.toUpperCase(), alignmentAssociationConfirmed: false, scheduleAssociationConfirmed: false })} placeholder="e.g. T2678" /></label>
                <label><span className={labelClass}>Route name (from source row)</span><input className={inputClass} value={segment.routeName} onChange={(event) => updateSegment(segment.id, { routeName: event.target.value })} placeholder="Source schedule route name" /></label>
                <label><span className={labelClass}>Scheduled length (m)</span><input type="number" min="0" step="any" className={inputClass} value={segment.scheduledLengthM} onChange={(event) => updateSegment(segment.id, { scheduledLengthM: event.target.value })} placeholder="Visio schedule length" /></label>
              </div>
              <label className="block"><span className={labelClass}>Exact source schedule row / PDF page</span><select className={inputClass} value={segment.scheduleRefId} onChange={(event) => updateSegment(segment.id, { scheduleRefId: event.target.value, scheduleAssociationConfirmed: false, scheduleReviewNote: "" })}><option value="">Select a source row…</option>{allScheduleFragments.map((item) => <option key={item.id} value={item.id}>{item.fileName} · {item.fragment.page ? "p." + item.fragment.page : "row"} {item.fragment.row_index ?? ""} · {item.fragment.text.slice(0, 110)}</option>)}</select></label>
              {scheduleChoice && <div className="rounded bg-slate-50 p-2 text-[10px] text-slate-700"><div className="font-semibold">{scheduleChoice.fileName} · page {scheduleChoice.fragment.page ?? "?"} · row {scheduleChoice.fragment.row_index ?? "?"}</div><div className="mt-1">{scheduleText}</div><div className="mt-1">Endpoint IDs: {scheduleSitesPresent ? "both present" : "one or both absent"} · Directed A→B pair: {schedulePairExact ? "explicit in row" : "not explicit"}</div></div>}
              {scheduleChoice && !schedulePairExact && scheduleSitesPresent && <div className="rounded border border-amber-200 bg-amber-50 p-2">
                <label className="flex items-start gap-2 text-[11px] text-amber-950"><input type="checkbox" checked={segment.scheduleAssociationConfirmed} onChange={(event) => updateSegment(segment.id, { scheduleAssociationConfirmed: event.target.checked })} /><span><strong>Engineer-confirmed schedule direction.</strong> I reviewed this exact row/page and confirm it describes this A-end → B-end segment, even though the row does not explicitly state TO/arrow direction.</span></label>
                <label className="mt-2 block"><span className="text-[10px] font-semibold text-slate-700">Schedule review note / provenance</span><input className={inputClass + " mt-1"} value={segment.scheduleReviewNote} onChange={(event) => updateSegment(segment.id, { scheduleReviewNote: event.target.value })} placeholder="Explain how the drawing establishes this order." /></label>
              </div>}
              {scheduleChoice && schedulePairExact && <p className="text-[10px] font-semibold text-emerald-700">A-end → B-end direction is explicit in the selected source row.</p>}
              <label className="block"><span className={labelClass}>Named geographic alignment</span><select className={inputClass} value={segment.alignmentId} onChange={(event) => updateSegment(segment.id, { alignmentId: event.target.value, alignmentAssociationConfirmed: false })}><option value="">Select source alignment…</option>{allAlignments.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.source_file}</option>)}</select></label>
              <p className="text-[10px] text-slate-500">{candidates}</p>
              {alignment?.explicit_endpoint_pair && <p className="text-[10px] text-slate-600">KMZ/KML endpoint metadata: {alignment.explicit_endpoint_pair.a_end_site_id} → {alignment.explicit_endpoint_pair.b_end_site_id}</p>}
              {lengthQaPreview && (
                <div className="rounded border border-slate-200 bg-slate-50 p-2 text-[10px]">
                  <div className="font-semibold text-slate-800">Deterministic WGS-84 length QA preview</div>
                  <div className="mt-1 grid grid-cols-2 gap-2 md:grid-cols-4">
                    <span>Scheduled: {Number(lengthQaPreview.scheduled_length_m).toLocaleString()} m</span>
                    <span>Geographic: {Number(lengthQaPreview.geodesic_length_m).toLocaleString()} m</span>
                    <span>Difference: {Number(lengthQaPreview.signed_difference_m).toLocaleString()} m</span>
                    <span>{lengthQaPreview.review_status === "threshold_not_configured" ? "Threshold not configured" : lengthQaPreview.review_required ? "Review required" : "Within tolerance"}</span>
                  </div>
                  <div className="mt-1 text-slate-500">This QA is metadata only. It is not included in the model's assistant target.</div>
                </div>
              )}
              {alignment && !exact && (
                <div className="rounded border border-amber-200 bg-amber-50 p-2">
                  <label className="flex items-start gap-2 text-[11px] text-amber-950">
                    <input type="checkbox" checked={segment.alignmentAssociationConfirmed} onChange={(event) => updateSegment(segment.id, { alignmentAssociationConfirmed: event.target.checked })} />
                    <span><strong>Engineer-confirmed alignment association.</strong> I inspected the source alignment and confirm it represents this A-end/B-end pair. Nearest-site distance alone is not sufficient.</span>
                  </label>
                  <label className="mt-2 block"><span className="text-[10px] font-semibold text-slate-700">Review note / provenance</span><input className={inputClass + " mt-1"} value={segment.reviewNote} onChange={(event) => updateSegment(segment.id, { reviewNote: event.target.value })} placeholder="Describe the drawing/schedule check supporting this association." /></label>
                </div>
              )}
              {exact && <p className="text-[10px] font-semibold text-emerald-700">Endpoint association is explicitly present in the geographic source.</p>}
            </div>
          );
        })}
        <datalist id="fibredraft-site-ids">{siteIds.map((site) => <option key={site} value={site} />)}</datalist>
        <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
          <label><span className={labelClass}>Length review tolerance (m, optional)</span><input type="number" min="0" step="any" className={inputClass} value={project.length_review_tolerance_m} onChange={(event) => updateProject({ length_review_tolerance_m: event.target.value })} placeholder="Leave blank to keep threshold unconfigured" /><span className="mt-1 block text-[10px] text-slate-500">Only use an approved engineering tolerance. No default threshold is assumed.</span></label>
          <div className="rounded-md bg-slate-50 p-3 text-[10px] text-slate-600">The WGS-84 ellipsoidal distance is calculated from the selected geographic LineString. The scheduled value remains separate. A review flag is produced only when you enter an approved tolerance.</div>
        </div>
        <label className="block"><span className={labelClass}>Qualitative engineering observations (optional, one per line)</span><textarea className={inputClass} rows={3} value={project.engineering_observations} onChange={(event) => updateProject({ engineering_observations: event.target.value })} placeholder="Source-order conflict, missing site ID in a drawing revision, alignment version mismatch…" /></label>
      </div>

      <div className="border-t border-slate-200 pt-4 space-y-3">
        <div>
          <h4 className="text-xs font-bold text-slate-900">3. Add manually transcribed evidence when a PDF page is scanned or a drawing label is unreadable</h4>
          <p className="mt-1 text-[11px] text-slate-500">Scanned PDFs are detected as image-only and are not silently OCR'd. You can transcribe the visible row and record its source filename/page. The original PDF remains preserved alongside the transcription.</p>
        </div>
        <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
          <label><span className={labelClass}>Original source filename</span><input className={inputClass} value={manualSource} onChange={(event) => setManualSource(event.target.value)} placeholder="route_schedule.pdf" /></label>
          <label><span className={labelClass}>Page number</span><input type="number" min="1" className={inputClass} value={manualPage} onChange={(event) => setManualPage(event.target.value)} /></label>
          <div className="flex items-end"><button type="button" onClick={addManualEvidence} disabled={!manualText.trim()} className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 disabled:opacity-40">Add transcription</button></div>
        </div>
        <textarea rows={3} className={inputClass} value={manualText} onChange={(event) => setManualText(event.target.value)} placeholder="Transcribe the exact visible schedule row, site pair, road name and scheduled length. Do not infer unreadable values." />
        {project.manual_evidence.map((fragment, index) => <div key={index} className="flex items-start gap-2 rounded bg-slate-50 p-2 text-[10px] text-slate-700"><div className="flex-1"><strong>{fragment.source_file} · page {fragment.page ?? "?"}</strong><div>{fragment.text}</div></div><button type="button" onClick={() => removeManualEvidence(index)} className="text-red-600"><Trash2 className="h-3.5 w-3.5" /></button></div>)}
      </div>

      <div className="border-t border-slate-200 pt-4 space-y-3">
        <div>
          <h4 className="text-xs font-bold text-slate-900">4. Approve this supervised engineering example</h4>
          <p className="mt-1 text-[11px] text-slate-500">The assistant target is assembled from the ordered site chain and reviewed route segments. Approval is blocked if any target site, route direction, route name, scheduled length or alignment provenance is absent from source evidence.</p>
        </div>
        <div className="grid grid-cols-1 gap-2 md:grid-cols-[1fr_220px]">
          <label><span className={labelClass}>Example identifier</span><input className={inputClass} value={project.example_slug} onChange={(event) => updateProject({ example_slug: safeSlug(event.target.value) })} placeholder="full_topology" /></label>
          <div className="flex items-end"><button type="button" onClick={() => void approveExample()} disabled={busy || !project.project_id || !project.source_documents.length} className="w-full rounded-md bg-emerald-700 px-3 py-2 text-xs font-semibold text-white disabled:opacity-40"><ShieldCheck className="mr-1 inline h-3.5 w-3.5" />Approve &amp; add to {project.split}</button></div>
        </div>
        {project.approved_examples.length > 0 && (
          <div className="rounded-md border border-emerald-200 bg-emerald-50 p-3 space-y-2">
            <div className="text-xs font-bold text-emerald-900">{project.approved_examples.length} approved example(s) saved to this project</div>
            {project.approved_examples.map((row) => <div key={row.metadata.pair_id} className="flex items-center gap-2 text-[10px] text-emerald-900"><CheckCircle2 className="h-3.5 w-3.5" /><span className="flex-1 font-mono">{row.metadata.pair_id}</span><span>{row.metadata.approved_by}</span><button type="button" onClick={() => removeApprovedExample(row.metadata.pair_id)} className="text-red-700"><Trash2 className="h-3.5 w-3.5" /></button></div>)}
          </div>
        )}
      </div>

        </div>
      </details>

      <div className="border-t border-slate-200 pt-4 space-y-3">
        <div>
          <h4 className="text-xs font-bold text-slate-900">2. Create learning examples from this project</h4>
          <p className="mt-1 text-[11px] leading-relaxed text-slate-500">FiberDraft automatically turns the active project into examples for design, asset schedules, route geometry, drawing sheets, cable/drum planning, network topology, BoQ and engineering QA. You do not need to build each example yourself.</p>
        </div>
        <div className="rounded-md border border-blue-200 bg-blue-50/50 p-3 space-y-3">
          <p className="text-[11px] leading-relaxed text-slate-700">This uses the open FiberDraft project shown above and creates the learning examples automatically. You do not need to enter each route, asset, BoQ item or drawing sheet again.</p>
          <label className="flex items-start gap-2 border-t border-blue-100 pt-2 text-[11px] text-slate-700">
            <input type="checkbox" checked={confirmActivePackage} onChange={(event) => setConfirmActivePackage(event.target.checked)} />
            <span>I confirm the active package, source files and approved output belong to this same project revision. Each learning task will still require separate review below.</span>
          </label>
          <button type="button" onClick={() => void approveFullEngineeringWorkflow()} disabled={busy || !project.project_id || !project.source_documents.length || !project.reviewer.trim() || !confirmActivePackage} className="inline-flex items-center gap-2 rounded-md bg-blue-700 px-3 py-2 text-xs font-semibold text-white disabled:opacity-40">
            <ShieldCheck className="h-3.5 w-3.5" />Capture this project
          </button>
          <p className="text-[10px] leading-relaxed text-slate-500">Creates examples for the full engineering workflow. It does not train the model.</p>
        </div>
        {fullWorkflowTaskCount > 0 && <p className="text-[11px] font-semibold text-slate-700">{fullWorkflowTaskCount} candidate planning records captured. They are not training-approved until each task is reviewed.</p>}
      </div>

      {candidateTaskRows.length > 0 && (
        <div className="rounded-lg border border-amber-200 bg-amber-50/50 p-4 space-y-3">
          <div>
            <h4 className="text-xs font-bold text-slate-900">Engineer review — candidate planning tasks</h4>
            <p className="mt-1 text-[11px] leading-relaxed text-slate-600">Inspect each task's source-input and approved-output relationship. Approving one task does not approve the others and does not certify a deterministic calculation or final drawing.</p>
          </div>
          {candidateTaskRows.map((row) => {
            const pairId = String(row.metadata.pair_id);
            const promptContent = row.messages.find((message) => message.role === "user")?.content ?? "";
            const targetContent = row.messages.find((message) => message.role === "assistant")?.content ?? "";
            const promptText = typeof promptContent === "string" ? promptContent : JSON.stringify(promptContent, null, 2);
            const targetText = typeof targetContent === "string" ? targetContent : JSON.stringify(targetContent, null, 2);
            const sourceNames = Array.isArray(row.metadata.source_artifact_manifest) ? row.metadata.source_artifact_manifest.map((item: any) => item.filename).join(", ") : "";
            const targetNames = Array.isArray(row.metadata.target_artifact_manifest) ? row.metadata.target_artifact_manifest.map((item: any) => item.filename).join(", ") : "";
            return (
              <div key={pairId} className="rounded-md border border-slate-200 bg-white p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-slate-900">{String(row.metadata.task_type).replaceAll("_", " ")}</div>
                  <span className="rounded bg-amber-100 px-2 py-1 text-[10px] text-amber-900">Candidate</span>
                </div>
                <div className="grid grid-cols-1 gap-2 md:grid-cols-2 text-[10px] text-slate-600">
                  <div><strong>Model inputs:</strong> {sourceNames || "Missing"}</div>
                  <div><strong>Design target:</strong> {targetNames || "Missing"}</div>
                </div>
                <details className="rounded border border-slate-200 px-2 py-1">
                  <summary className="cursor-pointer text-[10px] font-semibold text-slate-600">Inspect task prompt and proposed target</summary>
                  <div className="mt-2 space-y-2">
                    <div><div className="text-[10px] font-semibold text-slate-600">Prompt / source evidence</div><pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all rounded bg-slate-50 p-2 text-[9px]">{promptText}</pre></div>
                    <div><div className="text-[10px] font-semibold text-slate-600">Approved output-derived target</div><pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all rounded bg-slate-50 p-2 text-[9px]">{targetText}</pre></div>
                  </div>
                </details>
                <label className="flex items-start gap-2 text-[10px] leading-relaxed text-slate-700">
                  <input type="checkbox" checked={Boolean(taskReviewChecks[pairId])} onChange={(event) => setTaskReviewChecks((previous) => ({ ...previous, [pairId]: event.target.checked }))} />
                  I compared this task's prompt, target and listed source/output files, confirmed they belong to the same project revision, and approve this specific learning target.
                </label>
                <button type="button" disabled={!taskReviewChecks[pairId] || !project.reviewer.trim()} onClick={() => approveCandidateTask(pairId)} className="rounded-md bg-slate-900 px-3 py-2 text-[10px] font-semibold text-white disabled:opacity-40">Approve this task</button>
              </div>
            );
          })}
        </div>
      )}

      {error && <div className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 p-3 text-xs text-red-800"><XCircle className="h-4 w-4 shrink-0" /><span className="whitespace-pre-wrap">{error}</span></div>}
      {notice && <div className="flex items-start gap-2 rounded-md border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700"><CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" /><span>{notice}</span></div>}

      <div className="border-t border-slate-200 pt-4 space-y-3">
        <div>
          <h4 className="text-xs font-bold text-slate-900">3. Check and export the dataset</h4>
          <p className="mt-1 max-w-3xl text-[11px] leading-relaxed text-slate-500">FiberDraft checks the approved examples from all projects saved in this browser, keeps each project in its assigned group and prepares the files for Little Fig. This does not train a model.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => void prepareAll()} disabled={busy} className="inline-flex items-center gap-2 rounded-md bg-slate-900 px-3 py-2 text-xs font-semibold text-white disabled:opacity-40"><Database className="h-3.5 w-3.5" />Check & prepare dataset</button>
          <details className="basis-full rounded-md border border-slate-200 px-3 py-2">
            <summary className="cursor-pointer text-[11px] font-semibold text-slate-600">Advanced project storage</summary>
            <p className="mt-2 text-[10px] leading-relaxed text-slate-500">This permanently removes the selected project and its source files from this browser's local archive. Export the complete source bundle first if you need to keep a portable copy.</p>
            <button type="button" onClick={async () => { if (!project.project_id) return; await deleteSourceProject(project.project_id); startNewProject(); await refreshSavedProjects(); }} disabled={!project.project_id || busy} className="mt-2 rounded-md border border-red-200 px-3 py-2 text-xs font-semibold text-red-700">Delete this browser-stored project</button>
          </details>
        </div>
        {prepared && (
          <>
            <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
              {(["train","validation","test"] as const).map((split) => <div key={split} className="rounded border border-slate-200 bg-slate-50 p-3"><div className="text-[10px] uppercase text-slate-500">{split}</div><div className="text-xl font-bold font-mono text-slate-900">{prepared.splits[split].length}</div><div className="text-[10px] text-slate-500">{prepared.manifest.project_groups[split].length} projects</div></div>)}
              <div className="rounded border border-slate-200 bg-slate-50 p-3"><div className="text-[10px] uppercase text-slate-500">Source complete</div><div className="text-xl font-bold font-mono text-slate-900">{prepared.manifest.source_evidence_complete_examples}/{prepared.audit.length}</div><div className="text-[10px] text-slate-500">Approved pairs</div></div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => void exportDatasetBundle()} disabled={busy} className="inline-flex items-center gap-2 rounded-md bg-blue-700 px-3 py-2 text-xs font-semibold text-white disabled:opacity-40"><FileArchive className="h-3.5 w-3.5" />Download Little Fig dataset (.zip)</button>
              <details className="basis-full rounded-md border border-slate-200 px-3 py-2">
                <summary className="cursor-pointer text-[11px] font-semibold text-slate-600">Advanced: download an individual split</summary>
                <div className="mt-2 flex flex-wrap gap-2">{(["train","validation","test"] as const).map((split) => <button key={split} type="button" onClick={() => exportSplit(split)} className="inline-flex items-center gap-2 rounded-md border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700"><Download className="h-3.5 w-3.5" />{split}.jsonl</button>)}</div>
              </details>
            </div>
            <p className="rounded-md border border-blue-100 bg-blue-50/50 p-3 text-[11px] leading-relaxed text-slate-700">In Little Fig, extract this ZIP and choose <strong>train.jsonl</strong>. Keep <strong>validation.jsonl</strong> and <strong>test.jsonl</strong> separate; they are for checking the model later. The ZIP also includes the original project files and review records.</p>
            <div className="rounded-md border border-slate-200 bg-white p-3">
              <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Training task coverage in this export</div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {Object.entries(prepared.manifest.task_counts ?? {}).map(([task, counts]) => {
                  const values = counts as { train?: number; validation?: number; test?: number };
                  const total = Number(values.train ?? 0) + Number(values.validation ?? 0) + Number(values.test ?? 0);
                  return total > 0 ? <span key={task} className="rounded bg-slate-100 px-2 py-1 text-[10px] text-slate-700">{task.replaceAll("_", " ")} · {total}</span> : null;
                })}
              </div>
            </div>
            <details className="rounded-md border border-slate-200 px-3 py-2">
              <summary className="cursor-pointer text-[11px] font-semibold text-slate-600">Advanced: view validation audit</summary>
              <div className="mt-2 max-h-48 overflow-y-auto rounded border border-slate-200">
              {prepared.audit.map((item) => <div key={item.pair_id} className="flex items-center gap-2 border-b border-slate-100 px-3 py-2 text-[10px]"><CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" /><span className="flex-1 font-mono">{item.pair_id}</span><span>{item.split}</span><span>{item.complete ? "Source complete" : "Incomplete"}</span></div>)}
              </div>
            </details>
            <details className="rounded-md border border-slate-200 px-3 py-2">
              <summary className="cursor-pointer text-[11px] font-semibold text-slate-600">Advanced: evaluate a trained model</summary>
              <div className="mt-3 space-y-2">
              <h4 className="text-xs font-bold text-slate-900">Held-out engineering evaluation</h4>
              <p className="text-[11px] text-slate-500">After you run the trained model and produce route-topology predictions.jsonl, upload it here for source-backed route checks. This evaluator covers the route-topology task; task-specific evaluation is also recorded in the full engineering workflow dataset. Test projects remain outside the training data.</p>
              <div className="flex flex-wrap items-end gap-2">
                <label className="min-w-[220px] flex-1"><span className={labelClass}>Predictions JSONL</span><input type="file" accept=".jsonl" className={fileInputClass} onChange={(event) => { setPredictionFile(event.target.files?.[0] ?? null); setEvaluation(null); }} /></label>
                <button type="button" onClick={() => void runEvaluation()} disabled={!predictionFile || busy} className="rounded-md bg-slate-900 px-3 py-2 text-xs font-semibold text-white disabled:opacity-40">Evaluate held-out set</button>
              </div>
              {evaluation && <div className="rounded border border-slate-200 p-3 space-y-2">
                <div className="flex items-center justify-between"><div className="text-xs font-bold text-slate-900">{evaluation.summary.engineering_pass_count}/{evaluation.summary.examples} engineering passes</div><button type="button" onClick={exportEvaluation} className="rounded border border-slate-300 px-2 py-1 text-[10px]">Export report</button></div>
                <div className="grid grid-cols-2 gap-2 md:grid-cols-4">{[
                  ["Node order",evaluation.summary.node_order_exact],["Node roles",evaluation.summary.node_role_accuracy],
                  ["Intermediate sites",evaluation.summary.intermediate_sites_exact],["Route endpoints",evaluation.summary.route_endpoint_accuracy],
                  ["Route names",evaluation.summary.route_name_accuracy],["Alignment refs",evaluation.summary.alignment_reference_accuracy],
                  ["Scheduled length",evaluation.summary.scheduled_length_accuracy],["Source evidence",evaluation.summary.source_evidence_complete_rate],
                ].map(([label,value]) => <div key={String(label)} className="rounded bg-slate-50 p-2"><div className="text-[10px] text-slate-500">{label}</div><div className="font-mono text-sm font-bold text-slate-900">{(Number(value)*100).toFixed(1)}%</div></div>)}</div>
              </div>}
              </div>
            </details>
          </>
        )}
      </div>

      <details className="border-t border-slate-200 pt-3">
        <summary className="cursor-pointer text-[10px] font-semibold text-slate-500">Advanced: how source files are stored and read</summary>
        <p className="mt-2 text-[10px] leading-relaxed text-slate-500">Extraction runs in your browser. VSDX parsing extracts page shape text and shape metadata; PDF.js extracts selectable PDF text; KMZ/KML parsing extracts named site placemarks, named route LineStrings, source metadata and nearest-site candidates. Image-only PDF pages are flagged for manual transcription. The app never treats nearest-site proximity or order of appearance as proof of an endpoint relationship. Browser source archives are local to this browser/profile; export the source bundle to preserve and move the raw files and audit evidence.</p>
      </details>
    </section>
  );
};
