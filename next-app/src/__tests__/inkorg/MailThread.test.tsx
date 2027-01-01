import "@/i18n";
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import i18n from "i18next";
import {
  MailThread,
  waitFacts,
} from "@/app/(app)/stamboken/(dashboard)/inkorg/[id]/MailThread";
import {
  mayAsk,
  type InboxDetail,
} from "@/app/(app)/stamboken/(dashboard)/inkorg/lib";

// a date says its year only when that is another one
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-27T12:00Z") });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const you = { id: 7, name: "Stina Dahl" };
const other = { id: 8, name: "Maja Norén" };
const day = (d: number) => `2026-12-${d}T09:05:30+00:00`;
const event = (
  id: number,
  kind: string,
  detail: Record<string, unknown> = {},
  rest: Record<string, unknown> = {},
) => ({ id, at: day(10 + id), kind, user: null, detail, ...rest });
const question = (
  id: number,
  to: string | undefined,
  name: string | null,
  status = "sent",
  detail: Record<string, unknown> = {},
) =>
  event(
    id,
    "fraga",
    { text: `Fråga ${id}`, ...(to && { to }), ...detail },
    { user: you, mail: { name, herd: "G9003", status } },
  );
const item = (events: unknown[], rest: Record<string, unknown> = {}) =>
  ({
    id: 205,
    kind: "mail",
    state: "tagen",
    assigned_to: you,
    state_changed_at: day(21),
    received_at: day(10),
    sender: { id: 3, name: "Greta Alm" },
    message: "Två intyg.",
    documents: [],
    mails: [],
    events: [event(0, "inkommen"), ...events],
    ...rest,
  }) as unknown as InboxDetail;

const t = i18n.getFixedT("sv");
const show = (thread: InboxDetail) =>
  render(<MailThread item={thread} userId={7} t={t} lang="sv" />);
const message = (title: string) =>
  within(
    screen
      .getAllByRole("heading", { name: title })[0]
      .closest("article") as HTMLElement,
  );

