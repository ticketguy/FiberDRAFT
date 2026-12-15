import {
  DesignStage,
  EngineeringPackage,
  ParsedKmzData,
} from '../types/engineering';
import { buildSheetIndex } from './kmzParser';
import {
  clearAllReferenceBlobs,
  deleteImmutableReferenceBlob,
} from './referenceBlobStore';

const CUSTOM_REFS_KEY = 'fibredraft_custom_references_v2';
const PURGE_FLAG_KEY = 'fibredraft_refs_purged_v2';
const LEGACY_KEYS_TO_PURGE = [
  'fibredraft_custom_references_v1',
  'fibredraft_hidden_builtin_refs_v1',
  'fibredraft_builtin_ref_kmz_v1',
];

/**
 * Built-in references have been cleared so the user can upload fresh,
 * uncorrupted read-only reference designs and paired KMZs.
 */
export const PERMANENT_BUILTIN_REF_IDS = new Set<string>();

export interface ManagedReferenceRecord {
  id: string;
  name: string;
  fibreCode: string;
  region: string;
  stage: DesignStage;
  sheetCount: number;
  totalRouteMeters: number;
  nodeCount: number;
  isPermanent: boolean;
  isBuiltIn: boolean;
  /** Uploaded references are strictly immutable and read-only — never mutated when used in new designs. */
  immutable?: boolean;
  kmzFileName?: string;
  kmzData?: ParsedKmzData;
  designFileName?: string;
  designAssetUrl?: string;
  /** Pointer to the exact unmodified uploaded file bytes in IndexedDB (referenceBlobStore). */
  designBlobId?: string;
  designMimeType?: string;
  designSha256?: string;
  notes?: string;
  pkg: EngineeringPackage;
  createdAt: string;
}

function runLegacyReferencePurgeOnce(): void {
  try {
    if (localStorage.getItem(PURGE_FLAG_KEY) === '1') return;
    for (const key of LEGACY_KEYS_TO_PURGE) {
      localStorage.removeItem(key);
    }
    localStorage.setItem(PURGE_FLAG_KEY, '1');
    void clearAllReferenceBlobs();
  } catch {
    // Ignore storage access errors in restricted/non-browser environments
  }
}

function readCustomReferences(): ManagedReferenceRecord[] {
  runLegacyReferencePurgeOnce();
  try {
    const raw = localStorage.getItem(CUSTOM_REFS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is ManagedReferenceRecord =>
        Boolean(item && typeof item.id === 'string' && item.pkg?.meta)
    );
  } catch {
    return [];
  }
}

function writeCustomReferences(records: ManagedReferenceRecord[]): void {
  try {
    localStorage.setItem(CUSTOM_REFS_KEY, JSON.stringify(records));
  } catch {
    // Fallback: strip large data-URL drawing previews if localStorage quota is tight,
    // while keeping the full EngineeringPackage + parsed KMZ intact.
    try {
      const compact = records.map((rec) =>
        rec.designAssetUrl?.startsWith('data:')
          ? { ...rec, designAssetUrl: undefined }
          : rec
      );
      localStorage.setItem(CUSTOM_REFS_KEY, JSON.stringify(compact));
    } catch {
      // Ignore secondary quota error gracefully
    }
  }
}

export function loadManagedReferences(): ManagedReferenceRecord[] {
  return readCustomReferences();
}

export function getHiddenBuiltInReferenceCount(): number {
  return 0;
}

export interface NewReferenceInput {
  name: string;
  region?: string;
  fibreCode?: string;
  stage?: DesignStage;
  notes?: string;
  isPermanent?: boolean;
  pkg: EngineeringPackage;
  kmzData?: ParsedKmzData;
  kmzFileName?: string;
  designFileName?: string;
  designAssetUrl?: string;
  designBlobId?: string;
  designMimeType?: string;
  designSha256?: string;
}

