import "@/i18n";
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

const actions = vi.hoisted(() => ({
  addNote: vi.fn(),
  answerColleague: vi.fn(),
}));
vi.mock("@/app/(app)/stamboken/(dashboard)/inkorg/actions", () => actions);

vi.mock("@/lib/mode-context", () => ({ useMode: () => "prod" }));

import { answerKey, noteKey } from "@/components/marknad/draft";
import type { InboxDetail } from "@/app/(app)/stamboken/(dashboard)/inkorg/lib";
import { AskedToLook } from "@/app/(app)/stamboken/(dashboard)/inkorg/AskedToLook";
import { WriteNote } from "@/app/(app)/stamboken/(dashboard)/inkorg/WriteNote";

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.clearAllMocks();
});

describe("WriteNote (#403)", () => {
  const write = () => {
    render(
      <WriteNote
        itemId={7}
        userId={3}
        choices={[{ about: "innehavaren", herd: "G1" }, { about: "ingen" }]}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Skriv anteckning" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Anteckning" }), {
      target: { value: "Lovade en bild" },
    });
    fireEvent.click(screen.getByRole("radio", { name: "Innehavaren av G1" }));
    fireEvent.click(screen.getByRole("button", { name: "Spara anteckningen" }));
  };

  const note = (itemId: number, userId = 3) =>
    render(
      <WriteNote
        itemId={itemId}
        userId={userId}
        choices={[{ about: "innehavaren", herd: "G1" }, { about: "ingen" }]}
      />,
    );
  it("has what was typed when one comes back to the case, in that case and for that account only", () => {
    note(7);
    fireEvent.click(screen.getByRole("button", { name: "Skriv anteckning" }));
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "Lovade en bild" },
    });
    fireEvent.click(screen.getByRole("radio", { name: "Innehavaren av G1" }));
    for (const [item, user] of [
      [8, 3],
      [7, 4],
    ]) {
      cleanup();
      note(item, user);
      expect(screen.queryByRole("textbox")).toBeNull();
    }
    cleanup();
    note(7);
    expect(screen.getByRole("textbox")).toHaveValue("Lovade en bild");
    expect(screen.getByRole("textbox")).not.toHaveFocus();
    expect(
      screen.getByRole("radio", { name: "Innehavaren av G1" }),
    ).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Avbryt" }));
    cleanup();
    note(7);
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("takes no more text while it is being saved, and has no draft left to save twice", async () => {
    let answer = (_: unknown) => {};
    actions.addNote.mockReturnValue(new Promise((r) => (answer = r)));
    write();
    await waitFor(() =>
      expect(screen.getByRole("textbox")).toHaveAttribute("readonly"),
    );
    expect(sessionStorage).toHaveLength(0); // one who comes back to the case now finds no form
    await act(async () =>
      answer({ ok: false, problem: { detail: "Försök igen." } }),
    );
    await screen.findByRole("alert");
    expect(sessionStorage).toHaveLength(1);
    expect(screen.getByRole("textbox")).not.toHaveAttribute("readonly");
  });

  it("leaves a new note alone when the answer to the last one comes late", async () => {
    let answer = (_: unknown) => {};
    actions.addNote.mockReturnValue(new Promise((r) => (answer = r)));
    write();
    await waitFor(() => expect(sessionStorage).toHaveLength(0));
    cleanup(); // to another case and back
    note(7);
    fireEvent.click(screen.getByRole("button", { name: "Skriv anteckning" }));
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "Ringde igen" },
    });
    await act(async () => answer({ ok: true, data: {} }));
    cleanup();
    note(7);
    expect(screen.getByRole("textbox")).toHaveValue("Ringde igen");
  });

  it("keeps what was typed when the server fails", async () => {
    actions.addNote.mockResolvedValue({
      ok: false,
      problem: { detail: "Det gick inte att nå servern. Försök igen." },
    });
    write();
    expect(await screen.findByRole("alert")).toHaveTextContent("Försök igen");
    expect(screen.getByRole("textbox", { name: "Anteckning" })).toHaveValue(
      "Lovade en bild",
    );
  });

  it("sends the text and whom it concerns, and closes", async () => {
    actions.addNote.mockResolvedValue({ ok: true, data: {} });
    write();
    await waitFor(() =>
      expect(screen.queryByRole("textbox")).not.toBeInTheDocument(),
    );
    expect(sessionStorage).toHaveLength(0);
    expect(actions.addNote).toHaveBeenCalledWith(
      7,
      "Lovade en bild",
      "innehavaren",
      expect.anything(),
      null,
    );
  });

  it("asks a colleague to look at the case, and not one who has left since (#409)", async () => {
    actions.addNote.mockResolvedValue({ ok: true, data: {} });
    const form = (people: { id: number; name: string }[]) =>
      render(
        <WriteNote
          itemId={7}
          userId={3}
          choices={[{ about: "ingen" }]}
          people={people}
        />,
      );
    form([{ id: 9, name: "Vera Lind" }]);
    fireEvent.click(
      screen.getByRole("button", { name: "Be en kollega titta" }),
    );
    fireEvent.change(
      screen.getByRole("textbox", { name: "Vad vill du fråga?" }),
      { target: { value: "Är det samma kanin?" } },
    );
    fireEvent.click(screen.getByRole("radio"));
    fireEvent.change(screen.getByRole("combobox", { name: "Vem ska titta?" }), {
      target: { value: "9" },
    });
    cleanup();
    form([{ id: 8, name: "Olle Berg" }]); // back to the draft, and Vera no longer works the genebank
    expect(screen.getByRole("combobox")).toHaveValue("");
    expect(screen.getByRole("combobox")).toBeRequired();
    cleanup();
    form([{ id: 9, name: "Vera Lind" }]);
    fireEvent.click(screen.getByRole("button", { name: "Fråga Vera Lind" }));
    await waitFor(() => expect(screen.queryByRole("textbox")).toBeNull());
    expect(actions.addNote).toHaveBeenCalledWith(
      7,
      "Är det samma kanin?",
      "ingen",
      "prod",
      9,
    );
  });

  it("asks nobody in an ordinary note, nor when the case is not the reader's", () => {
    note(7);
    expect(
      screen.queryByRole("button", { name: "Be en kollega titta" }),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Skriv anteckning" }));
    expect(screen.queryByRole("combobox")).toBeNull();
  });
});

