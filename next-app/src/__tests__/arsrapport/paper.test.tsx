import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

import {
  ReportForm,
  type PaperProps,
  type ReportActions,
  forgetTabWrites,
} from "@/app/(app)/stamboken/(dashboard)/arsrapport/ReportForm";
import {
  EMPTY_ENTRY,
  emptyState,
  toDraft,
  type Receipt,
  type ReportView,
  type Submission,
} from "@/app/(app)/stamboken/(dashboard)/arsrapport/lib";
import { rabbit, view, waiting } from "./fixtures";
import "@/i18n";

// The tab is in the testmiljö: demo takes an explicit sb_mode cookie (#320).
beforeEach(() => {
  document.cookie = "sb_mode=demo; path=/";
});

const receipt: Receipt = {
  submission_id: 1,
  report_id: 1,
  created_at: "2027-01-03T13:32:00+00:00",
  source: "paper",
  summary: { kvar: 1, doda: 0, salda: 0, ej_angivna: 1 },
  matrikel: [],
  warnings: [],
};
const ok = <T,>(data: T) => Promise.resolve({ ok: true as const, data });
const fail = (status: number) =>
  Promise.resolve({
    ok: false as const,
    problem: { status, title: "t", detail: "x", extensions: {} },
  });

const actions = () =>
  ({
    saveDraft: vi.fn(() =>
      ok({ updated_at: "2027-01-03T10:00:00+00:00", submission_key: null }),
    ),
    dryRun: vi.fn(() => ok({ ok: true, refusals: [], warnings: [] })),
    submitReport: vi.fn(() => ok(receipt)),
    withdrawReport: vi.fn(),
  }) as unknown as {
    [K in keyof ReportActions]: ReturnType<typeof vi.fn>;
  } & ReportActions;

const paperProps = (over: Partial<PaperProps> = {}): PaperProps => ({
  documentIds: [11, 12],
  intygPending: false,
  archive: vi.fn(() => ok({})) as never,
  leave: vi.fn(),
  ...over,
});
const paperView = (over: Partial<ReportView> = {}): ReportView =>
  view({
    herd: {
      id: 2,
      herd: "G9001",
      name: "Gårdsnamn",
      genebank_id: 1,
      genebank: "Gotlandskanin",
    },
    access: "helper",
    source: "paper",
    rabbits: [rabbit(1), rabbit(2), rabbit(3)],
    item: {
      id: 5,
      received_at: "2027-01-03T10:00:00+00:00",
      state: "tagen",
      account_end: "12",
    },
    ...over,
  });

