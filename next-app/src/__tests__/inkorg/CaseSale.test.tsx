import "@testing-library/jest-dom/vitest";
import "@/i18n";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ModeProvider } from "@/lib/mode-context";

const saleProposals = vi.fn();
const approveSale = vi.fn();
vi.mock("@/app/(app)/stamboken/(dashboard)/arsrapport/actions", () => ({
  saleProposals: (...a: unknown[]) => saleProposals(...a),
  approveSale: (...a: unknown[]) => approveSale(...a),
  rejectSale: vi.fn(),
}));
const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

import { CaseSale } from "@/app/(app)/stamboken/(dashboard)/inkorg/CaseSale";

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const item = {
  ref_type: "sale_proposal",
  ref_id: 7,
  report_year: 2026,
  genebank_id: 1,
  herd: "G9001",
};
const sale = (id: number, number: string) => ({
  id,
  number,
  name: null,
  to_herd: "G9002",
  buyer: null,
  buyer_not_recorded: false,
  sale_date: "2026-10-03",
  day_known: true,
  buyer_notified_at: null,
  kopanmalan: null,
  kopanmalan_avviker: null,
});
const list = (...forslag: ReturnType<typeof sale>[]) => ({
  ok: true,
  data: { forslag },
});
const view = (closed = false) =>
  render(
    <ModeProvider mode="prod">
      <CaseSale item={item} closed={closed} />
    </ModeProvider>,
  );

describe("CaseSale (#896)", () => {
  it("approves the case's sale and says how many more wait", async () => {
    saleProposals
      .mockResolvedValueOnce(list(sale(7, "G9001-2401"), sale(8, "G9001-2402")))
      .mockResolvedValue(list(sale(8, "G9001-2402")));
    approveSale.mockResolvedValue({ ok: true, data: {} });
    view();
    await screen.findByRole("region", { name: "G9001-2401" });
    expect(screen.queryByRole("region", { name: "G9001-2402" })).toBeNull();
    expect(screen.getByText(/en försäljning till som väntar/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Godkänn" }));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Försäljningen är godkänd.",
    );
    expect(approveSale).toHaveBeenCalledWith(7, "prod");
    expect(refresh).toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Godkänn" })).toBeNull();
  });

  // closed as junk or duplicate with the sale still waiting
  it("offers no decision in a closed case", async () => {
    saleProposals.mockResolvedValue(list(sale(7, "G9001-2401")));
    const { container } = view(true);
    await waitFor(() => expect(saleProposals).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  // another manager approved it: the refresh brings the case back closed
  it("keeps the refusal when the case comes back closed", async () => {
    saleProposals.mockResolvedValue(list(sale(7, "G9001-2401")));
    approveSale.mockResolvedValue({
      ok: false,
      problem: { title: "Konflikt", detail: "Förslaget är redan avgjort." },
    });
    const { rerender } = view();
    fireEvent.click(await screen.findByRole("button", { name: "Godkänn" }));
    await screen.findByRole("alert");
    rerender(
      <ModeProvider mode="prod">
        <CaseSale item={item} closed />
      </ModeProvider>,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("redan avgjort");
    expect(screen.queryByRole("button", { name: "Godkänn" })).toBeNull();
  });

  it("says so when it was decided meanwhile", async () => {
    saleProposals
      .mockResolvedValueOnce(list(sale(7, "G9001-2401")))
      .mockResolvedValue(list());
    approveSale.mockResolvedValue({
      ok: false,
      problem: { title: "Konflikt", detail: "Förslaget är redan avgjort." },
    });
    view();
    fireEvent.click(await screen.findByRole("button", { name: "Godkänn" }));
    expect(await screen.findByText(/väntar inte längre/)).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent("redan avgjort");
    expect(refresh).toHaveBeenCalled();
    await waitFor(() => expect(saleProposals).toHaveBeenCalledTimes(2));
  });
});
