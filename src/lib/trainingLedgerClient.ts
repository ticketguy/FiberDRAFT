export type TrainingRevisionKind =
  | 'manual_reference'
  | 'hld_kmz'
  | 'deterministic_baseline'
  | 'gemini_edit'
  | 'human_edit'
  | 'qa_corrected'
  | 'qa_audit'
  | 'model_inference'
  | 'fibredraft_output';

export interface TrainingRootReference {
  rootReferenceId: string;
  projectId: string;
  sourceFileName: string;
  sourceFileUri: string;
  sha256: string;
  sizeBytes: number;
  contentType: string;
  locked: true;
  createdAt: string;
}

export interface TrainingRevisionInput {
  revisionId: string;
  parentRevisionId?: string | null;
  rootReferenceId?: string | null;
  revisionKind: TrainingRevisionKind;
  instruction?: string;
  modelContext?: {
    provider?: string;
    modelId?: string;
    generationId?: string;
  };
  supervisedOutput?: unknown;
  engineeringPackage: unknown;
  createdAt?: string;
}

export interface TrainingRevisionRecord extends TrainingRevisionInput {
  projectId: string;
  objectUri: string;
  sha256: string;
}

export interface TrainingApprovalRecord {
  eventId: string;
  projectId: string;
  revisionId: string;
  status: 'approved' | 'rejected';
  approvedBy: string;
  createdAt: string;
  qaSummary?: string;
  pairCreated?: boolean;
  pairObjectUri?: string;
  pairReason?: string;
}

export interface TrainingCloudStatus {
  configured: boolean;
  bucket?: string;
  region?: string;
  writeEnabled: boolean;
  message?: string;
}

async function readJson<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message =
      body && typeof body.error === 'string' ? body.error : `Training API failed (${response.status}).`;
    throw new Error(message);
  }
  return body as T;
}

function authHeaders(token: string, contentType?: string): Record<string, string> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token.trim()}`,
  };
  if (contentType) headers['Content-Type'] = contentType;
  return headers;
}

export async function getTrainingCloudStatus(): Promise<TrainingCloudStatus> {
  const response = await fetch('/api/training/status');
  return readJson<TrainingCloudStatus>(response);
}

export async function registerManualReference(
  projectId: string,
  file: File,
  token: string
): Promise<TrainingRootReference> {
  if (!token.trim()) throw new Error('Enter the training write token configured on the FiberDraft server.');
  const headers = authHeaders(token);
  headers['Content-Type'] = 'application/octet-stream';
  headers['X-FiberDraft-Filename'] = encodeURIComponent(file.name);
  headers['X-FiberDraft-Content-Type'] = file.type || 'application/octet-stream';

  const response = await fetch(
    `/api/training/projects/${encodeURIComponent(projectId)}/reference`,
    { method: 'POST', headers, body: file }
  );
  return readJson<TrainingRootReference>(response);
}

export async function saveTrainingRevision(
  projectId: string,
  revision: TrainingRevisionInput,
  token: string
): Promise<TrainingRevisionRecord> {
  if (!token.trim()) throw new Error('Training write token is not configured in this session.');
  const response = await fetch(
    `/api/training/projects/${encodeURIComponent(projectId)}/revisions`,
    {
      method: 'POST',
      headers: authHeaders(token, 'application/json'),
      body: JSON.stringify(revision),
    }
  );
  return readJson<TrainingRevisionRecord>(response);
}

export async function listTrainingRevisions(
  projectId: string,
  token: string
): Promise<{ revisions: TrainingRevisionRecord[]; approvals: TrainingApprovalRecord[] }> {
  const response = await fetch(
    `/api/training/projects/${encodeURIComponent(projectId)}/revisions`,
    { headers: { Authorization: `Bearer ${token.trim()}` } }
  );
  return readJson<{ revisions: TrainingRevisionRecord[]; approvals: TrainingApprovalRecord[] }>(response);
}

export async function submitTrainingApproval(
  projectId: string,
  revisionId: string,
  approvedBy: string,
  status: 'approved' | 'rejected',
  token: string,
  qaSummary?: string
): Promise<TrainingApprovalRecord> {
  const response = await fetch(
    `/api/training/projects/${encodeURIComponent(projectId)}/approvals`,
    {
      method: 'POST',
      headers: authHeaders(token, 'application/json'),
      body: JSON.stringify({ revisionId, approvedBy, status, qaSummary }),
    }
  );
  return readJson<TrainingApprovalRecord>(response);
}

export async function downloadApprovedTrainingPairs(token: string): Promise<void> {
  const response = await fetch('/api/training/dataset.jsonl', {
    headers: { Authorization: `Bearer ${token.trim()}` },
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(
      body && typeof body.error === 'string' ? body.error : `Dataset export failed (${response.status}).`
    );
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'fibredraft-approved-training-pairs.jsonl';
  anchor.click();
  URL.revokeObjectURL(url);
}
