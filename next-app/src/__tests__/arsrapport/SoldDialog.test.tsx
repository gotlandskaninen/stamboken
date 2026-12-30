import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import "@/i18n"; // BuyerFields' labels
import {
  HerdPicker,
  SoldDialog,
} from "@/app/(app)/stamboken/(dashboard)/arsrapport/SoldDialog";
import type {
  BodyEntry,
  RabbitView,
  SaldState,
} from "@/app/(app)/stamboken/(dashboard)/arsrapport/lib";

afterEach(cleanup);

const KEPT_TEXT =
  "Köparen finns sparad. Lämna fälten tomma om köparen är rätt, eller skriv en ny köpare.";
const ON_SEND_TEXT =
  "Köparens uppgifter sparas när du skickar rapporten, inte innan.";

function dialog(
  existing: SaldState | null,
  onSave = vi.fn(),
  canSell = true,
  submitted: BodyEntry["sald"] | null = null,
  rabbit?: Partial<RabbitView>,
  year = 2025,
) {
  render(
    <SoldDialog
      open
      number="M9007-2412"
      year={year}
      genebankId={2}
      ownHerd="M9007"
      loadHerds={() => new Promise(() => {})} // never answers
      existing={existing}
      submitted={submitted}
      rabbit={rabbit}
      canSell={canSell}
      addressRequired
      onSave={onSave}
      onClose={vi.fn()}
    />,
  );
  return onSave;
}

describe("the photos at a sale (#841)", () => {
  it.each([
    ["G9002", 2, true],
    ["G9002", 0, false],
    [null, 2, false],
  ] as const)("to %s with %i photos", (herd, photos, says) => {
    dialog(
      { till: herd ?? "utanfor", ar: 2025, manad: 10, dag: 3, kopare: null },
      vi.fn(),
      true,
      null,
      { photos },
    );
    expect(!!screen.queryByText(/följer med till den nya ägaren/)).toBe(says);
  });
});

