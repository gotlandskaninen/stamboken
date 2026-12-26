/**
 * #60: the public rabbit ads in Next.js.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fetchApi } from "@/lib/api";
import { ageText, distanceKm, distanceText, imageUrl } from "@/lib/marknad";
import { TEST_HOST } from "@/lib/mode";
import {
  getListing,
  getListings,
  listingsEnabled,
  siteListingsEnabled,
} from "@/lib/marknad-server";

vi.mock("@/lib/api", () => ({ fetchApi: vi.fn() }));
const host = vi.hoisted(() => ({ name: "" }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ host: host.name }),
}));

const called = () => vi.mocked(fetchApi).mock.calls[0];

describe("distances", () => {
  it("measures the straight line", () => {
    const stockholm = { lat: 59.33, lon: 18.07 };
    const goteborg = { lat: 57.71, lon: 11.97 };
    expect(distanceKm(stockholm, goteborg)).toBeCloseTo(398, -1);
    expect(distanceKm(stockholm, stockholm)).toBe(0);
  });

  it.each([
    [4, "mindre än 1 mil bort"],
    [9.9, "mindre än 1 mil bort"],
    [10, "cirka 1 mil bort"],
    [284, "cirka 28 mil bort"],
  ])("says %s km as %s", (km, text) => {
    expect(distanceText(km)).toBe(text);
  });
});

describe("ageText", () => {
  it.each([
    ["2026-12", "mindre än 1 månad"],
    ["2026-11", "1 månad"],
    ["2026-05", "7 månader"],
    ["2025-12", "1 år"],
    ["2025-11", "1 år och 1 månad"],
    ["2025-07", "1 år och 5 månader"],
    ["2023-12", "3 år"],
  ])("born %s", (born, text) => {
    expect(ageText(born, new Date("2026-12-24"))).toBe(text);
  });
});

describe("imageUrl", () => {
  it("follows the host", () => {
    expect(imageUrl(7, "0b7e", "stor", true)).toBe(
      "/api-test/v2/marknad/7/bild/0b7e?s=stor",
    );
    expect(imageUrl(7, "0b7e", "liten", false)).toBe(
      "/api/v2/marknad/7/bild/0b7e?s=liten",
    );
  });
});

describe("fetching", () => {
  beforeEach(() => {
    vi.mocked(fetchApi).mockReset(); // a returned mock would be run as the cleanup
  });

  it("unwraps the list", async () => {
    vi.mocked(fetchApi).mockResolvedValue({ ads: [{ id: 7 }] });
    expect(await getListings()).toEqual([{ id: 7 }]);
    expect(called()).toEqual(["/v2/marknad", { byHost: true }]);
  });

  it("fetches an ad as the reader", async () => {
    await getListing(7);
    expect(called()).toEqual(["/v2/marknad/7", { byHost: true }]);
  });

  it("fetches an ad without cookies", async () => {
    await getListing(7, { anonymous: true });
    expect(called()).toEqual([
      "/v2/marknad/7",
      { byHost: true, credentials: "omit" },
    ]);
  });

  it.each([true, false])(
    "asks the server whether ads are on: %s",
    async (on) => {
      vi.mocked(fetchApi).mockResolvedValue({ enabled: on });
      expect(await listingsEnabled()).toBe(on);
      expect(called()).toEqual([
        "/v2/marknad/status",
        { byHost: true, credentials: "omit", timeout: 2500 },
      ]);
    },
  );

  it("takes ads to be off when the API does not answer", async () => {
    vi.mocked(fetchApi).mockRejectedValue(new Error("down"));
    expect(await listingsEnabled()).toBe(false);
  });
});

describe("siteListingsEnabled", () => {
  it("asks once a minute and host, and keeps the last answer when the API is down", async () => {
    vi.useFakeTimers();
    vi.mocked(fetchApi).mockReset();
    const asked = () => vi.mocked(fetchApi).mock.calls.length;
    const down = () =>
      vi.mocked(fetchApi).mockRejectedValueOnce(new Error("down"));
    const later = (seconds: number) =>
      vi.setSystemTime(Date.now() + seconds * 1000);

    host.name = "gotlandskaninen.se";
    down();
    expect(await siteListingsEnabled()).toBe(false);
    later(11); // a first failure is asked again soon
    vi.mocked(fetchApi).mockResolvedValue({ enabled: true });
    expect(await siteListingsEnabled()).toBe(true);
    later(59);
    expect(await siteListingsEnabled()).toBe(true);
    expect(asked()).toBe(2);

    later(2);
    down();
    expect(await siteListingsEnabled()).toBe(true); // not the forum again
    expect(await siteListingsEnabled()).toBe(true);
    expect(asked()).toBe(3); // and nobody waits for the next failure at once

    host.name = TEST_HOST;
    vi.mocked(fetchApi).mockResolvedValue({ enabled: false });
    expect(await siteListingsEnabled()).toBe(false); // the test host's own answer
    host.name = "gotlandskaninen.se";
    expect(await siteListingsEnabled()).toBe(true);

    later(61);
    expect(await siteListingsEnabled()).toBe(false); // switched off
    vi.useRealTimers();
  });

  it("lets one visitor wait, and no late failure undo a newer answer", async () => {
    vi.resetModules(); // as after a start
    const { siteListingsEnabled: site } = await import("@/lib/marknad-server");
    vi.mocked(fetchApi).mockReset();
    host.name = "gotlandskaninen.se";
    let fail = (_: Error) => {};
    const hang = () =>
      vi.mocked(fetchApi).mockReturnValueOnce(
        new Promise((_, reject) => {
          fail = reject;
        }),
      );
    hang();
    const slow = site();
    await vi.waitFor(() => expect(fetchApi).toHaveBeenCalledTimes(1));
    vi.mocked(fetchApi).mockResolvedValueOnce({ enabled: true });
    expect(await site()).toBe(true);
    fail(new Error("timeout"));
    expect(await slow).toBe(true);
    expect(await site()).toBe(true);

    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 61_000);
    hang();
    const asking = site();
    await vi.waitFor(() => expect(fetchApi).toHaveBeenCalledTimes(3));
    expect(await site()).toBe(true); // at once, while the first still waits
    expect(fetchApi).toHaveBeenCalledTimes(3);
    fail(new Error("timeout"));
    expect(await asking).toBe(true);
    vi.useRealTimers();
  });
});
