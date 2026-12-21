import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import {
  ConfirmCountDialog,
  LitterDialog,
} from "@/app/(app)/stamboken/(dashboard)/arsrapport/LitterDialog";
import type { Litter } from "@/app/(app)/stamboken/(dashboard)/arsrapport/lib";

vi.mock("@/redux/api/apiSlice", () => ({
  useFetchIndividualsQuery: () => ({ isFetching: false }),
}));

afterEach(cleanup);

const ok = <T,>(data: T) => Promise.resolve({ ok: true as const, data });
const litter = (over: Partial<Litter> = {}): Litter => ({
  id: 7,
  litter_number: null,
  birth_date: "2026-05-10",
  mother: "G9001-1",
  father: "G9001-3",
  litter_size: 5,
  litter_size6w: 5,
  preliminary: true,
  ...over,
});

function setup(over: Record<string, unknown> = {}) {
  const props = {
    open: true,
    year: 2026,
    loadMothers: vi.fn(() =>
      ok({ honor: [{ id: 1, number: "G9001-1", name: null }] }),
    ),
    loadFathers: vi.fn(() =>
      ok({ hanar: [{ id: 3, number: "G9001-3", name: "Hane" }] }),
    ),
    litters: [litter()],
    add: vi.fn(() => ok({ id: 8, litters: [litter({ id: 8 })] })),
    change: vi.fn(() =>
      ok({ id: 7, litters: [litter({ preliminary: false })] }),
    ),
    onSaved: vi.fn(),
    onClose: vi.fn(),
    ...over,
  };
  render(<LitterDialog {...props} />);
  return props;
}

async function fill(size6w = "", mother = "G9001-1") {
  fireEvent.focus(screen.getByRole("combobox", { name: "Mor" }));
  fireEvent.click(await screen.findByRole("option", { name: mother }));
  const far = screen.getByRole("combobox", { name: "Far" });
  fireEvent.keyDown(far, { key: "ArrowDown" });
  fireEvent.click(
    await screen.findByRole("option", { name: /G9001-3 – Hane/ }),
  );
  fireEvent.change(screen.getByLabelText("Född"), {
    target: { value: "2026-05-10" },
  });
  fireEvent.change(screen.getByLabelText("Antal födda"), {
    target: { value: "5" },
  });
  fireEvent.change(screen.getByLabelText("Levande vid 6 veckor"), {
    target: { value: size6w },
  });
}

function openMissingParent() {
  const link = screen.getByRole("button", {
    name: "Hittar du inte modern eller fadern?",
  });
  fireEvent.click(link);
  return link;
}

