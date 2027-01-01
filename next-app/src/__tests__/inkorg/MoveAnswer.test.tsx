import "@/i18n";
import i18n from "i18next";
import "@testing-library/jest-dom/vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/lib/mode-context", () => ({ useMode: () => "prod" }));
const actions = vi.hoisted(() => ({
  moveAnswer: vi.fn(),
  undoMovedAnswer: vi.fn(),
}));
vi.mock("@/app/(app)/stamboken/(dashboard)/inkorg/actions", () => actions);

import { MailThread } from "@/app/(app)/stamboken/(dashboard)/inkorg/[id]/MailThread";
import { MoveAnswer } from "@/app/(app)/stamboken/(dashboard)/inkorg/MoveAnswer";
import type { InboxDetail } from "@/app/(app)/stamboken/(dashboard)/inkorg/lib";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const answer = (changes: object = {}, target: object = {}) =>
  ({
    id: 5,
    kind: "mail",
    state: "ny",
    sender: null,
    member_name: null,
    sender_address: "greta@example.com",
    sender_authenticated: true,
    documents: [],
    events: [],
    answer_to: {
      id: 1,
      state: "vantar_uppfodare",
      state_changed_at: "2026-12-03T10:00:00Z",
      waiting_on: { to: "avsandaren", herd: null },
      sender: { id: 9, name: "Greta Alm" },
      assigned_to: { id: 7, name: "Stina Dahl" },
      refusal: null,
      ...target,
    },
    ...changes,
  }) as unknown as InboxDetail;
const show = (item: InboxDetail) =>
  render(<MoveAnswer item={item} userId={7} />);

describe("MoveAnswer (#412)", () => {
  it("shows who wrote beside whom the other case waits for, then opens that case", async () => {
    actions.moveAnswer.mockResolvedValue({ ok: true, data: { id: 1 } });
    show(answer());
    expect(screen.getByRole("link", { name: "ärende 1" })).toHaveAttribute(
      "href",
      "/stamboken/inkorg/1",
    );
    expect(screen.getByText(/greta@example\.com/)).toHaveTextContent(
      /Okänd adress/,
    );
    expect(
      screen.getByText(/^Väntar på svar från Greta Alm, sedan 3 december/),
    ).toHaveAttribute("data-tyck-till", "dolj");
    expect(screen.queryByText("Frågan gick till")).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "Flytta svaret till ärende 1" }),
    );
    await waitFor(() =>
      expect(push).toHaveBeenCalledWith("/stamboken/inkorg/1"),
    );
    expect(actions.moveAnswer).toHaveBeenCalledWith(5, 1, "prod");
  });

  it("offers to put the photo in the case that waits for the rabbit's certificate (#851)", async () => {
    actions.moveAnswer.mockResolvedValue({ ok: true, data: { id: 1 } });
    show(answer({ kind: "upload" }, { corrects: "G9001-2511" }));
    expect(
      screen.getByRole("link", { name: "Ärende 1" }).closest("p"),
    ).toHaveTextContent("Ärende 1 väntar på ett rättat intyg för G9001-2511.");
    expect(screen.queryByText("Svaret kom från")).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "Lägg fotot i ärende 1" }),
    );
    await waitFor(() =>
      expect(push).toHaveBeenCalledWith("/stamboken/inkorg/1"),
    );
    expect(actions.moveAnswer).toHaveBeenCalledWith(5, 1, "prod");
  });

  it("shows the address asked and the question, to compare with the answer", () => {
    const asked = { text: "Vilken färg?", address: "vera@example.com" };
    show(answer({}, { asked }));
    for (const text of [asked.text, asked.address])
      expect(screen.getByText(text)).toHaveAttribute("data-tyck-till", "dolj");
  });

  it("says why it cannot move instead of a button, and nothing when there is no other case", () => {
    show(answer({}, { refusal: "Båda ärendena måste vara öppna." }));
    expect(screen.getByText("Båda ärendena måste vara öppna.")).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
    cleanup();
    const { container } = show(answer({ answer_to: null }));
    expect(container).toBeEmptyDOMElement();
  });

  it("shows the server's refusal and stays, also when the connection is lost", async () => {
    show(answer({ member_name: "Greta Alm", sender_authenticated: false }));
    expect(screen.queryByText("Okänd adress")).toBeNull();
    expect(screen.getByText("Avsändaren är inte bekräftad")).toBeVisible();
    const button = screen.getByRole("button", { name: /^Flytta svaret/ });
    actions.moveAnswer.mockResolvedValue({
      ok: false,
      problem: { status: 409, title: "Konflikt", detail: "Per har ärendet." },
    });
    fireEvent.click(button);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Per har ärendet.",
    );
    await waitFor(() => expect(button).toBeEnabled());
    actions.moveAnswer.mockRejectedValue(new Error("fetch failed"));
    fireEvent.click(button);
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        /^Anslutningen bröts\./,
      ),
    );
    expect(push).not.toHaveBeenCalled();
  });
});

