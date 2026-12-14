import type {
  ExtractedSourceDocument,
  SourceArtifactRole,
} from "./routeSourceIngestion";

export type { SourceArtifactRole };

export const SOURCE_ARTIFACT_ROLES = [
  "unassigned",
  "design_input",
  "change_request",
  "survey_evidence",
  "reference_standard",
  "style_reference",
  "design_output",
  "rendered_verification",
  "superseded_output",
] as const satisfies readonly SourceArtifactRole[];

export const SOURCE_ARTIFACT_ROLE_LABELS: Record<SourceArtifactRole, string> = {
  unassigned: "Unassigned — review required",
  design_input: "Design input / HLD",
  change_request: "Change request",
  survey_evidence: "Survey / field evidence",
  reference_standard: "Operator / engineering standard",
  style_reference: "External style reference",
  design_output: "Approved LLD / As-Built output",
  rendered_verification: "Rendered verification only",
  superseded_output: "Superseded drawing revision",
};

type ArtifactRoleCarrier = {
  artifactRole?: SourceArtifactRole;
};

type ArtifactManifestDocument = Pick<
  ExtractedSourceDocument,
  "id" | "name" | "format" | "sha256" | "size_bytes"
> & ArtifactRoleCarrier;

const MODEL_INPUT_ROLES = new Set<SourceArtifactRole>([
  "design_input",
  "change_request",
  "survey_evidence",
  "reference_standard",
]);
const DESIGN_EVIDENCE_ROLES = new Set<SourceArtifactRole>([
  "design_input",
  "change_request",
  "survey_evidence",
]);

export function getArtifactRole(document: ArtifactRoleCarrier): SourceArtifactRole {
  return document.artifactRole ?? "unassigned";
}

/**
 * Only material explicitly classified as a design input, change request,
 * survey record, or engineering standard may be placed in a normal
 * HLD-to-LLD model prompt. Unknown legacy files fail closed.
 *
 * Style references are intentionally excluded here: they need a separate,
 * externally-scoped reference attachment flow to prevent same-project target
 * leakage.
 */
export function getModelInputDocuments<T extends ArtifactRoleCarrier>(documents: T[]): T[] {
  return documents.filter((document) => MODEL_INPUT_ROLES.has(getArtifactRole(document)));
}

export function getDesignTargetDocuments<T extends ArtifactRoleCarrier>(documents: T[]): T[] {
  return documents.filter((document) => getArtifactRole(document) === "design_output");
}

export function validateFullWorkflowArtifactRoles<T extends ArtifactManifestDocument>(
  documents: T[],
): { modelInputs: T[]; designTargets: T[]; errors: string[] } {
  const modelInputs = getModelInputDocuments(documents);
  const designTargets = getDesignTargetDocuments(documents);
  const errors: string[] = [];

  if (!documents.length) errors.push("Upload the original project artifacts first.");
  const unassigned = documents.filter((document) => getArtifactRole(document) === "unassigned");
  if (unassigned.length) {
    errors.push(
      "Assign an explicit artifact role to every uploaded file before capture: " +
      unassigned.map((document) => document.name).join(", "),
    );
  }
  if (!modelInputs.some((document) => DESIGN_EVIDENCE_ROLES.has(getArtifactRole(document)))) {
    errors.push("At least one HLD/design-input, change-request, or survey-evidence artifact is required.");
  }
  if (!designTargets.length) {
    errors.push("At least one approved LLD/As-Built drawing must be labelled as a design output.");
  }
  const missingHashes = documents.filter((document) => !document.sha256 || document.size_bytes <= 0);
  if (missingHashes.length) {
    errors.push(
      "Every artifact must have a source fingerprint and non-empty original file: " +
      missingHashes.map((document) => document.name).join(", "),
    );
  }
  return { modelInputs, designTargets, errors };
}

export function buildArtifactEvidenceManifest<T extends ArtifactManifestDocument>(documents: T[]) {
  return documents.map((document) => ({
    artifact_id: document.id,
    filename: document.name,
    format: document.format,
    role: getArtifactRole(document),
    sha256: document.sha256,
    size_bytes: document.size_bytes,
    permitted_as_model_input: MODEL_INPUT_ROLES.has(getArtifactRole(document)),
    permitted_as_design_target: getArtifactRole(document) === "design_output",
  }));
}
