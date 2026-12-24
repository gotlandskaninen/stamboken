/**
 * Photo uploads that the network interrupted before #703, kept in IndexedDB. Nothing is added any more, and
 * nothing is sent on its own: the rabbit's page offers each to be uploaded or thrown away.
 */

import { newOperationId } from "@/lib/herdTracking";
import type { Mode } from "@/lib/mode";

// The first queue, "herdbook-uploads", keyed a photo by number alone, the same in both environments: its
// photos cannot tell which environment they belong to, so they are not sent. A new name keeps a tab still
// open on it from blocking this one.
// shortcut: both old databases stay in the browser; delete them in a later release, when the queue is empty.
const DB_NAME = "herdbook-photo-queue";
const STORE_NAME = "pending-photos";
const DB_VERSION = 1;

export interface PendingUpload {
  uploadId: string;
  individualId?: number; // Absent on entries queued before registrations could be undone.
  number: string;
  blob: Blob;
  env: Mode; // the environment the photo was taken in
  timestamp: number;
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

export async function getPendingUploads(): Promise<PendingUpload[]> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    const req = store.getAll();
    req.onsuccess = () => {
      // An entry's id is the photo's at every try.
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
