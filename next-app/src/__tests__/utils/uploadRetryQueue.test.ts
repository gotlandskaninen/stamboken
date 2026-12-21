import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import {
  shouldRetry,
  isExpired,
  getPendingUploads,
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

type Entry = Awaited<ReturnType<typeof getPendingUploads>>[number];

function request<T>(result: T) {
  const req = { result, onsuccess: () => {} };
  queueMicrotask(() => req.onsuccess());
  return req;
}

function mockQueue(initial: Partial<Entry>[] = []) {
  const photos = new Map(initial.map((item) => [item.number, item]));
  const store = {
    put: (item: Entry) => photos.set(item.number, item),
    delete: ([, number]: string[]) => photos.delete(number),
    get: ([, number]: string[]) => request(photos.get(number)),
    getAll: () => request([...photos.values()]),
  };
  vi.stubGlobal("indexedDB", {
    open: () =>
      request({
        transaction: () => {
          const tx = { objectStore: () => store, oncomplete: () => {} };
          setTimeout(() => tx.oncomplete(), 0);
          return tx;
        },
      }),
  });
}

// The tab is in the testmiljö, like the photos below (demo takes an explicit cookie, #320).
beforeEach(() => {
  document.cookie = "sb_mode=demo; path=/";
});
afterEach(() => {
  vi.unstubAllGlobals();
  document.cookie = "sb_mode=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/";
});

it("replays the id saved with a photo and asks for a new selection for a pre-id entry", async () => {
  const legacy = {
    env: "demo" as const,
    number: "G1-2611",
    blob: new Blob(["old"]),
    timestamp: Date.now(),
  };
  const file = new Blob(["new"]);
  mockQueue([
    legacy,
    { ...legacy, number: "G1-2612", blob: file, individualId: 42 },
  ]);
  const send = vi.fn(),
    selectAgain = vi.fn();
  expect(await retryPendingUploads("demo", send, selectAgain)).toBe(1);
  expect(send.mock.calls).toEqual([["G1-2612", file, 42]]);
  expect(selectAgain).toHaveBeenCalledOnce();
  expect(await getPendingUploads()).toHaveLength(0);
});

it.each([
  { outcome: "409", replacementId: 52 },
  { outcome: "success", replacementId: 52 },
  { outcome: "409", replacementId: 51 },
])(
  "preserves the replacement photo for rabbit $replacementId after a late $outcome",
  async ({ outcome, replacementId }) => {
    mockQueue();
    const number = "G1-2611";
    const original = new Blob(["first"]);
    const replacement = new Blob(["replacement"]);
    await savePendingUpload(number, original, "demo", 51);
    const retry = vi.fn(async () => {
      await savePendingUpload(number, replacement, "demo", replacementId);
      if (outcome === "409") throw new Error("409");
    });
    await retryPendingUploads("demo", retry, vi.fn());
    expect(retry).toHaveBeenCalledWith(number, original, 51);
    const pending = await getPendingUploads();
    expect(pending).toHaveLength(1);
    expect(pending[0].individualId).toBe(replacementId);
    expect(pending[0].blob).toBe(replacement);
    expect(pending[0].attempts ?? 0).toBe(0);
  },
);
