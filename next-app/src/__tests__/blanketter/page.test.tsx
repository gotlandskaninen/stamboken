import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import BlanketterPage from "@/app/(app)/stamboken/(dashboard)/blanketter/page";

const mocks = vi.hoisted(() => ({ getUser: vi.fn(), host: "example.com" }));

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ host: mocks.host }),
  cookies: async () => ({
    // Demo mode on the production host: the page must still use production.
    get: (name: string) => ({ value: name === "sb_mode" ? "demo" : "s" }),
  }),
}));
vi.mock("@/lib/auth", () => ({ getUser: mocks.getUser }));
vi.mock("@/components/shell/Masthead", () => ({ Masthead: () => null }));

const fetchMock = vi.fn();

beforeEach(() => {
  mocks.host = "example.com";
  mocks.getUser.mockResolvedValue({ is_owner: ["G1"] });
  fetchMock.mockResolvedValue({ status: 200 });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

const show = async () => render(await BlanketterPage());

describe("Blanketter", () => {
  it("links production's download, also in demo mode", async () => {
    await show();
    expect(mocks.getUser).toHaveBeenCalledWith(true);
    expect(
      screen.getAllByRole("link").map((a) => a.getAttribute("href")),
    ).toEqual([
      "/api/v2/arsrapport/blankett.pdf",
      "/api/v2/blanketter/datormall.pdf",
      "/api/v2/blanketter/publik/forsaljningsbevis.pdf",
    ]);
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: "HEAD" });
    expect(
      screen.getByRole("link", {
        name: "Ladda ner blanketten för årsrapporten (PDF)",
      }),
    ).toHaveAttribute("href", "/api/v2/arsrapport/blankett.pdf");
    expect(fetchMock.mock.calls[2][0]).toMatch(
      /\/api\/v2\/blanketter\/publik\/forsaljningsbevis\.pdf$/,
    );
  });

  it("says so for a file that is missing, and links the others", async () => {
    fetchMock.mockResolvedValueOnce({ status: 404 });
    await show();
    expect(screen.getByText(/finns inte att ladda ner än/)).toBeVisible();
    expect(screen.getAllByRole("link")).toHaveLength(2);
  });

  it.each([429, 500])("links nothing on a %i", async (status) => {
    fetchMock.mockResolvedValue({ status });
    await show();
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getAllByText(/går inte att hämta just nu/)).toHaveLength(3);
  });

  it("does not blame the herd when the user cannot be read", async () => {
    mocks.getUser.mockResolvedValue(null);
    await show();
    expect(screen.getByText(/går inte att hämta just nu/)).toBeVisible();
    expect(screen.queryByText(/för dig som har en besättning/)).toBeNull();
  });

  it("links nothing without a herd", async () => {
    mocks.getUser.mockResolvedValue({ is_owner: null });
    await show();
    expect(screen.queryByRole("link")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("links nothing on the test host", async () => {
    mocks.host = "sb.gotlandskaninen.se";
    await show();
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByText(/inte i testmiljön/)).toBeVisible();
  });
});
