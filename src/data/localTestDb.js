/**
 * @file Lokal IndexedDB-database til testoptagelser og 4-sekunders crash-recovery kladder.
 * ARKITEKTUR-GRÆNSE (src/data/): Ingen DOM-manipulation.
 */

/** @typedef {import('../types.js').LocalTestRecord} LocalTestRecord */

const DB_NAME = 'SRMErgometerDB';
const DB_VERSION = 2;
const STORE_TESTS = 'tests';
const STORE_DRAFTS = 'drafts';
const DRAFT_FALLBACK_KEY = 'srm_active_draft_v8';

/** @type {LocalTestRecord[]} */
let memoryFallbackTests = [];
/** @type {Record<string, any> | null} */
let memoryDraftMeta = null;
/** @type {any[]} */
let memoryDraftSamples = [];

/**
 * @param {number} num
 * @returns {string}
 */
function padSeq(num) {
  return String(num).padStart(6, '0');
}

/**
 * Åbner lokal IndexedDB (eller returnerer null i miljøer uden IndexedDB, f.eks. Node/tests).
 * @returns {Promise<IDBDatabase | null>}
 */
function openDB() {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve(null);
      return;
    }
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (e) => {
        const db = /** @type {IDBOpenDBRequest} */ (e.target).result;
        if (!db.objectStoreNames.contains(STORE_TESTS)) {
          db.createObjectStore(STORE_TESTS, { keyPath: 'id', autoIncrement: true });
        }
        if (!db.objectStoreNames.contains(STORE_DRAFTS)) {
          db.createObjectStore(STORE_DRAFTS, { keyPath: 'key' });
        }
      };
      req.onsuccess = (e) => resolve(/** @type {IDBOpenDBRequest} */ (e.target).result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/**
 * Samler gendannet crash-kladde ud fra metadata og sample-liste.
 * @param {Record<string, any> | null} meta
 * @param {any[]} samples
 * @returns {LocalTestRecord | null}
 */
export function assembleRecoveredDraft(meta, samples) {
  if (!meta || !samples || samples.length === 0) return null;
  let peakW = 0;
  let sumW = 0;
  for (let i = 0; i < samples.length; i++) {
    const w = Number(samples[i].watts) || 0;
    sumW += w;
    if (w > peakW) peakW = w;
  }
  const t0 = Number(meta.createdAt) || Number(samples[0].timestamp_ms) || Date.now();
  const tEnd = Number(samples[samples.length - 1].timestamp_ms) || t0;
  return /** @type {LocalTestRecord} */ ({
    name: meta.name || 'Gendannet test',
    testType: meta.testType || 'GENERAL',
    athleteWeight: Number(meta.athleteWeight) || 75,
    ftpWatts: Number(meta.ftpWatts) || 250,
    calibration: meta.calibration || {},
    createdAt: t0,
    durationS: Number(Math.max(0, (tEnd - t0) / 1000).toFixed(1)),
    avgWatts: Math.round(sumW / samples.length),
    peakWatts: peakW,
    sampleCount: samples.length,
    markers: meta.markers || [],
    qcStatus: 'ADVARSEL',
    qcWarnings: 1,
    qcFlags: ['RECOVERED_DRAFT'],
    summary: meta.summary || null,
    samples,
  });
}

/**
 * Gemmer en færdig test i IndexedDB (eller memory-fallback).
 * @param {LocalTestRecord} record
 * @returns {Promise<number>}
 */
export async function saveTestRecord(record) {
  const db = await openDB();
  if (!db) {
    const copy = { ...record, id: record.id || Date.now() };
    memoryFallbackTests.unshift(copy);
    return Number(copy.id);
  }
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_TESTS, 'readwrite');
    const store = tx.objectStore(STORE_TESTS);
    const { id, ...rest } = record;
    const copy = id === undefined || id === null ? rest : record;
    const req = store.put(copy);
    req.onsuccess = () => resolve(Number(req.result));
    req.onerror = () => reject(req.error);
  });
}

/**
 * Henter alle lokalt gemte testgange sorteret nyeste først.
 * @returns {Promise<LocalTestRecord[]>}
 */
