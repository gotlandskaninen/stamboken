import "@testing-library/jest-dom/vitest";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { renderWithPickers as render } from "../withPickers";

const registerSale = vi.fn();
const rabbitSales = vi.fn();
const findBuyerMember = vi.fn();
vi.mock("@/lib/mode-context", () => ({ useMode: () => "prod" }));
vi.mock("@/app/(app)/stamboken/(dashboard)/inkorg/actions", () => ({
  registerSale: (...args: unknown[]) => registerSale(...args),
  rabbitSales: (...args: unknown[]) => rabbitSales(...args),
}));
vi.mock("@/components/individual/buyerMemberActions", () => ({
  findBuyerMember: (...args: unknown[]) => findBuyerMember(...args),
}));

import { SalePanel } from "@/app/(app)/stamboken/(dashboard)/inkorg/[id]/SalePanel";
import type { InboxDocument } from "@/app/(app)/stamboken/(dashboard)/inkorg/lib";

beforeAll(async () => {
  await import("@/i18n");
});

afterEach(() => {
  cleanup();
  registerSale.mockReset();
  rabbitSales.mockReset();
  findBuyerMember.mockReset();
});

const doc = {
  id: 31,
  status: "ny",
  mime: "image/jpeg",
  warnings: [],
  duplicates: [],
  doc_type: "bevis",
  cert_format: null,
  rotation: 0,
  straighten: 0,
  mask_rects: null,
  copy_frame: null,
  frame_suggestion: null,
  waiting_for: null,
  interpretation_status: "av",
  proposal: null,
  individual: "G9001-2511",
  has_copy: false,
} as unknown as InboxDocument;

const done = {
  ...doc,
  status: "klar",
  herd_tracking_id: 5,
  second_herd_tracking_id: null,
  first_sale: { herd: "G9002", date: "2026-10-03" },
} as unknown as InboxDocument;

