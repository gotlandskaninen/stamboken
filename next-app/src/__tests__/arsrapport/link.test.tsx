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

const replace = vi.fn();
const refresh = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh, replace }),
}));
const readMode = vi.fn(() => "demo" as const);
vi.mock("@/lib/mode", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/mode")>()),
  readModeCookieClient: () => readMode(),
}));

import {
  ReportForm,
  type ReportActions,
  forgetTabWrites,
} from "@/app/(app)/stamboken/(dashboard)/arsrapport/ReportForm";
import {
  localKey,
  type Receipt,
  type ReportView,
} from "@/app/(app)/stamboken/(dashboard)/arsrapport/lib";
import "@/i18n"; // BuyerFields' labels
import { submittedReport, view } from "./fixtures";

// The page behind the personal link (/rapport): the same form in link mode.
const receipt: Receipt = {
  submission_id: 1,
  report_id: 1,
  created_at: "2027-01-03T13:32:00+00:00",
  source: "link",
  summary: { kvar: 2, doda: 0, salda: 0, ej_angivna: 0 },
  matrikel: [],
  warnings: [],
};
const ok = <T,>(data: T) => Promise.resolve({ ok: true as const, data });
const fail = (status: number, extensions: Record<string, unknown> = {}) =>
  Promise.resolve({
    ok: false as const,
    problem: { status, title: "t", detail: "x", extensions },
  });
const actions = (over: Partial<Record<keyof ReportActions, unknown>> = {}) =>
  ({
    saveDraft: vi.fn(() =>
      ok({ updated_at: "2026-12-31T10:00:00+00:00", submission_key: null }),
    ),
    dryRun: vi.fn(() => ok({ ok: true, refusals: [], warnings: [] })),
    submitReport: vi.fn(() => ok(receipt)),
    withdrawReport: vi.fn(),
    getGenebankHerds: vi.fn(),
    ...over,
  }) as never as {
    [K in keyof ReportActions]: ReturnType<typeof vi.fn>;
  } & ReportActions;
const linkForm = (a: ReportActions, loginTip?: true) => (
  <ReportForm
    link
    loginTip={loginTip}
    env="prod"
    view={view({ access: "code", source: "link" })}
    actions={a}
    stickyTop={0}
  />
);
const row = (n: number) =>
  // nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp -- n is a test constant, not user input
  screen.getByRole("group", { name: new RegExp(`G9001-${n}\\b`) });
const choose = (n: number, label: string) =>
  fireEvent.click(within(row(n)).getByLabelText(label));
const fillAll = () => {
  for (const n of [1, 2]) {
    choose(n, "Finns kvar");
    fireEvent.change(within(row(n)).getByLabelText("Vikt"), {
      target: { value: "2,8" },
    });
  }
};

