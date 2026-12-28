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

const actions = vi.hoisted(() => ({ addNote: vi.fn() }));
vi.mock("@/app/(app)/stamboken/(dashboard)/inkorg/actions", () => actions);

vi.mock("@/lib/mode-context", () => ({ useMode: () => "prod" }));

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
    const vera = { id: 9, name: "Vera Lind" };
    const form = (people: { id: number; name: string }[]) =>
      render(
        <WriteNote
          itemId={7}
          userId={3}
          choices={[{ about: "ingen" }]}
          people={people}
        />,
      );
    form([vera]);
    fireEvent.click(screen.getByRole("button", { name: "Skriv anteckning" }));
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "Är det samma kanin?" },
    });
    fireEvent.click(screen.getByRole("radio"));
    fireEvent.change(screen.getByRole("combobox", { name: "Be någon titta" }), {
      target: { value: "9" },
    });
    expect(screen.getByText(/Vera Lind ser ärendet/)).toBeVisible();
    cleanup();
    form([{ id: 8, name: "Olle Berg" }]); // back to the draft, and Vera no longer works the genebank
    expect(screen.getByRole("combobox")).toHaveValue("");
    cleanup();
    form([vera]);
    fireEvent.click(screen.getByRole("button", { name: "Spara anteckningen" }));
    await waitFor(() => expect(screen.queryByRole("textbox")).toBeNull());
    expect(actions.addNote).toHaveBeenCalledWith(
      7,
      "Är det samma kanin?",
      "ingen",
      "prod",
      9,
    );
  });
});

describe("AskedToLook (#409)", () => {
  const stina = { id: 4, name: "Stina Berg" };
  const vera = { id: 3, name: "Vera Lind" };
  const show = (userId: number) =>
    render(
      <AskedToLook
        userId={userId}
        item={
          {
            id: 7,
            assigned_to: stina,
            asks: [{ to: vera, event: 21 }],
            events: [
              {
                id: 21,
                kind: "anteckning",
                user: stina,
                detail: { anteckning: "Är det samma kanin?" },
              },
            ],
          } as unknown as InboxDetail
        }
      />,
    );

  it("answers the colleague, without asking whom it concerns", async () => {
    actions.addNote.mockResolvedValue({ ok: true, data: {} });
    show(vera.id);
    expect(screen.getByText("Är det samma kanin?")).toBeVisible();
    expect(
      screen.getByText("Ärendet ligger kvar hos Stina Berg."),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Svara Stina Berg" }));
    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.queryByRole("combobox")).toBeNull();
    fireEvent.change(
      screen.getByRole("textbox", { name: "Svar till Stina Berg" }),
      { target: { value: "Ja." } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Spara svaret" }));
    await waitFor(() =>
      expect(actions.addNote).toHaveBeenCalledWith(7, "Ja.", null, "prod"),
    );
  });

  it("says that no answer is needed, or why that failed", async () => {
    actions.addNote.mockResolvedValue({
      ok: false,
      problem: { detail: "Försök igen." },
    });
    show(vera.id);
    fireEvent.click(screen.getByRole("button", { name: "Inget svar behövs" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Försök igen");
    expect(actions.addNote).toHaveBeenCalledWith(
      7,
      "Har tittat. Inget svar behövs.",
      null,
      "prod",
    );
    expect(sessionStorage).toHaveLength(0);
  });

  it("tells the one who asked that there is no answer yet, and others who asked", () => {
    show(stina.id);
    expect(
      screen.getByText("Du har bett Vera Lind titta. Inget svar än."),
    ).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
    cleanup();
    show(5);
    expect(
      screen.getByText("Stina Berg har bett Vera Lind titta. Inget svar än."),
    ).toBeVisible();
  });
});
