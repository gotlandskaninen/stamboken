import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ModeProvider, useMode } from "@/lib/mode-context";
import { useUser } from "@/lib/user-context";
import type { Mode } from "@/lib/mode";

const mocks = vi.hoisted(() => ({
  cookie: "prod",
  refresh: vi.fn(),
  fetchApi: vi.fn(),
  getUser: vi.fn(),
  session: { kind: "ok", user: { v2_prod_access: false } },
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => ({ value: mocks.cookie }) }),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
  notFound: vi.fn(),
  redirect: vi.fn(),
}));
vi.mock("@/lib/api", async (original) => ({
  ...(await original<object>()),
  fetchApi: mocks.fetchApi,
}));
vi.mock("@/lib/auth", () => ({
  getUser: mocks.getUser,
  requireDashboardSession: async () => mocks.session,
}));
vi.mock("@/lib/inkorg-server", () => ({ getInboxCount: async () => ({}) }));
vi.mock("@/app/(app)/stamboken/(dashboard)/arsrapport/ReportForm", () => ({
  ReportForm: ({ env }: { env: string }) => <p>rapport {env}</p>,
}));
vi.mock(
  "@/app/(app)/stamboken/(dashboard)/arsrapport/[herd]/[year]/PaperEntry",
  () => ({ PaperEntry: ({ env }: { env: string }) => <p>rapport {env}</p> }),
);
vi.mock("@/app/(app)/client-providers", () => ({
  ClientProviders: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("@/app/(app)/stamboken/(dashboard)/dashboard-shell", () => ({
  DashboardShell: function Shell() {
    return (
      <p>
        {useMode()} {String(useUser().v2_prod_access)}
      </p>
    );
  },
}));

beforeEach(() => {
  mocks.fetchApi.mockImplementation(async (path: string) =>
    path.endsWith("/mina") ? { reports: [] } : { year: 2025, item: { id: 7 } },
  );
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

// #690: another tab switched, and this one opened the report. Its layout still says testmiljön while the page and its
// saves are riktiga stamboken's.
it.each([
  ["the member's report", {}],
  ["the paper form", { post: "7" }],
])("%s shows only under its own environment", async (_, search) => {
  const { default: Page } = await import(
    "@/app/(app)/stamboken/(dashboard)/arsrapport/[herd]/[year]/page"
  );
  const show = async (layout: Mode) =>
    render(
      <ModeProvider mode={layout}>
        {await Page({
          params: Promise.resolve({ herd: "G9001", year: "2025" }),
          searchParams: Promise.resolve(search),
        })}
      </ModeProvider>,
    );
  mocks.cookie = "prod";
  await show("demo");
  expect(screen.queryByText(/rapport/)).toBeNull();
  expect(mocks.refresh).toHaveBeenCalled();
  cleanup();
  await show("prod");
  expect(screen.getByText("rapport prod")).toBeTruthy();
});

// The copy in testmiljön is last night's: access given today must still show the way back.
it.each([
  ["given today", { v2_prod_access: true }, "demo true"],
  ["not given", { v2_prod_access: false }, "demo false"],
  ["unknown, production does not answer", null, "demo false"],
])("access in testmiljön is production's: %s", async (_, real, text) => {
  mocks.cookie = "demo";
  mocks.getUser.mockResolvedValue(real);
  const { default: Layout } = await import(
    "@/app/(app)/stamboken/(dashboard)/layout"
  );
  render(await Layout({ children: null }));
  expect(screen.getByText(text)).toBeTruthy();
  expect(mocks.getUser).toHaveBeenCalledWith(true);
});
