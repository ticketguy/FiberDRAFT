/**
 * Immutable IndexedDB blob vault for uploaded reference design files.
 * Stores the exact untouched original uploaded bytes (PDF, HTML, JSON, SVG, PNG, JPG, etc.)
 * with no size truncation and zero in-place modification.
 */

const DB_NAME = 'fibredraft_reference_blobs_v1';
const STORE_NAME = 'blobs';
const DB_VERSION = 1;

export interface StoredReferenceBlob {
  blobId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  sha256?: string;
  blob: Blob;
  storedAt: string;
}

function openBlobDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this environment.'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'blobId' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Unable to open reference blob store.'));
  });
}

export async function computeBlobSha256(blob: Blob): Promise<string | undefined> {
  try {
    if (typeof crypto === 'undefined' || !crypto.subtle) return undefined;
    const buffer = await blob.arrayBuffer();
    const digest = await crypto.subtle.digest('SHA-256', buffer);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  } catch {
    return undefined;
  }
}

export async function saveImmutableReferenceBlob(
  blobId: string,
  file: File
): Promise<{ sha256?: string; sizeBytes: number; mimeType: string }> {
  const mimeType = file.type || inferMimeFromName(file.name);
  const sha256 = await computeBlobSha256(file);
  // Clone bytes into an immutable Blob so no external reference can mutate it
  const buffer = await file.arrayBuffer();
  const immutableBlob = new Blob([buffer], { type: mimeType });

  try {
    const db = await openBlobDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const record: StoredReferenceBlob = {
        blobId,
        fileName: file.name,
        mimeType,
        sizeBytes: immutableBlob.size,
        sha256,
        blob: immutableBlob,
        storedAt: new Date().toISOString(),
      };
      store.put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to store immutable reference file.'));
    });
    db.close();
  } catch {
    // Gracefully degrade if IndexedDB is blocked in private mode
  }

  return { sha256, sizeBytes: immutableBlob.size, mimeType };
}

export async function getImmutableReferenceBlob(
  blobId: string
): Promise<StoredReferenceBlob | null> {
  try {
    const db = await openBlobDb();
    const result = await new Promise<StoredReferenceBlob | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(blobId);
      req.onsuccess = () => resolve((req.result as StoredReferenceBlob) ?? null);
      req.onerror = () => reject(req.error ?? new Error('Failed to read reference blob.'));
    });
    db.close();
    return result;
  } catch {
    return null;
  }
}

export async function deleteImmutableReferenceBlob(blobId: string): Promise<void> {
  try {
    const db = await openBlobDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(blobId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to delete reference blob.'));
    });
    db.close();
  } catch {
    // Ignore storage cleanup error
  }
}

export async function clearAllReferenceBlobs(): Promise<void> {
  try {
    const db = await openBlobDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to clear reference blob store.'));
    });
    db.close();
  } catch {
    // Ignore storage cleanup error
  }
}

function inferMimeFromName(fileName: string): string {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.html') || lower.endsWith('.htm')) return 'text/html';
  if (lower.endsWith('.json')) return 'application/json';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  return 'application/octet-stream';
}