describe("a moved answer among the messages (#412)", () => {
  const moved = (detail: object = {}, from: string | null = null) =>
    ({
      id: 1,
      state: "tagen",
      assigned_to: { id: 7, name: "Stina Dahl" },
      sender: { id: 9, name: "Greta Alm" },
      documents: [],
      message: null,
      note_choices: [{ about: "ingen" }],
      events: [
        {
          id: 3,
          kind: "fraga",
          at: "2026-12-03T10:00:00Z",
          user: { id: 7, name: "Stina Dahl" },
          detail: { to: "avsandaren", text: "Färg?" },
          mail: { name: null, herd: null, status: "sent", reached: "sent" },
        },
        {
          id: 4,
          kind: "svar",
          at: "2026-12-05T10:00:00Z",
          user: null,
          from,
          detail: {
            text: "Svart.",
            question: 3,
            moved_from: 5,
            received_at: "2026-12-04T10:00:00Z",
            unknown_sender: true,
            ...detail,
          },
        },
      ],
    }) as unknown as InboxDetail;
  const thread = (item: InboxDetail) =>
    render(<MailThread item={item} userId={7} t={i18n.t} lang="sv" />);

  it("never says that the one asked wrote it, and can be undone", async () => {
    actions.undoMovedAnswer.mockResolvedValue({ ok: true, data: { id: 5 } });
    thread(moved());
    const article = screen
      .getByRole("heading", { name: "Ett svar kom" })
      .closest("article")!;
    expect(article).toHaveTextContent(
      /Flyttat från ärende 5 · Okänd adress · 4 december/,
    );
    expect(
      within(article).getByRole("link", { name: "ärende 5" }),
    ).toHaveAttribute("href", "/stamboken/inkorg/5");
    expect(article).not.toHaveTextContent("Greta");
    expect(screen.getByText("Besvarat")).toBeVisible();
    fireEvent.click(
      within(article).getByRole("button", { name: "Ångra flytten" }),
    );
    await waitFor(() =>
      expect(push).toHaveBeenCalledWith("/stamboken/inkorg/5"),
    );
    expect(actions.undoMovedAnswer).toHaveBeenCalledWith(1, 4, "prod");
  });

  it("says that a colleague forwarded it", () => {
    thread(moved({ forwarded: true }));
    expect(screen.getByText(/ · Vidarebefordrat · /)).toBeVisible();
  });

  it("says in the emptied case where the answer went, until it is moved back", () => {
    const emptied = (duplicate_of: number | null) =>
      ({
        ...moved(),
        id: 5,
        state: "dubblett",
        duplicate_of,
        events: [
          { id: 1, kind: "inkommen", detail: { maybe_item: 12 } },
          { id: 2, kind: "svar_flyttat", detail: { to_item: 12 } },
        ],
      }) as unknown as InboxDetail;
    thread(emptied(12));
    expect(screen.getByText(/^Svaret är flyttat till/)).toBeVisible();
    expect(screen.getByRole("link", { name: "ärende 12" })).toHaveAttribute(
      "href",
      "/stamboken/inkorg/12",
    );
    expect(screen.getByText(/Där kan du ångra flytten\.$/)).toBeVisible();
    expect(screen.queryByText("Inga meddelanden än.")).toBeNull();
    cleanup();
    thread({ ...emptied(12), kind: "upload" } as InboxDetail); // #878
    expect(screen.getByText(/^Fotot är flyttat till/)).toBeVisible();
    cleanup();
    thread(emptied(null));
    expect(screen.queryByText(/^Svaret är flyttat till/)).toBeNull();
  });

  it("links every mail that may be the answer beside what the case waits for (#406)", () => {
    thread({
      ...moved(),
      events: [],
      maybe_replies: [
        { id: 57, state: "ny", unverified: true },
        { id: 58, state: "klar", unverified: false },
      ],
    });
    const link = screen.getByRole("link", { name: "ärende 57" });
    expect(link).toHaveAttribute("href", "/stamboken/inkorg/57");
    expect(link.parentElement).toHaveTextContent(
      "Kanske ett svar: ärende 57 · Ny · Avsändaren är inte bekräftad",
    );
    expect(screen.getByRole("link", { name: "ärende 58" })).toBeVisible();
  });

  it("names a member, but not one whose mail was not confirmed", () => {
    thread(moved({ unknown_sender: undefined }, "Bo Lind"));
    expect(
      screen.getByRole("heading", { name: "Bo Lind svarade dig" }),
    ).toBeVisible();
    cleanup();
    thread(moved({ unknown_sender: undefined, unverified: true }, "Bo Lind"));
    expect(screen.queryByText(/Bo Lind/)).toBeNull();
    expect(screen.getByText(/Avsändaren är inte bekräftad/)).toBeVisible();
  });

  it("offers no undo once the text is erased, or to one who does not work the genebank", () => {
    thread(moved({ text: undefined }));
    expect(screen.queryByRole("button", { name: "Ångra flytten" })).toBeNull();
    cleanup();
    thread({ ...moved(), note_choices: null });
    expect(screen.queryByRole("button", { name: "Ångra flytten" })).toBeNull();
  });
});
