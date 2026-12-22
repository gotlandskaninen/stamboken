import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api";
import AvelsradPage from "@/app/(app)/stamboken/(dashboard)/avelsrad/page";

const mocks = vi.hoisted(() => ({
  fetchApi: vi.fn(),
  requireDashboardSession: vi.fn(),
}));

vi.mock("@/lib/api", async (actual) => ({
  ...(await actual<typeof import("@/lib/api")>()),
  fetchApi: mocks.fetchApi,
}));
vi.mock("@/lib/auth", () => ({
  requireDashboardSession: mocks.requireDashboardSession,
}));
vi.mock("@/components/shell/Masthead", () => ({ Masthead: () => null }));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const apiError = (status: number) =>
  new ApiError({ status, title: "Fel", detail: "Fel" });

const show = async () => render(await AvelsradPage());

describe("Avelsråd", () => {
  it("renders the text, and nothing in it can run", async () => {
    mocks.fetchApi.mockResolvedValue({
      text: '## Testråd\n\n- Påhittat råd.\n\n<script>alert(1)</script>\n\n<img src="x" onerror="alert(1)">\n\n[klicka](javascript:alert(1))\n\n[Kontakt](https://example.com/kontakt)',
    });
    const { container } = await show();
    expect(screen.getByRole("heading", { name: "Testråd" })).toBeVisible();
    expect(screen.getByRole("listitem")).toHaveTextContent("Påhittat råd.");
    expect(container.querySelector("script, img, [onerror]")).toBeNull();
    expect(container.innerHTML).not.toContain("javascript:");
    expect(screen.getByRole("link", { name: "Kontakt" })).toHaveAttribute(
      "href",
      "https://example.com/kontakt",
    );
  });

  it("points to genbanksansvarig when there is no file", async () => {
    mocks.fetchApi.mockResolvedValue({ text: null });
    await show();
    expect(screen.getByText(/Fråga genbanksansvarig/)).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("leaves a session that has run out to the dashboard's check", async () => {
    mocks.fetchApi.mockRejectedValue(apiError(401));
    // what redirect() does: it throws
    mocks.requireDashboardSession.mockRejectedValue(new Error("to sign-in"));
    await expect(AvelsradPage()).rejects.toThrow("to sign-in");
  });

  it("offers a retry on a passing fault", async () => {
    mocks.fetchApi.mockRejectedValue(apiError(503));
    await show();
    expect(screen.getByRole("alert")).toHaveTextContent("gick inte att hämta");
    expect(screen.getByRole("link", { name: "Försök igen" })).toBeVisible();
    expect(mocks.requireDashboardSession).not.toHaveBeenCalled();
  });
});