function panel(
  d: InboxDocument = doc,
  props: Partial<React.ComponentProps<typeof SalePanel>> = {},
) {
  rabbitSales.mockResolvedValue({ ok: true, data: { sales: [] } });
  registerSale.mockResolvedValue({ ok: true, data: { document: d } });
  render(
    <SalePanel
      itemId={12}
      doc={d}
      herds={[]}
      canSave
      onDone={vi.fn()}
      {...props}
    />,
  );
}
const type = (label: RegExp | string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const fillDateAndHerd = () => {
  fireEvent.change(screen.getByLabelText(/Säljdatum/, { selector: "input" }), {
    target: { value: "2026-10-03" },
  });
  type(/Köparens besättning/, "G9002");
};
const save = () =>
  screen.getByRole("button", { name: "Spara och nästa" }) as HTMLButtonElement;

describe("a proof with two rabbits (#507)", () => {
  it("sends the second rabbit with the one buyer herd and date", async () => {
    panel();
    fireEvent.click(
      screen.getByRole("button", { name: "+ Kanin 2 på samma bevis" }),
    );
    expect(save().disabled).toBe(true); // an empty second field is not a save of one
    type(/Individnummer, kanin 2/, " g9001-2512 ");
    fillDateAndHerd();
    fireEvent.click(save());
    await waitFor(() => expect(registerSale).toHaveBeenCalled());
    expect(registerSale).toHaveBeenCalledWith(
      12,
      31,
      {
        individual: "G9001-2511",
        herd: "G9002",
        date: "2026-10-03",
        second_individual: "G9001-2512",
      },
      "prod",
    );
  });

  it("sends no second rabbit once its field is removed", async () => {
    panel();
    fireEvent.click(
      screen.getByRole("button", { name: "+ Kanin 2 på samma bevis" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Ta bort kanin 2" }));
    fillDateAndHerd();
    fireEvent.click(save());
    await waitFor(() => expect(registerSale).toHaveBeenCalled());
    expect(registerSale.mock.calls[0][2]).not.toHaveProperty(
      "second_individual",
    );
  });

  it("is not offered for another document type", () => {
    panel({ ...doc, doc_type: "intyg" } as InboxDocument);
    expect(
      screen.queryByRole("button", { name: "+ Kanin 2 på samma bevis" }),
    ).toBeNull();
  });
});

describe("Beviset visar en kanin till (#507)", () => {
  it("saves the second rabbit with the first sale's herd and date", async () => {
    panel(done);
    expect(screen.getByText(/Kaniner på beviset: G9001-2511/)).toBeVisible();
    fireEvent.click(
      screen.getByRole("button", { name: "Beviset visar en kanin till" }),
    );
    type(/Individnummer, kanin 2/, "g9001-2512");
    fireEvent.click(screen.getByRole("button", { name: "Spara kaninen" }));
    await waitFor(() => expect(registerSale).toHaveBeenCalled());
    expect(registerSale).toHaveBeenCalledWith(
      12,
      31,
      { individual: "G9001-2512", herd: "G9002", date: "2026-10-03" },
      "prod",
    );
  });

  it("is hidden where the item cannot be saved in, and once both rabbits are there", () => {
    panel(done, { canSave: false });
    expect(
      screen.queryByRole("button", { name: "Beviset visar en kanin till" }),
    ).toBeNull();
    cleanup();
    panel({
      ...done,
      second_individual: "G9001-2512",
      second_herd_tracking_id: 6,
    } as InboxDocument);
    expect(
      screen.queryByRole("button", { name: "Beviset visar en kanin till" }),
    ).toBeNull();
    expect(
      screen.getByText(/Kaniner på beviset: G9001-2511, G9001-2512/),
    ).toBeVisible();
  });
});

describe("a buyer who is a member without a herd (#507)", () => {
  const chooseMember = () => {
    fireEvent.click(
      screen.getByRole("checkbox", {
        name: "Köparen har ingen besättning i genbanken",
      }),
    );
    fireEvent.click(
      screen.getByRole("radio", { name: "Medlem utan besättning" }),
    );
  };
  const find = async () => {
    type("Medlemsnummer", "123");
    type("Efternamn", "Testsson");
    fireEvent.click(screen.getByRole("button", { name: "Hitta medlemmen" }));
    await screen.findByRole("status");
  };

  it("sends {member} and says where the sale goes", async () => {
    findBuyerMember.mockResolvedValue({
      ok: true,
      items: [{ member_id: 7, name: "Anna T.", herds: [] }],
    });
    panel(doc, { memberLookup: { genebankId: 1, reader: false } });
    fireEvent.change(
      screen.getByLabelText(/Säljdatum/, { selector: "input" }),
      {
        target: { value: "2026-10-03" },
      },
    );
    chooseMember();
    await find();
    expect(findBuyerMember).toHaveBeenCalledWith({
      genebank: 1,
      nummer: "123",
      efternamn: "Testsson",
    });
    expect(
      screen.getByText(
        "Köparen är medlem utan besättning. Försäljningen registreras till Externa djur.",
      ),
    ).toBeVisible();
    await waitFor(() => expect(save().disabled).toBe(false));
    fireEvent.click(save());
    await waitFor(() => expect(registerSale).toHaveBeenCalled());
    expect(registerSale.mock.calls[0][2]).toMatchObject({
      herd: "GX1",
      buyer: { member: 7 },
    });
  });

  it("is blocked for a member with a herd, and offers that herd", async () => {
    findBuyerMember.mockResolvedValue({
      ok: true,
      items: [
        {
          member_id: 7,
          name: "Anna T.",
          herds: [{ genebank_id: 1, herd: "G9002" }],
        },
      ],
    });
    panel(doc, { memberLookup: { genebankId: 1, reader: false } });
    fireEvent.change(
      screen.getByLabelText(/Säljdatum/, { selector: "input" }),
      {
        target: { value: "2026-10-03" },
      },
    );
    chooseMember();
    await find();
    expect(screen.getByText(/Köparen har besättningen G9002\./)).toBeVisible();
    await new Promise((r) => setTimeout(r, 400)); // the rabbit's sales lookup
    expect(save().disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Välj G9002" }));
    expect(
      screen.getByRole("checkbox", {
        name: "Köparen har ingen besättning i genbanken",
      }),
    ).not.toBeChecked();
    expect(screen.getByLabelText(/Köparens besättning/)).toHaveValue("G9002");
  });

  it("gives a reader of the matrikel a search field, not number and surname", async () => {
    findBuyerMember.mockResolvedValue({
      ok: true,
      items: [
        { member_id: 7, name: "Anna Testsson", member_number: 123, herds: [] },
      ],
    });
    panel(doc, { memberLookup: { genebankId: 1, reader: true } });
    chooseMember();
    expect(screen.queryByLabelText("Medlemsnummer")).toBeNull();
    fireEvent.change(screen.getByLabelText(/Namn eller medlemsnummer/), {
      target: { value: "Anna" },
    });
    await waitFor(() =>
      expect(findBuyerMember).toHaveBeenCalledWith({
        genebank: 1,
        search: "Anna",
      }),
    );
    fireEvent.click(await screen.findByText("Anna Testsson (123)"));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Anna Testsson",
    );
  });

  it("lets a household choose among members with the same surname", async () => {
    findBuyerMember.mockResolvedValue({
      ok: true,
      items: [
        { member_id: 7, name: "Anna T.", herds: [] },
        { member_id: 8, name: "Bo T.", herds: [] },
      ],
    });
    panel(doc, { memberLookup: { genebankId: 1, reader: false } });
    chooseMember();
    type("Medlemsnummer", "123");
    type("Efternamn", "Testsson");
    fireEvent.click(screen.getByRole("button", { name: "Hitta medlemmen" }));
    fireEvent.click(await screen.findByRole("radio", { name: "Bo T." }));
    expect(await screen.findByRole("status")).toHaveTextContent("Bo T.");
  });

  it("says so when nobody is found", async () => {
    findBuyerMember.mockResolvedValue({ ok: false, status: 404, detail: "x" });
    panel(doc, { memberLookup: { genebankId: 1, reader: false } });
    chooseMember();
    type("Medlemsnummer", "123");
    type("Efternamn", "Testsson");
    fireEvent.click(screen.getByRole("button", { name: "Hitta medlemmen" }));
    expect(
      await screen.findByText("Ingen medlem hittades med de uppgifterna."),
    ).toBeVisible();
  });

  it("is not offered without a lookup (no signed-in user)", () => {
    panel(doc);
    fireEvent.click(
      screen.getByRole("checkbox", {
        name: "Köparen har ingen besättning i genbanken",
      }),
    );
    expect(
      screen.queryByRole("radio", { name: "Medlem utan besättning" }),
    ).toBeNull();
  });
});

describe("buyers already registered (#507)", () => {
  const sale = (buyer: string) => ({
    ok: true,
    data: {
      sales: [{ herd: "GX1", date: "2026-10-03", kind: "TRANSFER", buyer }],
    },
  });
  const outsideOn2026 = () => {
    fireEvent.change(
      screen.getByLabelText(/Säljdatum/, { selector: "input" }),
      {
        target: { value: "2026-10-03" },
      },
    );
    fireEvent.click(
      screen.getByRole("checkbox", {
        name: "Köparen har ingen besättning i genbanken",
      }),
    );
  };
  const settle = () => new Promise((r) => setTimeout(r, 450));
  const swapLabel =
    "Köparen är medlem i föreningen. Byt kontaktuppgifterna mot medlemmen.";

  it("asks for no buyer when both rabbits' sales have one, and sends none", async () => {
    panel(doc);
    rabbitSales.mockResolvedValue(sale("present"));
    fireEvent.click(
      screen.getByRole("button", { name: "+ Kanin 2 på samma bevis" }),
    );
    type(/Individnummer, kanin 2/, "G9001-2512");
    outsideOn2026();
    await settle();
    expect(rabbitSales).toHaveBeenCalledWith(12, "G9001-2512");
    expect(screen.queryByTestId("sell-buyer")).toBeNull();
    await waitFor(() => expect(save().disabled).toBe(false));
    fireEvent.click(save());
    await waitFor(() => expect(registerSale).toHaveBeenCalled());
    expect(registerSale.mock.calls[0][2]).not.toHaveProperty("buyer");
  });

  it("still asks for the buyer when the second rabbit's sale is not registered", async () => {
    panel(doc);
    rabbitSales.mockImplementation((_id: number, n: string) =>
      Promise.resolve(
        n === "G9001-2511"
          ? sale("present")
          : { ok: true, data: { sales: [] } },
      ),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "+ Kanin 2 på samma bevis" }),
    );
    type(/Individnummer, kanin 2/, "G9001-2512");
    outsideOn2026();
    await settle();
    expect(screen.getByTestId("sell-buyer")).toBeInTheDocument();
  });

  it("lets a reader of the matrikel swap saved contact details for the member", async () => {
    findBuyerMember.mockResolvedValue({
      ok: true,
      items: [
        { member_id: 7, name: "Anna Testsson", member_number: 1, herds: [] },
      ],
    });
    panel(doc, { memberLookup: { genebankId: 1, reader: true } });
    rabbitSales.mockResolvedValue(sale("present"));
    outsideOn2026();
    await settle();
    fireEvent.click(screen.getByRole("checkbox", { name: swapLabel }));
    expect(
      screen.getByText(
        "Kontaktuppgifterna raderas, och försäljningen pekar på medlemmen.",
      ),
    ).toBeVisible();
    expect(save().disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Namn eller medlemsnummer/), {
      target: { value: "Anna" },
    });
    fireEvent.click(await screen.findByText("Anna Testsson (1)"));
    await waitFor(() => expect(save().disabled).toBe(false));
    fireEvent.click(save());
    await waitFor(() => expect(registerSale).toHaveBeenCalled());
    expect(registerSale.mock.calls[0][2].buyer).toEqual({ member: 7 });
  });

  it("offers no swap to others, nor for a sale without contact details", async () => {
    panel(doc, { memberLookup: { genebankId: 1, reader: false } });
    rabbitSales.mockResolvedValue(sale("present"));
    outsideOn2026();
    await settle();
    expect(screen.queryByRole("checkbox", { name: swapLabel })).toBeNull();
    cleanup();
    panel(doc, { memberLookup: { genebankId: 1, reader: true } });
    rabbitSales.mockResolvedValue(sale("none"));
    outsideOn2026();
    await settle();
    expect(screen.queryByRole("checkbox", { name: swapLabel })).toBeNull();
  });
});
