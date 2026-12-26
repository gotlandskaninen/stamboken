import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, fetchApi } from "@/lib/api";
import * as actions from "@/app/(app)/(public)/annonser/actions";

vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  fetchApi: vi.fn(),
}));
const jar = new Map<string, string>();
const set = vi.fn((name: string, value: string) => jar.set(name, value));
vi.mock("next/headers", () => ({
  headers: async () =>
    new Headers({
      host: "example.test",
      "x-forwarded-for": "198.51.100.1, 203.0.113.9",
    }),
  cookies: async () => ({
    get: (name: string) =>
      jar.has(name) ? { name, value: jar.get(name)! } : undefined,
    getAll: () => [],
    set,
  }),
}));

const api = vi.mocked(fetchApi);
beforeEach(() => {
  jar.clear();
  set.mockClear();
  api.mockReset();
  api.mockResolvedValue({ code_required: true, message_id: 3 } as never);
});

const reply = { konto: "ingen", body: "Hej", email: "a@example.com" };
const everyAction = () => [
  actions.sendReply(7, { ...reply, webbplats: "" }),
  actions.confirmCode(7, 3, "1234 5678"),
  actions.contactDetails(7),
  actions.reportListing(7, { body: "Fel", email: "", webbplats: "" }),
  actions.removeListing(7, ""),
  actions.currentAccount(),
  actions.lookUpLink("7.x"),
  actions.extendByLink("7.x"),
  actions.endByLink("7.x"),
];
const sent = (call = 0) =>
  JSON.parse(String((api.mock.calls[call][1] as RequestInit).body));

describe("the actions of the public ads", () => {
  it("every action uses byHost", async () => {
    await Promise.all(everyAction());
    expect(api).toHaveBeenCalledTimes(Object.keys(actions).length);
    for (const [, options] of api.mock.calls)
      expect(options).toMatchObject({ byHost: true });
  });

  it("forwards the visitor's address on every call, the link's too", async () => {
    const real = await vi.importActual<typeof import("@/lib/api")>("@/lib/api");
    api.mockImplementation(real.fetchApi);
    const fetched = vi.fn<typeof fetch>(async () => Response.json({ id: 1 }));
    vi.stubGlobal("fetch", fetched);
    await Promise.all(everyAction());
    expect(fetched).toHaveBeenCalledTimes(Object.keys(actions).length);
    for (const [, init] of fetched.mock.calls)
      expect(init?.headers).toMatchObject({
        "X-Forwarded-For": "203.0.113.9",
      });
    vi.unstubAllGlobals();
  });

  it("sends the account, the trap and the browser's secret, kept in an httpOnly cookie", async () => {
    await actions.sendReply(7, { ...reply, webbplats: "bot" });
    expect(api.mock.calls[0][0]).toBe("/v2/marknad/7/svar");
    const { browser, ...body } = sent();
    expect(body).toEqual({ ...reply, webbplats: "bot" });
    expect(browser.length).toBeGreaterThanOrEqual(16);
    expect(set).toHaveBeenCalledWith("svar_kod", browser, {
      httpOnly: true,
      sameSite: "lax",
      secure: false,
      path: "/",
      maxAge: 600,
    });
    await actions.sendReply(7, { ...reply, webbplats: "" });
    expect(sent(1).browser).toBe(browser);
    await actions.confirmCode(7, 3, "1234 5678");
    expect(sent(2)).toEqual({ message_id: 3, code: "1234 5678", browser });
  });

  // a cookie set in an action renders the page again: not when the ad may be gone and the text is still there
  it("sets no cookie when the message is refused or needs no code", async () => {
    api.mockRejectedValue(
      new ApiError({
        status: 400,
        title: "",
        detail: "Skriv en giltig e-postadress.",
        extensions: { field: "email" },
      }),
    );
    expect(await actions.sendReply(7, { ...reply, webbplats: "" })).toEqual({
      ok: false,
      status: 400,
      error: "Skriv en giltig e-postadress.",
      field: "email",
    });
    api.mockResolvedValue({ code_required: false } as never);
    await actions.sendReply(7, { ...reply, webbplats: "" });
    expect(set).not.toHaveBeenCalled();
  });

  it("answers, never throws, and shows no server fault's text", async () => {
    api.mockRejectedValue(new TypeError("fetch failed"));
    const offline = await actions.contactDetails(7);
    expect(offline).toMatchObject({ ok: false, status: 0 });
    api.mockRejectedValue(
      new ApiError({ status: 500, title: "", detail: "<html>" }),
    );
    const fault = await actions.contactDetails(7);
    expect(!fault.ok && fault.error).not.toContain("<");
    api.mockRejectedValue(
      new ApiError({
        status: 408,
        title: "Timeout",
        detail: "Servern svarade inte i tid",
      }),
    );
    expect(await actions.contactDetails(7)).toEqual({
      ok: false,
      status: 408,
      error: "Det gick inte. Kontrollera att du har internet och försök igen.",
    });
  });

  it("names an account as the server does, and the link alone speaks for the link", async () => {
    api.mockResolvedValue({ id: 12 } as never);
    expect(await actions.currentAccount()).toBe("konto-12");
    api.mockRejectedValue(new ApiError({ status: 401, title: "", detail: "" }));
    expect(await actions.currentAccount()).toBe("ingen");
    api.mockReset();
    api.mockResolvedValue({} as never);
    await actions.lookUpLink("7.x");
    await actions.extendByLink("7.x");
    await actions.endByLink("7.x");
    for (const route of ["visa", "forlang", "avsluta"])
      expect(api).toHaveBeenCalledWith(`/v2/marknad/lank/${route}`, {
        method: "POST",
        body: JSON.stringify({ token: "7.x" }),
        byHost: true,
        credentials: "omit",
      });
  });
});
