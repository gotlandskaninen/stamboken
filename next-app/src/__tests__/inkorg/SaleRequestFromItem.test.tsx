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
vi.mock("@/app/(app)/stamboken/(dashboard)/inkorg/[id]/forsaljning", () => ({
  createSaleRequest,
}));
vi.mock("@/lib/mode-context", () => ({ useMode: () => "prod" }));
const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

import { SaleRequestFromItem } from "@/app/(app)/stamboken/(dashboard)/inkorg/[id]/SaleRequestFromItem";
import type { HeldElsewhere } from "@/app/(app)/stamboken/(dashboard)/inkorg/lib";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const held = (over: Partial<HeldElsewhere> = {}): HeldElsewhere => ({
  number: "G2-2501",
  name: "Kanel",
  herd: "G9002",
  outside: false,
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

  it("offers no request when one waits, outside the genebank, without a herd or to others", () => {
    const cases: [HeldElsewhere, boolean, string | null, RegExp | null][] = [
      [
        held({ waiting: { id: 5, herd: "G9002" } }),
        true,
        "G9001",
        /väntar på svar från G9002/,
      ],
      [
        held({ herd: "GX1", outside: true }),
        true,
        "G9001",
        /såld utanför genbanken/,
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