beforeEach(() => {
  forgetTabWrites(); // module memory of the tab, as after a hard load
  window.scrollTo = vi.fn(); // jsdom does not implement it
  window.localStorage.clear();
  refresh.mockReset();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const typeNumber = (n: string) => {
  const input = screen.getByLabelText("Nummer efter G9001-");
  fireEvent.change(input, { target: { value: n } });
  fireEvent.keyDown(input, { key: "Enter" });
};
const row = (n: number) =>
  // nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp -- n is a test constant, not user input
  screen.getByRole("group", { name: new RegExp(`G9001-${n}\\b`) });
const sendButton = () =>
  screen.getByRole("button", { name: "Skicka och nästa blankett" });
const renderPaper = (v = paperView(), a = actions(), p = paperProps()) => {
  render(<ReportForm env="demo" view={v} actions={a} post={5} paper={p} />);
  return { a, p };
};

describe("ReportForm on paper", () => {
  it("says under Hälsa that injuries need not be reported, on paper too", () => {
    renderPaper();
    const hint = screen.getByText(
      "Skador på grund av olycksfall eller liknande behöver inte redovisas.",
    );
    expect(hint.closest("[hidden]")).toBeNull();
    expect(document.querySelectorAll(`#${hint.id}`)).toHaveLength(1);
    expect(
      screen
        .getByRole("radiogroup", { name: "Hälsa" })
        .getAttribute("aria-describedby"),
    ).toBe(hint.id);
  });

  it("shows the entered and remaining counter and the key help", () => {
    renderPaper();
    expect(screen.getByText("0 inmatade, 3 kvar")).toBeTruthy();
    expect(
      screen.getByText(
        "Enter går vidare. När kaninens val har fokus: 1 Finns kvar, 2 Död, 3 Såld.",
      ),
    ).toBeTruthy();
    typeNumber("1");
    expect(screen.getByText("1 inmatad, 2 kvar")).toBeTruthy();
  });

  it("requires the sale on the paper form to be acknowledged", async () => {
    const a = actions();
    a.sellNow = vi.fn(() => ok({ operation_id: "op" }));
    a.getGenebankHerds = vi.fn(async () => ({
      success: true as const,
      herds: [{ herd: "G9002", herd_name: null, is_active: true }],
    }));
    renderPaper(paperView(), a);
    typeNumber("1");
    fireEvent.click(within(row(1)).getByLabelText("Såld"));
    fireEvent.keyDown(screen.getByLabelText("Köparens besättning"), {
      key: "ArrowDown",
    });
    fireEvent.click(await screen.findByRole("option", { name: "G9002" }));
    fireEvent.change(screen.getByLabelText("Månad"), {
      target: { value: "6" },
    });
    const save = screen.getByRole("button", { name: "Spara försäljningen" });
    fireEvent.click(save);
    expect(a.sellNow).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("checkbox", {
        name: "Försäljningen står på blanketten.",
        description: "Kryssa i rutan för att registrera försäljningen.",
      }),
    );
    fireEvent.click(save);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(a.sellNow).toHaveBeenCalledWith(
      "G9001",
      2026,
      1,
      expect.objectContaining({ till: "G9002" }),
      "demo",
      5,
    );
  });
  it("names the item and defaults the receipt date to the day it came in", () => {
    renderPaper();
    expect(
      screen.getByRole("heading", {
        level: 1,
        name: "Från blankett · G9001 · Ärende 5",
      }),
    ).toBeTruthy();
    expect((screen.getByLabelText("Mottagen") as HTMLInputElement).value).toBe(
      "2027-01-03",
    );
    expect(screen.getByText("Nuvarande konto slutar på ••12")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Gå till profilen" })).toBeNull();
  });

  it("returns to the number after a filled weight or Hull", () => {
    renderPaper();
    typeNumber("2");
    expect(row(2)).toBeTruthy();
    const kvar = within(row(2)).getByLabelText("Finns kvar");
    expect(document.activeElement).toBe(kvar);
    fireEvent.keyDown(kvar, { key: "1" });
    expect((kvar as HTMLInputElement).checked).toBe(true);
    const vikt = within(row(2)).getByLabelText("Vikt");
    expect(document.activeElement).toBe(vikt);
    fireEvent.keyDown(vikt, { key: "1" }); // a digit in the field, not a choice
    expect(document.activeElement).toBe(vikt);
    fireEvent.change(vikt, { target: { value: "2,4" } });
    fireEvent.keyDown(vikt, { key: "Enter" });
    const number = screen.getByLabelText("Nummer efter G9001-");
    expect(document.activeElement).toBe(number);
    const hull = within(row(2)).getByLabelText(/^Hull/);
    hull.focus();
    expect(fireEvent.keyDown(hull, { key: "Enter" })).toBe(false);
    expect(document.activeElement).toBe(number);
  });

  it("marks or keeps Ej vägd without a reason for a young rabbit", () => {
    renderPaper(paperView({ rabbits: [rabbit(2, { adult: false })] }));
    typeNumber("2");
    fireEvent.keyDown(within(row(2)).getByLabelText("Finns kvar"), {
      key: "1",
    });
    const vikt = within(row(2)).getByLabelText("Vikt");
    const unweighed = within(row(2)).getByRole("button", { name: "Ej vägd" });
    for (const pressed of ["false", "true"]) {
      expect(unweighed.getAttribute("aria-pressed")).toBe(pressed);
      vikt.focus();
      fireEvent.keyDown(vikt, { key: "Enter" });
      expect(document.activeElement).toBe(unweighed);
      fireEvent.keyDown(unweighed, { key: "Enter" });
      expect(unweighed.getAttribute("aria-pressed")).toBe("true");
      expect(document.activeElement).toBe(
        screen.getByLabelText("Nummer efter G9001-"),
      );
    }
  });

  it.each(["Hann inte väga", "Annat skäl"])(
    "focuses the reason and submits the adult row with %s",
    async (reason) => {
      const { a } = renderPaper(paperView({ rabbits: [rabbit(2)] }));
      typeNumber("2");
      const fields = within(row(2));
      const enter = (target: HTMLElement) =>
        fireEvent.keyDown(target, { key: "Enter" });
      fireEvent.keyDown(fields.getByLabelText("Finns kvar"), { key: "1" });
      enter(fields.getByLabelText("Vikt"));
      const toggle = fields.getByRole("button", { name: "Ej vägd" });
      expect(document.activeElement).toBe(toggle);
      enter(toggle);
      const first = fields.getByRole("button", { name: "Hann inte väga" });
      expect(document.activeElement).toBe(first);
      if (reason === "Annat skäl") {
        const other = fields.getByRole("button", { name: "Annat …" });
        other.focus();
        enter(other);
        const input = fields.getByLabelText("Annat skäl");
        expect(document.activeElement).toBe(input);
        enter(input);
        expect(document.activeElement).toBe(input);
        fireEvent.change(input, { target: { value: reason } });
        enter(input);
      } else {
        enter(first);
      }
      expect(document.activeElement).toBe(
        screen.getByLabelText("Nummer efter G9001-"),
      );
      fireEvent.click(sendButton());
      await waitFor(() => expect(a.submitReport).toHaveBeenCalledTimes(1));
      expect(a.submitReport.mock.calls[0][2].rabbits[2]).toMatchObject({
        val: "kvar",
        vikt: null,
        ej_vagd: reason,
      });
    },
  );

  // #627: answered while the rabbit moves. As the server's check: any answer for a moved rabbit is refused.
  const moved = {
    state: "via_flytt",
    later: { kind: "TRANSFER", date: "2027-01-05" },
  } as const;
  const movable = () => {
    const a = actions();
    const form = (v: ReportView) => (
      <ReportForm
        env="demo"
        view={v}
        actions={a}
        post={5}
        paper={paperProps()}
      />
    );
    const { rerender } = render(form(paperView()));
    a.dryRun.mockImplementation((...args: unknown[]) => {
      const refused = !!(args[2] as Submission).rabbits["2"];
      return ok({
        ok: !refused,
        refusals: refused
          ? [{ individual_id: 2, code: "senare_handelse", message: "x" }]
          : [],
        warnings: [],
      });
    });
    return {
      a,
      move: () =>
        rerender(form(paperView({ rabbits: [rabbit(1), rabbit(2, moved)] }))),
    };
  };
  const answer2 = (weight: string) => {
    fireEvent.click(within(row(2)).getByLabelText("Finns kvar"));
    fireEvent.change(within(row(2)).getByLabelText("Vikt"), {
      target: { value: weight },
    });
  };

  it.each([
    ["an unreadable weight in the rest", () => answer2("ca 3"), /Ange vikten/],
    ["a good weight in the rest", () => answer2("3,1"), /senare händelse/],
    [
      "a row typed in by number",
      () => {
        typeNumber("2");
        answer2("3,1");
      },
      /senare händelse i Stamboken. Klicka Ta bort svaret/,
    ],
    [
      "the rest marked as not stated",
      () =>
        fireEvent.click(
          screen.getByRole("button", {
            name: "Markera som ej angivna på blanketten",
          }),
        ),
      /senare händelse i Stamboken. Klicka Ta bort svaret/,
    ],
  ])(
    "lets a moved rabbit's answer go, so that Skicka works: %s (#627)",
    async (_, answer, text) => {
      const { a, move } = movable();
      answer();
      expect(
        screen.queryByRole("button", { name: "Ta bort svaret" }),
      ).toBeNull(); // still to answer
      move();
      // says so before Skicka does
      expect(
        within(row(2)).getByText(/Flyttad 5 januari 2027, räknas via flytten/),
      ).toBeTruthy();
      expect(within(row(2)).queryByText("✓ Klar")).toBeNull();
      fireEvent.click(sendButton());
      const link = await screen.findByRole("link", { name: /G9001-2/ });
      expect(a.submitReport).not.toHaveBeenCalled();
      fireEvent.click(link);
      expect(row(2).contains(document.activeElement)).toBe(true);
      expect(within(row(2)).getByText(text)).toBeTruthy();
      fireEvent.click(
        within(row(2)).getByRole("button", { name: "Ta bort svaret" }),
      );
      expect(screen.queryByRole("group", { name: /G9001-2/ })).toBeNull();
      expect(screen.queryByText("1 kanin är inte klar")).toBeNull();
      fireEvent.click(sendButton());
      await waitFor(() => expect(a.submitReport).toHaveBeenCalled());
      expect(
        (a.submitReport.mock.calls[0][2] as Submission).rabbits["2"],
      ).toBeUndefined();
    },
  );

  it.each(["the dry run", "Skicka"])(
    "reads the page again when %s finds the move first, so the answer can go (#627)",
    async (by) => {
      const { a, move } = movable();
      if (by === "Skicka") {
        a.dryRun.mockImplementation(() =>
          ok({ ok: true, refusals: [], warnings: [] }),
        );
        a.submitReport.mockImplementationOnce(() =>
          Promise.resolve({
            ok: false as const,
            problem: {
              status: 422,
              title: "t",
              detail: "x",
              extensions: {
                refusals: [
                  { individual_id: 2, code: "senare_handelse", message: "x" },
                ],
              },
            },
          }),
        );
      }
      refresh.mockImplementation(move); // the new view, as from the server
      answer2("3,1");
      fireEvent.click(sendButton());
      await screen.findByRole("link", { name: /G9001-2/ });
      expect(refresh).toHaveBeenCalledTimes(1);
      expect(within(row(2)).getByText(/Klicka Ta bort svaret/)).toBeTruthy();
      expect(within(row(2)).getByLabelText("Vikt")).toHaveProperty(
        "value",
        "3,1",
      );
      a.submitReport.mockClear();
      fireEvent.click(
        within(row(2)).getByRole("button", { name: "Ta bort svaret" }),
      );
      fireEvent.click(sendButton());
      await waitFor(() => expect(a.submitReport).toHaveBeenCalled());
      expect(
        (a.submitReport.mock.calls[0][2] as Submission).rabbits["2"],
      ).toBeUndefined();
    },
  );

  it("reads the page again when the server no longer lists an answered rabbit (#627)", async () => {
    const a = actions();
    const form = (v: ReportView) => (
      <ReportForm
        env="demo"
        view={v}
        actions={a}
        post={5}
        paper={paperProps()}
      />
    );
    const { rerender } = render(form(paperView()));
    a.dryRun.mockImplementation((...args: unknown[]) => {
      const refused = !!(args[2] as Submission).rabbits["2"];
      return ok({
        ok: !refused,
        refusals: refused
          ? [
              {
                individual_id: 2,
                code: "okand_kanin",
                message: "Inte i listan",
              },
            ]
          : [],
        warnings: [],
      });
    });
    refresh.mockImplementation(() =>
      rerender(form(paperView({ rabbits: [rabbit(1), rabbit(3)] }))),
    );
    typeNumber("2");
    answer2("3,1");
    typeNumber("3");
    expect(screen.getByText("2 inmatade, 1 kvar")).toBeTruthy();
    fireEvent.click(sendButton());
    // says which row went and why, by its number; nothing is left to fix, and there is no row to go to
    const box = await screen.findByRole("alert");
    await waitFor(() =>
      expect(within(box).getByRole("listitem").textContent).toBe(
        "G9001-2 Kanin2: Kaninen finns inte längre i listan, så svaret skickas inte med.",
      ),
    );
    expect(within(box).getByText("Rapporten är inte skickad")).toBeTruthy();
    expect(within(box).queryByRole("link")).toBeNull();
    expect(within(box).queryByRole("button")).toBeNull();
    expect(screen.queryByRole("group", { name: /G9001-2/ })).toBeNull();
    expect(screen.getByText("1 inmatad, 1 kvar")).toBeTruthy();
    typeNumber("3");
    expect(screen.getByRole("link", { name: "rad 1" })).toBeTruthy();
    fireEvent.click(sendButton());
    await waitFor(() => expect(a.submitReport).toHaveBeenCalled());
  });

  it("drops a rabbit's missing choice when it moves: no red row without choices (#627)", async () => {
    const { a, move } = movable();
    a.dryRun.mockImplementation(() =>
      ok({
        ok: false,
        refusals: [{ individual_id: 2, code: "inte_klar", message: "x" }],
        warnings: [],
      }),
    );
    fireEvent.click(sendButton());
    await screen.findByText("1 kanin är inte klar");
    move();
    expect(screen.queryByText("1 kanin är inte klar")).toBeNull();
    expect(screen.queryByRole("group", { name: /G9001-2/ })).toBeNull();
  });

  it("shows what the server refuses for a rabbit the page does not know is to be answered (#627)", async () => {
    const { a } = renderPaper(
      paperView({ rabbits: [rabbit(1), rabbit(2, moved)] }),
    );
    a.dryRun.mockImplementation(() =>
      ok({
        ok: false,
        refusals: [2, 99].map((individual_id) => ({
          individual_id,
          code: "inte_klar",
          message: "x",
        })),
        warnings: [],
      }),
    );
    fireEvent.click(sendButton());
    await screen.findByText("2 kaniner är inte klara");
    expect(screen.getByRole("link", { name: "Kanin 99" })).toBeTruthy();
    expect(row(2)).toBeTruthy(); // the link's target
  });

  it("takes a full number from another herd as written", () => {
    renderPaper(
      paperView({ rabbits: [rabbit(1), rabbit(2, { number: "G9002-77" })] }),
    );
    const input = screen.getByLabelText("Nummer efter G9001-");
    fireEvent.change(input, { target: { value: "g9002-77" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByRole("group", { name: /G9002-77/ })).toBeTruthy();
  });

  it("goes År, Månad, number on Enter, and back from Anteckning", () => {
    renderPaper();
    typeNumber("2");
    fireEvent.keyDown(within(row(2)).getByLabelText("Finns kvar"), {
      key: "2",
    });
    const year = within(row(2)).getByLabelText("År");
    expect(document.activeElement).toBe(year); // the year first (Jonas 2026-12-05)
    fireEvent.keyDown(year, { key: "Enter" }); // no year yet: it stays
    expect(document.activeElement).toBe(year);
    fireEvent.change(year, { target: { value: "2026" } });
    fireEvent.keyDown(year, { key: "Enter" });
    const month = within(row(2)).getByLabelText("Månad (frivillig)");
    expect(document.activeElement).toBe(month);
    fireEvent.keyDown(month, { key: "Enter" });
    const number = screen.getByLabelText("Nummer efter G9001-");
    expect(document.activeElement).toBe(number);
    const note = within(row(2)).getByLabelText("Anteckning");
    note.focus();
    expect(fireEvent.keyDown(note, { key: "Enter" })).toBe(false);
    expect(document.activeElement).toBe(number);
  });

  it("does not adopt a local copy behind the member-draft gate, and Börja clears it", async () => {
    vi.useFakeTimers();
    window.localStorage.setItem(
      "arsrapport:demo:G9001:2026",
      JSON.stringify({ rabbits: { "1": { val: "kvar", vikt: 2 } } }),
    );
    const a = actions();
    renderPaper(
      paperView({
        draft: {
          data: {} as never,
          updated_at: "2027-01-02T09:00:00+00:00",
          submission_key: null,
          own: false,
        },
      }),
      a,
    );
    expect(
      screen.getAllByText(/Medlemmen har påbörjat rapporten/).length,
    ).toBeGreaterThan(0);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(a.saveDraft).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", { name: "Börja från blanketten" }),
    );
    expect(
      window.localStorage.getItem("arsrapport:demo:G9001:2026"),
    ).toBeNull();
    expect(
      (within(row(1)).getByLabelText("Finns kvar") as HTMLInputElement).checked,
    ).toBe(false);
  });

  it("Visa alla brings the rows back after the not-done filter", async () => {
    const a = actions();
    a.dryRun.mockImplementationOnce(() =>
      ok({
        ok: false,
        refusals: [
          { individual_id: 2, code: "inte_klar", message: "Välj något." },
        ],
        warnings: [],
      }),
    );
    renderPaper(paperView(), a);
    typeNumber("1");
    fireEvent.click(within(row(1)).getByLabelText("Finns kvar"));
    fireEvent.change(within(row(1)).getByLabelText("Vikt"), {
      target: { value: "2,8" },
    });
    fireEvent.click(sendButton());
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Visa bara dem som inte är klara",
      }),
    );
    expect(screen.queryByRole("group", { name: /G9001-1\b/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Visa alla" }));
    expect(row(1)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Visa alla" })).toBeNull();
  });

  it("says when a number is not there or was entered already", () => {
    renderPaper();
    typeNumber("2399");
    expect(
      screen.getByText(
        "G9001-2399 finns inte bland kaninerna i G9001 den 31 december 2026.",
      ),
    ).toBeTruthy();
    typeNumber("2");
    typeNumber("2");
    expect(screen.getByText(/Redan inmatad på/)).toBeTruthy();
  });

  it("lists the rabbits not on the form and marks them Ej angiven in one go", () => {
    renderPaper();
    typeNumber("1");
    fireEvent.click(within(row(1)).getByLabelText("Finns kvar"));
    expect(
      screen.getByText("Kvar i Stamboken men inte på blanketten (2)"),
    ).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Markera som ej angivna på blanketten",
      }),
    );
    expect(
      screen.getByText("Kvar i Stamboken men inte på blanketten (0)"),
    ).toBeTruthy();
    expect(
      (
        within(row(2)).getByLabelText(
          "Ej angiven på blanketten",
        ) as HTMLInputElement
      ).checked,
    ).toBe(true);
    expect(
      (
        within(row(3)).getByLabelText(
          "Ej angiven på blanketten",
        ) as HTMLInputElement
      ).checked,
    ).toBe(true);
    // the rabbit that is on the form is not marked
    expect(
      (within(row(1)).getByLabelText("Finns kvar") as HTMLInputElement).checked,
    ).toBe(true);
  });

  it("clears the missing choices only for rows marked absent from the paper", async () => {
    const a = actions();
    a.dryRun.mockImplementationOnce(() =>
      ok({
        ok: false,
        refusals: [1, 2, 3].map((id) => ({
          individual_id: id,
          code: "inte_klar",
          message: "",
        })),
        warnings: [],
      }),
    );
    renderPaper(paperView(), a);
    typeNumber("1");
    fireEvent.click(sendButton());
    await screen.findByText("3 kaniner är inte klara");
    fireEvent.click(
      screen.getByRole("button", {
        name: "Markera som ej angivna på blanketten",
      }),
    );
    expect(within(row(2)).getByText("✓ Klar")).toBeTruthy();
    expect(within(row(3)).getByText("✓ Klar")).toBeTruthy();
    const box = screen.getByText("1 kanin är inte klar").closest("div")!;
    expect(within(box).getByRole("link", { name: /G9001-1/ })).toBeTruthy();
  });

  it("sends the item, the dates and the contact changes with ?post=, and leaves on a clean receipt", async () => {
    const { a, p } = renderPaper();
    typeNumber("1");
    fireEvent.click(within(row(1)).getByLabelText("Finns kvar"));
    fireEvent.change(within(row(1)).getByLabelText("Vikt"), {
      target: { value: "2,8" },
    });
    fireEvent.click(
      screen.getByRole("button", {
        name: "Markera som ej angivna på blanketten",
      }),
    );
    fireEvent.change(screen.getByLabelText("Telefon"), {
      target: { value: "070-1234567" },
    });
    fireEvent.click(screen.getByLabelText("Nej"));
    fireEvent.click(sendButton());
    await waitFor(() => expect(a.submitReport).toHaveBeenCalledTimes(1));
    const [herd, year, body, env, post] = a.submitReport.mock.calls[0];
    expect([herd, year, env, post]).toEqual(["G9001", 2026, "demo", 5]);
    expect(body).toMatchObject({
      inbox_item_id: 5,
      received_on: "2027-01-03",
      matrikel: {
        telefon: "070-1234567",
        publicering: { ja: false, utom: [] },
      },
      rabbits: {
        "1": { val: "kvar", vikt: 2.8 },
        "2": { val: "ej_angiven" },
        "3": { val: "ej_angiven" },
      },
    });
    expect(body).not.toHaveProperty("signed_on");
    expect(a.dryRun.mock.calls[0][4]).toBe(5);
    await waitFor(() =>
      expect(p.leave).toHaveBeenCalledWith(
        "G9001 inskickad: 1 finns kvar, 1 ej angiven.",
        "next",
      ),
    );
    expect(refresh).not.toHaveBeenCalled();
  });

  it("refuses a form date later than the day it came in", async () => {
    const { a } = renderPaper();
    typeNumber("1");
    fireEvent.click(within(row(1)).getByLabelText("Finns kvar"));
    fireEvent.change(screen.getByLabelText("Mottagen"), {
      target: { value: "2027-01-01" },
    });
    fireEvent.change(screen.getByLabelText("Blankettens datum"), {
      target: { value: "2027-01-02" },
    });
    fireEvent.click(sendButton());
    expect(
      await screen.findByText(
        "Blankettens datum kan inte vara senare än dagen den kom in.",
      ),
    ).toBeTruthy();
    expect(a.dryRun).not.toHaveBeenCalled();
  });

  it.each(["dry run", "submit"])(
    "keeps the typed buyer after an email refusal at %s",
    async (stage) => {
      const a = actions();
      const message =
        "E-postadressen kan inte användas. Kontrollera den med medlemmen.";
      const code = "epost_kan_inte_anvandas";
      if (stage === "dry run") {
        a.dryRun.mockResolvedValueOnce({
          ok: true,
          data: {
            ok: false,
            refusals: [{ individual_id: null, code, message }],
            warnings: [],
          },
        });
      } else {
        a.submitReport.mockResolvedValueOnce({
          ok: false,
          problem: {
            status: 409,
            title: "Konflikt",
            detail: message,
            extensions: { code, field: "epost" },
          },
        });
      }
      a.getGenebankHerds = vi.fn(async () => ({
        success: true as const,
        herds: [],
      }));
      renderPaper(paperView({ rabbits: [rabbit(1)] }), a);
      typeNumber("1");
      fireEvent.click(within(row(1)).getByLabelText("Såld"));
      fireEvent.click(screen.getByLabelText("Utanför genbanken"));
      fireEvent.click(screen.getByRole("radio", { name: "Ja" })); // the buyer has e-mail (before 2027)
      const buyer = {
        name: "Ola Köpare",
        town: "Visby",
        postal_address: "Testgatan 1",
        email: "ola@example.invalid",
        notice_only: true,
      };
      fireEvent.change(
        within(screen.getByRole("dialog")).getByLabelText(/Köparens namn/),
        {
          target: { value: buyer.name },
        },
      );
      fireEvent.change(
        within(screen.getByRole("dialog")).getByLabelText(/^Ort/),
        {
          target: { value: buyer.town },
        },
      );
      fireEvent.change(
        within(screen.getByRole("dialog")).getByLabelText(/^Postadress/),
        {
          target: { value: buyer.postal_address },
        },
      );
      fireEvent.change(
        within(screen.getByRole("dialog")).getByLabelText(/^E-post/),
        {
          target: { value: buyer.email },
        },
      );
      fireEvent.change(screen.getByLabelText("Månad"), {
        target: { value: "1" },
      });
      fireEvent.click(
        screen.getByRole("button", { name: "Spara försäljningen" }),
      );
      const email = screen.getByLabelText<HTMLInputElement>("E-post");
      fireEvent.change(email, { target: { value: "gammal@example.invalid" } });
      fireEvent.change(screen.getByLabelText("Telefon"), {
        target: { value: "070-1234567" },
      });
      fireEvent.click(sendButton());

      fireEvent.click(await screen.findByRole("link", { name: message }));
      await waitFor(() => expect(document.activeElement).toBe(email));
      expect(
        screen.getByRole("textbox", { name: "E-post", description: message }),
      ).toBe(email);
      expect(email.getAttribute("aria-invalid")).toBe("true");
      expect(email.value).toBe("gammal@example.invalid");
      expect(refresh).not.toHaveBeenCalled();
      expect(a.submitReport).toHaveBeenCalledTimes(stage === "submit" ? 1 : 0);

      fireEvent.change(email, { target: { value: "ratt@example.invalid" } });
      expect(email.hasAttribute("aria-invalid")).toBe(false);
      fireEvent.click(sendButton());
      await waitFor(() =>
        expect(a.submitReport).toHaveBeenCalledTimes(
          stage === "submit" ? 2 : 1,
        ),
      );
      expect(a.submitReport.mock.calls.at(-1)![2]).toMatchObject({
        rabbits: {
          "1": { val: "sald", sald: { till: "utanfor", kopare: buyer } },
        },
        matrikel: { epost: "ratt@example.invalid", telefon: "070-1234567" },
      });
    },
  );

  it("keeps the matrikel and the buyer out of the draft and localStorage", async () => {
    vi.useFakeTimers();
    const { a } = renderPaper();
    typeNumber("1");
    fireEvent.click(within(row(1)).getByLabelText("Finns kvar"));
    fireEvent.change(screen.getByLabelText("Telefon"), {
      target: { value: "070-1234567" },
    });
    fireEvent.change(screen.getByLabelText("E-post"), {
      target: { value: "x@example.invalid" },
    });
    await vi.advanceTimersByTimeAsync(2500);
    expect(a.saveDraft).toHaveBeenCalled();
    const [, , data, , , , , post] = a.saveDraft.mock.calls.at(-1)!;
    expect(post).toBe(5);
    expect(JSON.stringify(data)).not.toMatch(/matrikel|070-1234567|example/);
    expect(Object.keys(data)).not.toContain("matrikel");
    const stored = Object.values(window.localStorage).join("");
    expect(stored).not.toMatch(/matrikel|070-1234567|example/);
  });

  it("Försök igen sends the frozen body, matrikel and post included, to submitReport only", async () => {
    const a = actions();
    a.submitReport.mockImplementationOnce(() => fail(504));
    renderPaper(paperView(), a);
    typeNumber("1");
    fireEvent.click(within(row(1)).getByLabelText("Finns kvar"));
    fireEvent.change(screen.getByLabelText("Telefon"), {
      target: { value: "070-1234567" },
    });
    fireEvent.click(
      screen.getByRole("button", {
        name: "Markera som ej angivna på blanketten",
      }),
    );
    fireEvent.change(within(row(1)).getByLabelText("Vikt"), {
      target: { value: "2,8" },
    });
    fireEvent.click(sendButton());
    const retry = await screen.findByRole("button", { name: "Försök igen" });
    // the form is locked; what is typed now does not change the frozen body
    fireEvent.click(retry);
    await waitFor(() => expect(a.submitReport).toHaveBeenCalledTimes(2));
    expect(a.dryRun).toHaveBeenCalledTimes(1);
    const [first, second] = a.submitReport.mock.calls;
    expect(second[2]).toBe(first[2]);
    expect(second[2].matrikel).toEqual({ telefon: "070-1234567" });
    expect(second[4]).toBe(5);
  });

  it("stays on the receipt when the matrikel took something or skipped it, with no value", async () => {
    const a = actions();
    a.submitReport.mockImplementationOnce(() =>
      ok({
        ...receipt,
        matrikel: ["telefon"],
        warnings: [
          {
            individual_id: null,
            code: "senare_andring",
            message: "Kontrollera blankettens uppgift om adress med medlemmen.",
          },
        ],
      }),
    );
    const { p } = renderPaper(paperView(), a);
    typeNumber("1");
    fireEvent.click(within(row(1)).getByLabelText("Finns kvar"));
    fireEvent.change(within(row(1)).getByLabelText("Vikt"), {
      target: { value: "2,8" },
    });
    fireEvent.change(screen.getByLabelText("Telefon"), {
      target: { value: "070-1234567" },
    });
    fireEvent.click(
      screen.getByRole("button", {
        name: "Markera som ej angivna på blanketten",
      }),
    );
    fireEvent.click(sendButton());
    expect(
      await screen.findByText(/Sparat i matrikeln: telefon\./),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Kontrollera blankettens uppgift om adress med medlemmen.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/070-1234567/)).toBeNull();
    expect(p.leave).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Nästa blankett" }));
    expect(p.leave).toHaveBeenCalledWith(null, "next");
    expect(refresh).not.toHaveBeenCalled();
  });

  it("shows only the arrival day on the receipt after a paper submission", async () => {
    const a = actions();
    a.submitReport.mockResolvedValueOnce({
      ok: true,
      data: {
        ...receipt,
        created_at: "2027-01-15T11:00:00Z",
        matrikel: ["telefon"],
      },
    });
    renderPaper(paperView({ rabbits: [] }), a);
    fireEvent.change(screen.getByLabelText("Mottagen"), {
      target: { value: "2027-01-12" },
    });
    fireEvent.change(screen.getByLabelText("Telefon"), {
      target: { value: "070-1234567" },
    });
    fireEvent.click(sendButton());
    expect(
      await screen.findByRole("heading", {
        name: "Klart. Årsrapporten för G9001 kom in 12 januari 2027.",
      }),
    ).toBeTruthy();
  });

  it("warns when the typed account ends like the stored one, and shows no stored value but its end", () => {
    renderPaper();
    fireEvent.change(screen.getByLabelText("Kontonummer"), {
      target: { value: "123456712" },
    });
    expect(
      screen.getByText(/Samma slutsiffror som nuvarande konto/),
    ).toBeTruthy();
  });

  it("asks for a clearing number for a bankkonto only", () => {
    renderPaper();
    fireEvent.change(screen.getByLabelText("Clearingnummer"), {
      target: { value: "8327" },
    });
    fireEvent.click(screen.getByLabelText("Plusgiro"));
    expect(screen.queryByLabelText("Clearingnummer")).toBeNull();
    fireEvent.click(screen.getByLabelText("Bankkonto"));
    // the clearing number typed for the other box is gone, not sent with a plusgiro
    expect(
      (screen.getByLabelText("Clearingnummer") as HTMLInputElement).value,
    ).toBe("");
  });

  it("says there is no account when the matrikel has none", () => {
    renderPaper(
      paperView({
        item: {
          id: 5,
          received_at: "2027-01-03T10:00:00+00:00",
          state: "tagen",
          account_end: null,
        },
      }),
    );
    expect(screen.getByText("Inget konto i matrikeln")).toBeTruthy();
  });

  it("says there is an account when its end is too short to show", () => {
    renderPaper(
      paperView({
        item: {
          id: 5,
          received_at: "2027-01-03T10:00:00+00:00",
          state: "tagen",
          account_end: "",
        },
      }),
    );
    expect(screen.getByText("Det finns ett konto i matrikeln")).toBeTruthy();
  });

  it("asks nothing of the form first when the intyg are not done", () => {
    renderPaper(paperView(), actions(), paperProps({ intygPending: true }));
    expect(screen.getByText(/Registrera intygen i ärendet först/)).toBeTruthy();
    expect(screen.queryByLabelText("Mottagen")).toBeNull();
  });

  it("submits a member's draft on paper with an unfinished waiting death", async () => {
    vi.useFakeTimers();
    const state = emptyState();
    state.rabbits[waiting.individual_id] = { ...EMPTY_ENTRY, val: "dod" };
    const { a } = renderPaper(
      paperView({
        rabbits: [],
        vantande: [waiting],
        draft: {
          data: toDraft(state, [waiting]),
          updated_at: "2027-01-02T09:00:00+00:00",
          submission_key: null,
          own: false,
        },
      }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Fortsätt på medlemmens utkast" }),
    );
    fireEvent.change(
      screen.getByLabelText(/Meddelande till genbanksansvarig/),
      {
        target: { value: "Från blanketten" },
      },
    );
    await act(() => vi.advanceTimersByTimeAsync(2100));
    await act(async () => fireEvent.click(sendButton()));
    expect(a.submitReport).toHaveBeenCalledTimes(1);
    expect(a.submitReport.mock.calls[0][2]).not.toHaveProperty("vantande");
    const draft = a.saveDraft.mock.calls[0][2];
    expect(draft).not.toHaveProperty("vantande");
    expect(draft.form).not.toHaveProperty("vantande");
    expect(draft.form.rabbits).toEqual({});
  });

  it("shows a member's draft behind a gate, but not the helper's own", () => {
    const draft = {
      data: { rabbits: { "1": { val: "kvar", vikt: 2.5 } } } as never,
      updated_at: "2027-01-02T09:00:00+00:00",
      submission_key: null,
      own: false,
    };
    const { unmount } = render(
      <ReportForm
        env="demo"
        view={paperView({ draft })}
        actions={actions()}
        post={5}
        paper={paperProps()}
      />,
    );
    expect(
      screen.getByText(/Medlemmen har påbörjat rapporten \(senast/),
    ).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "Fortsätt på medlemmens utkast" }),
    );
    expect(
      (within(row(1)).getByLabelText("Finns kvar") as HTMLInputElement).checked,
    ).toBe(true);
    unmount();
    renderPaper(paperView({ draft: { ...draft, own: true } }));
    expect(screen.queryByText(/Medlemmen har påbörjat/)).toBeNull();
  });

  it("shows a member's answer for an older rabbit when the helper takes the draft (#541)", () => {
    const draft = {
      data: {
        rabbits: {
          "4": { val: "dod", dod: { ar: 2024, manad: null, dag: null } },
        },
      } as never,
      updated_at: "2027-01-02T09:00:00+00:00",
      submission_key: null,
      own: false,
    };
    const older = rabbit(4, { frivillig: true, birth_date: "2021-05-01" });
    renderPaper(
      paperView({
        draft,
        rabbits: [rabbit(1), rabbit(2), rabbit(3), older],
      }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Fortsätt på medlemmens utkast" }),
    );
    expect(
      (within(row(4)).getByLabelText("Död") as HTMLInputElement).checked,
    ).toBe(true); // the helper sees the answer Skicka would send
  });

  it("takes out an older rabbit's answer that the helper took from the member's draft (#541)", () => {
    const draft = {
      data: {
        rabbits: {
          "4": { val: "dod", dod: { ar: 2024, manad: null, dag: null } },
        },
      } as never,
      updated_at: "2027-01-02T09:00:00+00:00",
      submission_key: null,
      own: false,
    };
    const older = rabbit(4, { frivillig: true, birth_date: "2021-05-01" });
    renderPaper(
      paperView({
        draft,
        rabbits: [rabbit(1), rabbit(2), rabbit(3), older],
      }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Fortsätt på medlemmens utkast" }),
    );
    fireEvent.click(
      within(row(4)).getByRole("button", { name: "Ta bort svaret" }),
    );
    expect(screen.queryByRole("group", { name: /G9001-4\b/ })).toBeNull(); // the form did not name it
    typeNumber("4");
    expect(
      (within(row(4)).getByLabelText("Död") as HTMLInputElement).checked,
    ).toBe(false);
  });

  it("offers no Ej angiven for an older rabbit typed in: it needs no answer (#541)", () => {
    const older = rabbit(4, { frivillig: true, birth_date: "2021-05-01" });
    renderPaper(paperView({ rabbits: [rabbit(1), older] }));
    typeNumber("4");
    expect(within(row(4)).getByLabelText("Död")).toBeTruthy();
    expect(
      within(row(4)).queryByLabelText("Ej angiven på blanketten"),
    ).toBeNull();
  });

  it("hides the member-draft gate while Back reads the page again, and takes the new view without a draft", async () => {
    vi.useFakeTimers();
    const draft = {
      data: { rabbits: { "1": { val: "kvar", vikt: 2.5 } } } as never,
      updated_at: "2027-01-02T09:00:00+00:00",
      submission_key: null,
      own: false,
    };
    const gated = paperView({ draft });
    const a = actions();
    render(
      <ReportForm
        env="demo"
        view={gated}
        actions={a}
        post={5}
        paper={paperProps()}
      />,
    ).unmount();
    // the same report saved from its ordinary page meanwhile
    const other = render(
      <ReportForm env="demo" view={paperView({ item: null })} actions={a} />,
    );
    fireEvent.click(within(row(1)).getByLabelText("Finns kvar"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    other.unmount();
    const { rerender } = render(
      <ReportForm
        env="demo"
        view={gated}
        actions={a}
        post={5}
        paper={paperProps()}
      />,
    );
    await act(async () => {}); // the reload asks for the page once the writes on their way have answered
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(
      screen.queryByRole("button", { name: "Fortsätt på medlemmens utkast" }),
    ).toBeNull();
    expect(screen.getAllByText("Hämtar senaste versionen…")).not.toHaveLength(
      0,
    );
    // the member sent the report meanwhile: no draft, and no crash on the old gate
    rerender(
      <ReportForm
        env="demo"
        view={paperView()}
        actions={a}
        post={5}
        paper={paperProps()}
      />,
    );
    expect(screen.queryByText(/Medlemmen har påbörjat/)).toBeNull();
  });

  it("starts empty on Börja från blanketten", () => {
    renderPaper(
      paperView({
        draft: {
          data: { rabbits: { "1": { val: "kvar", vikt: 2.5 } } } as never,
          updated_at: "2027-01-02T09:00:00+00:00",
          submission_key: null,
          own: false,
        },
      }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Börja från blanketten" }),
    );
    // nothing of the member's draft was taken over
    expect(
      (within(row(1)).getByLabelText("Finns kvar") as HTMLInputElement).checked,
    ).toBe(false);
    expect(
      screen.getByText("Kvar i Stamboken men inte på blanketten (3)"),
    ).toBeTruthy();
  });

  const reported = () =>
    paperView({
      report: {
        id: 1,
        status: "submitted",
        source: "login",
        revision: 4,
        received_at: "2027-01-02T09:00:00+00:00",
        report_date: "2027-01-02",
        on_time: true,
        submitted: { rabbits: { "1": { val: "kvar", vikt: 2.8 } } as never },
        not_stated: [],
        can_complete_missing: false,
        can_change: true,
        can_withdraw: false,
        withdraw_until: null,
        villkor: { hane: true, hona: true, kull: true, i_tid: true },
      },
    });

  it("archives each open form page and leaves, over a report already sent", async () => {
    const p = paperProps();
    renderPaper(reported(), actions(), p);
    expect(
      screen.getByText(/Redan rapporterad den 2 januari 2027/),
    ).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "Arkivera blanketten" }),
    );
    await waitFor(() =>
      expect(p.leave).toHaveBeenCalledWith(
        "Blanketten för G9001 är arkiverad.",
        "inbox",
      ),
    );
    expect(p.archive).toHaveBeenCalledTimes(2);
    expect(p.archive).toHaveBeenNthCalledWith(1, 11);
    expect(p.archive).toHaveBeenNthCalledWith(2, 12);
  });

  it("needs a reason to change a report from paper, and sends its revision", async () => {
    const a = actions();
    renderPaper(reported(), a);
    const change = screen.getByRole("button", { name: "Ändra rapporten" });
    expect((change as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Varför ändras rapporten?"), {
      target: { value: "Ny blankett från medlemmen" },
    });
    fireEvent.click(change);
    fireEvent.click(
      screen.getByRole("button", {
        name: "Markera som ej angivna på blanketten",
      }),
    );
    fireEvent.click(sendButton());
    await waitFor(() => expect(a.submitReport).toHaveBeenCalled());
    expect(a.submitReport.mock.calls[0][2]).toMatchObject({
      revision: 4,
      reason: "Ny blankett från medlemmen",
    });
  });

  it("does not archive when a page cannot be dismissed", async () => {
    const p = paperProps({
      archive: vi.fn().mockResolvedValue({
        ok: false,
        problem: {
          status: 409,
          title: "Konflikt",
          detail: "Sidan är redan arkiverad.",
        },
      }),
    });
    renderPaper(reported(), actions(), p);
    fireEvent.click(
      screen.getByRole("button", { name: "Arkivera blanketten" }),
    );
    expect(await screen.findByText("Sidan är redan arkiverad.")).toBeTruthy();
    expect(p.leave).not.toHaveBeenCalled();
  });

  it("asks a reason of a helper after the last day, and lets the form open", async () => {
    const a = actions();
    renderPaper(
      paperView({
        round: {
          start_date: "2026-12-31",
          deadline: "2027-01-31",
          end_date: "2000-01-01",
          activated: true,
          open: false,
        },
      }),
      a,
    );
    expect(
      screen.getByLabelText("Varför kommer blanketten in efter sista dagen?"),
    ).toBeTruthy();
    expect(screen.getByLabelText("Mottagen")).toBeTruthy();
  });

  it("ends a genebank with no rabbit choices", async () => {
    const a = actions();
    renderPaper(paperView(), a);
    fireEvent.click(screen.getByLabelText("Jag avslutar min besättning"));
    fireEvent.click(screen.getByLabelText(/även avsluta mitt medlemskap/));
    fireEvent.click(sendButton());
    await waitFor(() => expect(a.submitReport).toHaveBeenCalled());
    expect(a.submitReport.mock.calls[0][2]).toMatchObject({
      ending_genbank: true,
      membership_after_end: "avsluta_medlemskap",
    });
  });
});