describe("LitterDialog", () => {
  it("submits the selected purchase photo even if an individual has the same number and id", async () => {
    const p = setup({
      loadMothers: () =>
        ok({
          honor: [
            { id: 1, number: "G9002-2409", name: null },
            { item_id: 1, number: "G9002-2409", pending_registration: true },
          ],
        }),
    });
    await fill("", "G9002-2409 – intyg inskickat, väntar på genbanksansvarig");
    fireEvent.click(screen.getByRole("button", { name: "Spara kullen" }));
    await waitFor(() =>
      expect(p.add).toHaveBeenCalledWith({
        mother_item_id: 1,
        father_id: 3,
        birth_date: "2026-05-10",
        litter_size: 5,
        litter_size6w: null,
      }),
    );
  });

  it("keeps a purchase photo chosen as mother when the dialog opens again from its draft", async () => {
    const p = setup({
      draft: {
        motherKey: "item-1",
        fatherKey: "3",
        born: "2026-05-10",
        size: "5",
        size6w: "",
      },
      loadMothers: () =>
        ok({
          honor: [
            { item_id: 1, number: "G9002-2409", pending_registration: true },
          ],
        }),
    });
    await screen.findByDisplayValue(/G9002-2409/);
    fireEvent.click(screen.getByRole("button", { name: "Spara kullen" }));
    await waitFor(() =>
      expect(p.add).toHaveBeenCalledWith(
        expect.objectContaining({ mother_item_id: 1, father_id: 3 }),
      ),
    );
  });

  it("explains how to report a missing father", () => {
    setup({ reportParent: vi.fn() });
    openMissingParent();
    expect(
      screen.getByText(
        "Saknas fadern i listan? Begär köpet om han är köpt, eller lägg in hans intyg med Lägg till en kanin som saknas om han inte finns i Stamboken.",
      ),
    ).toBeTruthy();
  });

  it("shows the guidance first and opens the missing rabbit dialog", () => {
    const onAddMissing = vi.fn();
    setup({ reportParent: vi.fn(), onAddMissing });
    const GUIDE =
      "Saknas föräldern i listan? Lägg först till den i Stamboken: tryck Lägg till en kanin som saknas och skriv numret från intyget.";
    expect(screen.queryByText(GUIDE)).toBeNull();
    expect(openMissingParent().classList.contains("sb-link")).toBe(true);
    const add = screen.getByRole("button", {
      name: "Lägg till en kanin som saknas",
    });
    expect(add.parentElement?.textContent).toBe(GUIDE);
    expect(screen.queryByRole("button", { name: "Anmäl köpet" })).toBeNull();
    const last = screen.getByText(
      "Går inget av det, skriv till genbanksansvarig här. Rapporten kan skickas in utan kullen.",
    );
    const number = screen.getByLabelText("Förälderns nummer");
    for (const line of [add, last]) {
      expect(
        line.compareDocumentPosition(number) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    }
    fireEvent.click(add);
    expect(onAddMissing).toHaveBeenCalledOnce();
  });

  it("shows the way in as plain text without a callback", () => {
    setup({ reportParent: vi.fn() });
    openMissingParent();
    expect(
      screen.getByText(
        "Saknas föräldern i listan? Lägg först till den i Stamboken: tryck Lägg till en kanin som saknas och skriv numret från intyget.",
      ),
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Lägg till en kanin som saknas" }),
    ).toBeNull();
  });

  it("requires a reason and a message for Annat before sending", async () => {
    const reportParent = vi.fn(() => ok({ id: 12 }));
    setup({ reportParent });
    openMissingParent();
    fireEvent.change(screen.getByLabelText("Förälderns nummer"), {
      target: { value: "G9002-1" },
    });
    const send = screen.getByRole("button", {
      name: "Skicka till genbanksansvarig",
    });
    fireEvent.click(send);
    expect(screen.getByText("Välj varför.")).toBeTruthy();
    expect(reportParent).not.toHaveBeenCalled();
    const group = screen.getByRole("group", {
      name: "Varför hittar du inte föräldern?",
    });
    fireEvent.click(within(group).getByRole("radio", { name: "Annat" }));
    fireEvent.change(
      screen.getByLabelText("Meddelande till genbanksansvarig"),
      { target: { value: "   " } },
    );
    fireEvent.click(send);
    expect(
      screen.getByText("Skriv ett meddelande när du väljer Annat."),
    ).toBeTruthy();
    expect(reportParent).not.toHaveBeenCalled();
    fireEvent.click(
      within(group).getByRole("radio", {
        name: "Föräldern finns inte i Stamboken och jag har inget intyg",
      }),
    );
    fireEvent.click(send);
    await screen.findByRole("status");
    expect(reportParent).toHaveBeenCalledWith({
      number: "G9002-1",
      reason: "finns_inte",
      text: "",
    });
  });

  it("lists all mothers on focus and filters by any part of the number or name", async () => {
    setup({
      loadMothers: () =>
        ok({
          honor: [
            { id: 1, number: "G9001-1", name: "Kanel" },
            { id: 2, number: "G9002-2", name: "Peppar" },
          ],
        }),
    });
    const field = screen.getByRole("combobox", { name: "Mor" });
    fireEvent.focus(field);
    expect(await screen.findAllByRole("option")).toHaveLength(2);
    fireEvent.change(field, { target: { value: "AN" } });
    expect(await screen.findByRole("option", { name: /Kanel/ })).toBeTruthy();
    expect(screen.queryByRole("option", { name: /Peppar/ })).toBeNull();
    fireEvent.change(field, { target: { value: "g9002" } });
    expect(await screen.findByRole("option", { name: /Peppar/ })).toBeTruthy();
    expect(screen.queryByRole("option", { name: /Kanel/ })).toBeNull();
    fireEvent.change(field, { target: { value: "01-1" } });
    expect(await screen.findByRole("option", { name: /Kanel/ })).toBeTruthy();
    expect(screen.queryByRole("option", { name: /Peppar/ })).toBeNull();
    fireEvent.change(field, { target: { value: "9003" } });
    expect(await screen.findByText("Ingen hona matchar")).toBeTruthy();
  });

  it("scrolls a refusal into view, since it lands below the fold on a phone", async () => {
    const seen: string[] = [];
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element) {
      if (this.getAttribute("role") === "alert")
        seen.push(this.textContent ?? "");
    };
    try {
      setup({
        add: vi.fn(async () => ({
          ok: false as const,
          problem: { status: 422, title: "Fel", detail: "Säljarens kull." },
        })),
      });
      fireEvent.click(screen.getByRole("button", { name: "Spara kullen" }));
      await waitFor(() => expect(seen).toEqual(["Välj modern."]));
      await fill("5");
      fireEvent.click(screen.getByRole("button", { name: "Spara kullen" }));
      await waitFor(() => expect(seen[1]).toContain("Säljarens kull."));
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it("keeps a waiting mother at full opacity and a dead mother dimmed", async () => {
    setup({
      loadMothers: () =>
        ok({
          honor: [
            {
              id: 1,
              number: "G9001-1",
              name: "Väntande hona",
              vantande: true,
              fran: "G9002",
            },
            {
              id: 2,
              number: "G9001-2",
              name: "Död hona",
              death_date: "2026-12-01",
            },
          ],
        }),
    });
    fireEvent.focus(screen.getByRole("combobox", { name: "Mor" }));
    const waiting = within(
      await screen.findByRole("option", { name: /Väntande hona/ }),
    );
    expect(getComputedStyle(waiting.getByText(/G9001-1 –/)).opacity).toBe("1");
    expect(waiting.getByText("Väntar på köpet")).toBeTruthy();
    expect(getComputedStyle(screen.getByText(/G9001-2 –/)).opacity).toBe("0.6");
  });

  it("explains when a pending repurchase allows direct registration", async () => {
    setup({
      loadMothers: () =>
        ok({
          honor: [
            {
              id: 1,
              number: "G9001-1",
              name: "Kanel",
              vantande: true,
              fran: "G9002",
              aterkop: true,
            },
          ],
        }),
    });
    fireEvent.focus(screen.getByRole("combobox", { name: "Mor" }));
    fireEvent.click(await screen.findByRole("option", { name: /Kanel/ }));
    expect(
      screen.getByText(
        "Hon står inte i din besättning nu. Föddes kullen medan hon stod hos dig registreras den direkt. Annars sparas den och väntar tills köpet är registrerat.",
      ),
    ).toBeTruthy();
  });

  it("removes a mother who died before the entered birth date, including her selection", async () => {
    setup({
      loadMothers: () =>
        ok({
          honor: [
            { id: 1, number: "G9001-1", death_date: "2026-05-09" },
            { id: 2, number: "G9001-2", death_date: "2026-05-10" },
          ],
        }),
    });
    const mother = screen.getByRole("combobox", { name: "Mor" });
    fireEvent.focus(mother);
    fireEvent.click(await screen.findByRole("option", { name: /G9001-1/ }));
    fireEvent.change(screen.getByLabelText("Född"), {
      target: { value: "2026-05-10" },
    });
    fireEvent.keyDown(mother, { key: "ArrowDown" });
    expect(await screen.findByRole("option", { name: /G9001-2/ })).toBeTruthy();
    expect(screen.queryByRole("option", { name: /G9001-1/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Spara kullen" }));
    expect(screen.getByRole("alert").textContent).toBe("Välj modern.");
  });

  it("keeps a father who died 38 days before birth and clears one who died earlier", async () => {
    setup({
      loadFathers: () =>
        ok({
          hanar: [
            {
              id: 3,
              number: "G9001-3",
              name: "Hane",
              death_date: "2026-04-02",
            },
            { id: 4, number: "G9001-4", name: null, death_date: "2026-04-03" },
          ],
        }),
    });
    await fill();
    fireEvent.change(screen.getByLabelText("Född"), {
      target: { value: "2026-05-11" },
    });
    const father = screen.getByRole("combobox", { name: "Far" });
    fireEvent.keyDown(father, { key: "ArrowDown" });
    expect(await screen.findByRole("option", { name: /G9001-4/ })).toBeTruthy();
    expect(screen.queryByRole("option", { name: /G9001-3/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Spara kullen" }));
    expect(screen.getByRole("alert").textContent).toBe("Välj fadern.");
  });

  it.each(["G9002-1001", "G1-211A"])(
    "finds an unlisted father by full number %s and saves the selected father",
    async (number) => {
      const old = {
        id: 9,
        number,
        name: "Pelle",
        birth_date: "2010-05-01",
      };
      const loadFathers = vi.fn((number?: string) =>
        ok({
          hanar: number ? [old] : [{ id: 3, number: "G9001-3", name: "Hane" }],
        }),
      );
      const p = setup({ loadFathers });
      await fill();
      const far = screen.getByRole("combobox", { name: "Far" });
      fireEvent.focus(far);
      fireEvent.change(far, { target: { value: ` ${number.toLowerCase()} ` } });
      fireEvent.click(
        await screen.findByRole("option", {
          name: `${number} – Pelle (f. 2010)`,
        }),
      );
      expect(loadFathers.mock.calls).toEqual([[], [number.toLowerCase()]]);
      fireEvent.click(screen.getByRole("button", { name: "Spara kullen" }));
      await waitFor(() =>
        expect(p.add).toHaveBeenCalledWith(
          expect.objectContaining({ father_id: 9 }),
        ),
      );
    },
  );

  it.each(["server", "network"])(
    "shows a %s lookup failure and retries the same number",
    async (failure) => {
      const lookup = Promise.withResolvers<{ ok: false }>();
      const otherNumber = Promise.withResolvers<never>();
      const retry = Promise.withResolvers<{ ok: true; data: { hanar: [] } }>();
      const loadFathers = vi
        .fn()
        .mockImplementationOnce(() => ok({ hanar: [] }))
        .mockReturnValueOnce(lookup.promise)
        .mockReturnValueOnce(otherNumber.promise)
        .mockReturnValueOnce(retry.promise);
      setup({ loadFathers });
      const far = screen.getByRole("combobox", { name: "Far" });
      fireEvent.focus(far);
      fireEvent.change(far, { target: { value: "G1-211" } });
      await waitFor(() => expect(loadFathers).toHaveBeenCalledWith("G1-211"));
      expect(await screen.findByText("Söker …")).toBeTruthy();
      if (failure === "server") lookup.resolve({ ok: false });
      else lookup.reject(new Error("offline"));
      expect(
        await screen.findByText("Det gick inte att söka. Skriv numret igen."),
      ).toBeTruthy();
      fireEvent.change(far, { target: { value: "G1-" } });
      expect(await screen.findByText("Ingen hane matchar")).toBeTruthy();
      fireEvent.change(far, { target: { value: "G1-212" } });
      await waitFor(() => expect(loadFathers).toHaveBeenCalledWith("G1-212"));
      fireEvent.change(far, { target: { value: "G1-211" } });
      await act(async () => otherNumber.reject(new Error("offline")));
      expect(await screen.findByText("Söker …")).toBeTruthy();
      retry.resolve({ ok: true, data: { hanar: [] } });
      expect(await screen.findByText("Ingen hane matchar")).toBeTruthy();
      fireEvent.change(far, { target: { value: "G1-" } });
      await screen.findByText("Ingen hane matchar");
      fireEvent.change(far, { target: { value: "g1-211" } });
      await screen.findByText("Ingen hane matchar");
      expect(loadFathers.mock.calls).toEqual([
        [],
        ["G1-211"],
        ["G1-212"],
        ["G1-211"],
      ]);
    },
  );

  it("sends a missing parent to the manager without saving a litter", async () => {
    const reportParent = vi.fn(() => ok({ id: 12 }));
    const p = setup({ reportParent });
    expect(screen.queryByLabelText("Förälderns nummer")).toBeNull();
    openMissingParent();
    fireEvent.click(
      screen.getByRole("radio", {
        name: "Jag har köpt föräldern, men den syns inte i listan",
      }),
    );
    fireEvent.change(screen.getByLabelText("Förälderns nummer"), {
      target: { value: "G9002-1001" },
    });
    fireEvent.change(
      screen.getByLabelText("Meddelande till genbanksansvarig (frivilligt)"),
      {
        target: { value: "Far till majkullen." },
      },
    );
    const send = screen.getByRole<HTMLButtonElement>("button", {
      name: "Skicka till genbanksansvarig",
    });
    fireEvent.click(send);
    expect(send.disabled).toBe(true);
    expect(reportParent).toHaveBeenCalledWith({
      number: "G9002-1001",
      reason: "kop_syns_inte",
      text: "Far till majkullen.",
    });
    expect(
      await screen.findByText(
        "Genbanksansvarig har fått ditt meddelande. Du kan skicka rapporten utan kullen.",
      ),
    ).toBeTruthy();
    expect(p.add).not.toHaveBeenCalled();
    expect(p.onSaved).not.toHaveBeenCalled();
  });

  it("hides the missing parent button when the action is absent", () => {
    setup();
    expect(
      screen.queryByRole("button", {
        name: "Hittar du inte modern eller fadern?",
      }),
    ).toBeNull();
  });

  it("shows the hint for the 6-week count", () => {
    setup();
    expect(
      screen.getByText(
        "Lämna tomt om kullen är yngre än 6 veckor, så räknar vi alla som levande tills du ändrar.",
      ),
    ).toBeTruthy();
  });

  it("posts the litter and says that it stays if the report is withdrawn", async () => {
    const p = setup();
    await fill();
    fireEvent.click(screen.getByRole("button", { name: "Spara kullen" }));
    await waitFor(() => expect(p.add).toHaveBeenCalled());
    expect(p.add).toHaveBeenCalledWith({
      mother_id: 1,
      father_id: 3,
      birth_date: "2026-05-10",
      litter_size: 5,
      litter_size6w: null, // left empty: preliminary
    });
    expect(
      await screen.findByText(
        "Kullen är registrerad i Stamboken nu. Den finns kvar även om du drar tillbaka rapporten.",
      ),
    ).toBeTruthy();
    expect(p.onSaved).toHaveBeenCalledWith([litter({ id: 8 })]);
  });

  it("sends a given 6-week count as a number", async () => {
    const p = setup();
    await fill("3");
    fireEvent.click(screen.getByRole("button", { name: "Spara kullen" }));
    await waitFor(() => expect(p.add).toHaveBeenCalled());
    expect(p.add).toHaveBeenCalledWith(
      expect.objectContaining({ litter_size6w: 3 }),
    );
  });

  it("refuses more alive at 6 weeks than born before anything is sent", async () => {
    const p = setup();
    await fill("9");
    fireEvent.click(screen.getByRole("button", { name: "Spara kullen" }));
    expect(
      await screen.findByText(
        "Antal levande vid 6 veckor kan inte vara fler än antal födda.",
      ),
    ).toBeTruthy();
    expect(p.add).not.toHaveBeenCalled();
  });

  it("asks about the same litter and changes the existing one, with only two choices", async () => {
    const p = setup({
      add: vi.fn(() =>
        Promise.resolve({
          ok: false as const,
          problem: {
            status: 409,
            title: "Konflikt",
            detail: "Modern har redan en kull.",
            extensions: { code: "samma_kull", breeding_id: 7 },
          },
        }),
      ),
    });
    await fill("4");
    fireEvent.click(screen.getByRole("button", { name: "Spara kullen" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Det finns redan en kull efter G9001-1 född 10 maj 2026. Är det samma kull?",
    );
    expect(
      screen.getByText(
        "En hona kan inte få två kullar så tätt. Stämmer inte datumet, ändra den befintliga kullen.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Nej/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Avbryt" })).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "Ja, ändra den befintliga kullen" }),
    );
    await waitFor(() => expect(p.change).toHaveBeenCalled());
    expect(p.change).toHaveBeenCalledWith(7, {
      litter_size: 5,
      litter_size6w: 4,
    });
    expect(
      await screen.findByText(/Kullen är registrerad i Stamboken nu/),
    ).toBeTruthy();
  });

  it.each(["", "HTTP 503 Service Unavailable"])(
    "offers Tyck till with the error code when the server gives no reason (%s)",
    async (detail) => {
      setup({
        add: vi.fn().mockResolvedValue({
          ok: false,
          problem: { status: 503, title: "Service Unavailable", detail },
        }),
      });
      await fill("4");
      fireEvent.click(screen.getByRole("button", { name: "Spara kullen" }));
      expect((await screen.findByRole("alert")).textContent).toBe(
        "Kullen kunde inte sparas på grund av ett fel hos oss. Det du skrev finns kvar. Försök igen om en stund, eller rapportera felet via Tyck till (felkod 503).",
      );
      expect(
        (screen.getByLabelText("Levande vid 6 veckor") as HTMLInputElement)
          .value,
      ).toBe("4");
      Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
        configurable: true,
        value: function (this: HTMLDialogElement) {
          this.open = true;
        },
      });
      fireEvent.click(screen.getByRole("button", { name: "Tyck till" }));
      expect(
        await screen.findByRole("dialog", { name: "Tyck till om Stamboken" }),
      ).toBeTruthy();
    },
  );

  it("also reports an unexplained failure when changing the existing litter", async () => {
    setup({
      add: vi.fn().mockResolvedValue({
        ok: false,
        problem: {
          status: 409,
          extensions: { code: "samma_kull", breeding_id: 7 },
        },
      }),
      change: vi
        .fn()
        .mockResolvedValue({ ok: false, problem: { status: 500 } }),
    });
    await fill("3");
    fireEvent.click(screen.getByRole("button", { name: "Spara kullen" }));
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Ja, ändra den befintliga kullen",
      }),
    );
    await screen.findByRole("button", { name: "Tyck till" });
    expect(screen.getByRole("alert").textContent).toBe(
      "Kullen kunde inte ändras på grund av ett fel hos oss. Det du skrev finns kvar. Försök igen om en stund, eller rapportera felet via Tyck till (felkod 500).",
    );
    expect(
      (screen.getByLabelText("Levande vid 6 veckor") as HTMLInputElement).value,
    ).toBe("3");
  });

  it("shows another refusal and keeps what was typed", async () => {
    const p = setup({
      add: vi.fn(() =>
        Promise.resolve({
          ok: false as const,
          problem: {
            status: 422,
            title: "t",
            detail: "Fadern finns inte i Stamboken.",
          },
        }),
      ),
    });
    await fill();
    fireEvent.click(screen.getByRole("button", { name: "Spara kullen" }));
    expect(
      await screen.findByText("Fadern finns inte i Stamboken."),
    ).toBeTruthy();
    expect(
      (screen.getByLabelText("Antal födda") as HTMLInputElement).value,
    ).toBe("5");
    expect(p.onSaved).not.toHaveBeenCalled();
  });

  it("offers a retry when the fathers could not be fetched", async () => {
    const loadFathers = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false as const,
        problem: { status: 502, title: "t", detail: "x" },
      })
      .mockResolvedValue({
        ok: true as const,
        data: { hanar: [{ id: 3, number: "G9001-3", name: null }] },
      });
    setup({ loadFathers });
    fireEvent.click(await screen.findByRole("button", { name: "Försök igen" }));
    await waitFor(() => expect(loadFathers).toHaveBeenCalledTimes(2));
  });
});

