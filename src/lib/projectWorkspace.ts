import { EngineeringPackage, SavedProjectRecord } from '../types/engineering';

const WORKSPACE_STORAGE_KEY = 'fibredraft_project_workspace_v1';

export function listSavedProjects(): SavedProjectRecord[] {
  try {
    const raw = localStorage.getItem(WORKSPACE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is SavedProjectRecord => Boolean(item && item.id && item.pkg?.meta))
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  } catch {
    return [];
  }
}

function persistWorkspace(records: SavedProjectRecord[]): void {
  try {
    localStorage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(records));
  } catch {
    // Ignore localStorage quota overflow gracefully
  }
}

export function saveProjectSnapshot(
  pkg: EngineeringPackage,
  revisionLabel?: string
): SavedProjectRecord[] {
  const existing = listSavedProjects();
  const routeMeters =
    pkg.kmzOriginalLengthMeters ??
    pkg.routes.reduce((sum, r) => sum + (r.lengthMeters || 0), 0);

  const cleanRev = revisionLabel?.trim() || pkg.revisionLabel || 'Rev 1';
  const snapshotPkg: EngineeringPackage = JSON.parse(
    JSON.stringify({
      ...pkg,
      revisionLabel: cleanRev,
      updatedAt: new Date().toISOString(),
    })
  );

  const record: SavedProjectRecord = {
    id: snapshotPkg.id,
    projectTitle: snapshotPkg.meta.projectTitle || 'Untitled Fiber Project',
    clientName: snapshotPkg.meta.clientName || 'Custom Client',
    region: snapshotPkg.meta.region || 'Unassigned Region',
    stage: snapshotPkg.meta.stage,
    revisionLabel: cleanRev,
    nodeCount: snapshotPkg.nodes.length,
    routeMeters: Math.round(routeMeters),
    updatedAt: snapshotPkg.updatedAt,
    pkg: snapshotPkg,
  };

  const next = [record, ...existing.filter((item) => item.id !== record.id)];
  persistWorkspace(next);
  return next;
}

/**
 * Permanently removes a finished project from the local workspace ("if I'm done with it, it is gone").
 */
export function deleteSavedProject(projectId: string): SavedProjectRecord[] {
  const next = listSavedProjects().filter((item) => item.id !== projectId);
  persistWorkspace(next);
  return next;
}

export function exportProjectArchiveJson(pkg: EngineeringPackage): string {
  return JSON.stringify(
    {
      schema: 'fibredraft-project-v2',
      exportedAt: new Date().toISOString(),
      pkg,
    },
    null,
    2
  );
}
