import { describe, expect, it, vi } from "vitest";
import {
  createListing,
  extendListing,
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
});
