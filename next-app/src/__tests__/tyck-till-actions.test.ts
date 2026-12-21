import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let session = false;
vi.mock("next/headers", () => ({
  cookies: async () => {
    // A signed-in tester's tab is in the testmiljö.
    const all = session
      ? [
          { name: "session", value: "test" },
          { name: "sb_mode", value: "demo" },
        ]
      : [];
    return {
      get: (name: string) => all.find((c) => c.name === name),
      getAll: () => all,
    };
  },
  headers: async () => new Headers(),
}));

const send = vi.fn<typeof fetch>();
beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  session = false;
  vi.stubGlobal("fetch", send);
  vi.stubEnv("API_INTERNAL_URL", "http://api:9090");
  vi.stubEnv("API_TEST_INTERNAL_URL", "");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

// A public page has no environment: it sends the cookie's, prod when there is none (#320).
describe("sendTyckTill from a page without an environment", () => {
  it("sends an anonymous visitor's to production", async () => {
    send.mockResolvedValueOnce(
      Response.json({ issue_url: null, visibility: "privat", images: 0 }),
    );
    const { sendTyckTill } = await import("@/components/tyck-till/actions");
    expect((await sendTyckTill(new FormData(), "prod", false)).ok).toBe(true);
    expect(send.mock.calls[0][0]).toBe("http://api:9090/api/v2/tyck-till");
  });

  it("keeps a signed-in tester's off production when the test API is missing", async () => {
    session = true;
    const { sendTyckTill } = await import("@/components/tyck-till/actions");
    expect(await sendTyckTill(new FormData(), "demo", false)).toMatchObject({
      ok: false,
      status: 503,
    });
    expect(send).not.toHaveBeenCalled();
  });
});