export function addCustomReference(input: NewReferenceInput): ManagedReferenceRecord[] {
  // Deep-clone the uploaded/selected EngineeringPackage WITHOUT mutating ANY of its fields.
  // Display catalog labels live on the outer ManagedReferenceRecord only, so the uploaded
  // reference design itself stays 100% identical to what the engineer uploaded.
  const untouchedPkg: EngineeringPackage = JSON.parse(JSON.stringify(input.pkg));
  const id = `custom-ref-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const totalRouteMeters =
    untouchedPkg.kmzOriginalLengthMeters ??
    untouchedPkg.routes.reduce((sum, r) => sum + (r.lengthMeters || 0), 0);

  const record: ManagedReferenceRecord = {
    id,
    name: input.name.trim() || untouchedPkg.meta.projectTitle || 'Custom Reference Design',
    fibreCode: input.fibreCode?.trim() || untouchedPkg.meta.fibreCode || 'REF-ROUTE',
    region: input.region?.trim() || untouchedPkg.meta.region || 'Reference Corridor',
    stage: input.stage || untouchedPkg.meta.stage || 'AS-BUILT',
    sheetCount: buildSheetIndex(untouchedPkg).length,
    totalRouteMeters: Math.round(totalRouteMeters),
    nodeCount: untouchedPkg.nodes.length,
    isPermanent: Boolean(input.isPermanent),
    isBuiltIn: false,
    immutable: true,
    kmzFileName: input.kmzFileName || input.kmzData?.fileName,
    kmzData: input.kmzData ? JSON.parse(JSON.stringify(input.kmzData)) : undefined,
    designFileName: input.designFileName || untouchedPkg.sourceFileName,
    designAssetUrl: input.designAssetUrl,
    designBlobId: input.designBlobId,
    designMimeType: input.designMimeType,
    designSha256: input.designSha256,
    notes: input.notes?.trim() || undefined,
    pkg: untouchedPkg,
    createdAt: new Date().toISOString(),
  };

  const existing = readCustomReferences();
  writeCustomReferences([record, ...existing]);
  return loadManagedReferences();
}

export function removeManagedReference(id: string): {
  records: ManagedReferenceRecord[];
  removedName?: string;
  removedKmzFileName?: string;
} {
  const custom = readCustomReferences();
  const target = custom.find((r) => r.id === id);
  if (!target || target.isPermanent) {
    return { records: loadManagedReferences() };
  }

  if (target.designBlobId) {
    void deleteImmutableReferenceBlob(target.designBlobId);
  }
  writeCustomReferences(custom.filter((r) => r.id !== id));
  return {
    records: loadManagedReferences(),
    removedName: target.name,
    removedKmzFileName: target.kmzFileName,
  };
}

export function clearAllManagedReferences(): {
  records: ManagedReferenceRecord[];
  removedCount: number;
  removedKmzFileNames: string[];
} {
  const existing = readCustomReferences();
  const removedKmzFileNames = existing
    .map((r) => r.kmzFileName)
    .filter((name): name is string => Boolean(name));

  writeCustomReferences([]);
  void clearAllReferenceBlobs();

  return {
    records: [],
    removedCount: existing.length,
    removedKmzFileNames,
  };
}

export function toggleCustomReferencePermanent(id: string): ManagedReferenceRecord[] {
  const custom = readCustomReferences();
  const updated = custom.map((rec) =>
    rec.id === id ? { ...rec, isPermanent: !rec.isPermanent } : rec
  );
  writeCustomReferences(updated);
  return loadManagedReferences();
}

export function restoreHiddenBuiltInReferences(): ManagedReferenceRecord[] {
  return loadManagedReferences();
}

export function attachKmzToReference(
  id: string,
  kmz: ParsedKmzData
): ManagedReferenceRecord[] {
  const custom = readCustomReferences();
  const updated = custom.map((rec) =>
    rec.id === id
      ? { ...rec, kmzFileName: kmz.fileName, kmzData: kmz }
      : rec
  );
  writeCustomReferences(updated);
  return loadManagedReferences();
}

export function removeKmzFromReference(id: string): {
  records: ManagedReferenceRecord[];
  removedKmzFileName?: string;
} {
  const custom = readCustomReferences();
  let removedKmzFileName: string | undefined;
  const updated = custom.map((rec) => {
    if (rec.id !== id) return rec;
    removedKmzFileName = rec.kmzFileName;
    return { ...rec, kmzFileName: undefined, kmzData: undefined };
  });
  writeCustomReferences(updated);
  return { records: loadManagedReferences(), removedKmzFileName };
}
