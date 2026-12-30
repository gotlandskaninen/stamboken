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
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), replace }),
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
import type {
  Receipt,
  ReportView,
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
      [/^Ort/, "Visby"],
      [/^Postadress/, "Testgatan 1"],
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
