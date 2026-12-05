import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

const createSaleRequest = vi.hoisted(() => vi.fn());
const approveSaleRequest = vi.hoisted(() => vi.fn());
vi.mock("@/app/(app)/stamboken/(dashboard)/min-besattning/actions", () => ({
  approveSaleRequest,
  rejectSaleRequest: vi.fn(),
  findSaleRabbit: vi.fn(),
  sendSaleRequest: vi.fn(),
}));
vi.mock("@/app/(app)/stamboken/(dashboard)/inkorg/[id]/forsaljning", () => ({
  createSaleRequest,
}));
vi.mock("@/lib/mode-context", () => ({ useMode: () => "prod" }));
const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

import {
  EscalatedSaleCard,
  SaleRequestFromItem,
} from "@/app/(app)/stamboken/(dashboard)/inkorg/[id]/SaleRequestFromItem";
import type {
  EscalatedSale,
  HeldElsewhere,
} from "@/app/(app)/stamboken/(dashboard)/inkorg/lib";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const held = (over: Partial<HeldElsewhere> = {}): HeldElsewhere => ({
  number: "G2-2501",
  name: "Kanel",
  herd: "G9002",
  waiting: null,
  ...over,
});

const show = (
  h: HeldElsewhere,
  canAsk = true,
  buyer: string | null = "G9001",
) =>
  render(
    <SaleRequestFromItem
      itemId={12}
      documentId={31}
      held={h}
      buyer={buyer}
      canAsk={canAsk}
    />,
  );

describe("SaleRequestFromItem (#374)", () => {
  it("says where the rabbit is, and the handler sends the request", async () => {
    createSaleRequest.mockResolvedValue({ ok: true, data: { id: 5 } });
    show(held());
    expect(
      screen.getByText(
        "G2-2501 Kanel finns redan i Stamboken hos besättning G9002.",
      ),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Skapa försäljningsbegäran" }),
    );
    const send = screen.getByRole("button", { name: "Skicka begäran" });
    expect(send).toBeDisabled(); // no date yet
    expect(screen.getByText(/försäljningen till G9001/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Säljdatum"), {
      target: { value: "2026-06-01" },
    });
    fireEvent.click(send);
    await waitFor(() =>
      expect(createSaleRequest).toHaveBeenCalledWith(
        12,
        31,
        "G2-2501",
        "G9002",
        "G9001",
        "2026-06-01",
        "prod",
      ),
    );
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it("shows the API's refusal", async () => {
    createSaleRequest.mockResolvedValue({
      ok: false,
      problem: {
        status: 409,
        title: "Conflict",
        detail: "Kaninen har bytt besättning. Ladda om posten.",
      },
    });
    show(held());
    fireEvent.click(
      screen.getByRole("button", { name: "Skapa försäljningsbegäran" }),
    );
    fireEvent.change(screen.getByLabelText("Säljdatum"), {
      target: { value: "2026-06-01" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Skicka begäran" }));
    expect(
      await screen.findByText("Kaninen har bytt besättning. Ladda om posten."),
    ).toBeInTheDocument();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("asks for a rabbit sold outside the genebank too: genbanksansvarig answers (step 3)", () => {
    show(held({ herd: "GX1" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Skapa försäljningsbegäran" }),
    );
    expect(
      screen.getByText(/begäran går till genbanksansvarig, som godkänner/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/GX1 får en notis/)).not.toBeInTheDocument();
  });

  it("offers no request when one waits, without a herd or to others", () => {
    const cases: [HeldElsewhere, boolean, string | null, RegExp | null][] = [
      [
        held({ waiting: { id: 5, herd: "G9002" } }),
        true,
        "G9001",
        /begäran till G9002 väntar på svar/,
      ],
      [held(), true, null, /Välj postens besättning/],
      [held(), false, "G9001", null],
    ];
    for (const [h, canAsk, buyer, text] of cases) {
      show(h, canAsk, buyer);
      expect(
        screen.queryByRole("button", { name: "Skapa försäljningsbegäran" }),
      ).not.toBeInTheDocument();
      if (text) expect(screen.getByText(text)).toBeInTheDocument();
      cleanup();
    }
  });
});

describe("EscalatedSaleCard (#374 step 3)", () => {
  const sale = (over: Partial<EscalatedSale> = {}): EscalatedSale => ({
    id: 7,
    number: "G2-2501",
    name: "Kanel",
    sale_date: "2026-06-01",
    state: "vantar",
    reason: null,
    herd: "G9001",
    holder_name: "Anna Andersson",
    created_at: "2026-06-02T10:00:00+00:00",
    escalated: true,
    seller: "G9002",
    why: "Säljaren har inte svarat på 14 dagar.",
    decides: true,
    ...over,
  });

  it("lets the manager answer in the seller's place", async () => {
    approveSaleRequest.mockResolvedValue({
      success: true,
      data: { state: "godkand" },
    });
    render(<EscalatedSaleCard sale={sale()} />);
    expect(
      screen.getByText("Säljaren har inte svarat på 14 dagar."),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Svara i säljarens ställe" }),
    );
    expect(
      screen.getByText(/Du svarar i säljarens ställe/),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Godkänn försäljningen" }),
    );
    await waitFor(() =>
      expect(approveSaleRequest).toHaveBeenCalledWith(7, "2026-06-01", "prod"),
    );
  });

  it("offers no answer to others, nor once decided", () => {
    for (const [over, text] of [
      [{ decides: false }, "Genbanksansvarig svarar på begäran."],
      [{ state: "godkand" as const, decides: false }, "Begäran är avgjord."],
    ] as const) {
      render(<EscalatedSaleCard sale={sale(over)} />);
      expect(screen.getByText(text)).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "Svara i säljarens ställe" }),
      ).not.toBeInTheDocument();
      cleanup();
    }
  });
});
