import React from "react";
import { describe, it, expect, afterEach, vi, beforeAll } from "vitest";
import {
  render,
  screen,
  cleanup,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import { ThemeProvider, createTheme } from "@mui/material/styles";
import {
  HerdTrackingCorrectionDialog,
  isChronological,
} from "@/components/individual/HerdTrackingCorrectionDialog";
import {
  BUYER_PRIVACY_HELP,
  htErrorMessage,
} from "@/components/individual/VoidHerdTrackingDialog";
import type { HerdTrackingHistory } from "@/lib/herdTracking";

beforeAll(async () => {
  await import("@/i18n");
});
afterEach(cleanup);

// a 2025 sale had no bevis: the buyer is recorded by e-mail, for the notice the association sends
const typeBuyer = () => {
  fireEvent.click(screen.getByRole("radio", { name: "Ja" }));
  fireEvent.change(screen.getByLabelText(/Köparens namn/), {
    target: { value: "Anna Köpare" },
  });
  fireEvent.change(screen.getByLabelText(/^Postort/), {
    target: { value: "Visby" },
  });
  fireEvent.change(screen.getByLabelText(/^Gatuadress/), {
    target: { value: "Väg 1" },
  });
  fireEvent.change(screen.getByLabelText(/^Postnummer/), {
    target: { value: "623 55" },
  });
  fireEvent.change(screen.getByLabelText(/^E-post/), {
    target: { value: "anna@example.org" },
  });
};

const history: HerdTrackingHistory = {
  individual: { id: 7, number: "G100-2511" },
  viewer: { can_manage: true },
  death_report: null,
  rows: [
    {
      id: 21,
      date: "2026-02-01",
      kind: "ATTESTATION",
      herd: {
        id: 1,
        herd: "G100",
        herd_name: null,
        outside_genebank: false,
        label: "G100",
      },
      from_herd: null,
      voided_at: null,
      voided_reason: null,
      voided_operation_id: null,
      operation_id: "op-a",
      created_at: "2026-02-01T10:00:00+00:00",
      confirmed: null,
      notes: null,
      buyer: null,
      can_void: true,
      can_undo_sale: false,
      can_undo_operation: false,
      report: null,
    },
  ],
  periods: [],
};

const loadHerds = vi.fn(async () => ({
  success: true as const,
  herds: [
    { herd: "G100", herd_name: null, is_active: true },
    { herd: "GX1", herd_name: "Utanför genbanken", is_active: true },
  ],
}));

type DialogProps = React.ComponentProps<typeof HerdTrackingCorrectionDialog>;

const dialog = (props: Partial<DialogProps> = {}, onConfirm = vi.fn()) => (
  <ThemeProvider theme={createTheme()}>
    <HerdTrackingCorrectionDialog
      open
      history={history}
      loadHerds={loadHerds}
      busy={false}
      error={null}
      onClose={() => {}}
      onConfirm={onConfirm}
      {...props}
    />
  </ThemeProvider>
);

const renderDialog = (props: Partial<DialogProps> = {}) => {
  const onConfirm = vi.fn();
  const view = render(dialog(props, onConfirm));
  return Object.assign(onConfirm, {
    rerender: (next: Partial<DialogProps>) =>
      view.rerender(dialog(next, onConfirm)),
  });
};

const reportBox = () =>
  screen.getByLabelText(/2026-02-01 · Årsrapport/) as HTMLInputElement;

describe("HerdTrackingCorrectionDialog", () => {
  it("builds the G100-2511 correction: void the report, add the sale out of the genebank", async () => {
    const onConfirm = renderDialog();
    await waitFor(() => expect(loadHerds).toHaveBeenCalled());
    const submit = screen.getByRole("button", { name: "Spara" });
    expect((submit as HTMLButtonElement).disabled).toBe(false);

    fireEvent.click(screen.getByLabelText(/2026-02-01 · Årsrapport/));
    fireEvent.click(screen.getByRole("button", { name: "Lägg till händelse" }));
    await screen.findByRole("option", { name: "GX1 – Utanför genbanken" });
    fireEvent.change(screen.getByLabelText("Datum"), {
      target: { value: "2025-09-30" },
    });
    fireEvent.change(screen.getByLabelText("Besättning"), {
      target: { value: "GX1" },
    });
    fireEvent.change(screen.getByLabelText("Typ"), {
      target: { value: "TRANSFER" },
    });
    fireEvent.change(screen.getByLabelText(/^Anledning/), {
      target: { value: "Såld utanför genbanken" },
    });
    fireEvent.click(submit);
    expect(onConfirm).not.toHaveBeenCalled(); // a new sale out needs its buyer
    expect(screen.getByText("Fyll i köparens uppgifter.")).toBeDefined();
    typeBuyer();
    fireEvent.click(submit);

    expect(onConfirm).toHaveBeenCalledWith({
      operation_id: expect.any(String),
      void_ids: [21],
      events: [
        {
          date: "2025-09-30",
          herd: "GX1",
          kind: "TRANSFER",
          notes: null,
          buyer: {
            name: "Anna Köpare",
            town: "Visby",
            postal_address: "Väg 1, 623 55 Visby",
            email: "anna@example.org",
            notice_only: true,
          },
        },
      ],
      reason: "Såld utanför genbanken",
    });
  });

  it("asks no buyer for a correction kind, nor for a sale that replaces a voided one out", async () => {
    const sale = {
      ...history.rows[0],
      id: 22,
      date: "2025-09-30",
      kind: "TRANSFER" as const,
      herd: { ...history.rows[0].herd, herd: "GX1", label: "GX1" },
    };
    const onConfirm = renderDialog({
      history: { ...history, rows: [history.rows[0], sale] },
    });
    await waitFor(() => expect(loadHerds).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: "Lägg till händelse" }));
    await screen.findByRole("option", { name: "GX1 – Utanför genbanken" });
    fireEvent.change(screen.getByLabelText("Datum"), {
      target: { value: "2025-10-01" },
    });
    fireEvent.change(screen.getByLabelText("Besättning"), {
      target: { value: "GX1" },
    });
    expect(screen.getByText("Har köparen e-post?")).toBeDefined();
    fireEvent.change(screen.getByLabelText("Typ"), {
      target: { value: "CORRECTION" },
    });
    expect(screen.queryByText("Har köparen e-post?")).toBeNull(); // the server points to Flytt
    fireEvent.change(screen.getByLabelText("Typ"), {
      target: { value: "TRANSFER" },
    });
    fireEvent.click(screen.getByLabelText(/2025-09-30 · /)); // the sale it replaces carries its buyer
    expect(screen.queryByText("Har köparen e-post?")).toBeNull();
    fireEvent.change(screen.getByLabelText(/^Anledning/), {
      target: { value: "Fel datum" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    expect(onConfirm.mock.calls[0][0].events[0]).not.toHaveProperty("buyer");
  });

  it("shows the herd-load error inline", async () => {
    const failing = vi.fn(async () => ({
      success: false as const,
      error: "Kunde inte hämta besättningar.",
    }));
    render(
      <ThemeProvider theme={createTheme()}>
        <HerdTrackingCorrectionDialog
          open
          history={history}
          loadHerds={failing}
          busy={false}
          error={null}
          onClose={() => {}}
          onConfirm={() => {}}
        />
      </ThemeProvider>,
    );
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Kunde inte hämta besättningar.");
  });

  it("asks for a reason only when a row is voided (the server stores it only then)", async () => {
    const onConfirm = renderDialog();
    await waitFor(() => expect(loadHerds).toHaveBeenCalled());
    expect(screen.queryByLabelText(/^Anledning/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Lägg till händelse" }));
    await screen.findByRole("option", { name: "GX1 – Utanför genbanken" });
    fireEvent.change(screen.getByLabelText("Datum"), {
      target: { value: "2025-09-30" },
    });
    fireEvent.change(screen.getByLabelText("Besättning"), {
      target: { value: "GX1" },
    });
    typeBuyer();
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    expect(onConfirm).toHaveBeenCalledWith(
      expect.objectContaining({ void_ids: [], reason: "" }),
    );
    fireEvent.click(reportBox());
    expect(screen.getByLabelText(/^Anledning/)).toBeDefined();
  });

  it("pre-checks the rows of a 409 so the manager can resave in one step", async () => {
    const view = renderDialog();
    await waitFor(() => expect(loadHerds).toHaveBeenCalled());
    expect(reportBox().checked).toBe(false);
    const detail =
      "Det finns redan händelser samma dag. Ångra dem i samma korrigering och mata in hela dagen i rätt ordning.";
    view.rerender({ error: detail, conflictRowIds: [21, 999] });
    expect(reportBox().checked).toBe(true);
    expect(screen.getByRole("alert").textContent).toBe(detail);
    expect(screen.getByLabelText(/^Anledning/)).toBeDefined();
  });

  it("explains a privacy rejection with the void dialog's wording", async () => {
    renderDialog({ error: BUYER_PRIVACY_HELP });
    await waitFor(() => expect(loadHerds).toHaveBeenCalled());
    expect(screen.getByRole("alert").textContent).toBe(
      htErrorMessage(BUYER_PRIVACY_HELP),
    );
    expect(htErrorMessage(BUYER_PRIVACY_HELP)).not.toBe(BUYER_PRIVACY_HELP);
  });

  it("scrolls a new error into view and focuses it", async () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    const view = renderDialog();
    await waitFor(() => expect(loadHerds).toHaveBeenCalled());
    expect(scrollIntoView).not.toHaveBeenCalled();
    view.rerender({ error: "Raderna finns inte eller är redan ångrade." });
    const alert = screen.getByRole("alert");
    await waitFor(() => expect(document.activeElement).toBe(alert));
    expect(scrollIntoView).toHaveBeenCalled();
  });

  const openWithVoid = async (props: Partial<DialogProps> = {}) => {
    const onConfirm = renderDialog(props);
    await waitFor(() => expect(loadHerds).toHaveBeenCalled());
    return onConfirm;
  };

  it("links the privacy help to the reason field, and shows it only with ticked events", async () => {
    await openWithVoid();
    expect(screen.queryByText(BUYER_PRIVACY_HELP)).toBeNull();
    fireEvent.click(reportBox());
    const help = screen.getByText(BUYER_PRIVACY_HELP);
    expect(help.id).not.toBe("");
    expect(
      screen.getByLabelText(/^Anledning/).getAttribute("aria-describedby"),
    ).toContain(help.id);
    expect(
      (screen.getByLabelText(/^Anledning/) as HTMLTextAreaElement).required,
    ).toBe(true);
  });

  it("Spara with a missing reason shows the error at the field and sends nothing", async () => {
    const onConfirm = await openWithVoid();
    fireEvent.click(reportBox());
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe("Ange en anledning.");
    const reason = screen.getByLabelText(/^Anledning/);
    expect(reason.getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(reason);
  });

  it("Ta bort removes an added event", async () => {
    await openWithVoid();
    fireEvent.click(screen.getByRole("button", { name: "Lägg till händelse" }));
    expect(screen.getByLabelText("Datum")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: /^Ta bort/ }));
    expect(screen.queryByLabelText("Datum")).toBeNull();
  });

  it("reports events out of order as an announced field error", async () => {
    await openWithVoid();
    for (const date of ["2025-02-01", "2025-01-01"]) {
      fireEvent.click(
        screen.getByRole("button", { name: "Lägg till händelse" }),
      );
      const dates = screen.getAllByLabelText("Datum");
      fireEvent.change(dates[dates.length - 1], { target: { value: date } });
    }
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    const alerts = screen.getAllByRole("alert").map((a) => a.textContent);
    expect(alerts).toContain("Ange händelserna i tidsordning.");
  });

  it("ignores a full backdrop click: text stays, no close, no discard question", async () => {
    const onClose = vi.fn();
    await openWithVoid({ onClose });
    fireEvent.click(reportBox());
    fireEvent.change(screen.getByLabelText(/^Anledning/), {
      target: { value: "Fel flytt" },
    });
    const backdrop = document.querySelector(".MuiBackdrop-root")!;
    fireEvent.mouseDown(backdrop);
    fireEvent.mouseUp(backdrop);
    fireEvent.click(backdrop);
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByText("Släng ändringarna?")).toBeNull();
    expect(
      (screen.getByLabelText(/^Anledning/) as HTMLTextAreaElement).value,
    ).toBe("Fel flytt");
    expect(reportBox().checked).toBe(true);
  });

  it("Esc with changes asks, and Släng closes", async () => {
    const onClose = vi.fn();
    await openWithVoid({ onClose });
    fireEvent.click(reportBox());
    fireEvent.keyDown(
      screen.getByRole("dialog", { name: /Rätta historiken/ }),
      { key: "Escape" },
    );
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole("button", { name: "Släng" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("locks the editable controls while busy", async () => {
    const view = await openWithVoid();
    fireEvent.click(screen.getByRole("button", { name: "Lägg till händelse" }));
    view.rerender({ busy: true }); // the parent sets busy once onConfirm is pending
    const locked = (el: Element) => el.matches(":disabled");
    expect(locked(screen.getByRole("button", { name: /^Ta bort/ }))).toBe(true);
    expect(
      locked(screen.getByRole("button", { name: "Lägg till händelse" })),
    ).toBe(true);
    expect(locked(reportBox())).toBe(true);
    expect(locked(screen.getByLabelText("Datum"))).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /^Ta bort/ }));
    expect(screen.getByLabelText("Datum")).toBeDefined();
  });

  it("Esc without changes closes", async () => {
    const onClose = vi.fn();
    await openWithVoid({ onClose });
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("names the dialog and puts the rabbit in the title; Avbryt is a ghost button", async () => {
    await openWithVoid({ rabbitName: "Pelle" });
    expect(
      screen.getByRole("dialog", {
        name: "Rätta historiken – G100-2511 Pelle",
      }),
    ).toBeDefined();
    expect(screen.getByRole("button", { name: "Avbryt" }).className).toContain(
      "sb-btn-ghost",
    );
  });

  it("isChronological", () => {
    const e = (date: string) => ({
      date,
      herd: "G1",
      kind: "TRANSFER" as const,
      notes: null,
    });
    expect(
      isChronological([e("2025-01-01"), e("2025-01-01"), e("2025-02-01")]),
    ).toBe(true);
    expect(isChronological([e("2025-02-01"), e("2025-01-01")])).toBe(false);
  });

  it("Avbryt with a draft asks first; Fortsätt rätta keeps the tick and the text", async () => {
    const onClose = vi.fn();
    await openWithVoid({ onClose });
    fireEvent.click(reportBox());
    fireEvent.change(screen.getByLabelText(/^Anledning/), {
      target: { value: "Fel flytt" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Avbryt" }));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(
      await screen.findByRole("button", { name: "Fortsätt rätta" }),
    );
    await waitFor(() =>
      expect(screen.queryByText("Släng ändringarna?")).toBeNull(),
    );
    expect(onClose).not.toHaveBeenCalled();
    expect(reportBox().checked).toBe(true);
    expect(
      (screen.getByLabelText(/^Anledning/) as HTMLTextAreaElement).value,
    ).toBe("Fel flytt");
  });

  it("Avbryt without changes closes", async () => {
    const onClose = vi.fn();
    await openWithVoid({ onClose });
    fireEvent.click(screen.getByRole("button", { name: "Avbryt" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("does not send the id of a ticked row that was voided meanwhile", async () => {
    const second = { ...history.rows[0], id: 22, date: "2026-03-01" };
    const both = { ...history, rows: [history.rows[0], second] };
    const view = await openWithVoid({ history: both });
    fireEvent.click(reportBox());
    fireEvent.click(screen.getByLabelText(/2026-03-01 · Årsrapport/));
    fireEvent.change(screen.getByLabelText(/^Anledning/), {
      target: { value: "Fel" },
    });
    view.rerender({
      history: {
        ...both,
        rows: [
          { ...history.rows[0], voided_at: "2026-03-02T10:00:00+00:00" },
          second,
        ],
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    expect(view).toHaveBeenCalledTimes(1);
    expect(view.mock.calls[0][0].void_ids).toEqual([22]);
  });
});
