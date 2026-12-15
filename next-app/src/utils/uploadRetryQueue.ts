/**
 * Simple IndexedDB-backed retry queue for failed photo uploads.
 * Stores compressed blobs keyed by individual number. On app load or
 * connectivity restore, pending uploads are retried automatically.
 *
 * No service worker — uses navigator.onLine + online event listener.
 */

import { readModeCookieClient, type Mode } from "@/lib/mode";

// The first queue, "herdbook-uploads", keyed a photo by number alone, the same in both environments: its
// photos cannot tell which environment they belong to, so they are not sent. A new name keeps a tab still
// open on it from blocking this one.
// shortcut: the old database stays in the browser (deleting it blocks old tabs' queue until they close);
// delete it in a later release, when no tab runs the old code.
const DB_NAME = "herdbook-photo-queue";
const STORE_NAME = "pending-photos";
const DB_VERSION = 1;

interface PendingUpload {
  individualId?: number; // Absent on entries queued before registrations could be undone.
  number: string;
  blob: Blob;
  env: Mode; // the environment the photo was taken in
  timestamp: number;
  attempts?: number;
}

export const MAX_ATTEMPTS = 3;
export const MAX_AGE_MS = 1000 * 60 * 60 * 24; // 24h

export function shouldRetry(item: { attempts?: number }): boolean {
  return (item.attempts ?? 0) < MAX_ATTEMPTS;
}

export function isExpired(item: { timestamp: number }, now: number): boolean {
  return now - item.timestamp >= MAX_AGE_MS;
}

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(STORE_NAME, { keyPath: ["env", "number"] });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function savePendingUpload(
  number: string,
  blob: Blob,
  env: Mode,
  individualId: number,
): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).put({
      number,
      individualId,
      blob,
      env,
      timestamp: Date.now(),
    } satisfies PendingUpload);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function getPendingUploads(): Promise<PendingUpload[]> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const req = tx.objectStore(STORE_NAME).getAll();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function removePendingUpload(
  env: Mode,
  number: string,
): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).delete([env, number]);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/** Writes a PendingUpload record verbatim (preserves blob, timestamp, attempts). */
async function putPendingUpload(item: PendingUpload): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).put(item);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/**
 * Retry the pending uploads of one environment. Called on app load and when connectivity is restored.
 * Drops items that are expired (> MAX_AGE_MS old) or exhausted (>= MAX_ATTEMPTS).
 * Returns the number of successfully retried uploads.
 */
export async function retryPendingUploads(
  env: Mode,
  uploadFn: (number: string, blob: Blob, individualId: number) => Promise<void>,
  onMissingId: () => void,
): Promise<number> {
  const pending = await getPendingUploads();
  let retried = 0;
  const now = Date.now();

  for (const item of pending) {
    // Drop expired or exhausted items without attempting upload.
    if (isExpired(item, now) || !shouldRetry(item)) {
      await removePendingUpload(item.env, item.number);
      continue;
    }
    // A photo taken in the other environment waits for a tab in its own.
    if (item.env !== env) continue;
    // Another tab has switched environment: the server would refuse, and a refusal costs an attempt.
    if (readModeCookieClient() !== env) break;

    if (item.individualId == null) {
      await removePendingUpload(item.env, item.number);
      onMissingId();
      continue;
    }

    try {
      await uploadFn(item.number, item.blob, item.individualId);
      await removePendingUpload(item.env, item.number);
      retried++;
    } catch {
      const nextAttempts = (item.attempts ?? 0) + 1;
      if (nextAttempts >= MAX_ATTEMPTS) {
        await removePendingUpload(item.env, item.number);
      } else {
        await putPendingUpload({ ...item, attempts: nextAttempts });
      }
    }
  }

  return retried;
}
