import "@testing-library/jest-dom/vitest";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import ApplicationDetailPage from "@/app/(app)/medlem/ansokningar/[id]/page";
import ApplicationsPage from "@/app/(app)/medlem/ansokningar/page";
import MembershipsListPage from "@/app/(app)/medlem/matrikel/page";
import StatisticsPage from "@/app/(app)/medlem/statistik/page";
import { ApiError } from "@/lib/api";

const { fetchApi } = vi.hoisted(() => ({ fetchApi: vi.fn() }));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  fetchApi,
}));
vi.mock("@/lib/auth", () => ({ getUser: vi.fn() }));

afterEach(cleanup);

const pages = [
  [
    "matrikel",
    () => MembershipsListPage({ searchParams: Promise.resolve({}) }),
  ],
  ["ansokningar", () => ApplicationsPage()],
  [
    "ansokningar/[id]",
    () => ApplicationDetailPage({ params: Promise.resolve({ id: "1" }) }),
  ],
  ["statistik", () => StatisticsPage()],
] as const;

it.each(pages)(
  "%s says the reader lacks permission on 403",
  async (_, page) => {
    fetchApi.mockRejectedValue(
      new ApiError({ status: 403, title: "Åtkomst nekad", detail: "Nej" }),
    );
    render(await page());
    expect(
      screen.getByText(/Du har ingen behörighet till matrikeln/),
    ).toBeInTheDocument();
  },
);

it.each(pages)("%s still lets other errors through", async (_, page) => {
  fetchApi.mockRejectedValue(
    new ApiError({ status: 500, title: "Fel", detail: "Trasigt" }),
  );
  await expect(page()).rejects.toThrow("Trasigt");
});
