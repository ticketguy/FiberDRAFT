import type { ExtractedSourceDocument, ScheduleFragment, SourceArtifactRole, SourceFormat, SourceVisualAsset } from "./routeSourceIngestion";
import type { EngineeringPackage } from "../types/engineering";
import type { RouteTopologyRow, RouteTopologySplit } from "./routeTopologyPipeline";

export interface RouteSegmentDraft {
  id: string;
  aEndSiteId: string;
  bEndSiteId: string;
  routeName: string;
  scheduledLengthM: string;
  alignmentId: string;
  alignmentAssociationConfirmed: boolean;
  scheduleRefId: string;
  scheduleAssociationConfirmed: boolean;
  scheduleReviewNote: string;
  reviewNote: string;
}
export interface StoredSourceProject {
  project_id: string;
  project_name: string;
  split: RouteTopologySplit;
  reviewer: string;
  example_slug: string;
  engineering_observations: string;
  length_review_tolerance_m: string;
  manual_evidence: ScheduleFragment[];
  source_documents: Array<Omit<ExtractedSourceDocument, "original_file" | "visualAssets"> & {
    visualAssets?: Array<Omit<SourceVisualAsset, "blob">>;
  }>;
  segments: RouteSegmentDraft[];
  approved_examples: RouteTopologyRow[];
  created_at: string;
  updated_at: string;
}
interface StoredSourceBlob {
  id: string;
  project_id: string;
  name: string;
  type: string;
  blob: Blob;
}
export interface SourceArtifactRegistryEntry {
  id: string;
  name: string;
  format: SourceFormat;
  size_bytes: number;
  sha256: string;
  artifactRole?: SourceArtifactRole;
}

export function sourceProjectIdForPackage(pkg: EngineeringPackage): string {
  const name = pkg.meta.projectTitle?.trim() || pkg.meta.fibreCode?.trim() || "FiberDraft engineering project";
  return [pkg.meta.fibreCode, name].filter(Boolean).join("_").toLowerCase()
    .replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 90) || "fibredraft_engineering_project";
}

export async function listSourceArtifactsForPackage(pkg: EngineeringPackage): Promise<SourceArtifactRegistryEntry[]> {
  const project = await getSourceProject(sourceProjectIdForPackage(pkg));
  const evidenceRoles = new Set<SourceArtifactRole>([
    "design_input",
    "change_request",
    "survey_evidence",
    "reference_standard",
  ]);
  return (project?.source_documents ?? [])
    .filter((document) => document.artifactRole && evidenceRoles.has(document.artifactRole))
    .map((document) => ({
      id: document.id,
      name: document.name,
      format: document.format,
      size_bytes: document.size_bytes,
      sha256: document.sha256,
      artifactRole: document.artifactRole,
    }));
}

const DB_NAME = "fibredraft-source-ingestion";
const DB_VERSION = 1;
let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("projects")) db.createObjectStore("projects", { keyPath: "project_id" });
      if (!db.objectStoreNames.contains("sources")) {
        const sources = db.createObjectStore("sources", { keyPath: "id" });
        sources.createIndex("project_id", "project_id", { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Unable to open FiberDraft IndexedDB."));
  });
  return dbPromise;
}
function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB request failed."));
  });
}
function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("IndexedDB transaction failed."));
    transaction.onabort = () => reject(transaction.error ?? new Error("IndexedDB transaction aborted."));
  });
}

export async function listSourceProjects(): Promise<StoredSourceProject[]> {
  const db = await openDb();
  const tx = db.transaction("projects", "readonly");
  const rows = await requestResult(tx.objectStore("projects").getAll()) as StoredSourceProject[];
  await transactionDone(tx);
  return rows.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
}
export async function getSourceProject(projectId: string): Promise<StoredSourceProject | null> {
  const db = await openDb();
  const tx = db.transaction("projects", "readonly");
  const row = await requestResult(tx.objectStore("projects").get(projectId)) as StoredSourceProject | undefined;
  await transactionDone(tx);
  return row ?? null;
}
export async function getProjectSourceFiles(projectId: string): Promise<Map<string, File>> {
  const db = await openDb();
  const tx = db.transaction("sources", "readonly");
  const rows = await requestResult(tx.objectStore("sources").index("project_id").getAll(projectId)) as StoredSourceBlob[];
  await transactionDone(tx);
  return new Map(rows.map((row) => [row.id, new File([row.blob], row.name, { type: row.type })]));
}
export async function saveSourceProject(
  project: StoredSourceProject,
  documents: ExtractedSourceDocument[],
): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(["projects", "sources"], "readwrite");
  tx.objectStore("projects").put(project);
  const sourceStore = tx.objectStore("sources");
  const keep = new Set(documents.flatMap((item) => [item.id, ...(item.visualAssets ?? []).map((asset) => asset.id)]));
  const existing = await requestResult(sourceStore.index("project_id").getAll(project.project_id)) as StoredSourceBlob[];
  for (const item of existing) if (!keep.has(item.id)) sourceStore.delete(item.id);
  for (const document of documents) {
    sourceStore.put({
      id: document.id,
      project_id: project.project_id,
      name: document.name,
      type: document.original_file.type || "application/octet-stream",
      blob: document.original_file,
    } satisfies StoredSourceBlob);
    for (const asset of document.visualAssets ?? []) {
      sourceStore.put({
        id: asset.id,
        project_id: project.project_id,
        name: asset.name,
        type: asset.mediaType,
        blob: asset.blob,
      } satisfies StoredSourceBlob);
    }
  }
  await transactionDone(tx);
}
export async function deleteSourceProject(projectId: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(["projects", "sources"], "readwrite");
  tx.objectStore("projects").delete(projectId);
  const sourceStore = tx.objectStore("sources");
  const existing = await requestResult(sourceStore.index("project_id").getAll(projectId)) as StoredSourceBlob[];
  for (const item of existing) sourceStore.delete(item.id);
  await transactionDone(tx);
}