describe("an older rabbit's sale (#541)", () => {
  it("offers the years from firstYear to the year after the report's", () => {
    render(
      <SoldDialog
        open
        number="G9001-2101"
        year={2025}
        firstYear={2021}
        genebankId={1}
        ownHerd="G9001"
        loadHerds={() => new Promise(() => {})}
        existing={null}
        submitted={null}
        canSell
        addressRequired
        onSave={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    const years = [
      ...(screen.getByLabelText("År") as HTMLSelectElement).options,
    ].map((o) => o.value);
    expect(years).toEqual(["2021", "2022", "2023", "2024", "2025", "2026"]);
  });
});

const save = () =>
  fireEvent.click(screen.getByRole("button", { name: "Spara försäljningen" }));

// The buyer is asked first how they are recorded (#273: "Har köparen e-post?" before 2027), then
// the name, town, address and e-mail each say what is missing, at the field.
function expectBuyerAsked() {
  expect(screen.getByText("Välj om köparen har e-post.")).toBeTruthy();
  expect(screen.queryByLabelText(/Köparens namn/)).toBeNull();
  expect(document.activeElement).toBe(
    screen.getByRole("radio", { name: "Ja" }),
  ); // the refused choice takes the focus
  fireEvent.click(screen.getByRole("radio", { name: "Ja" }));
  for (const [field, text] of [
    [screen.getByLabelText(/Köparens namn/), "Skriv köparens namn."],
    [screen.getByLabelText(/^Postort/), "Skriv köparens postort."],
    [screen.getByLabelText(/^Gatuadress/), "Skriv köparens gatuadress."],
    [
      screen.getByLabelText(/^Postnummer/),
      "Skriv köparens postnummer, till exempel 623 55.",
    ],
    [screen.getByLabelText(/^E-post/), "Skriv köparens e-post."],
  ] as const) {
    expect(field.getAttribute("aria-invalid")).toBe("true");
    const described = field.getAttribute("aria-describedby") ?? "";
    expect(document.getElementById(described)?.textContent).toBe(text);
  }
}

const typeEpostBuyer = () => {
  for (const [label, value] of [
    [/Köparens namn/, "Ola Köpare"],
    [/^Postort/, "Visby"],
    [/^Gatuadress/, "Testgatan 1"],
    [/^Postnummer/, "623 55"],
    [/^E-post/, "ola@example.invalid"],
  ] as const)
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
};

describe("SoldDialog", () => {
  it("gives the herd picker the member look, and leaves other pickers as they are", () => {
    dialog(null);
    expect(screen.getByTestId("herd-picker").className).toContain(
      "memberFields",
    );
    cleanup();
    render(
      <HerdPicker
        genebankId={2}
        ownHerd="M9007"
        loadHerds={async () => ({ success: true as const, herds: [] })}
        label="Säljarens besättning"
        value=""
        onChange={() => {}}
      />,
    );
    expect(screen.getByTestId("herd-picker").className).not.toContain(
      "memberFields",
    );
  });

  it("shows every refusal at its field at once, and focuses the first", () => {
    const onSave = dialog(null);
    const month = screen.getByLabelText("Månad");
    expect(month.getAttribute("aria-invalid")).toBe("false"); // nothing before Spara
    save();
    expect(onSave).not.toHaveBeenCalled();
    const herd = screen.getByLabelText("Köparens besättning");
    expect(herd.getAttribute("aria-invalid")).toBe("true");
    expect(
      document.getElementById(herd.getAttribute("aria-describedby") ?? "")
        ?.textContent,
    ).toBe("Välj en besättning i genbanken, eller Utanför genbanken.");
    expect(month.getAttribute("aria-invalid")).toBe("true");
    expect(
      document.getElementById(month.getAttribute("aria-describedby") ?? "")
        ?.textContent,
    ).toBe("Välj månad.");
    expect(document.activeElement).toBe(herd);
    fireEvent.change(month, { target: { value: "6" } });
    expect(screen.queryByText("Välj månad.")).toBeNull(); // gone once chosen
    expect(month.getAttribute("aria-invalid")).toBe("false");
  });

  it("saves a changed sale to a herd at once, before the herd list has arrived", () => {
    const onSave = dialog({
      till: "M9001",
      ar: 2025,
      manad: 12,
      dag: 31,
      kopare: null,
    });
    save();
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ till: "M9001", ar: 2025, manad: 12, dag: 31 }),
    );
  });

  it("takes the buyer outside the genebank in BuyerFields, with the buyer's yes (a bevis, from 2028)", () => {
    const onSave = dialog(null, vi.fn(), true, null, undefined, 2028);
    fireEvent.click(screen.getByLabelText("Utanför genbanken"));
    expect(screen.getByTestId("sell-buyer").className).toContain(
      "memberFields",
    ); // the member's larger fields
    fireEvent.click(screen.getByRole("radio", { name: "Ja" })); // the way without a bevis stays open (#501)
    expect(screen.getByText(ON_SEND_TEXT)).toBeTruthy();
    expect(screen.queryByText(/Ge köparen försäljningsbeviset/)).toBeNull(); // the sale has happened
    expect(screen.queryByLabelText(/E-post/)).toBeNull(); // only with a yes
    fireEvent.change(screen.getByLabelText(/Köparens namn/), {
      target: { value: "Ola Köpare" },
    });
    fireEvent.change(screen.getByLabelText(/^Postort/), {
      target: { value: "Visby" },
    });
    fireEvent.change(screen.getByLabelText(/^Gatuadress/), {
      target: { value: "Testgatan 1" },
    });
    fireEvent.change(screen.getByLabelText(/^Postnummer/), {
      target: { value: "623 55" },
    });
    fireEvent.click(
      screen.getByLabelText(
        "Köparen har kryssat ja: föreningen får kontakta köparen om medlemskap",
      ),
    );
    fireEvent.change(screen.getByLabelText(/E-post/), {
      target: { value: "ola@example.invalid" },
    });
    fireEvent.change(screen.getByLabelText("Månad"), {
      target: { value: "6" },
    });
    save();
    expect(onSave).toHaveBeenCalledWith({
      till: "utanfor",
      ar: 2028,
      manad: 6,
      dag: null,
      kopare: {
        name: "Ola Köpare",
        town: "Visby",
        postal_address: "Testgatan 1, 623 55 Visby",
        contact_consent: false,
        membership_optin: true,
        email: "ola@example.invalid",
      },
    });
  });

  it("takes the e-mail buyer for the association's notice before 2027", () => {
    const onSave = dialog(null);
    fireEvent.click(screen.getByLabelText("Utanför genbanken"));
    expect(screen.getByText("Har köparen e-post?")).toBeTruthy();
    expect(screen.queryByLabelText(/Köparens namn/)).toBeNull(); // not before the choice
    fireEvent.click(screen.getByRole("radio", { name: "Ja" }));
    expect(screen.queryByRole("checkbox")).toBeNull(); // no consent boxes
    typeEpostBuyer();
    fireEvent.change(screen.getByLabelText("Månad"), {
      target: { value: "6" },
    });
    save();
    expect(onSave).toHaveBeenCalledWith({
      till: "utanfor",
      ar: 2025,
      manad: 6,
      dag: null,
      kopare: {
        name: "Ola Köpare",
        town: "Visby",
        postal_address: "Testgatan 1, 623 55 Visby",
        email: "ola@example.invalid",
        notice_only: true,
      },
    });
  });

  it("refuses a 2027 sale without a reason at the reason field, and keeps what was typed (#501)", () => {
    const onSave = dialog(null, vi.fn(), true, null, undefined, 2027);
    fireEvent.click(screen.getByLabelText("Utanför genbanken"));
    fireEvent.click(
      screen.getByRole("radio", { name: "Nej, men köparen har e-post" }),
    );
    typeEpostBuyer();
    fireEvent.change(screen.getByLabelText("Månad"), {
      target: { value: "1" },
    });
    save();
    expect(onSave).not.toHaveBeenCalled();
    expect(
      screen.getByText("Välj varför försäljningsbeviset saknas."),
    ).toBeTruthy();
    fireEvent.change(
      screen.getByLabelText(/Varför saknas försäljningsbeviset/),
      {
        target: { value: "aldrig_skrivet" },
      },
    );
    expect(screen.queryByText("Köparen ville inte lämna uppgifter")).toBeNull(); // the buyer gave details (#517)
    save();
    expect(onSave.mock.calls[0][0].kopare).toMatchObject({
      email: "ola@example.invalid",
      no_proof_reason: "aldrig_skrivet",
    });
  });

  it("keeps the buyer's details when the user switches from 'no e-mail, would not' to e-mail (#517)", () => {
    const onSave = dialog(null, vi.fn(), true, null, undefined, 2027);
    fireEvent.click(screen.getByLabelText("Utanför genbanken"));
    fireEvent.click(
      screen.getByRole("radio", {
        name: "Nej, och köparen har ingen e-post: såld utanför genbanken",
      }),
    );
    fireEvent.change(
      screen.getByLabelText(/Varför saknas försäljningsbeviset/),
      { target: { value: "ville_inte" } },
    );
    fireEvent.click(
      screen.getByRole("radio", { name: "Nej, men köparen har e-post" }),
    );
    typeEpostBuyer();
    fireEvent.change(screen.getByLabelText("Månad"), {
      target: { value: "1" },
    });
    save();
    expect(onSave).not.toHaveBeenCalled(); // the stale reason no longer counts, so it asks again
    expect(
      screen.getByText("Välj varför försäljningsbeviset saknas."),
    ).toBeTruthy();
    expect(
      (screen.getByLabelText(/Köparens namn/) as HTMLInputElement).value,
    ).toBe("Ola Köpare");
  });

  it("saves a sale outside the genebank with no buyer kept when the buyer has no e-mail", () => {
    const onSave = dialog(null);
    fireEvent.click(screen.getByLabelText("Utanför genbanken"));
    fireEvent.click(
      screen.getByRole("radio", { name: "Nej, såld utanför genbanken" }),
    );
    expect(screen.queryByLabelText(/Köparens namn/)).toBeNull();
    fireEvent.change(screen.getByLabelText("Månad"), {
      target: { value: "6" },
    });
    save();
    expect(onSave).toHaveBeenCalledWith({
      till: "utanfor",
      ar: 2025,
      manad: 6,
      dag: null,
      kopare: { not_recorded: true },
    });
  });

  it("says a kept buyer is saved, and keeps its id when the fields stay empty", () => {
    const kept: SaldState = {
      till: "utanfor",
      ar: 2025,
      manad: 10,
      dag: 10,
      kopare: null,
      kopare_id: 7,
    };
    const onSave = dialog(kept, vi.fn(), true, null, {
      kept_buyer_date: "2025-10-10",
    });
    expect(screen.getByText(KEPT_TEXT)).toBeTruthy();
    expect(screen.queryByText(/sparas inte i rapporten/)).toBeNull();
    expect(screen.queryByText(ON_SEND_TEXT)).toBeNull(); // not beside "finns sparad"
    save();
    expect(onSave).toHaveBeenCalledWith({ ...kept });
    onSave.mockClear();
    fireEvent.change(screen.getByLabelText("Månad"), {
      target: { value: "11" },
    });
    save();
    expect(onSave).not.toHaveBeenCalled();
    expectBuyerAsked();
  });

  it("changes the date of a sale with an erased buyer without asking for their details", () => {
    const sale = {
      till: "utanfor",
      ar: 2025,
      manad: 10,
      dag: 10,
      kopare: null,
    };
    const onSave = dialog(sale, vi.fn(), true, null, { buyer_removed: true });
    fireEvent.change(screen.getByLabelText("Månad"), {
      target: { value: "11" },
    });
    expect(screen.queryByLabelText(/Köparens namn/)).toBeNull();
    save();
    expect(onSave).toHaveBeenCalledWith({ ...sale, manad: 11 });
  });

  it("asks for a new buyer when only an earlier sale's buyer was erased", () => {
    const sale = {
      till: "utanfor",
      ar: 2025,
      manad: 10,
      dag: 10,
      kopare: null,
    };
    const onSave = dialog(sale, vi.fn(), true, null, {
      removed_buyer_dates: ["2025-10-10"],
    });
    expect(screen.queryByLabelText(/Köparens namn/)).toBeNull();
    fireEvent.change(screen.getByLabelText("Månad"), {
      target: { value: "11" },
    });
    save();
    expect(onSave).not.toHaveBeenCalled();
    expectBuyerAsked();
  });

  it("refuses half an address in a correction, and takes an empty one (#840)", () => {
    const sale = { till: "utanfor", ar: 2028, manad: 10, dag: 10 };
    const onSave = dialog({ ...sale, kopare: null }, vi.fn(), true, null, {
      registered_buyer_date: "2028-10-10",
    });
    fireEvent.click(screen.getByRole("radio", { name: "Ja" }));
    fireEvent.change(screen.getByLabelText(/Köparens namn/), {
      target: { value: "Ola Köpare" },
    });
    fireEvent.change(screen.getByLabelText(/^Postort/), {
      target: { value: "Visby" },
    });
    fireEvent.change(screen.getByLabelText(/^Postnummer/), {
      target: { value: "621 41" },
    });
    save();
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByText("Skriv köparens gatuadress.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/^Postnummer/), {
      target: { value: "" },
    });
    save();
    expect(onSave.mock.calls[0][0].kopare).not.toHaveProperty("postal_address");
  });

  it("requires a replacement buyer's address on a pending proposal", () => {
    const sale = { till: "utanfor", ar: 2025, manad: 10, dag: 10 };
    const onSave = dialog({ ...sale, kopare: null }, vi.fn(), true, sale);
    fireEvent.click(screen.getByRole("radio", { name: "Ja" }));
    fireEvent.change(screen.getByLabelText(/Köparens namn/), {
      target: { value: "Ola Köpare" },
    });
    fireEvent.change(screen.getByLabelText(/^Postort/), {
      target: { value: "Visby" },
    });
    save();
    expect(screen.getByText("Skriv köparens gatuadress.")).toBeTruthy();
    expect(screen.getByText("Skriv köparens e-post.")).toBeTruthy();
    expect(onSave).not.toHaveBeenCalled();
  });

  it("asks a role whose sale is a proposal to type the buyer, as a kept one is not theirs", () => {
    const kept: SaldState = {
      till: "utanfor",
      ar: 2025,
      manad: 10,
      dag: 10,
      kopare: null,
      kopare_id: 7,
    };
    const onSave = dialog(kept, vi.fn(), false);
    expect(screen.queryByText(KEPT_TEXT)).toBeNull();
    expect(screen.queryByText(/Lämna fälten tomma/)).toBeNull();
    expect(screen.getByText(ON_SEND_TEXT)).toBeTruthy();
    save();
    expect(onSave).not.toHaveBeenCalled();
    expectBuyerAsked();
    typeEpostBuyer();
    save();
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        kopare: expect.objectContaining({ name: "Ola Köpare", town: "Visby" }),
      }),
    );
  });

  it("lets the fields stay empty only for the sale the report holds unchanged", () => {
    const sale = { till: "utanfor", ar: 2025, manad: 10, dag: 10 };
    const onSave = dialog({ ...sale, kopare: null }, vi.fn(), true, sale);
    expect(
      screen.getByText(/Lämna fälten tomma om köparen är rätt/),
    ).toBeTruthy();
    save();
    expect(onSave).toHaveBeenCalledWith({ ...sale, kopare: null });
    onSave.mockClear();
    fireEvent.change(screen.getByLabelText("Månad"), {
      target: { value: "11" },
    });
    expect(screen.queryByText(/Lämna fälten tomma/)).toBeNull(); // a changed sale is a new one
    save();
    expect(onSave).not.toHaveBeenCalled();
    expectBuyerAsked();
  });

  it("does not say the buyer is saved on Skicka when the member chose Nej (fynd G)", () => {
    dialog({
      till: "utanfor",
      ar: 2025,
      manad: 4,
      dag: 10,
      kopare: { not_recorded: true },
    });
    expect(
      (
        screen.getByRole("radio", {
          name: "Nej, såld utanför genbanken",
        }) as HTMLInputElement
      ).checked,
    ).toBe(true);
    expect(screen.queryByText(ON_SEND_TEXT)).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "Ja" }));
    expect(screen.getByText(ON_SEND_TEXT)).toBeTruthy();
  });

  it("asks for the buyer again for a sale only in the draft, after a reload (Codex P2)", () => {
    // The draft keeps the sale but never its buyer, and Skicka needs one (kopare_saknas).
    const onSave = dialog({
      till: "utanfor",
      ar: 2025,
      manad: 10,
      dag: 10,
      kopare: null,
    });
    expect(screen.queryByText(/Lämna fälten tomma/)).toBeNull();
    expect(screen.getByText(ON_SEND_TEXT)).toBeTruthy();
    save();
    expect(onSave).not.toHaveBeenCalled();
    expectBuyerAsked();
  });
});