beforeEach(() => {
  forgetTabWrites(); // module memory of the tab, as after a hard load
  window.scrollTo = vi.fn();
  window.localStorage.clear();
  replace.mockReset();
  refresh.mockReset();
  readMode.mockClear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("ReportForm in link mode", () => {
  it("link mode says under Hälsa that injuries need not be reported", () => {
    render(linkForm(actions()));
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

  it("link mode never reads sb_mode", async () => {
    vi.useFakeTimers();
    const a = actions();
    render(linkForm(a));
    fillAll();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100); // the autosave
    });
    expect(a.saveDraft).toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("radio", { name: "Inga sjukdomsfall eller defekter" }),
    );
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Skicka årsrapporten" }),
      );
    });
    expect(a.submitReport).toHaveBeenCalled();
    expect(readMode).not.toHaveBeenCalled();
  });

  it("link mode never reads sb_mode when withdrawing either", async () => {
    const a = actions({
      withdrawReport: vi.fn(() =>
        ok({
          draft: {
            data: { rabbits: {} },
            updated_at: "2026-12-31T10:00:03+00:00",
          },
        }),
      ),
    });
    render(
      <ReportForm
        link
        env="prod"
        view={view({
          access: "code",
          source: "link",
          report: {
            id: 1,
            status: "submitted",
            source: "link",
            revision: 0,
            received_at: "2027-01-03T13:32:00+00:00",
            report_date: "2027-01-03",
            on_time: true,
            submitted: {
              rabbits: { "1": { val: "kvar", vikt: 2.8 } } as never,
            },
            not_stated: [],
            can_complete_missing: false,
            can_change: true,
            can_withdraw: true,
            withdraw_until: "2027-01-10T13:32:00+00:00",
            villkor: { hane: true, hona: true, kull: false, i_tid: true },
          } as never,
        })}
        actions={a}
        stickyTop={0}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Dra tillbaka" }));
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Dra tillbaka rapporten" }),
      );
    });
    expect(a.withdrawReport).toHaveBeenCalled();
    expect(readMode).not.toHaveBeenCalled();
  });

  it("link mode uses its own storage key", () => {
    render(linkForm(actions()));
    choose(1, "Finns kvar");
    expect(Object.keys(window.localStorage)).toEqual([
      "arsrapport:link:G9001:2026",
    ]);
  });

  it.each([null, submittedReport()])(
    "a closed link offers nothing of the browser's own draft (%#)",
    (report) => {
      render(linkForm(actions()));
      choose(1, "Finns kvar");
      expect(window.localStorage).toHaveLength(1);
      cleanup();
      const closed = {
        access: "code",
        source: "link",
        read_only: true,
        report,
      } as const;
      render(
        <ReportForm
          link
          env="prod"
          view={view(closed)}
          actions={actions()}
          stickyTop={0}
        />,
      );
      expect(
        screen.queryByText("Osparade ändringar på den här enheten"),
      ).toBeNull();
      expect(screen.queryByRole("radio", { checked: true })).toBeNull();
    },
  );

  it("link mode shows no profile link and no stored value", () => {
    const { container } = render(
      <ReportForm
        link
        env="prod"
        view={view({
          access: "code",
          source: "link",
          member_details: { mode: "link", changes: [] },
        })}
        actions={actions()}
        stickyTop={0}
      />,
    );
    expect(screen.queryByText("Gå till profilen")).toBeNull();
    expect(container.querySelector('a[href^="/stamboken"]')).toBeNull();
    expect(screen.getByText("Har något ändrats?")).toBeTruthy();
    expect(
      screen.getByText(
        "Av säkerhetsskäl visar vi inte dina uppgifter här. Har inget ändrats behöver du inte göra något.",
      ),
    ).toBeTruthy();
    expect(screen.queryByLabelText("Telefon")).toBeNull(); // closed until asked for
    fireEvent.click(
      screen.getByRole("button", { name: "Ny adress eller telefon" }),
    );
    expect(
      (screen.getByLabelText("Gatuadress") as HTMLInputElement).value,
    ).toBe("");
    expect(screen.getByText(/Gäller när du bekräftat i mejlet/)).toBeTruthy();
  });

  it("link mode sends only the fields filled in, the Koharen answer with its text version", async () => {
    const a = actions();
    render(
      <ReportForm
        link
        env="prod"
        view={view({
          access: "code",
          source: "link",
          member_details: { mode: "link", changes: [] },
        })}
        actions={a}
        stickyTop={0}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Ny adress eller telefon" }),
    );
    fireEvent.change(screen.getByLabelText("Telefon"), {
      target: { value: "0709-777 888" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Svar om Koharen" }));
    fireEvent.click(screen.getByRole("radio", { name: "Nej" }));
    for (const n of [1, 2]) {
      choose(n, "Finns kvar");
      fireEvent.change(within(row(n)).getByLabelText("Vikt"), {
        target: { value: "2,8" },
      });
    }
    fireEvent.click(
      screen.getByRole("button", { name: "Skicka årsrapporten" }),
    );
    await waitFor(() => expect(a.submitReport).toHaveBeenCalled());
    expect(a.submitReport.mock.calls[0][2].matrikel).toEqual({
      telefon: "0709-777 888",
      publicering: { ja: false, utom: [], text_version: "2026-11-20" },
    });
  });

  it("shows the herd's cases with the queue on the link page too (S8)", () => {
    const arenden = [
      {
        id: 12,
        what: "kop_saknas" as const,
        number: "G9002-2511",
        photos: 1,
        state: "vantar" as const,
      },
    ];
    render(
      <ReportForm
        link
        env="prod"
        view={view({ access: "code", source: "link", arenden })}
        actions={actions()}
        stickyTop={0}
      />,
    );
    expect(
      screen.getByRole("heading", { name: "Ärenden hos genbanksansvarig" }),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Ärende 12 · Köpt kanin finns inte i registret: G9002-2511 · Väntar på genbanksansvarig",
      ),
    ).toBeTruthy();
  });

  it("recommends signing in on the link page only where code login is on", () => {
    render(linkForm(actions()));
    expect(screen.queryByText(/Logga gärna in i Stamboken/)).toBeNull();
    cleanup();
    render(linkForm(actions(), true));
    expect(
      screen.getByText(/Logga gärna in i Stamboken, så kan du sälja direkt/)
        .textContent,
    ).toBe(
      "Logga gärna in i Stamboken, så kan du sälja direkt och ändra dina uppgifter. Logga in Rapporterar du åt någon annan? Fortsätt då här utan att logga in.",
    );
    expect(
      screen.getByRole("link", { name: "Logga in" }).getAttribute("href"),
    ).toBe("/auth/sign-in?return_to=/stamboken/arsrapport/G9001/2026");
    // a full navigation, so the beforeunload guard runs: a client-side Link would call preventDefault
    expect(
      fireEvent.click(screen.getByRole("link", { name: "Logga in" })),
    ).toBe(true);
  });

  it("waits for the last edit before following the sign-in tip", async () => {
    vi.useFakeTimers();
    const a = actions();
    const first =
      Promise.withResolvers<Awaited<ReturnType<ReportActions["saveDraft"]>>>();
    const second =
      Promise.withResolvers<Awaited<ReturnType<ReportActions["saveDraft"]>>>();
    a.saveDraft
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    render(linkForm(a, true));
    choose(1, "Finns kvar");
    const anchor = screen.getByRole<HTMLAnchorElement>("link", {
      name: "Logga in",
    });
    // jsdom implements same-document navigation. The destination itself is checked above.
    anchor.href = "#signed-in";
    expect(fireEvent.click(anchor)).toBe(false);
    expect(a.saveDraft).toHaveBeenCalledTimes(1);
    expect(location.hash).toBe("");
    choose(2, "Finns kvar");
    const saved = {
      updated_at: "2026-12-31T10:00:00+00:00",
      submission_key: null,
    };
    await act(async () => first.resolve(await ok(saved)));
    expect(a.saveDraft).toHaveBeenCalledTimes(2);
    expect(a.saveDraft.mock.calls[1][2].rabbits["2"].val).toBe("kvar");
    expect(a.saveDraft.mock.calls[1][3]).toBe(saved.updated_at);
    expect(location.hash).toBe("");
    await act(async () => second.resolve(await ok(saved)));
    expect(location.hash).toBe("#signed-in");
    history.replaceState(null, "", location.pathname);
  });

  it("stays on the report when the in-flight save fails", async () => {
    vi.useFakeTimers();
    const a = actions();
    const pending =
      Promise.withResolvers<Awaited<ReturnType<ReportActions["saveDraft"]>>>();
    a.saveDraft.mockReturnValueOnce(pending.promise);
    render(linkForm(a, true));
    choose(1, "Finns kvar");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    const anchor = screen.getByRole<HTMLAnchorElement>("link", {
      name: "Logga in",
    });
    anchor.href = "#signed-in";
    expect(fireEvent.click(anchor)).toBe(false);
    await act(async () => pending.resolve(await fail(502)));
    expect(screen.getByText(/Inte sparat än, ingen anslutning/)).toBeTruthy();
    expect(location.hash).toBe("");
    expect(a.saveDraft).toHaveBeenCalledTimes(1);
  });

  it("asks before leaving with changed member details", () => {
    const leave = () => {
      const e = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(e);
      return e.defaultPrevented;
    };
    render(
      <ReportForm
        link
        loginTip
        env="prod"
        view={view({
          access: "code",
          source: "link",
          member_details: { mode: "link", changes: [] },
        })}
        actions={actions()}
        stickyTop={0}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Ny adress eller telefon" }),
    );
    expect(leave()).toBe(false);
    fireEvent.change(screen.getByLabelText("Telefon"), {
      target: { value: "070-000 00 00" },
    });
    expect(leave()).toBe(true);
  });

  it("saves again when Skicka is refused while a save was on its way", async () => {
    vi.useFakeTimers();
    const pending =
      Promise.withResolvers<Awaited<ReturnType<ReportActions["saveDraft"]>>>();
    const a = actions({
      dryRun: vi.fn(() =>
        ok({
          ok: false,
          refusals: [{ individual_id: null, code: "fel", message: "Nej" }],
          warnings: [],
        }),
      ),
    });
    a.saveDraft.mockReturnValueOnce(pending.promise);
    render(linkForm(a));
    fillAll();
    fireEvent.click(
      screen.getByRole("radio", { name: "Inga sjukdomsfall eller defekter" }),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(a.saveDraft).toHaveBeenCalledTimes(1);
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Skicka årsrapporten" }),
      );
    });
    expect(a.dryRun).toHaveBeenCalledTimes(1);
    await act(async () => pending.resolve(await fail(502)));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(a.saveDraft).toHaveBeenCalledTimes(2);
  });

  it("does not ask before leaving over Nej, såld utanför genbanken: nothing about the buyer is unsaved (Codex on fynd G)", () => {
    const leave = () => {
      const e = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(e);
      return e.defaultPrevented;
    };
    const draft = {
      data: {
        form: {
          rabbits: {
            "1": {
              val: "sald",
              sald: {
                till: "utanfor",
                ar: 2026,
                manad: 6,
                dag: null,
                not_recorded: true,
              },
            },
          },
        },
      },
      updated_at: "2026-12-31T11:00:00+00:00",
      submission_key: null,
      own: true,
    } as unknown as ReportView["draft"];
    render(
      <ReportForm
        link
        env="prod"
        view={view({ access: "code", source: "link", draft })}
        actions={actions()}
        stickyTop={0}
      />,
    );
    expect(within(row(1)).getByText("✓ Klar")).toBeTruthy();
    expect(leave()).toBe(false);
  });

  it("keeps a typed buyer until discard is confirmed", () => {
    const leave = () => {
      const e = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(e);
      return e.defaultPrevented;
    };
    render(
      linkForm(
        actions({ getGenebankHerds: vi.fn(() => new Promise(() => {})) }),
      ),
    );
    choose(1, "Såld");
    fireEvent.click(screen.getByLabelText("Utanför genbanken"));
    fireEvent.click(screen.getByRole("radio", { name: "Ja" }));
    expect(leave()).toBe(false); // nothing typed yet
    fireEvent.change(screen.getByLabelText(/Köparens namn/), {
      target: { value: "Ola Köpare" },
    });
    expect(leave()).toBe(true);
    const dialog = screen.getByRole("dialog");
    const backdrop = dialog.closest(".MuiDialog-container")!;
    for (const dismiss of [
      () => fireEvent.keyDown(dialog, { key: "Escape" }),
      () => {
        fireEvent.mouseDown(backdrop);
        fireEvent.click(backdrop);
      },
      () => fireEvent.click(screen.getByRole("button", { name: "Stäng" })),
    ]) {
      dismiss();
      expect(screen.getByRole("alertdialog")).toBeTruthy();
      expect(
        screen.queryByRole("textbox", { name: /Köparens namn/ }),
      ).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Fortsätt" }));
      expect(screen.getByDisplayValue("Ola Köpare")).toBeTruthy();
    }
    fireEvent.click(screen.getByRole("button", { name: "Avbryt" }));
    fireEvent.click(screen.getByText("Stäng"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(leave()).toBe(false);
  });

  it("asks before the tab is closed only while a typed buyer is unsent", () => {
    const leave = () => {
      const e = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(e);
      return e.defaultPrevented;
    };
    render(
      linkForm(
        actions({ getGenebankHerds: vi.fn(() => new Promise(() => {})) }),
      ),
    );
    fillAll();
    expect(leave()).toBe(false);
    choose(1, "Såld");
    fireEvent.click(screen.getByLabelText("Utanför genbanken"));
    fireEvent.click(screen.getByRole("radio", { name: "Ja" }));
    for (const [label, value] of [
      [/Köparens namn/, "Ola Köpare"],
      [/^Postort/, "Visby"],
      [/^Gatuadress/, "Testgatan 1"],
      [/^Postnummer/, "623 55"],
      [/^E-post/, "ola@example.invalid"],
    ] as const)
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    fireEvent.change(screen.getByLabelText("Månad"), {
      target: { value: "6" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Spara försäljningen" }),
    );
    expect(leave()).toBe(true);
    choose(1, "Finns kvar"); // the sale is gone, and the buyer with it
    expect(leave()).toBe(false);
  });

  it("links the register extract above the rabbits", () => {
    render(linkForm(actions()));
    const a = screen.getByRole("link", { name: "Registerutdraget (PDF)" });
    expect(a.getAttribute("href")).toBe(
      "/api/v2/arsrapport/besattning/G9001/2026/registerutdrag.pdf?via=lank",
    );
    expect(
      a.compareDocumentPosition(row(1)) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("fetches the blank form through the link, which has no login", () => {
    render(linkForm(actions()));
    const form = screen.getByRole("link", {
      name: "Blanketten på papper (PDF)",
    });
    expect(form.getAttribute("href")).toBe(
      "/api/v2/arsrapport/besattning/G9001/2026/blankett.pdf?via=lank",
    );
    expect(form.hasAttribute("download")).toBe(true); // the report stays open
  });

  it("goes to the page for a link that no longer works", async () => {
    const a = actions({
      dryRun: vi.fn(() => fail(403, { code: "lank_ogiltig" })),
    });
    render(linkForm(a));
    fillAll();
    fireEvent.click(
      screen.getByRole("radio", { name: "Inga sjukdomsfall eller defekter" }),
    );
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Skicka årsrapporten" }),
      );
    });
    expect(replace).toHaveBeenCalledWith("/rapport/ogiltig");
  });

  it("says the page was closed, not that the user was signed out, on 401", async () => {
    vi.useFakeTimers();
    const a = actions({
      saveDraft: vi.fn(() => fail(401, { code: "session_ute" })),
    });
    render(linkForm(a));
    choose(1, "Finns kvar");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    expect(
      screen.queryAllByText(/Sidan stängdes efter två timmar/).length,
    ).toBeGreaterThan(0);
    expect(screen.queryByText(/Logga in igen/)).toBeNull();
  });
});

// #303: the round has closed. The server's read_only decides, also when a view read again changes it.
describe("a closed link", () => {
  const round = {
    start_date: "2025-12-31",
    deadline: "2026-01-31",
    end_date: "2026-03-30",
    activated: true,
    open: false,
  };
  const closed = (over: Partial<ReportView> = {}) =>
    view({
      access: "code",
      source: "link",
      read_only: true,
      can_sell: false,
      round,
      report: {
        ...submittedReport(),
        can_change: false,
        can_withdraw: false,
      },
      ...over,
    });
  const form = (a: ReportActions, v: ReportView) => (
    <ReportForm
      link
      loginTip
      accountOffer
      env="prod"
      view={v}
      actions={a}
      stickyTop={0}
      contact={<p>Gotlandskanin: Test Kontakt</p>}
    />
  );
  const key = (herd: string, year: number) => localKey("link", herd, year);
  const copy = (message: string) =>
    JSON.stringify({
      data: { rabbits: {}, message, form: { rabbits: {}, message } },
      updated_at: null,
      revision: 0,
    });
  const RECEIPT =
    "Rundan är stängd. Du kan läsa din årsrapport här tills nästa runda öppnar. Kontakta genbanksansvarig om något behöver rättas.";
  const NO_RECEIPT =
    "Rundan är stängd. Det finns ingen inskickad årsrapport för den här besättningen. Kontakta genbanksansvarig.";
  const LATEST =
    "Det senaste skickades inte in, för rundan hann stänga. Rapporten här nedanför är den som kom in tidigare.";
  const FILLED_IN =
    "Det du fyllde i skickades inte in, för rundan hann stänga.";
  const REFUSAL = { individual_id: null, code: "rundan_stangd", message: "x" };
  const all = (over = {}) =>
    actions({
      askForHelp: vi.fn(),
      addLitter: vi.fn(),
      changeLitter: vi.fn(),
      getFathers: vi.fn(),
      getMothers: vi.fn(),
      reportPurchase: vi.fn(),
      ...over,
    });
  const tick = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });

  it("closed link shows receipt without editing actions", () => {
    const a = all();
    render(form(a, closed()));
    expect(
      screen.getByRole("heading", { name: /^Klart\. Årsrapporten för G9001/ }),
    ).toBeTruthy();
    expect(screen.getByText("Det här rapporterades")).toBeTruthy();
    expect(screen.getByText(RECEIPT)).toBeTruthy();
    expect(screen.getByText("Gotlandskanin: Test Kontakt")).toBeTruthy();
    expect(screen.queryAllByRole("button")).toEqual([]);
    expect(screen.queryAllByRole("radio")).toEqual([]);
    expect(screen.queryByText(LATEST)).toBeNull(); // nothing was refused here
    for (const name of [/Registerutdraget/, /Skapa konto/, /Logga in/])
      expect(screen.queryByRole("link", { name })).toBeNull();
  });

  it("closed report without submission does not show a receipt", () => {
    render(form(all(), closed({ report: null })));
    expect(screen.getByText(NO_RECEIPT)).toBeTruthy();
    expect(screen.getByText("Gotlandskanin: Test Kontakt")).toBeTruthy();
    expect(screen.queryByText(RECEIPT)).toBeNull();
    expect(screen.queryByText(/kom in|Inskickad$/)).toBeNull();
    expect(screen.queryAllByRole("button")).toEqual([]);
  });

  it("a closed link does not ask for a litter to be finished", () => {
    const parent = { id: 1, number: "G9001-1", name: "Kanin1" };
    const litter = {
      mother: parent,
      father: { ...parent, id: 2 },
      birth_date: "2026-05-01",
      litter_size: 4,
      litter_size6w: null,
    };
    const states = ["vantar", "klar", "inaktuell"] as const;
    const vantande_kullar = states.map((state, id) => ({
      ...litter,
      id,
      state,
    })) as ReportView["vantande_kullar"];
    render(form(all(), closed({ vantande_kullar })));
    expect(screen.getByText(/Ingen kull med minst en unge/)).toBeTruthy();
    expect(screen.getAllByText("Inte slutförd")).toHaveLength(3);
    expect(screen.queryByText(/slutför(t|a|as)? |Ta bort kullen/i)).toBeNull();

    // nor the genebank's manager, who may still change the report
    cleanup();
    const manager = closed({
      access: "manager",
      source: "login",
      read_only: false,
      report: submittedReport(),
      vantande_kullar,
    });
    render(<ReportForm env="prod" view={manager} actions={all()} />);
    expect(screen.getByRole("button", { name: "Ändra" })).toBeTruthy();
    expect(screen.getAllByText("Inte slutförd")).toHaveLength(3);
    expect(screen.queryByText(/slutför(t|a|as)? |Ta bort kullen/i)).toBeNull();
  });

  it("closed link discards its local draft without autosaving", async () => {
    vi.useFakeTimers();
    const [mine, otherHerd, otherYear] = [
      key("G9001", 2026),
      key("G9002", 2026),
      key("G9001", 2025),
    ];
    for (const k of [mine, otherHerd, otherYear])
      window.localStorage.setItem(k, copy("Hemligt"));
    const a = all();
    render(form(a, closed()));
    await tick(10_000);
    expect(window.localStorage.getItem(mine)).toBeNull();
    expect(window.localStorage.getItem(otherHerd)).toBe(copy("Hemligt"));
    expect(window.localStorage.getItem(otherYear)).toBe(copy("Hemligt"));
    expect(document.body.textContent).not.toContain("Hemligt");
    expect(screen.queryByText(/Osparade ändringar/)).toBeNull();
    for (const action of Object.values(a))
      expect(action).not.toHaveBeenCalled();
  });

  it("closure while editing cancels autosave and reloads receipt", async () => {
    vi.useFakeTimers();
    const a = all({
      saveDraft: vi.fn(() => fail(409, { code: "rundan_stangd" })),
    });
    const open = view({
      access: "code",
      source: "link",
      report: null,
    });
    const { rerender } = render(form(a, open));
    choose(1, "Finns kvar");
    const kept = window.localStorage.getItem(key("G9001", 2026));
    expect(kept).not.toBeNull();
    await tick(2100);
    expect(a.saveDraft).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
    // typed before the new view arrives: neither kept nor sent
    choose(2, "Finns kvar");
    await tick(20_000);
    expect(a.saveDraft).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem(key("G9001", 2026))).toBe(kept);
    rerender(form(a, closed({ report: null })));
    expect(window.localStorage.getItem(key("G9001", 2026))).toBeNull();
    expect(screen.getByText(NO_RECEIPT)).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toBe(FILLED_IN);
    expect(screen.queryAllByRole("radio")).toEqual([]);
  });

  // The closure can meet the check, the list of a check or of Skicka that waited past midnight, or Skicka itself.
  it.each([
    ["the check", { dryRun: () => fail(409, { code: "rundan_stangd" }) }],
    [
      "the check's list",
      { dryRun: () => ok({ ok: false, refusals: [REFUSAL], warnings: [] }) },
    ],
    ["Skicka", { submitReport: () => fail(409, { code: "rundan_stangd" }) }],
    [
      "Skicka's list",
      { submitReport: () => fail(422, { refusals: [REFUSAL] }) },
    ],
  ])("a change refused by %s is not taken for sent", async (_, over) => {
    const a = all(over);
    const report = submittedReport();
    const { rerender } = render(
      form(a, view({ access: "code", source: "link", report })),
    );
    fireEvent.click(screen.getByRole("button", { name: "Ändra" }));
    fillAll();
    fireEvent.click(
      screen.getByRole("radio", { name: "Inga sjukdomsfall eller defekter" }),
    );
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Skicka ändringarna" }),
      );
    });
    expect(refresh).toHaveBeenCalled();
    rerender(form(a, closed()));
    expect(screen.getByRole("alert").textContent).toBe(LATEST);
    expect(screen.getByText(RECEIPT)).toBeTruthy();
  });

  it("an answer to a paper report refused at the closing is not taken for sent", async () => {
    const report = {
      ...submittedReport(),
      source: "paper" as const,
      submitted: { rabbits: { "1": { val: "ej_angiven" } } } as never,
      not_stated: [1],
      can_complete_missing: true,
    };
    const a = all({
      dryRunCompletion: () => ok({ ok: true, refusals: [], warnings: [] }),
      submitCompletion: () => fail(409, { code: "rundan_stangd" }),
    });
    const { rerender } = render(
      form(a, view({ access: "code", source: "link", report })),
    );
    choose(1, "Finns kvar");
    fireEvent.change(within(row(1)).getByLabelText("Vikt"), {
      target: { value: "2,8" },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Skicka svar" }));
    });
    rerender(form(a, closed()));
    expect(screen.getByRole("alert").textContent).toBe(LATEST);
  });

  it.each([true, false])(
    "a signed-in member who reads through the link gets the closed report (sent: %s)",
    (sent) => {
      const v = closed(sent ? {} : { report: null });
      render(<ReportForm env="prod" view={v} actions={all()} />);
      expect(screen.getByText(sent ? RECEIPT : NO_RECEIPT)).toBeTruthy();
      expect(screen.queryAllByRole("button")).toEqual([]); // nor Få hjälp
    },
  );

  it("any other write that meets the closed round reads the page again", async () => {
    const a = all({
      dryRun: vi.fn(() => fail(409, { code: "rundan_stangd" })),
    });
    render(form(a, view({ access: "code", source: "link" })));
    fillAll();
    fireEvent.click(
      screen.getByRole("radio", { name: "Inga sjukdomsfall eller defekter" }),
    );
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Skicka årsrapporten" }),
      );
    });
    expect(a.dryRun).toHaveBeenCalled();
    expect(refresh).toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
  });

  it("a round that has not begun gives the same answer, and the local copy stays", async () => {
    vi.useFakeTimers();
    const a = all({
      saveDraft: vi.fn(() => fail(409, { code: "rundan_stangd" })),
    });
    const open = view({ access: "code", source: "link" });
    const { rerender } = render(form(a, open));
    choose(1, "Finns kvar");
    await tick(2100);
    expect(refresh).toHaveBeenCalled();
    rerender(form(a, { ...open }));
    expect(window.localStorage.getItem(key("G9001", 2026))).not.toBeNull();
  });

  it.each([false, true])(
    "a round moved ahead and opened again saves what was typed (report: %s)",
    async (sent) => {
      const report = sent ? submittedReport() : null;
      vi.useFakeTimers();
      const a = all({
        saveDraft: vi
          .fn(() =>
            ok({
              updated_at: "2026-12-31T10:00:00+00:00",
              submission_key: null,
            }),
          )
          .mockImplementationOnce(
            () => fail(409, { code: "rundan_stangd" }) as never,
          ),
      });
      const open = view({ access: "code", source: "link", report });
      const { rerender } = render(form(a, open));
      if (report)
        fireEvent.click(screen.getByRole("button", { name: "Ändra" }));
      choose(2, "Finns kvar");
      await tick(2100);
      rerender(
        form(a, {
          ...open,
          round: { ...round, start_date: "2099-01-01", end_date: "2099-03-01" },
        }),
      );
      expect(screen.getByText("Rundan öppnar 1 januari 2099.")).toBeTruthy();
      expect(screen.queryByRole("button", { name: /^Skicka/ })).toBeNull();
      await tick(10_000);
      expect(a.saveDraft).toHaveBeenCalledTimes(1);

      rerender(form(a, { ...open }));
      await tick(100);
      expect(screen.queryByText(/Rundan (är stängd|öppnar)/)).toBeNull();
      fireEvent.change(within(row(2)).getByLabelText("Vikt"), {
        target: { value: "2,8" },
      });
      const kept = window.localStorage.getItem(key("G9001", 2026))!;
      expect(JSON.parse(kept).data.rabbits["2"].vikt).toBe(2.8);
      await tick(2100);
      expect(a.saveDraft).toHaveBeenCalledTimes(2);
      expect(a.saveDraft.mock.calls[1][2].rabbits["2"].vikt).toBe(2.8);
      // saved, so a later closing says nothing of a loss
      rerender(form(a, closed()));
      expect(screen.queryByRole("alert")).toBeNull();
    },
  );

  it("a closed link drops its unfinished rabbit registrations, not an account's", () => {
    const rabbit = (actor: string, year = 2026) =>
      `arsrapport:kanin:prod:${actor}:G9001:${year}`;
    const dropped = [rabbit("code-3"), `${rabbit("code-3")}#G9001-2511`];
    const stays = [rabbit("user-5"), rabbit("code-3", 2025)];
    for (const k of [...dropped, ...stays]) window.localStorage.setItem(k, "x");
    render(form(all(), closed()));
    expect(Object.keys(window.localStorage).sort()).toEqual(stays.sort());
  });

  it("late autosave after closure does not restore the form", async () => {
    vi.useFakeTimers();
    let answer = (_: unknown) => {};
    const a = all({
      saveDraft: vi.fn(() => new Promise((resolve) => (answer = resolve))),
    });
    const { rerender } = render(
      form(a, view({ access: "code", source: "link" })),
    );
    choose(1, "Finns kvar");
    await tick(2100);
    expect(a.saveDraft).toHaveBeenCalledTimes(1);
    choose(2, "Finns kvar"); // newer than the save on its way: its answer would write the copy again
    rerender(form(a, closed()));
    expect(window.localStorage.getItem(key("G9001", 2026))).toBeNull();
    await act(async () => {
      answer({
        ok: true,
        data: { updated_at: "2026-12-31T10:00:00+00:00", submission_key: null },
      });
    });
    await tick(10_000);
    expect(window.localStorage.getItem(key("G9001", 2026))).toBeNull();
    expect(screen.getByText(RECEIPT)).toBeTruthy();
    expect(screen.queryAllByRole("radio")).toEqual([]);
    expect(replace).not.toHaveBeenCalled();
  });

  it("a round opened again gives the form back, with its local copy", async () => {
    vi.useFakeTimers();
    const a = all();
    const { rerender } = render(form(a, closed()));
    rerender(form(a, view({ access: "code", source: "link" })));
    choose(1, "Finns kvar");
    expect(window.localStorage.getItem(key("G9001", 2026))).not.toBeNull();
    await tick(2100);
    expect(a.saveDraft).toHaveBeenCalledTimes(1);
  });

  it("a revoked link still goes to the page for it", async () => {
    vi.useFakeTimers();
    const a = all({
      saveDraft: vi.fn(() => fail(403, { code: "lank_ogiltig" })),
    });
    render(form(a, view({ access: "code", source: "link" })));
    choose(1, "Finns kvar");
    await tick(2100);
    expect(replace).toHaveBeenCalledWith("/rapport/ogiltig");
  });

  it("account access keeps manager correction after closure", () => {
    const a = all();
    render(
      <ReportForm
        env="prod"
        view={closed({
          access: "manager",
          source: "login",
          read_only: false,
          report: submittedReport(),
        })}
        actions={a}
      />,
    );
    expect(screen.getByRole("button", { name: "Ändra" })).toBeTruthy();
    expect(screen.queryByText(RECEIPT)).toBeNull();
    expect(screen.queryByText(/till och med 30 mars 2026/)).toBeNull(); // the last day has passed
  });
});
