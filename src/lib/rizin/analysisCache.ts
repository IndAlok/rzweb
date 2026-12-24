import { atomicRemoval, atomicWrite, sharedDatabase } from './transaction';
import type { IDBPDatabase } from 'idb';

const DB_NAME = 'rzweb-analysis-cache';
const DB_VERSION = 2;
const STORE_NAME = 'analyses';
const BINARY_STORE_NAME = 'binaries';
const MAX_CACHE_BYTES = 200 * 1024 * 1024;
const CACHE_SCHEMA_VERSION = 7;

export interface CachedAnalysisSummary {
  hash: string;
  fileName: string;
  fileSize: number;
  timestamp: number;
  dataSize: number;
  analysisDepth: number;
  hasBinaryData: boolean;
}

export interface CachedAnalysis {
  analysisKey?: string;
  schemaVersion?: number;
  hash: string;
  fileName: string;
  fileSize: number;
  timestamp: number;
  analysisDepth: number;
  dataSize: number;
  complete?: boolean;
  binaryData?: Uint8Array;
  projectData?: Uint8Array;
  data: {
    functions: unknown[];
    strings: unknown[];
    imports: unknown[];
    exports: unknown[];
    sections: unknown[];
    info: unknown;
    functionDetails?: Record<string, {
      disasm?: unknown;
      graph?: unknown;
      updatedAt: number;
    }>;
  };
}

// The binary is immutable per entry, so it lives in its own store and is written
// once and the frequently rewritten analysis/project record never reserializes it.
type StoredAnalysis = Omit<CachedAnalysis, 'binaryData'> & {
  schemaVersion: number;
  hasBinary: boolean;
};

interface StoredBinary {
  hash: string;
  data: Uint8Array;
}

export interface CacheStats {
  unavailable?: boolean;
  entryCount: number;
  totalBytes: number;
  entries: Array<{
    hash: string;
    fileName: string;
    fileSize: number;
    timestamp: number;
    dataSize: number;
    hasOriginal: boolean;
    hasProject: boolean;
  }>;
}

function hasProjectData(entry: CachedAnalysis): boolean {
  return entry.projectData instanceof Uint8Array && entry.projectData.byteLength > 0;
}

function hasUsableInfoPayload(value: unknown): boolean {
  if (value == null) return false;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === 'object') return Object.keys(value as Record<string, unknown>).length > 0;
  return true;
}

const getDB = sharedDatabase(DB_NAME, DB_VERSION, (db) => {
  if (!db.objectStoreNames.contains(STORE_NAME)) {
    const store = db.createObjectStore(STORE_NAME, { keyPath: 'hash' });
    store.createIndex('timestamp', 'timestamp');
  }
  if (!db.objectStoreNames.contains(BINARY_STORE_NAME)) {
    db.createObjectStore(BINARY_STORE_NAME, { keyPath: 'hash' });
  }
});

async function deleteEntry(db: IDBPDatabase, hash: string): Promise<void> {
  await atomicRemoval(() => db.transaction([STORE_NAME, BINARY_STORE_NAME], 'readwrite'), async tx => {
    await tx.objectStore(STORE_NAME).delete(hash);
    await tx.objectStore(BINARY_STORE_NAME).delete(hash);
  });
}

// Snapshot the project and its original together. A concurrent eviction or
// replacement must not mix a project from one read with a later binary.
export async function readRecoverySource(hash: string): Promise<CachedAnalysis | null> {
  const db = await getDB();
  const tx = db.transaction([STORE_NAME, BINARY_STORE_NAME]);
  const [entry, binary] = await Promise.all([
    tx.objectStore(STORE_NAME).get(hash) as Promise<StoredAnalysis | undefined>,
    tx.objectStore(BINARY_STORE_NAME).get(hash) as Promise<StoredBinary | undefined>,
    tx.done,
  ]);
  if (!entry) return null;
  const inline = (entry as CachedAnalysis).binaryData;
  return { ...entry, binaryData: binary?.data ?? inline };
}

export async function computeFileHash(data: Uint8Array): Promise<string> {
  const buf = new Uint8Array(data).buffer as ArrayBuffer;
  const hashBuffer = await crypto.subtle.digest('SHA-256', buf);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
}

function isClearlyIncomplete(entry: CachedAnalysis): boolean {
  if ((entry.schemaVersion ?? 0) < CACHE_SCHEMA_VERSION) return true;
  if (entry.complete === false) return true;
  if (hasProjectData(entry)) return false;

  const { data } = entry;
  return (
    data.functions.length === 0 &&
    data.strings.length === 0 &&
    data.imports.length === 0 &&
    data.exports.length === 0 &&
    data.sections.length === 0 &&
    !hasUsableInfoPayload(data.info) &&
    Object.keys(data.functionDetails ?? {}).length === 0
  );
}