describe("AskedToLook (#409)", () => {
  const stina = { id: 4, name: "Stina Berg" };
  const vera = { id: 3, name: "Vera Lind" };
  const asked = (id: number, by = stina) => ({
    id,
    kind: "anteckning",
    user: by,
    detail: { anteckning: `Är det samma kanin? ${id}`, ask: vera.id },
  });
  const answered = (question: number) => ({
    id: question + 1,
    kind: "anteckning",
    user: vera,
    detail: { anteckning: "Ja.", answers: question },
  });
  const box = (userId: number, events: unknown[], open: number | null) => (
    <AskedToLook
      userId={userId}
      item={
        {
          id: 7,
          assigned_to: stina,
          closed_at: null,
          asks: open ? [{ to: vera, event: open }] : [],
          events,
          note_choices: [{ about: "ingen" }],
        } as unknown as InboxDetail
      }
    />
  );
  const show = (...args: Parameters<typeof box>) => render(box(...args));
  const type = (value: string) => {
    fireEvent.click(screen.getByRole("button", { name: "Svara Stina Berg" }));
    fireEvent.change(
      screen.getByRole("textbox", { name: "Svar till Stina Berg" }),
      { target: { value } },
    );
  };
  const save = () =>
    fireEvent.click(screen.getByRole("button", { name: "Spara svaret" }));

  it("answers the question that is shown", async () => {
    actions.answerColleague.mockResolvedValue({ ok: true, data: {} });
    show(vera.id, [asked(21)], 21);
    expect(screen.getByText("Är det samma kanin? 21")).toBeVisible();
    expect(
      screen.getByText("Ärendet ligger kvar hos Stina Berg."),
    ).toBeVisible();
    type("Ja.");
    save();
    await waitFor(() =>
      expect(actions.answerColleague).toHaveBeenCalledWith(
        7,
        21,
        "Ja.",
        "prod",
      ),
    );
    expect(sessionStorage).toHaveLength(0);
  });

  it("keeps a half-written answer for its own question only", () => {
    show(vera.id, [asked(21)], 21);
    type("Ja, men");
    cleanup();
    show(vera.id, [asked(21), asked(31)], 31);
    expect(
      screen.getByRole("button", { name: "Svara Stina Berg" }),
    ).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Anteckning" })).toHaveValue(
      "Ja, men",
    );
    cleanup();
    show(vera.id, [asked(21)], 21);
    expect(
      screen.getByRole("textbox", { name: "Svar till Stina Berg" }),
    ).toHaveValue("Ja, men");
  });

  it("keeps an answer to a question that is over, beside one's own note, to save as a note", async () => {
    sessionStorage.setItem(
      noteKey(vera.id, "prod", 7),
      JSON.stringify({ text: "Ringde.", about: "ingen" }),
    );
    actions.answerColleague.mockResolvedValue({
      ok: false,
      problem: { status: 409, detail: "Frågan gäller inte längre." },
    });
    actions.addNote.mockResolvedValue({ ok: true, data: {} });
    const { rerender } = show(vera.id, [asked(21)], 21);
    type("Ja.");
    save();
    await screen.findByRole("alert");
    rerender(box(vera.id, [asked(21), asked(31)], 31)); // the page is read again, and there is a new question
    expect(screen.getByText(/så svaret är inte sparat/)).toBeVisible();
    expect(screen.getByText("Är det samma kanin? 31")).toBeVisible();
    expect(screen.getByRole("textbox")).toHaveValue("Ja.");
    fireEvent.click(screen.getByRole("radio"));
    fireEvent.click(screen.getByRole("button", { name: "Spara anteckningen" }));
    await waitFor(() => expect(screen.queryByRole("textbox")).toBeNull());
    expect(actions.addNote).toHaveBeenCalledWith(
      7,
      "Ja.",
      "ingen",
      "prod",
      null,
    );
    expect(Object.keys(sessionStorage)).toEqual([noteKey(vera.id, "prod", 7)]);
  });

  it("keeps what was written on while the answer was being saved", async () => {
    let saved!: (res: object) => void;
    actions.answerColleague.mockReturnValue(
      new Promise((resolve) => (saved = resolve)),
    );
    show(vera.id, [asked(21)], 21);
    type("Ja.");
    save();
    cleanup(); // to another case and back
    show(vera.id, [asked(21)], 21);
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "Ja. Se foto 2." },
    });
    await act(async () => saved({ ok: true, data: {} }));
    cleanup();
    show(vera.id, [asked(21), answered(21)], null);
    expect(screen.getByRole("textbox")).toHaveValue("Ja. Se foto 2.");
  });

  it("shows no answer again that was saved", () => {
    sessionStorage.setItem(
      answerKey(vera.id, "prod", 7, 21),
      JSON.stringify({ text: "Ja. " }),
    );
    show(vera.id, [asked(21), answered(21)], null);
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(sessionStorage).toHaveLength(0); // nor does the list say that something is unsaved
  });

  it("keeps what was typed when the connection is lost", async () => {
    actions.answerColleague.mockRejectedValue(new TypeError("Failed to fetch"));
    show(vera.id, [asked(21)], 21);
    type("Ja.");
    save();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Det gick inte att nå servern.",
    );
    expect(screen.getByRole("textbox")).toHaveValue("Ja.");
    cleanup();
    show(vera.id, [asked(21)], 21);
    expect(screen.getByRole("textbox")).toHaveValue("Ja.");
  });

  it("says why when one has looked at what is no longer asked", async () => {
    actions.answerColleague.mockResolvedValue({
      ok: false,
      problem: { status: 409, detail: "Frågan gäller inte längre." },
    });
    const { rerender } = show(vera.id, [asked(21)], 21);
    fireEvent.click(screen.getByRole("button", { name: "Jag har tittat" }));
    await screen.findByRole("alert");
    rerender(box(vera.id, [asked(21), asked(31)], 31)); // another question, which does apply
    expect(screen.queryByText("Frågan gäller inte längre.")).toBeNull();
    rerender(box(vera.id, [asked(21)], null));
    expect(screen.getByRole("status")).toHaveTextContent(
      "Frågan gäller inte längre.",
    );
  });

  it("hides the names from Tyck till", () => {
    show(vera.id, [asked(21)], 21);
    for (const name of screen.getAllByText(/Stina Berg/))
      expect(name.closest('[data-tyck-till="dolj"]')).not.toBeNull();
  });

  it("says that one has looked, or why that failed", async () => {
    actions.answerColleague.mockResolvedValue({
      ok: false,
      problem: { status: 502, detail: "Försök igen." },
    });
    show(vera.id, [asked(21)], 21);
    fireEvent.click(screen.getByRole("button", { name: "Jag har tittat" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Försök igen");
    expect(actions.answerColleague).toHaveBeenCalledWith(
      7,
      21,
      "Jag har tittat på ärendet.",
      "prod",
    );
    expect(sessionStorage).toHaveLength(0);
  });

  it("tells the one who asked that there is no answer yet, and others who asked", () => {
    show(stina.id, [asked(21)], 21);
    expect(
      screen.getByText("Du har bett Vera Lind titta. Inget svar än."),
    ).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
    cleanup();
    show(5, [asked(21)], 21);
    expect(
      screen.getByText("Stina Berg har bett Vera Lind titta. Inget svar än."),
    ).toBeVisible();
  });

  it("shows the answer to both, but not one to an earlier handler", () => {
    show(stina.id, [asked(21), answered(21)], null);
    expect(screen.getByText("Vera Lind svarade:")).toBeVisible();
    expect(screen.getByText("Ja.")).toBeVisible();
    cleanup();
    show(vera.id, [asked(21), answered(21)], null);
    expect(screen.getByText("Du har svarat Stina Berg:")).toBeVisible();
    cleanup();
    show(vera.id, [asked(21, { id: 8, name: "Olle" }), answered(21)], null);
    expect(screen.queryByText(/svara/)).toBeNull();
  });
});