describe("SoldDialog, a day the month lacks", () => {
  it("refuses 31 April at the day field, and saves 30 April", () => {
    const onSave = dialog({
      till: "G9002",
      ar: 2025,
      manad: 4,
      dag: null,
      kopare: null,
    });
    const day = screen.getByLabelText("Dag (frivillig)");
    fireEvent.change(day, { target: { value: "31" } });
    save();
    expect(onSave).not.toHaveBeenCalled();
    expect(day.getAttribute("aria-invalid")).toBe("true");
    expect(
      document.getElementById(day.getAttribute("aria-describedby") ?? "")
        ?.textContent,
    ).toBe("Skriv en dag från 1 till 30.");
    fireEvent.change(day, { target: { value: "30" } });
    save();
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ till: "G9002", ar: 2025, manad: 4, dag: 30 }),
    );
  });

  it("keeps a stored day 0 in the field, to be corrected, not dropped", () => {
    const onSave = dialog({
      till: "G9002",
      ar: 2025,
      manad: 4,
      dag: 0,
      kopare: null,
    });
    const day = screen.getByLabelText("Dag (frivillig)") as HTMLInputElement;
    expect(day.value).toBe("0");
    save();
    expect(onSave).not.toHaveBeenCalled();
    expect(day.getAttribute("aria-invalid")).toBe("true");
  });
});

