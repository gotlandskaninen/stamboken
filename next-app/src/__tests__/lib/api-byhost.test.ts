/**
 * #366: the personal report link's calls follow the host, never sb_mode.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { incoming } = vi.hoisted(() => ({
  incoming: { headers: new Headers() },
}));

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({ get: () => undefined, getAll: () => [] })),
  headers: vi.fn(async () => incoming.headers),
}));

async function calledUrl(host: string, testUrl?: string) {
  vi.resetModules();
  vi.stubEnv("API_INTERNAL_URL", "http://api:9090");
  vi.stubEnv("API_TEST_INTERNAL_URL", testUrl);
  incoming.headers = new Headers({ host });
  const { fetchApi } = await import("@/lib/api");
  await fetchApi("/v2/rapport/mina", { byHost: true });
  return String(vi.mocked(fetch).mock.calls[0][0]);
}

describe("fetchApi byHost", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("[]", { status: 200 })),
    );
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("goes to the test API on the test host", async () => {
    expect(
      await calledUrl("sb.gotlandskaninen.se", "http://api-test:9090"),
    ).toBe("http://api-test:9090/api/v2/rapport/mina");
  });

  it("goes to production on production's host", async () => {
    expect(await calledUrl("gotlandskaninen.se", "http://api-test:9090")).toBe(
      "http://api:9090/api/v2/rapport/mina",
    );
  });

  it("never falls back to production on the test host", async () => {
    await expect(calledUrl("sb.gotlandskaninen.se")).rejects.toMatchObject({
      status: 503,
    });
    expect(fetch).not.toHaveBeenCalled();
  });
});
