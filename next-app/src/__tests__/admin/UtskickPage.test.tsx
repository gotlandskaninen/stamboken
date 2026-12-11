import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

const { fetchApi } = vi.hoisted(() => ({ fetchApi: vi.fn() }));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  fetchApi,
}));
vi.mock("@/app/(app)/stamboken/(dashboard)/admin/_lib/requireAdmin", () => ({
  requireHerdAdmin: vi.fn(),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import UtskickPage from "@/app/(app)/stamboken/(dashboard)/admin/utskick/page";

const row = (id: number, status: string, gmail_url?: string) => ({
  id,
  kind: "ansokan.mottagen",
  status,
  recipient: "Test Sökande",
  attempts: 1,
  last_error: null,
  created_at: "2026-12-09T10:00:00+00:00",
  ...(gmail_url ? { gmail_url } : {}),
});

beforeEach(() => fetchApi.mockReset());
afterEach(cleanup);

it("links a mail that went out to its copy in Gmail, in a new tab (#455)", async () => {
  const url =
    "https://mail.google.com/mail/?authuser=stamboken%40example.org#search/in%3Aanywhere%20rfc822msgid%3Amail-1.ab%40example.org";
  fetchApi.mockResolvedValue({
    alarms: [],
    last_run_at: null,
    paused_until: null,
    last_sent_at: null,
    items: [row(1, "sent", url), row(2, "queued")],
  });
  render(await UtskickPage({ searchParams: Promise.resolve({}) }));
  const links = screen.getAllByRole("link", { name: "Visa i Gmail" });
  expect(links).toHaveLength(1); // the queued mail has none: the API gives no gmail_url
  expect(links[0]).toHaveAttribute("href", url);
  expect(links[0]).toHaveAttribute("target", "_blank");
  expect(links[0]).toHaveAttribute("rel", "noopener noreferrer");
  expect(screen.getByRole("button", { name: "Stoppa" })).toBeInTheDocument();
});
