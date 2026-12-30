import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { view } from "./fixtures";

const requestHeaders = new Headers();
const fetchApi = vi.fn();
vi.mock("next/headers", () => ({ headers: async () => requestHeaders }));
vi.mock("@/lib/api", () => ({ fetchApi, ApiError: Error }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({}),
  usePathname: () => "/rapport",
}));
vi.mock("@/lib/films-server", () => ({ hasReportFilm: async () => true }));
vi.mock("@/lib/code-login-enabled", () => ({
  codeLoginEnabled: async () => false,
}));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  sessionStorage.clear();
  history.replaceState(null, "", "/");
});

it("hides the sign-in tip on the configured test host", async () => {
  vi.stubEnv("TEST_HOST", "demo.example.test");
  const { default: RapportPage } = await import("@/app/(app)/rapport/page");
  for (const [host, show] of [
    ["demo.example.test:443", false],
    ["report.example.org", true],
  ] as const) {
    requestHeaders.set("host", host);
    fetchApi.mockResolvedValueOnce([
      { code_id: 1, herd: "G9001", year: 2026, login_tip: true },
    ]);
    fetchApi.mockResolvedValueOnce(view({ access: "code", source: "link" }));
    render(await RapportPage({ searchParams: Promise.resolve({}) }));
    expect(!!screen.queryByRole("link", { name: "Logga in" })).toBe(show);
    expect(
      screen
        .getByRole("link", { name: "Se filmen: så gör du årsrapporten" })
        .getAttribute("href"),
    ).toBe("/stamboken-online/manual#årsrapport-för-en-besättning");
    cleanup();
  }
});

// #686: the page behind the link after a deploy. The server answers with another build's version.
const newBuild = async () => {
  await import("@/i18n");
  const reload = vi.fn();
  const asked = vi.fn();
  vi.stubGlobal("location", { ...location, hash: location.hash, reload });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      asked(url);
      if (url !== "/stamboken/version.json") throw new Error("offline");
      return Response.json({ version: "ny" });
    }),
  );
  const comeBack = () =>
    act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await new Promise((r) => setTimeout(r));
    });
  return { reload, asked, comeBack };
};
const openReport = async () => {
  const { default: RapportPage } = await import("@/app/(app)/rapport/page");
  fetchApi.mockResolvedValueOnce([
    { code_id: 1, herd: "G9001", year: 2026, login_tip: false },
  ]);
  fetchApi.mockResolvedValueOnce(view({ access: "code", source: "link" }));
  render(await RapportPage({ searchParams: Promise.resolve({}) }));
};
const row = () => screen.queryByText(/^Stamboken har uppdaterats/);

it("an untouched report reloads by itself after a deploy", async () => {
  const { reload } = await newBuild();
  await openReport();
  vi.useFakeTimers();
  document.dispatchEvent(new Event("visibilitychange"));
  await act(() => vi.advanceTimersByTimeAsync(59_000));
  expect(reload).not.toHaveBeenCalled();
  await act(() => vi.advanceTimersByTimeAsync(1_000));
  expect(reload).toHaveBeenCalledTimes(1);
});

it("a report with an answer gets the row instead", async () => {
  const { reload, comeBack } = await newBuild();
  await openReport();
  fireEvent.click(screen.getAllByRole("radio", { name: "Finns kvar" })[0]);
  await comeBack();
  expect(row()).toBeTruthy();
  expect(reload).not.toHaveBeenCalled();
});

it("nothing reloads while the link's token is only in memory", async () => {
  const { reload, asked, comeBack } = await newBuild();
  location.hash = "#1.hemlig";
  await openReport();
  // The exchange fails, as it does mid-deploy: "Försök igen" needs the token.
  expect(
    await screen.findByRole("button", { name: "Försök igen" }),
  ).toBeTruthy();
  await comeBack();
  expect(asked).not.toHaveBeenCalledWith("/stamboken/version.json");
  expect(reload).not.toHaveBeenCalled();
});

// #303: after the round has closed.
it("a closed report shows whom to contact", async () => {
  const { default: RapportPage } = await import("@/app/(app)/rapport/page");
  fetchApi.mockResolvedValueOnce([
    { code_id: 1, herd: "G9001", year: 2026, login_tip: true },
  ]);
  fetchApi.mockResolvedValueOnce(
    view({ access: "code", source: "link", read_only: true }),
  );
  fetchApi.mockResolvedValueOnce([
    { ras: "Gotlandskanin", namn: "Test Kontakt", telefon: "070-000 00 00" },
  ]);
  render(await RapportPage({ searchParams: Promise.resolve({}) }));
  expect(screen.getByText(/Det finns ingen inskickad årsrapport/)).toBeTruthy();
  expect(
    screen.getByRole("link", { name: "070-000 00 00" }).getAttribute("href"),
  ).toBe("tel:0700000000");
  expect(screen.queryByRole("link", { name: /Se filmen|Logga in/ })).toBeNull();
});

it("a session whose link has ended is not told of two hours", async () => {
  const { default: RapportPage } = await import("@/app/(app)/rapport/page");
  fetchApi.mockResolvedValueOnce([]);
  render(await RapportPage({ searchParams: Promise.resolve({}) }));
  expect(
    screen.getByText(
      "Öppna länken i mejlet igen för att komma till årsrapporten.",
    ),
  ).toBeTruthy();
});

it("another herd's link does not show or clear the report opened before it", async () => {
  await import("@/i18n");
  vi.stubGlobal(
    "fetch",
    vi.fn(() => new Promise(() => {})),
  ); // the exchange has not answered yet
  const { default: RapportPage } = await import("@/app/(app)/rapport/page");
  const page = (params: { kod?: string }) => {
    fetchApi.mockResolvedValueOnce([
      { code_id: 1, herd: "G9001", year: 2026, login_tip: false },
    ]);
    fetchApi.mockResolvedValueOnce(
      view({ access: "code", source: "link", read_only: true }),
    );
    fetchApi.mockResolvedValueOnce([]);
    return RapportPage({ searchParams: Promise.resolve(params) });
  };
  // the address after an exchange names its report: shown at once, before any script has run
  expect(renderToString(await page({ kod: "1" }))).toContain("G9001");
  expect(renderToString(await page({}))).not.toContain("G9001");

  const copy = "arsrapport:link:G9001:2026";
  localStorage.setItem(copy, "{}");
  location.hash = "#2.b";
  render(await page({}));
  await waitFor(() => expect(fetch).toHaveBeenCalled());
  expect(document.body.textContent).not.toContain("G9001");
  expect(localStorage.getItem(copy)).toBe("{}");
  localStorage.clear();
});
