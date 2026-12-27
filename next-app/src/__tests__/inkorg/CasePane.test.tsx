import "@testing-library/jest-dom/vitest";
import "@/i18n";
import i18n from "i18next";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ModeProvider } from "@/lib/mode-context";
import { CasePane } from "@/app/(app)/stamboken/(dashboard)/inkorg/CasePane";
import type {
  InboxDetail,
  InboxDocument,
} from "@/app/(app)/stamboken/(dashboard)/inkorg/lib";

const { changeState } = vi.hoisted(() => ({ changeState: vi.fn() }));
vi.mock("@/app/(app)/stamboken/(dashboard)/inkorg/actions", () => ({
  changeState,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/app/(app)/stamboken/(dashboard)/inkorg/ItemControls", () => ({
  ItemControls: () => null,
}));

const now = Date.parse("2026-11-24T11:00:00Z");
const received = "2026-11-24T10:00:00Z";
const user = { id: 1, is_manager: [1], is_admin: false };
const letter = {
  id: 12,
  kind: "mail",
  state: "tagen",
  genebank_id: 1,
  herd: "G9001",
  received_at: received,
  state_changed_at: received,
  closed_at: null,
  sender: null,
  assigned_to: { id: 1, name: "Konto 1" },
  assigned_at: received,
  duplicate_of: null,
  stalled: false,
  missing_proof: false,
  ref_type: null,
  ref_id: null,
  has_message: true,
  maybe_blurry: false,
  documents_done: 0,
  documents: [],
  sender_address: "inkorg@example.org",
  sender_authenticated: true,
  message: "Här är beviset.\nNästa rad.",
  mentioned_individuals: ["G9001-2611"],
  events: [
    {
      id: 1,
      at: received,
      kind: "inkommen",
      user: null,
      detail: {
        subject: "Beviset för kaninen",
        not_saved_reasons: [
          { name: "bevis.png", reason: "Filen är för liten." },
        ],
      },
    },
    {
      id: 2,
      at: received,
      kind: "svar",
      user: null,
      detail: {
        subject: "En rättelse",
        text: "Det ska stå 2026.",
      },
    },
  ],
} satisfies InboxDetail;

function view(
  changes: Partial<InboxDetail> = {},
  nextHref: string | null = "/stamboken/inkorg?arende=17",
) {
  return render(
    <ModeProvider mode="prod">
      <CasePane
        item={{ ...letter, ...changes }}
        user={user}
        myGenebanks={[1]}
        backHref="/stamboken/inkorg?herd=G9001"
        nextHref={nextHref}
        freeHref={null}
        now={now}
      />
    </ModeProvider>,
  );
}

afterEach(cleanup);
beforeEach(() => changeState.mockReset());

