import { describe, expect, it, vi } from "vitest";
import {
  createListing,
  extendListing,
  isPublished,
  previewListing,
  publishListing,
  updateListing,
} from "@/app/(app)/stamboken/(dashboard)/annonser/actions";
import { fetchApi } from "@/lib/api";
import { fields } from "./fixtures";

vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  fetchApi: vi.fn(async () => ({})),
}));

describe("the seller's actions", () => {
  it("each asks its own path in the host's database", async () => {
    await createListing("konto-5", fields());
    await updateListing(7, fields(), "t1");
    await previewListing(7, fields());
    await publishListing(7, "t2");
    await extendListing(7);
    const calls = vi.mocked(fetchApi).mock.calls;
    expect(calls.map(([path, o]) => `${o?.method} ${path}`)).toEqual([
      "POST /v2/marknad",
      "PATCH /v2/marknad/7",
      "POST /v2/marknad/7/forhandsgranska",
      "POST /v2/marknad/7/publicera",
      "POST /v2/marknad/7/forlang",
    ]);
    expect(calls.every(([, o]) => o?.byHost)).toBe(true);
    expect(JSON.parse(String(calls[0][1]?.body)).konto).toBe("konto-5");
    expect(JSON.parse(String(calls[1][1]?.body)).seen_updated_at).toBe("t1");
    expect(JSON.parse(String(calls[3][1]?.body))).toEqual({
      seen_updated_at: "t2",
    });
  });

  it("takes the ad for published only as it was sent", async () => {
    const sent = fields({ body: "Lugn hona. ", individuals: [2, 1] });
    const answer = (over: object, state = "publik") =>
      vi.mocked(fetchApi).mockResolvedValueOnce({
        state,
        fields: { ...sent, body: "Lugn hona.", individuals: [1, 2], ...over },
      });
    answer({});
    expect(await isPublished(7, sent)).toBe(true);
    answer({ audience: "medlem" });
    expect(await isPublished(7, sent)).toBe(false);
    answer({}, "utkast");
    expect(await isPublished(7, sent)).toBe(false);

    const picked = fields({ photos: { a: true, gone: true } });
    const saved = (photos: Record<string, boolean>) =>
      vi.mocked(fetchApi).mockResolvedValueOnce({
        state: "publik",
        fields: { ...picked, photos },
      });
    saved({ a: true, unticked: false });
    expect(await isPublished(7, picked)).toBe(true);
    saved({ a: true, another: true }); // ticked and published from another tab
    expect(await isPublished(7, picked)).toBe(false);
  });
});
