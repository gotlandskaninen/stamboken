import { describe, it, expect, vi } from "vitest";
import {
  shouldRetry,
  isExpired,
  retryPendingUploads,
  savePendingUpload,
  MAX_ATTEMPTS,
  MAX_AGE_MS,
} from "@/utils/uploadRetryQueue";

describe("uploadRetryQueue policy", () => {
  it("stops retrying after MAX_ATTEMPTS", () => {
    expect(shouldRetry({ attempts: MAX_ATTEMPTS })).toBe(false);
    expect(shouldRetry({ attempts: MAX_ATTEMPTS - 1 })).toBe(true);
  });
  it("treats items with no attempts recorded as retryable", () => {
    expect(shouldRetry({})).toBe(true);
  });
  it("treats items older than MAX_AGE_MS as expired", () => {
    expect(isExpired({ timestamp: 0 }, MAX_AGE_MS + 1)).toBe(true);
    expect(isExpired({ timestamp: 100 }, 100 + MAX_AGE_MS - 1)).toBe(false);
  });
});

it("replays the id saved with a photo and asks for a new selection for a pre-id entry", async () => {
  const legacy = {
    env: "demo",
    number: "G1-2611",
    blob: new Blob(["old"]),
    timestamp: Date.now(),
  };
  const photos = new Map([[legacy.number, legacy]]);
  const store = {
    put: (item: typeof legacy) => photos.set(item.number, item),
    delete: ([, number]: string[]) => photos.delete(number),
    getAll: () => {
      const req = { result: [...photos.values()], onsuccess: () => {} };
      queueMicrotask(() => req.onsuccess());
      return req;
    },
  };
  vi.stubGlobal("indexedDB", {
    open: () => {
      const db = {
        transaction: () => {
          const tx = { objectStore: () => store, oncomplete: () => {} };
          queueMicrotask(() => tx.oncomplete());
          return tx;
        },
      };
      const req = { result: db, onsuccess: () => {} };
      queueMicrotask(() => req.onsuccess());
      return req;
    },
  });
  try {
    const file = new Blob(["new"]);
    await savePendingUpload("G1-2612", file, "demo", 42);
    const send = vi.fn(),
      selectAgain = vi.fn();
    expect(await retryPendingUploads("demo", send, selectAgain)).toBe(1);
    expect(send.mock.calls).toEqual([["G1-2612", file, 42]]);
    expect(selectAgain).toHaveBeenCalledOnce();
    expect(photos.size).toBe(0);
  } finally {
    vi.unstubAllGlobals();
  }
});