describe("MailThread: who wrote what to whom (#758)", () => {
  it("says it in a sentence, with the role, the time without seconds and how it went", () => {
    show(
      item(
        [
          question(1, "avsandaren", null),
          question(2, "innehavaren", "Bo Lind", "bounced", { herd: "G9003" }),
          event(3, "svar", { text: "2025.", question: 1 }),
          // a reply to another of our mails answers no question
          event(4, "svar", { text: "Här är fotot.", question: null }),
          question(5, "genbanksansvarig", "Ansvarig Ett, Ansvarig Två"),
          // found by the case number alone: no answer to a question to the managers
          event(6, "svar", { text: "Ja." }, { from: "Greta Alm" }),
          event(
            7,
            "anteckning",
            { anteckning: "Bo ringde.", about: "innehavaren", herd: "G9003" },
            { user: other },
          ),
        ],
        { documents: [{ id: 1, breeder_herd: "G9003" }] },
      ),
    );
    const first = message("Greta Alm skrev till er");
    expect(first.getByText("Avsändaren · 10 december kl. 10:05")).toBeVisible();
    const asked = message("Du skrev till Greta Alm");
    expect(asked.getByText("Besvarat")).toBeVisible();
    const lost = message("Du skrev till Bo Lind");
    expect(
      lost.getByText("Uppfödaren, G9003 · 12 december kl. 10:05"),
    ).toBeVisible();
    expect(lost.getByText("Inte skickat")).toBeVisible();
    expect(
      lost.getByText(/Mejlet kom inte fram till adressen\./),
    ).toBeVisible();
    expect(lost.queryByText(/inget svar ännu/)).toBeNull();
    // the sender has no name of their own on the answer: the question's
    expect(
      message("Greta Alm svarade dig").getByText(
        "Avsändaren · Svar på frågan 11 december · 13 december kl. 10:05",
      ),
    ).toBeVisible();
    expect(message("Ett svar kom").getByText("Här är fotot.")).toBeVisible();
    expect(
      message("Du skrev till Ansvarig Ett, Ansvarig Två").getByText(
        "Skickat, inget svar ännu",
      ),
    ).toBeVisible();
    expect(
      message("Maja Norén skrev en anteckning").getByText(
        /^Bara för er som arbetar med inkorgen · Gäller innehavaren av G9003 · /,
      ),
    ).toBeVisible();
  });

  it("says whom a colleague was asked to look, and that the reply is an answer (#800)", () => {
    const note = (
      id: number,
      detail: Record<string, unknown>,
      rest: Record<string, unknown>,
    ) => event(id, "anteckning", { anteckning: "Text", ...detail }, rest);
    show(
      item([
        note(1, { ask: 9 }, { user: you, to: "Seed Admin" }),
        note(2, { answers: 1 }, { user: { id: 9, name: "Seed Admin" } }),
        note(
          3,
          { ask: 9 },
          { user: { id: 8, name: "Ulla" }, to: "Seed Admin" },
        ),
      ]),
    );
    expect(message("Du bad Seed Admin titta")).toBeTruthy();
    expect(message("Seed Admin svarade")).toBeTruthy();
    expect(message("Ulla bad Seed Admin titta")).toBeTruthy();
    expect(screen.queryByText(/skrev en anteckning/)).toBeNull();
    expect(screen.queryByText(/Till Seed Admin/)).toBeNull();
  });

  it("shows the sender's own text as the answer to them, also after a question to someone else", () => {
    show(
      item([
        question(1, "avsandaren", null),
        question(2, "innehavaren", "Bo Lind", "sent", { further: true }),
        event(3, "svar", { text: "I maj.", uploader: true }),
      ]),
    );
    expect(
      message("Du skrev till Greta Alm").getByText("Besvarat"),
    ).toBeVisible();
    expect(
      message("Du skrev till Bo Lind").getByText("Skickat, inget svar ännu"),
    ).toBeVisible();
  });

  it("does not say that nobody got a question that one of two managers got", () => {
    const asked = question(1, "genbanksansvarig", "Ett, Två", "bounced");
    const thread = item(
      [
        {
          ...asked,
          mail: { name: "Ett, Två", status: "bounced", reached: "sent" },
        },
      ],
      { state: "vantar_uppfodare" },
    );
    show(thread);
    expect(screen.getByText("Skickat, inget svar ännu")).toBeVisible();
    expect(
      screen.getByText(/Mejlet till en av dem kom inte fram\./),
    ).toBeVisible();
    expect(waitFacts(thread, { t, lang: "sv" })?.full).toContain(
      "från Ett, Två",
    );
  });

  it("does not say sent when one copy failed and the other is still in the queue", () => {
    const asked = question(1, "genbanksansvarig", "Ett, Två", "failed");
    show(
      item([
        {
          ...asked,
          mail: {
            name: "Ett, Två",
            status: "failed",
            reached: "queued",
          } as never,
        },
      ]),
    );
    expect(screen.getByText("Skickas snart")).toBeVisible();
    expect(screen.queryByText("Skickat, inget svar ännu")).toBeNull();
  });

  it("keeps a sex request's question open when the sender answers another mail, as the server does", () => {
    const events = [
      question(1, "avsandaren", null),
      event(2, "svar", { text: "Tack!", uploader: true, question: null }),
    ];
    const { rerender } = show(item(events, { ref_type: "kon" }));
    expect(screen.queryByText("Besvarat")).toBeNull();
    rerender(<MailThread item={item(events)} userId={7} t={t} lang="sv" />);
    expect(screen.getByText("Besvarat")).toBeVisible();
  });

  it("does not say that a mail never went when its row has been purged", () => {
    const lage = event(
      1,
      "lage",
      { to: "ofullstandig", note: "Skicka baksidan." },
      { user: you },
    );
    show(item([lage], { state: "klar", mails: [] }));
    expect(screen.getByText("Skicka baksidan.")).toBeVisible();
    expect(screen.queryByText("Inte skickat")).toBeNull();
  });

  it("shows what the sender was asked to send, and whether that mail went", () => {
    const lage = event(
      1,
      "lage",
      { to: "ofullstandig", note: "Skicka baksidan." },
      { user: you },
    );
    const thread = (status?: string) =>
      item([lage], {
        state: "ofullstandig",
        // the mail of an earlier request says nothing about this one
        mails: [
          { kind: "inlasning.ofullstandig", status: "sent", event: 99 },
          ...(status
            ? [{ kind: "inlasning.ofullstandig", status, event: 1 }]
            : []),
        ],
      });
    const { rerender } = show(thread("sent"));
    const asked = message("Du skrev till Greta Alm");
    expect(asked.getByText("Skicka baksidan.")).toBeVisible();
    expect(asked.getByText("Skickat")).toBeVisible();
    rerender(
      <MailThread item={thread("bounced")} userId={7} t={t} lang="sv" />,
    );
    expect(screen.getByText("Inte skickat")).toBeVisible();
    expect(
      screen.getByText(/Avsändaren har inte fått något mejl om det\./),
    ).toBeVisible();
  });

  it("never says that a mail still in the queue waits for an answer", () => {
    show(item([question(1, "innehavaren", "Bo Lind", "queued")]));
    expect(screen.getByText("Skickas snart")).toBeVisible();
    expect(screen.queryByText(/inget svar/)).toBeNull();
  });

  it("still counts a reply found by the case number alone as the answer to a question from before #377", () => {
    show(
      item([
        question(1, undefined, "Test Innehavare"),
        event(2, "svar", { text: "G1-2001." }),
      ]),
    );
    expect(screen.getByText("Besvarat")).toBeVisible();
  });

  it("keeps each subject with its own message, and shows a purged message as nothing", () => {
    const { rerender } = show(
      item([], {
        events: [
          event(0, "inkommen", { subject: "Första ämnet" }),
          event(1, "svar", { subject: "Komplettering", text: "Svaret." }),
        ],
      }),
    );
    const [first, reply] = screen.getAllByRole("article");
    expect(first).toHaveTextContent("Ämne: Första ämnet");
    expect(within(first).getByText("Två intyg.")).toBeVisible();
    expect(reply).toHaveTextContent("Ämne: Komplettering");
    rerender(
      <MailThread
        item={item([], { message: null })}
        userId={7}
        t={t}
        lang="sv"
      />,
    );
    expect(screen.queryByRole("region")).toBeNull();
  });

  it("has the buttons also where nothing is written, and nothing at all for one who may only read", () => {
    const photo = item([], { message: null, kind: "foto" });
    const { container, rerender } = show(photo);
    expect(container).toBeEmptyDOMElement();
    rerender(
      <MailThread item={photo} userId={7} t={t} lang="sv">
        <button>Skriv anteckning</button>
      </MailThread>,
    );
    expect(screen.getByText("Inga meddelanden än.")).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Skriv anteckning" }),
    ).toBeVisible();
  });
});