describe("CasePane", () => {
  it("does not show a note being written to the next account in the same tab", () => {
    const pane = (id: number) => (
      <ModeProvider mode="prod">
        <CasePane
          item={{ ...letter, note_choices: [{ about: "ingen" }] }}
          user={{ ...user, id }}
          myGenebanks={[1]}
          backHref="/"
          nextHref={null}
          freeHref={null}
          now={now}
        />
      </ModeProvider>
    );
    const { rerender } = render(pane(3));
    fireEvent.click(screen.getByRole("button", { name: "Skriv anteckning" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Anteckning" }), {
      target: { value: "Ringde" },
    });
    rerender(pane(4));
    expect(screen.queryByRole("textbox", { name: "Anteckning" })).toBeNull();
    sessionStorage.clear();
  });

  it("fills in the breeder only when every photo names the same one (#758)", () => {
    const herds = (found: string[], more: Partial<InboxDetail> = {}) => {
      view({
        state: "tagen",
        ...more,
        assigned_to: { id: user.id, name: "Handläggare" },
        documents: found.map((breeder_herd, i) => ({
          ...(letter.documents as object[])[0],
          id: i + 1,
          doc_type: "intyg",
          status: "ny",
          breeder_herd,
        })) as InboxDetail["documents"],
      });
      fireEvent.click(
        screen.getByRole("button", { name: /^Fråga någon( annan)?$/ }),
      );
      const value = screen.getByRole<HTMLInputElement>("textbox", {
        name: "Besättningen som ska få frågan",
      }).value;
      cleanup();
      return value;
    };
    expect(herds(["G2", "G2"])).toBe("G2");
    expect(herds(["G1", "G2"])).toBe("");
    // to remind the one already asked, without writing the herd again
    const waits = (herd: string): Partial<InboxDetail> => ({
      state: "vantar_uppfodare",
      waiting_on: { to: "innehavaren", herd },
    });
    expect(herds([], waits("G9002"))).toBe("G9002");
    expect(herds(["G2"], waits("G9002"))).toBe("G2");
  });

  it("keeps the subject, full mail thread, skipped files and accessible rabbits together", () => {
    view();
    expect(
      screen.getByRole("heading", { name: "#12 Beviset för kaninen" }),
    ).toBeVisible();
    expect(screen.getByText("Här är beviset. Nästa rad.").textContent).toBe(
      letter.message,
    );
    expect(screen.getByText("Ämne: En rättelse")).toBeVisible();
    expect(screen.getByText("Det ska stå 2026.")).toBeVisible();
    expect(screen.getByText("bevis.png – Filen är för liten.")).toBeVisible();
    expect(screen.getByRole("link", { name: "G9001-2611" })).toHaveAttribute(
      "href",
      "/stamboken/individ/G9001-2611",
    );
    expect(screen.getByText("inkorg@example.org")).toBeVisible();
    expect(screen.getByRole("link", { name: "Nästa ärende" })).toHaveAttribute(
      "href",
      "/stamboken/inkorg?arende=17",
    );
    expect(
      screen.getByRole("link", { name: "Tillbaka till listan" }),
    ).toHaveAttribute("href", "/stamboken/inkorg?herd=G9001");
  });

  it("colours a question to genbanksansvarig as genbanksansvarig, and hides a sender's name (#599)", () => {
    const { unmount } = view({
      state: "vantar_uppfodare",
      waiting_on: { to: "genbanksansvarig", herd: null },
    });
    const badge = screen.getByText("Väntar på svar från genbanksansvarig");
    expect(badge).toHaveAttribute("data-waiting", "genbanksansvarig");
    expect(badge).not.toHaveAttribute("data-tyck-till");
    unmount();
    view({
      state: "vantar_uppfodare",
      sender: { id: 5, name: "Per Provberg" },
      waiting_on: { to: "avsandaren", herd: null },
    });
    expect(
      screen.getByText("Väntar på svar från Per Provberg"),
    ).toHaveAttribute("data-tyck-till", "dolj");
  });

  it("links the sender's account to its admin page for an admin only (#192)", () => {
    const sender = { id: 174, name: "Konto 174" };
    view({ sender });
    expect(screen.queryByRole("link", { name: "Konto 174" })).toBeNull();
    expect(screen.getByText("Konto 174")).toBeVisible();
    cleanup();
    render(
      <ModeProvider mode="prod">
        <CasePane
          item={{ ...letter, sender }}
          user={{ ...user, is_admin: true }}
          myGenebanks={[1]}
          backHref="/stamboken/inkorg"
          nextHref={null}
          freeHref={null}
          now={now}
        />
      </ModeProvider>,
    );
    expect(screen.getByRole("link", { name: "Konto 174" })).toHaveAttribute(
      "href",
      "/stamboken/admin/anvandare/174",
    );
    // The handler too ("Handläggare Konto 1"), still inside a span so the status
    // row's "·" separators (.caseStatus span + span) stay in place.
    const handler = screen.getByRole("link", { name: /Konto 1$/ });
    expect(handler).toHaveAttribute("href", "/stamboken/admin/anvandare/1");
    expect(handler.parentElement?.tagName).toBe("SPAN");
    expect(handler.parentElement?.nextElementSibling?.tagName).toBe("SPAN");
  });

  it("can still open the complete registration view for a closed case", () => {
    view({ state: "klar" }, null);
    expect(
      screen.getByRole("link", { name: "Visa registrering och historik" }),
    ).toHaveAttribute("href", "/stamboken/inkorg/12");
    expect(screen.getByRole("button", { name: "Nästa ärende" })).toBeDisabled();
  });

  it.each([
    ["en", "Next case", /wrote to your team$/],
    ["de", "Nächster Vorgang", /skrev till er$/],
  ])(
    "localizes pane labels in %s and preserves the sender's subject and text",
    async (language, next, mail) => {
      await i18n.changeLanguage(language);
      try {
        view({ subject: " " });
        expect(screen.getByRole("link", { name: next })).toBeVisible();
        expect(screen.getByRole("heading", { name: mail })).toBeVisible();
        expect(
          screen.getByRole("heading", { name: "#12 Beviset för kaninen" }),
        ).toBeVisible();
        expect(screen.getByText("Här är beviset. Nästa rad.")).toBeVisible();
      } finally {
        cleanup();
        await i18n.changeLanguage("sv");
      }
    },
  );

  it("shows an omitted reply attachment without sending a request to the original sender", () => {
    view({
      events: [
        { ...letter.events[0], detail: { subject: "Ämne" } },
        {
          ...letter.events[1],
          detail: { sender_member: 42, not_saved: ["rattelse.png"] },
        },
      ],
    });
    expect(screen.getByText("rattelse.png")).toBeVisible();
    expect(
      screen.getByRole("heading", { name: /^Sparades inte i svaret/ }),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Be avsändaren bifoga bilden" }),
    ).toBeNull();
  });

  it("prepares an editable message, then uses the existing incomplete-case sender notification", async () => {
    changeState.mockResolvedValueOnce({
      ok: false,
      problem: { detail: "Ärendet har ändrats." },
    });
    view();
    fireEvent.click(
      screen.getByRole("button", { name: "Be avsändaren bifoga bilden" }),
    );
    expect(changeState).not.toHaveBeenCalled();
    fireEvent.change(
      screen.getByRole("textbox", { name: "Meddelande till avsändaren" }),
      { target: { value: "Bifoga bevis.png." } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Skicka" }));
    await waitFor(() =>
      expect(changeState).toHaveBeenCalledWith(12, "ofullstandig", "prod", {
        note: "Bifoga bevis.png.",
      }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Ärendet har ändrats.",
    );
  });

  it.each([
    { sender_authenticated: false },
    { sender_address: null },
    { state: "ny" as const, assigned_to: null },
    { genebank_id: 2 },
    { assigned_to: { id: 2, name: "Konto 2" } },
  ])(
    "only offers a request to an available recipient and by the current handler",
    (changes) => {
      view(changes);
      expect(
        screen.queryByRole("button", { name: "Be avsändaren bifoga bilden" }),
      ).toBeNull();
      expect(screen.getByText("bevis.png – Filen är för liten.")).toBeVisible();
    },
  );

  it("shows a forwarded mail's original sender, with who forwarded it under", () => {
    const [arrival] = letter.events;
    view({
      events: [
        {
          ...arrival,
          user: { id: 7, name: "Handläggare" },
          detail: { forwarded: true },
        },
      ],
    });
    expect(screen.getByText("Skickat av").nextElementSibling?.textContent).toBe(
      "inkorg@example.orgVidarebefordrat av Handläggare",
    );
  });

  it("opens one photo at a time, resets zoom on selection and explains a deleted original", () => {
    const base = {
      id: 1,
      status: "ny",
      mime: "image/jpeg",
      warnings: [],
      duplicates: [],
      doc_type: "intyg",
      cert_format: null,
      rotation: 90,
      straighten: 0,
      mask_rects: null,
      copy_frame: null,
      frame_suggestion: null,
      waiting_for: null,
      interpretation_status: "av",
      proposal: null,
      individual: null,
      has_copy: false,
      has_original: true,
    } satisfies InboxDocument;
    view({
      documents: [
        base,
        { ...base, id: 2 },
        { ...base, id: 3, has_original: false },
      ],
    });
    expect(screen.getByText("Foto 1 av 3")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Zooma in" }));
    expect(screen.getByRole("button", { name: "Zooma ut" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    fireEvent.click(screen.getByRole("button", { name: "Foto 2" }));
    expect(screen.getByText("Foto 2 av 3")).toBeVisible();
    expect(screen.getByRole("button", { name: "Zooma in" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    fireEvent.click(screen.getByRole("button", { name: "Foto 3" }));
    expect(screen.getByText("Originalet är raderat.")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Zooma in" })).toBeNull();
  });
});

describe("CasePane: a sex request (#682)", () => {
  it("shows the case, and its reason once, under Varför?", () => {
    view({
      kind: "kontroll",
      state: "ny",
      ref_type: "kon",
      message: "Hon har byggt bo.",
      events: [],
      sex_change: {
        before: "female",
        after: "male",
        number: "G9001-2611",
        decision: null,
        reason: null,
        name: null,
        moved_to: null,
        may_decide: true,
      },
    });
    expect(screen.getByRole("button", { name: "Godkänn" })).toBeVisible();
    expect(screen.getAllByText(/Hon har byggt bo\./)).toHaveLength(1);
    expect(screen.getByText("Ändring av kön")).toBeVisible();
  });
});