export async function getCachedAnalysis(
  hash: string,
  analysisDepth: number
): Promise<CachedAnalysis | null> {
  try {
    const entry = await getCachedAnalysisEntry(hash);
    return entry && entry.analysisDepth >= analysisDepth ? entry : null;
  } catch {
    return null;
  }
}

export async function setCachedAnalysis(entry: CachedAnalysis): Promise<void> {
  try {
    const db = await getDB();
    const { binaryData, ...rest } = entry;

    if (entry.dataSize > MAX_CACHE_BYTES) return;
    await atomicWrite(() => db.transaction([STORE_NAME, BINARY_STORE_NAME], 'readwrite'), async tx => {
      const analyses = tx.objectStore(STORE_NAME);
      const binaries = tx.objectStore(BINARY_STORE_NAME);
      const binaryAlreadyStored = (await binaries.count(entry.hash)) > 0;
      const providedBinary = binaryData instanceof Uint8Array && binaryData.byteLength > 0;
      if (!binaryAlreadyStored && providedBinary) {
        await binaries.put({ hash: entry.hash, data: binaryData });
      }
      const stored: StoredAnalysis = {
        ...rest,
        schemaVersion: CACHE_SCHEMA_VERSION,
        hasBinary: binaryAlreadyStored || providedBinary,
      };
      await analyses.put(stored);
      let total = 0;
      // Keep only sizes and keys in memory while walking large checkpoints.
      const oldest: Array<Pick<StoredAnalysis, 'hash' | 'dataSize'>> = [];
      let cursor = await analyses.index('timestamp').openCursor();
      while (cursor) {
        const { hash, dataSize } = cursor.value;
        total += dataSize;
        oldest.push({ hash, dataSize });
        cursor = await cursor.continue();
      }
      for (const row of oldest) {
        if (total <= MAX_CACHE_BYTES) break;
        await analyses.delete(row.hash);
        await binaries.delete(row.hash);
        total -= row.dataSize;
      }
    });
  } catch {
    // IndexedDB writes are best-effort. Analysis still continues without a cache write.
  }
}

function toSummary(entry: StoredAnalysis): CachedAnalysisSummary {
  return {
    hash: entry.hash,
    fileName: entry.fileName,
    fileSize: entry.fileSize,
    timestamp: entry.timestamp,
    dataSize: entry.dataSize,
    analysisDepth: entry.analysisDepth,
    hasBinaryData: entry.hasBinary,
  };
}

export async function getCacheStats(): Promise<CacheStats> {
  try {
    const db = await getDB();
    const entries: CacheStats['entries'] = [];
    let totalBytes = 0;
    const binaries = new Set(await db.getAllKeys(BINARY_STORE_NAME));
    let cursor = await db.transaction(STORE_NAME).store.openCursor();
    while (cursor) {
      const { hash, fileName, fileSize, timestamp, dataSize, binaryData, projectData } = cursor.value;
      entries.push({
        hash, fileName, fileSize, timestamp, dataSize,
        hasOriginal: binaries.has(hash) || !!binaryData, hasProject: !!projectData?.length,
      });
      totalBytes += dataSize;
      cursor = await cursor.continue();
    }
    return {entryCount: entries.length, totalBytes, entries};
  } catch {
    return { entryCount: 0, totalBytes: 0, entries: [], unavailable: true };
  }
}

export async function listCachedAnalyses(): Promise<CachedAnalysisSummary[]> {
  try {
    const db = await getDB();
    const summaries: CachedAnalysisSummary[] = [];
    let cursor = await db.transaction(STORE_NAME).store.openCursor();
    while (cursor) {
      const entry = cursor.value as StoredAnalysis;
      if (!isClearlyIncomplete(entry)) summaries.push(toSummary(entry));
      cursor = await cursor.continue();
    }
    return summaries.sort((a, b) => b.timestamp - a.timestamp);
  } catch {
    return [];
  }
}

export async function getCachedAnalysisEntry(hash: string): Promise<CachedAnalysis | null> {
  try {
    const entry = await readRecoverySource(hash);
    if (!entry || isClearlyIncomplete(entry)) return null;
    return entry;
  } catch {
    return null;
  }
}

export async function clearAnalysisCache(): Promise<void> {
  const db = await getDB();
  await atomicRemoval(() => db.transaction([STORE_NAME, BINARY_STORE_NAME], 'readwrite'), async tx => {
    await tx.objectStore(STORE_NAME).clear();
    await tx.objectStore(BINARY_STORE_NAME).clear();
  });
}

export async function removeCachedAnalysis(hash: string): Promise<void> {
  await deleteEntry(await getDB(), hash);
}
