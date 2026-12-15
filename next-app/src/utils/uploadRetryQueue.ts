/**
 * Simple IndexedDB-backed retry queue for failed photo uploads.
 * Stores compressed blobs keyed by individual number. On app load or
 * connectivity restore, pending uploads are retried automatically.
 *
 * No service worker — uses navigator.onLine + online event listener.
 */

import { newOperationId } from "@/lib/herdTracking";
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
  uploadId: string;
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
      uploadId: newOperationId(),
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
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    const req = store.getAll();
    req.onsuccess = () => {
      // Give existing entries a stable identity before any tab starts its retry.
      for (const item of req.result) {
        if (!item.uploadId) {
          item.uploadId = newOperationId();
          store.put(item);
        }
      }
    };
    tx.oncomplete = () => resolve(req.result);
    tx.onabort = () => reject(tx.error);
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

async function finishRetry(
  item: PendingUpload,
  outcome: "remove" | "failed",
): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    const key = [item.env, item.number];
    const req = store.get(key);
    req.onsuccess = () => {
      const current: PendingUpload | undefined = req.result;
      if (current?.uploadId !== item.uploadId) return;
      const attempts = (current.attempts ?? 0) + 1;
      if (outcome === "failed" && attempts < MAX_ATTEMPTS) {
        store.put({ ...current, attempts });
      } else {
        store.delete(key);
      }
    };
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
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
      await finishRetry(item, "remove");
      continue;
    }
    // A photo taken in the other environment waits for a tab in its own.
    if (item.env !== env) continue;
    // Another tab has switched environment: the server would refuse, and a refusal costs an attempt.
    if (readModeCookieClient() !== env) break;

    if (item.individualId == null) {
      await finishRetry(item, "remove");
      onMissingId();
      continue;
    }

    try {
      await uploadFn(item.number, item.blob, item.individualId);
    } catch {
      await finishRetry(item, "failed");
      continue;
    }
    await finishRetry(item, "remove");
    retried++;
  }

  return retried;
}