export async function getAllTestRecords() {
  const db = await openDB();
  if (!db) return memoryFallbackTests.slice();
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_TESTS, 'readonly');
    const req = tx.objectStore(STORE_TESTS).getAll();
    req.onsuccess = () => {
      const list = req.result || [];
      list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      resolve(list);
    };
    req.onerror = () => resolve([]);
  });
}

/**
 * Sletter en lokalt gemt testgang ud fra ID.
 * @param {number} id
 * @returns {Promise<void>}
 */
export async function deleteTestRecord(id) {
  const db = await openDB();
  if (!db) {
    memoryFallbackTests = memoryFallbackTests.filter((t) => t.id !== id);
    return;
  }
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_TESTS, 'readwrite');
    tx.objectStore(STORE_TESTS).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

/**
 * Tilføjer en 4-sekunders kladde-chunk under aktiv optagelse.
 * @param {Record<string, any>} meta
 * @param {any[]} chunkSamples
 * @param {number} chunkSeq
 * @returns {Promise<void>}
 */
export async function appendDraftChunk(meta, chunkSamples, chunkSeq) {
  const db = await openDB();
  if (!db) {
    memoryDraftMeta = { ...meta };
    if (chunkSamples?.length) {
      for (let i = 0; i < chunkSamples.length; i++) memoryDraftSamples.push(chunkSamples[i]);
    }
    return;
  }
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_DRAFTS, 'readwrite');
    const store = tx.objectStore(STORE_DRAFTS);
    store.put({ key: 'active_meta', data: meta, updatedAt: Date.now() });
    if (chunkSamples?.length) {
      store.put({ key: `chunk_${padSeq(chunkSeq)}`, seq: chunkSeq, samples: chunkSamples });
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

/**
 * Gemmer et helt aktivt kladde-objekt (bruges bl.a. ved direkte seed/gendannelse).
 * @param {Record<string, any>} draftObj
 * @returns {Promise<void>}
 */
export async function saveActiveDraft(draftObj) {
  const db = await openDB();
  if (!db) {
    memoryDraftMeta = { ...draftObj };
    memoryDraftSamples = Array.isArray(draftObj?.samples) ? draftObj.samples.slice() : [];
    return;
  }
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_DRAFTS, 'readwrite');
    tx.objectStore(STORE_DRAFTS).put({ key: 'active', data: draftObj, updatedAt: Date.now() });
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

/**
 * Henter aktiv crash-kladde hvis der findes ugemte målinger.
 * @returns {Promise<LocalTestRecord | null>}
 */
export async function getActiveDraft() {
  const db = await openDB();
  if (!db) {
    if (memoryDraftMeta && memoryDraftSamples.length > 0) {
      return assembleRecoveredDraft(memoryDraftMeta, memoryDraftSamples);
    }
    try {
      const raw = globalThis.localStorage?.getItem(DRAFT_FALLBACK_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_DRAFTS, 'readonly');
    const req = tx.objectStore(STORE_DRAFTS).getAll();
    req.onsuccess = () => {
      const rows = req.result || [];
      let meta = null;
      let legacyFull = null;
      /** @type {Array<{ seq: number, samples: any[] }>} */
      const chunks = [];
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i];
        if (r.key === 'active_meta') meta = r.data;
        else if (r.key === 'active') legacyFull = r.data;
        else if (typeof r.key === 'string' && r.key.startsWith('chunk_')) chunks.push(r);
      }
      if (meta && chunks.length > 0) {
        chunks.sort((a, b) => (a.seq || 0) - (b.seq || 0));
        /** @type {any[]} */
        const merged = [];
        for (let c = 0; c < chunks.length; c++) {
          const arr = chunks[c].samples || [];
          for (let j = 0; j < arr.length; j++) merged.push(arr[j]);
        }
        resolve(assembleRecoveredDraft(meta, merged));
        return;
      }
      resolve(legacyFull || null);
    };
    req.onerror = () => resolve(null);
  });
}

/**
 * Rydder aktiv crash-kladde efter gemt eller kasseret test.
 * @returns {Promise<void>}
 */
export async function clearActiveDraft() {
  memoryDraftMeta = null;
  memoryDraftSamples = [];
  try {
    globalThis.localStorage?.removeItem(DRAFT_FALLBACK_KEY);
  } catch {
    // ignorér
  }
  const db = await openDB();
  if (!db) return;
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_DRAFTS, 'readwrite');
    tx.objectStore(STORE_DRAFTS).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}
