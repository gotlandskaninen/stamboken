import { describe, it, expect, vi, beforeEach } from "vitest";

const { cookieGetMock, redirectMock } = vi.hoisted(() => ({
  cookieGetMock: vi.fn(),
  redirectMock: vi.fn((path: string) => {
    // Next's redirect() throws — emulate so callers' control flow matches prod.
    throw new Error(`redirect:${path}`);
  }),
}));

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({ get: cookieGetMock, getAll: () => [] })),
}));
vi.mock("next/navigation", () => ({ redirect: redirectMock }));

import { requireAdminProdMode } from "@/app/(app)/stamboken/(dashboard)/admin/_lib/requireAdminProdMode";

function setModeCookie(value: string | undefined) {
  cookieGetMock.mockImplementation((name: string) =>
    name === "sb_mode" && value !== undefined ? { name, value } : undefined,
  );
}

describe("requireAdminProdMode", () => {
  beforeEach(() => {
    cookieGetMock.mockReset();
    redirectMock.mockClear();
  });

  it("throws redirect when sb_mode is demo", async () => {
    setModeCookie("demo");
    await expect(requireAdminProdMode()).rejects.toThrow(
      "redirect:/stamboken/admin",
    );
  });

  // #320: demo takes an explicit cookie. Without one the admin layout shows prod, so the guard agrees;
  // on the test host middleware sets demo before the action runs.
  it.each([
    ["prod", "prod"],
    ["missing", undefined],
    ["an unknown value", "DEMO"],
  ])("returns void when sb_mode is %s", async (_name, value) => {
    setModeCookie(value);
    await expect(requireAdminProdMode()).resolves.toBeUndefined();
    expect(redirectMock).not.toHaveBeenCalled();
  });
});