describe("what a waiting case waits for (#758)", () => {
  const full = (state: string, events: unknown[] = [], rest = {}) =>
    waitFacts(item(events, { state, ...rest }), { t, lang: "sv" })?.full;

  it("names the first one asked who got the mail, not the one asked since", () => {
    const first = question(1, "innehavaren", "Bo Lind", "sent", {
      herd: "G9003",
    });
    const since = question(2, "genbanksansvarig", "Ansvarig Ett", "sent", {
      further: true,
    });
    expect(full("vantar_uppfodare", [first, since])).toBe(
      "Ärendet väntar på svar från Bo Lind (innehavaren av G9003) sedan 21 december.",
    );
    expect(
      full("vantar_uppfodare", [
        question(1, "innehavaren", "Bo Lind", "bounced"),
        since,
      ]),
    ).toBe(
      // since they were asked, not since the wait began
      "Ärendet väntar på svar från Ansvarig Ett (genbanksansvarig) sedan 12 december.",
    );
    // a question of an earlier wait is not what this one waits for
    expect(
      full("vantar_uppfodare", [question(1, "avsandaren", null), first]),
    ).toContain("Bo Lind");
  });

  it("does not wait for the one only told to wait with a sold rabbit's certificate (#879)", () => {
    const letter = (id: number, paper_letter?: string, name = "Köp Are") =>
      question(id, "innehavaren", name, "sent", { paper_letter });
    const asked = letter(2, undefined, "Bo Lind");
    expect(
      full("vantar_uppfodare", [letter(1, "vanta"), asked, letter(3, "vanta")]),
    ).toContain("Bo Lind");
    expect(full("vantar_uppfodare", [asked, letter(3, "ratta")])).toContain(
      "Köp Are",
    );
    show(item([letter(1, "vanta")]));
    expect(screen.getByText("Skickat")).toBeVisible();
    expect(screen.queryByText(/inget svar/)).toBeNull();
  });

  it("says that the handler phoned or posted a letter to one without an address (#850)", () => {
    const asked = event(
      1,
      "fraga",
      { text: "Brev.", to: "innehavaren", herd: "G9003", by_hand: true },
      { user: you },
    );
    show(item([asked]));
    expect(
      screen.getByRole("heading", {
        name: "Du ringde eller skickade brev till innehavaren av G9003",
      }),
    ).toBeVisible();
    expect(full("vantar_uppfodare", [asked])).toContain("innehavaren av G9003");
  });

  it("does not guess when no question has reached anyone", () => {
    expect(full("vantar_uppfodare")).toBe(
      "Ärendet väntar på svar sedan 21 december. Ingen skickad fråga finns i ärendet.",
    );
    expect(
      full("vantar_uppfodare", [question(1, "avsandaren", null, "failed")]),
    ).toBe(
      "Ärendet väntar på svar sedan 21 december. Mejlet med frågan kom inte fram, så ingen har fått den.",
    );
    expect(full("ofullstandig")).toBe(
      "Ärendet väntar på komplettering sedan 21 december. Avsändaren har inte fått något mejl om det.",
    );
  });

  it("says it for every waiting state, and nothing for a case that does not wait", () => {
    expect(
      full("ofullstandig", [event(1, "lage", { to: "ofullstandig" })], {
        mails: [{ kind: "inlasning.ofullstandig", status: "sent", event: 1 }],
      }),
    ).toBe("Ärendet väntar på komplettering från Greta Alm sedan 21 december.");
    expect(full("vantar_foralder")).toBe(
      "Ärendet väntar på att en förälder registreras, sedan 21 december.",
    );
    expect(
      full("hos_genbanksansvarig", [], { genebank_managers: ["Vera Berg"] }),
    ).toBe("Ärendet väntar på genbanksansvarig, Vera Berg, sedan 21 december.");
    expect(
      full("vantar_uppfodare", [], {
        waits_for_sales: true,
        waiting_on: { to: "saljaren", herd: "G9001" },
      }),
    ).toBe(
      "Ärendet väntar på svar på försäljningsbegäran från säljaren (G9001) sedan 21 december.",
    );
    expect(full("tagen")).toBeUndefined();
  });
});