describe("a buyer who is a member without a herd (#507)", () => {
  it("is offered to a signed-in user only, not on the link page", () => {
    for (const [lookup, offered] of [
      [{ reader: false }, true],
      [undefined, false],
    ] as const) {
      render(
        <SoldDialog
          open
          number="G9001-2101"
          year={2025}
          genebankId={1}
          ownHerd="G9001"
          loadHerds={() => new Promise(() => {})}
          existing={null}
          submitted={null}
          canSell
          addressRequired
          memberLookup={lookup}
          onSave={vi.fn()}
          onClose={vi.fn()}
        />,
      );
      fireEvent.click(screen.getByLabelText("Utanför genbanken"));
      expect(!!screen.queryByText("Medlem utan besättning")).toBe(offered);
      cleanup();
    }
  });
});

// #689: the answer of a sale on its way must not land on the next one
it("stays open on Back and Esc while the sale is being registered", async () => {
  const onClose = vi.fn();
  render(
    <SoldDialog
      open
      number="M9007-2412"
      year={2025}
      genebankId={2}
      ownHerd="M9007"
      loadHerds={() => new Promise(() => {})}
      existing={{ till: "M9001", ar: 2025, manad: 12, dag: 31, kopare: null }}
      submitted={null}
      canSell
      addressRequired
      onSave={vi.fn()}
      onRegister={() => new Promise(() => {})}
      onClose={onClose}
    />,
  );
  fireEvent.click(screen.getByRole("checkbox"));
  await act(async () => save());
  act(() => void window.dispatchEvent(new PopStateEvent("popstate")));
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  expect(onClose).not.toHaveBeenCalled();
});
