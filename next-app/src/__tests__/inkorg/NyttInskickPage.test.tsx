import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

import "@/i18n";

let user: { is_owner: string[]; inactive_herds?: string[] };
vi.mock("@/lib/auth", () => ({ requireUser: async () => user }));
vi.mock("@/lib/inkorg-server", () => ({
  getInboxCount: async () => ({ works_in_queue: false }),
  searchableHerds: vi.fn(),
}));
vi.mock("@/lib/mode-context", () => ({ useMode: () => "prod" }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/components/SnackbarProvider", () => ({
  useSnackbar: () => ({ showSnackbar: vi.fn() }),
}));
vi.mock("@/app/(app)/stamboken/(dashboard)/inskick/ny/actions", () => ({
  uploadIntyg: vi.fn(),
}));
vi.mock("@/components/shell/Masthead", () => ({ Masthead: () => null }));

import NyttInskickPage from "@/app/(app)/stamboken/(dashboard)/inskick/ny/page";

const open = async (herd?: string) =>
  render(await NyttInskickPage({ searchParams: Promise.resolve({ herd }) }));

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe("Ladda upp intyg: which herds are offered", () => {
  it("leaves out inactive herds", async () => {
    user = { is_owner: ["G1", "G2", "M3"], inactive_herds: ["G1"] };
    await open();
    const options = screen.getAllByRole("option").map((o) => o.textContent);
    expect(options).toEqual([
      "Välj besättning",
      "G2 – Gotlandskanin",
      "M3 – Mellerudskanin",
    ]);
  });

  it("ignores ?herd= for an inactive herd", async () => {
    user = { is_owner: ["G1", "G2", "M3"], inactive_herds: ["G1"] };
    await open("G1");
    expect(screen.getByLabelText("Besättning")).toHaveValue("");
    cleanup();
    await open("M3");
    expect(screen.getByLabelText("Besättning")).toHaveValue("M3");
  });

  it("keeps the list as it is when every herd is inactive", async () => {
    user = { is_owner: ["G1", "M3"], inactive_herds: ["G1", "M3"] };
    await open();
    expect(screen.getAllByRole("option")).toHaveLength(3);
  });
});