describe("ConfirmCountDialog", () => {
  it("describes a litter with one kit in the singular", () => {
    render(
      <ConfirmCountDialog
        litter={litter({ litter_size: 1, litter_size6w: 1 })}
        change={vi.fn()}
        onSaved={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(
      screen.getByText(/1 född\. Vi räknar just nu ungen som levande\./),
    ).toBeTruthy();
  });

  it("confirms the count of a preliminary litter, as it stands or changed", async () => {
    const change = vi.fn(() =>
      ok({ id: 7, litters: [litter({ preliminary: false })] }),
    );
    const onSaved = vi.fn();
    render(
      <ConfirmCountDialog
        litter={litter()}
        change={change}
        onSaved={onSaved}
        onClose={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByLabelText("Levande vid 6 veckor"), {
      target: { value: "4" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Bekräfta antalet" }));
    await waitFor(() =>
      expect(change).toHaveBeenCalledWith(7, {
        litter_size6w: 4,
        only_if_missing: true,
      }),
    );
    expect(onSaved).toHaveBeenCalled();
  });

  it("asks for the count born when the litter lacks it (#566)", async () => {
    const change = vi.fn(() => ok({ id: 7, litters: [litter()] }));
    render(
      <ConfirmCountDialog
        litter={litter({
          litter_size: null,
          litter_size6w: null,
          preliminary: false,
        })}
        change={change}
        onSaved={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    const save = screen.getByRole("button", {
      name: "Bekräfta antalet",
    }) as HTMLButtonElement;
    const type = (label: RegExp, value: string) =>
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    expect(screen.getByText(/Antalet födda saknas/)).toBeTruthy();
    expect(save.disabled).toBe(true);
    type(/^Antal födda/, "0");
    expect(save.disabled).toBe(true);
    type(/^Antal födda/, "4");
    type(/^Levande vid 6 veckor/, "5");
    expect(save.disabled).toBe(true);
    type(/^Levande vid 6 veckor/, "");
    fireEvent.click(save);
    await waitFor(() =>
      expect(change).toHaveBeenCalledWith(7, {
        litter_size: 4,
        litter_size6w: null,
        only_if_missing: true,
      }),
    );
  });

  it.each(["4,0", "-1", "5.9"])(
    "never turns %s born into another number (#566)",
    (typed) => {
      render(
        <ConfirmCountDialog
          litter={litter({ litter_size: null, litter_size6w: null })}
          change={vi.fn()}
          onSaved={vi.fn()}
          onClose={vi.fn()}
        />,
      );
      const born = screen.getByLabelText(/^Antal födda/) as HTMLInputElement;
      const save = screen.getByRole("button", {
        name: "Bekräfta antalet",
      }) as HTMLButtonElement;
      fireEvent.change(born, { target: { value: typed } });
      expect(born.value).toBe(typed);
      expect(save.disabled).toBe(true);
      expect(screen.getByText("Ange antalet som ett heltal.")).toBeTruthy();
      fireEvent.change(born, { target: { value: "4" } });
      fireEvent.change(screen.getByLabelText(/^Levande vid 6 veckor/), {
        target: { value: typed },
      });
      expect(save.disabled).toBe(true);
    },
  );

  it("never drops a confirmed 6-week count while the count born is filled in (#566)", () => {
    render(
      <ConfirmCountDialog
        litter={litter({
          litter_size: null,
          litter_size6w: 5,
          preliminary: false,
        })}
        change={vi.fn()}
        onSaved={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    const save = screen.getByRole("button", {
      name: "Bekräfta antalet",
    }) as HTMLButtonElement;
    fireEvent.change(screen.getByLabelText(/^Antal födda/), {
      target: { value: "7" },
    });
    expect(save.disabled).toBe(false);
    fireEvent.change(screen.getByLabelText("Levande vid 6 veckor"), {
      target: { value: "" },
    });
    expect(save.disabled).toBe(true);
  });

  it("cannot confirm more than were born", () => {
    const change = vi.fn();
    render(
      <ConfirmCountDialog
        litter={litter()}
        change={change}
        onSaved={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByLabelText("Levande vid 6 veckor"), {
      target: { value: "6" },
    });
    expect(
      (
        screen.getByRole("button", {
          name: "Bekräfta antalet",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });
});

describe("a network failure", () => {
  const down = () => Promise.reject(new Error("offline"));
  const FALLBACK = "Det gick inte att nå servern. Försök igen.";

  it("keeps the form and shows an error when saving a litter fails", async () => {
    const p = setup({ add: vi.fn(down) });
    await fill();
    fireEvent.click(screen.getByRole("button", { name: "Spara kullen" }));
    expect(await screen.findByText(FALLBACK)).toBeTruthy();
    expect(
      (screen.getByLabelText("Antal födda") as HTMLInputElement).value,
    ).toBe("5");
    const save = screen.getByRole("button", {
      name: "Spara kullen",
    }) as HTMLButtonElement;
    expect(save.disabled).toBe(false); // busy is reset: it can be tried again
    p.add.mockImplementation(() => ok({ id: 8, litters: [litter({ id: 8 })] }));
    fireEvent.click(save);
    await waitFor(() => expect(p.onSaved).toHaveBeenCalled());
  });

  it("keeps the question when changing the existing litter fails", async () => {
    const same = () =>
      Promise.resolve({
        ok: false as const,
        problem: {
          status: 409,
          title: "Konflikt",
          detail: "x",
          extensions: { code: "samma_kull", breeding_id: 7 },
        },
      });
    const p = setup({ add: vi.fn(same), change: vi.fn(down) });
    await fill("4");
    fireEvent.click(screen.getByRole("button", { name: "Spara kullen" }));
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Ja, ändra den befintliga kullen",
      }),
    );
    expect(await screen.findByText(FALLBACK)).toBeTruthy();
    const again = screen.getByRole("button", {
      name: "Ja, ändra den befintliga kullen",
    }) as HTMLButtonElement;
    expect(again.disabled).toBe(false);
    expect(p.onSaved).not.toHaveBeenCalled();
  });

  it("shows an error and can retry when confirming a count fails", async () => {
    const change = vi.fn(down);
    render(
      <ConfirmCountDialog
        litter={litter()}
        change={change}
        onSaved={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Bekräfta antalet" }));
    expect(await screen.findByText(FALLBACK)).toBeTruthy();
    expect(
      (
        screen.getByRole("button", {
          name: "Bekräfta antalet",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false);
  });

  it("offers a retry when the does could not be fetched", async () => {
    const loadMothers = vi
      .fn()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue({ ok: true as const, data: { honor: [] } });
    setup({ loadMothers });
    const retry = await screen.findAllByRole("button", { name: "Försök igen" });
    fireEvent.click(retry[0]);
    await waitFor(() => expect(loadMothers).toHaveBeenCalledTimes(2));
  });
});
