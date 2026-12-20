import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

const { fetchApi } = vi.hoisted(() => ({ fetchApi: vi.fn() }));
vi.mock("@/lib/api", () => ({ fetchApi }));
vi.mock("@/app/(app)/stamboken/(dashboard)/admin/_lib/requireAdmin", () => ({
  requireHerdAdmin: vi.fn(),
}));
vi.mock(
  "@/app/(app)/stamboken/(dashboard)/admin/_lib/requireAdminProdMode",
  () => ({ requireAdminProdMode: vi.fn() }),
);
vi.mock("@/app/(app)/stamboken/(dashboard)/admin/kopare/BuyerList", () => ({
  BuyerList: () => <p>listan</p>,
}));

import BuyersPage from "@/app/(app)/stamboken/(dashboard)/admin/kopare/page";

afterEach(cleanup);

describe("Köpare (#618)", () => {
  it("says it searches buyers already registered and where a rabbit is sold", async () => {
    render(await BuyersPage({ searchParams: Promise.resolve({}) }));
    expect(
      screen.getByText(/Här söker du bland köpare som redan finns\./),
    ).toHaveTextContent(
      "En kanin säljer du på kaninens sida: ⋮ Fler åtgärder → Sälj individ.",
    );
  });

  it("asks for a date range as Sålda mellan, with a name for each field", async () => {
    fetchApi.mockResolvedValue({ buyers: [], truncated: false });
    render(
      await BuyersPage({
        searchParams: Promise.resolve({ date_from: "2026-01-01" }),
      }),
    );
    expect(screen.getByRole("group", { name: "Sålda mellan" })).toBeVisible();
    expect(screen.getByLabelText("Sålda mellan, från och med")).toHaveValue(
      "2026-01-01",
    );
    expect(screen.getByLabelText("Sålda mellan, till och med")).toHaveValue("");
    expect(screen.queryByText("Såld från")).toBeNull();
    expect(screen.getByLabelText("Namn eller ort")).toHaveClass("sb-input");
  });
});
