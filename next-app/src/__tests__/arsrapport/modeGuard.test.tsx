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
  access: vi.fn(),
  session: { kind: "ok", user: { v2_prod_access: false } },
}));
vi.mock("@/lib/films-server", () => ({ hasReportFilm: async () => false }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => ({ value: mocks.cookie }) }),
  headers: async () => new Headers({ host: "example.test" }),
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
  hasProdAccess: mocks.access,
  requireDashboardSession: async () => mocks.session,
  requireUser: async () => mocks.session.user,
}));
vi.mock("@/lib/inkorg-server", () => ({
  getMenuCount: async () => ({}),
  getNeedsYou: async () => null,
}));
vi.mock("@/app/(app)/stamboken/(dashboard)/arsrapport/ReportForm", () => ({
  ReportForm: ({ env }: { env: string }) => <p>rapport {env}</p>,
}));
vi.mock(
  "@/app/(app)/stamboken/(dashboard)/arsrapport/[herd]/[year]/PaperEntry",
  () => ({ PaperEntry: ({ env }: { env: string }) => <p>rapport {env}</p> }),
);
vi.mock(
  "@/app/(app)/stamboken/(dashboard)/min-besattning/min-besattning-content",
  () => ({ default: () => <p>besättningen</p> }),
);
vi.mock(
  "@/app/(app)/stamboken/(dashboard)/admin/_components/AdminTabs",
  () => ({
    AdminTabs: () => null,
  }),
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

const PROD_ONLY = { is_admin: true, is_owner: ["G9001"], v2_prod_access: true };
it("the admin pages show only under riktiga stamboken", async () => {
  mocks.cookie = "prod";
  mocks.getUser.mockResolvedValue(PROD_ONLY);
  const { default: Admin } = await import(
    "@/app/(app)/stamboken/(dashboard)/admin/layout"
  );
  const show = async (layout: Mode) =>
    render(
      <ModeProvider mode={layout}>
        {await Admin({ children: <p>editor</p> })}
      </ModeProvider>,
    );
  await show("demo");
  expect(screen.queryByText("editor")).toBeNull();
  expect(screen.queryByText("Adminpanel")).toBeNull();
  cleanup();
  await show("prod");
  expect(screen.getByText("editor")).toBeTruthy();
});

// Its rows are deleted and changed by id, and an id is another mating in the other environment.
it("Min besättning shows only under the environment of its rows", async () => {
  mocks.cookie = "demo";
  mocks.getUser.mockResolvedValue(PROD_ONLY);
  mocks.fetchApi.mockResolvedValue({ breedings: [], reports: [] });
  const { default: Page } = await import(
    "@/app/(app)/stamboken/(dashboard)/min-besattning/page"
  );
  const show = async (layout: Mode) =>
    render(
      <ModeProvider mode={layout}>
        {await Page({ searchParams: Promise.resolve({ tab: "breeding" }) })}
      </ModeProvider>,
    );
  await show("prod");
  expect(screen.queryByText("besättningen")).toBeNull();
  cleanup();
  await show("demo");
  expect(screen.getByText("besättningen")).toBeTruthy();
});

it.each(["(dashboard)", "medlem"])(
  "the layout of %s has production's access, not the copy's",
  async (which) => {
    mocks.cookie = "demo";
    mocks.access.mockResolvedValue(true);
    const { default: Layout } =
      which === "medlem"
        ? await import("@/app/(app)/medlem/layout")
        : await import("@/app/(app)/stamboken/(dashboard)/layout");
    render(await Layout({ children: null }));
    expect(screen.getByText("demo true")).toBeTruthy();
  },
);
