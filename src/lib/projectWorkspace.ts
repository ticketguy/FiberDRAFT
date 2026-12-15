import { DesignStage, EngineeringPackage, SavedProjectRecord } from '../types/engineering';

const WORKSPACE_STORAGE_KEY = 'fibredraft_project_workspace_v1';
const OPEN_TABS_STORAGE_KEY = 'fibredraft_open_project_tabs_v1';

export interface OpenProjectTab {
  tabId: string;
  pkg: EngineeringPackage;
  activeSheetNumber: number;
  isDirty?: boolean;
  sourceFileName?: string;
}

export interface BlankProjectOptions {
  projectTitle?: string;
  clientName?: string;
  contractorName?: string;
  region?: string;
  fibreCode?: string;
  stage?: DesignStage;
  cableSpec?: string;
}

export function createBlankEngineeringPackage(opts: BlankProjectOptions = {}): EngineeringPackage {
  const now = new Date();
  const id = `proj-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const title = opts.projectTitle?.trim() || 'Untitled Fiber Project';
  const client = opts.clientName?.trim() || 'Client';
  const contractor = opts.contractorName?.trim() || 'OSP Engineering';
  const region = opts.region?.trim() || 'Project Corridor';
  const fibreCode =
    opts.fibreCode?.trim() ||
    `FIBRE-${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const dateLabel = now
    .toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
    .toUpperCase();

  return {
    id,
    revisionLabel: 'Rev 1',
    updatedAt: now.toISOString(),
    aiSummary: 'Blank OSP engineering workspace ready for KMZ/KML import or manual route setup.',
    meta: {
      projectTitle: title,
      stage: opts.stage || 'LLD',
      region,
      fibreCode,
      clientName: client,
      partnerName: contractor,
      contractorName: contractor,
      drawnBy: (contractor.split(/\s+/)[0] || 'ENG').toUpperCase().slice(0, 10),
      checkedBy: '',
      approvedByClient: '',
      approvedByPartner: '',
      dateLabel,
      cableSpec: opts.cableSpec?.trim() || '',
      hdpeSpec: '',
      trenchDepthMm: 0,
      trenchWidthMm: 0,
      titleBlockStyle: 'CUSTOM',
      draftingStyle: 'VECTOR_URBAN',
      nodePrefix: 'HH',
      distributionStyle: 'INLINE',
    },
    sites: [],
    routes: [],
    nodes: [],
    crossings: [],
    landmarks: [],
    polyline: [],
    routeGeometries: [],
    tracedRoads: [],
    qaIssues: [],
    sceneEdits: {},
    globeNotes: [],
  };
}

export function clearPackageKmzData(pkg: EngineeringPackage): EngineeringPackage {
  return {
    ...pkg,
    updatedAt: new Date().toISOString(),
    kmzOriginalLengthMeters: undefined,
    polyline: [],
    routeGeometries: [],
    tracedRoads: [],
    sites: [],
    routes: [],
    nodes: [],
    crossings: [],
    landmarks: [],
    sceneEdits: {},
    qaIssues: [],
    parseDiagnostics: [],
    aiSummary: 'Cleared KMZ route geometry. Import a new KMZ/KML file or add routes manually.',
  };
}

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

export function parseProjectArchiveJson(raw: string): EngineeringPackage {
  const parsed = JSON.parse(raw);
  const candidate = parsed?.pkg ?? parsed;
  if (
    !candidate ||
    typeof candidate !== 'object' ||
    !candidate.meta ||
    !Array.isArray(candidate.nodes) ||
    !Array.isArray(candidate.routes)
  ) {
    throw new Error('File is not a valid FibreDraft project archive (.json).');
  }
  return {
    ...candidate,
    id: candidate.id || `proj-import-${Date.now()}`,
    updatedAt: new Date().toISOString(),
  } as EngineeringPackage;
}

export function loadOpenProjectTabs(): {
  tabs: OpenProjectTab[];
  activeTabId: string | null;
} | null {
  try {
    const raw = localStorage.getItem(OPEN_TABS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.tabs)) return null;
    const validTabs = parsed.tabs.filter(
      (t: unknown): t is OpenProjectTab =>
        Boolean(
          t &&
            typeof t === 'object' &&
            typeof (t as OpenProjectTab).tabId === 'string' &&
            (t as OpenProjectTab).pkg?.meta
        )
    );
    return {
      tabs: validTabs,
      activeTabId: typeof parsed.activeTabId === 'string' ? parsed.activeTabId : null,
    };
  } catch {
    return null;
  }
}

export function saveOpenProjectTabs(
  tabs: OpenProjectTab[],
  activeTabId: string | null
): void {
  try {
    localStorage.setItem(
      OPEN_TABS_STORAGE_KEY,
      JSON.stringify({ tabs, activeTabId })
    );
  } catch {
    // Ignore localStorage quota overflow gracefully
  }
}