describe("what the overview may not cut away (#868)", () => {
  const kept = () =>
    Array.from(document.querySelectorAll("[data-keep]"), (e) => e.textContent);
  it("an answer nobody has checked who wrote, and only that one", () => {
    const reply = { id: 60, state: "ny", unverified: true };
    show(
      item([], {
        maybe_replies: [reply, { ...reply, id: 61, unverified: false }],
      }),
    );
    expect(kept()).toHaveLength(1);
    expect(kept()[0]).toMatch(/ärende 60.*Avsändaren är inte bekräftad/);
  });
  it("a mail that did not reach all it went to", () => {
    show(
      item([
        event(
          1,
          "fraga",
          { text: "Fråga", to: "genbanksansvarig" },
          {
            user: you,
            mail: { name: null, status: "bounced", reached: "sent" },
          },
        ),
      ]),
    );
    expect(kept().join()).toMatch(/kom inte fram/);
  });
});

describe("mayAsk", () => {
  const may = (rest: Record<string, unknown>, id = 7) =>
    mayAsk(item([], rest), { id, is_admin: false } as never);
  it("lets the handler write again while the case waits for an answer, not while it waits for a sale", () => {
    expect(may({})).toBe(true);
    expect(may({}, 8)).toBe(false);
    const asked = { state: "vantar_uppfodare" };
    expect(
      may({ ...asked, waiting_on: { to: "avsandaren", herd: null } }),
    ).toBe(true);
    expect(may({ ...asked, waiting_on: { to: "saljaren", herd: "G1" } })).toBe(
      false,
    );
    // an escalated sale waits for genbanksansvarig too
    expect(
      may({
        ...asked,
        waits_for_sales: true,
        waiting_on: { to: "genbanksansvarig", herd: null },
      }),
    ).toBe(false);
    expect(may({ ...asked, waiting_on: null })).toBe(false);
    expect(may({ state: "ofullstandig" })).toBe(false);
  });
});
