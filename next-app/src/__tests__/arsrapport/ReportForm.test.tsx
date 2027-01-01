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
vi.mock("@/redux/api/apiSlice", () => ({
  useFetchIndividualsQuery: () => ({ isFetching: false }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

const saveReportContact = vi.fn();
const saveReportConsent = vi.fn();
const saveAccount = vi.fn();
vi.mock("@/app/(app)/stamboken/(dashboard)/arsrapport/actions", () => ({
  requestReportEmailCode: vi.fn(),
  verifyReportEmailCode: vi.fn(),
  cancelReportEmailCode: vi.fn(),
  saveReportContact: (...args: unknown[]) => saveReportContact(...args),
  saveReportConsent: (...args: unknown[]) => saveReportConsent(...args),
  saveAccount: (...args: unknown[]) => saveAccount(...args),
}));

import {
  OLDER_TEXT,
  ReportForm,
  type ReportActions,
  forgetTabWrites,
} from "@/app/(app)/stamboken/(dashboard)/arsrapport/ReportForm";
import {
  ENDS_MEMBERSHIP_MAIN_ONLY,
  PENDING_SALE_TEXT,
  fromBody,
  toDraft,
  type BodyEntry,
  type Receipt,
  type PurchaseRequest,
  type ReportCase,
  type ReportView,
  type Submission,
} from "@/app/(app)/stamboken/(dashboard)/arsrapport/lib";
import { rabbit, submittedReport, view, waiting } from "./fixtures";
import "@/i18n"; // BuyerFields' labels

const receipt: Receipt = {
  submission_id: 1,
  report_id: 1,
  created_at: "2027-01-03T13:32:00+00:00",
  source: "login",
  summary: { kvar: 2, doda: 0, salda: 0, ej_angivna: 0 },
  matrikel: [],
  warnings: [],
};

// The tab is in the testmiljö: demo takes an explicit sb_mode cookie (#320).
beforeEach(() => {
  document.cookie = "sb_mode=demo; path=/";
});

const ok = <T,>(data: T) => Promise.resolve({ ok: true as const, data });
const fail = (
  status: number,
  extensions: Record<string, unknown> = {},
  detail = "x",
) =>
  Promise.resolve({
    ok: false as const,
    problem: { status, title: "t", detail, extensions },
  });

const actions = (): {
  [K in keyof ReportActions]: ReturnType<typeof vi.fn>;
} & ReportActions =>
  ({
    saveDraft: vi.fn(() =>
      ok({ updated_at: "2026-12-31T10:00:00+00:00", submission_key: null }),
    ),
    dryRun: vi.fn(() => ok({ ok: true, refusals: [], warnings: [] })),
    submitReport: vi.fn(() => ok(receipt)),
    withdrawReport: vi.fn(),
    reportPurchase: vi.fn(),
    sendPurchasePhotos: vi.fn(),
    searchPurchaseRabbits: vi
      .fn()
      .mockResolvedValue({ ok: true, data: { items: [] } }),
    findPurchaseRabbit: vi.fn(),
    requestPurchase: vi.fn(),
    // the genebank's herds, as GET /v2/genebank/<id>/herds lists them
    getGenebankHerds: vi.fn(() =>
      Promise.resolve({
        success: true as const,
        herds: [
          { herd: "G9001", herd_name: "Gårdsnamn", is_active: true },
          { herd: "G9002", herd_name: "Pappersbesättning", is_active: true },
          { herd: "G9003", herd_name: "Nedlagd", is_active: false },
          { herd: "GX1", herd_name: null, is_active: true },
        ],
      }),
    ),
  }) as never;

beforeEach(() => {
  forgetTabWrites(); // module memory of the tab, as after a hard load
  window.scrollTo = vi.fn(); // jsdom does not implement it
  window.localStorage.clear();
  refresh.mockReset();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const local = () => {
  const key = Object.keys(window.localStorage).find((k) =>
    k.startsWith("arsrapport:"),
  );
  return key ? window.localStorage.getItem(key) : null;
};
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
const sellOutside = () => {
  choose(1, "Såld");
  fireEvent.click(screen.getByLabelText("Utanför genbanken"));
  fireEvent.click(screen.getByRole("radio", { name: "Ja" })); // the buyer has e-mail (before 2027)
  fireEvent.change(screen.getByLabelText(/Köparens namn/), {
    target: { value: "Ola Köpare" },
  });
  fireEvent.change(screen.getByLabelText(/^Postort/), {
    target: { value: "Visby" },
  });
  fireEvent.change(screen.getByLabelText(/^Gatuadress/), {
    target: { value: "Testgatan 1" },
  });
  fireEvent.change(screen.getByLabelText(/^Postnummer/), {
    target: { value: "623 55" },
  });
  fireEvent.change(screen.getByLabelText(/^E-post/), {
    target: { value: "ola@example.invalid" },
  });
  fireEvent.change(screen.getByLabelText("Månad"), {
    target: { value: "6" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Spara försäljningen" }));
};
const send = () =>
  fireEvent.click(screen.getByRole("button", { name: "Skicka årsrapporten" }));

// #563: an unchanged draft over the sent report would flag it as an unsent change
it("saves no draft when Ändra is only opened after Skicka", async () => {
  vi.useFakeTimers();
  const a = actions() as unknown as ReportActions;
  const { rerender } = render(
    <ReportForm env="demo" view={view()} actions={a} />,
  );
  fillAll();
  await act(async () => send());
  rerender(
    <ReportForm
      env="demo"
      view={view({ report: submittedReport() })}
      actions={a}
    />,
  );
  vi.mocked(a.saveDraft).mockClear();
  fireEvent.click(screen.getByRole("button", { name: "Ändra" }));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(2100);
  });
  expect(a.saveDraft).not.toHaveBeenCalled();
});

describe("paper omissions", () => {
  const draftKey = "22222222-2222-4222-8222-222222222222";
  const savedText =
    "Svaret är sparat. Datumet då årsrapporten kom in är oförändrat.";
  const completionActions = () => ({
    ...actions(),
    dryRunCompletion: vi.fn<NonNullable<ReportActions["dryRunCompletion"]>>(
      () => ok({ ok: true, refusals: [], warnings: [] }),
    ),
    submitCompletion: vi.fn<NonNullable<ReportActions["submitCompletion"]>>(
      () => ok(receipt),
    ),
  });
  const missingView = (notStated = [1, 2, 3], revision = 4) => {
    const ids = [1, 2, 3, 4];
    const rabbits: Record<string, BodyEntry> = {};
    for (const id of ids)
      rabbits[id] = notStated.includes(id)
        ? { val: "ej_angiven" }
        : { val: "kvar", vikt: 2.8 };
    return view({
      report: {
        ...submittedReport(),
        source: "paper",
        revision,
        not_stated: notStated,
        can_complete_missing: notStated.length > 0,
        submitted: { rabbits },
      },
      rabbits: ids.map((id) => rabbit(id)),
      draft: {
        data: toDraft(fromBody({ rabbits, message: "Min oskickade ändring" })),
        updated_at: "2027-01-04T10:00:00+00:00",
        submission_key: draftKey,
        own: true,
      },
    });
  };
  const sendAnswer = () =>
    fireEvent.click(screen.getByRole("button", { name: "Skicka svar" }));

  // #686: these answers are neither drafted nor stored in the browser.
  it("warns before the page is left with an answer that is not sent", () => {
    render(
      <ReportForm
        env="demo"
        view={missingView()}
        actions={completionActions()}
      />,
    );
    const leave = () => {
      const e = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(e);
      return e.defaultPrevented;
    };
    expect(leave()).toBe(false);
    fireEvent.click(within(row(1)).getByLabelText("Finns kvar"));
    expect(leave()).toBe(true);
    fireEvent.click(
      screen.getByRole("button", { name: "Visa hela rapporten" }),
    );
    expect(leave()).toBe(true); // kept in memory behind the receipt
    cleanup();
    expect(leave()).toBe(false);
  });

  it("does not warn once the answer is sent", async () => {
    const actions = completionActions();
    const { rerender } = render(
      <ReportForm env="demo" view={missingView()} actions={actions} />,
    );
    const leave = () => {
      const e = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(e);
      return e.defaultPrevented;
    };
    fireEvent.click(within(row(1)).getByLabelText("Finns kvar"));
    fireEvent.change(within(row(1)).getByLabelText("Vikt"), {
      target: { value: "2,8" },
    });
    sendAnswer();
    await screen.findByText(/^Svaret är sparat/);
    rerender(
      <ReportForm env="demo" view={missingView([2, 3], 5)} actions={actions} />,
    );
    expect(leave()).toBe(false);
  });

  it("asks for an older rabbit the paper left out on the completion page (#541)", () => {
    const v = missingView([4]);
    v.rabbits = v.rabbits.map((r) =>
      r.id === 4 ? { ...r, frivillig: true } : r,
    );
    render(<ReportForm env="demo" view={v} actions={completionActions()} />);
    expect(within(row(4)).getByLabelText("Finns kvar")).toBeTruthy();
  });

  it("shows the paper's day, not a time, after the last answer by link", () => {
    const v = missingView([]);
    v.report = {
      ...v.report!,
      source: "link",
      from_paper: true,
      received_at: "2027-01-11T23:00:00+00:00",
    };
    render(<ReportForm env="demo" view={v} actions={completionActions()} />);
    expect(
      screen.getByText(
        /Klart\. Årsrapporten för G9001 kom in 12 januari 2027\./,
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/kl\. 00\.00/)).toBeNull();
  });

  it("shows only missing rabbits and sends only answered rows", async () => {
    const a = completionActions();
    render(<ReportForm env="demo" view={missingView()} actions={a} />);
    expect(screen.getAllByRole("radio", { name: "Finns kvar" })).toHaveLength(
      3,
    );
    expect(screen.queryByText("Kanin4")).toBeNull();
    expect(screen.queryByRole("radio", { checked: true })).toBeNull();
    expect(screen.queryByText("✓ Klar")).toBeNull();
    choose(2, "Finns kvar");
    fireEvent.change(within(row(2)).getByLabelText("Vikt"), {
      target: { value: "3,1" },
    });
    sendAnswer();
    expect(await screen.findByText(savedText)).toBeTruthy();
    const body = {
      submission_key: expect.stringMatching(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
      ),
      revision: 4,
      rabbits: { "2": { val: "kvar", vikt: 3.1, ej_vagd: null, hull: null } },
    };
    expect(a.dryRunCompletion).toHaveBeenCalledWith(
      "G9001",
      2026,
      body,
      "demo",
    );
    const sent = a.dryRunCompletion.mock.calls[0][2];
    expect(sent.submission_key).not.toBe(draftKey);
    expect(a.submitCompletion).toHaveBeenCalledWith(
      "G9001",
      2026,
      sent,
      "demo",
    );
    expect(a.submitReport).not.toHaveBeenCalled();
    expect(refresh).toHaveBeenCalled();
  });

  it("answers nothing without a choice", () => {
    const a = completionActions();
    render(<ReportForm env="demo" view={missingView()} actions={a} />);
    sendAnswer();
    expect(screen.getByRole("alert").textContent).toContain(
      "Välj Finns kvar, Död eller Såld för minst en kanin innan du skickar.",
    );
    expect(a.dryRunCompletion).not.toHaveBeenCalled();
    expect(a.submitCompletion).not.toHaveBeenCalled();
    choose(1, "Finns kvar"); // a choice settles it before the next Skicka
    expect(
      screen.queryByText(/för minst en kanin innan du skickar/),
    ).toBeNull();
  });

  it("shows a half answer without checking an empty completion", async () => {
    const a = completionActions();
    a.dryRunCompletion.mockImplementation(() =>
      fail(400, { field: "rabbits" }, "Svara för minst en kanin."),
    );
    render(<ReportForm env="demo" view={missingView()} actions={a} />);
    choose(2, "Död");
    sendAnswer();
    const box = await screen.findByRole("alert");
    expect(within(box).getByRole("link", { name: /G9001-2/ })).toBeTruthy();
    expect(box.textContent).toContain("Välj år.");
    expect(a.dryRunCompletion).not.toHaveBeenCalled();
    expect(a.submitCompletion).not.toHaveBeenCalled();
  });

  it("asks for a death's year and says what the server still needs in the same box (#167, #536)", async () => {
    const a = completionActions();
    a.dryRunCompletion.mockImplementation(() =>
      ok({
        ok: false,
        refusals: [{ individual_id: 1, code: "vikt_saknas", message: "" }],
        warnings: [],
      }),
    );
    render(<ReportForm env="demo" view={missingView()} actions={a} />);
    choose(1, "Finns kvar");
    choose(2, "Död");
    sendAnswer();
    // said with the half answer, not after it (#536)
    expect(
      await within(row(1)).findByText(
        "Vuxna kaniner behöver vikt eller Ej vägd.",
      ),
    ).toBeTruthy();
    expect(within(row(2)).getByText("Välj år.")).toBeTruthy(); // none preselected (Jonas 2026-12-05)
    expect(
      (a.dryRunCompletion.mock.calls[0][2] as { rabbits: object }).rabbits,
    ).not.toHaveProperty("2"); // the half answer never goes
    fireEvent.change(within(row(2)).getByLabelText("År"), {
      target: { value: "2025" },
    });
    sendAnswer();
    expect(within(row(2)).queryByText("Välj månad.")).toBeNull();
    expect(
      await within(row(1)).findByText(
        "Vuxna kaniner behöver vikt eller Ej vägd.",
      ),
    ).toBeTruthy();
    expect(a.submitCompletion).not.toHaveBeenCalled();
  });

  it("keeps a browser copy through an answer: offered, never saved over", async () => {
    vi.useFakeTimers();
    const a = completionActions();
    const v = missingView();
    // the browser holds an edit the server never got, at the server draft's version
    const mine = toDraft({
      ...fromBody(v.draft!.data),
      message: "Bara i webbläsaren",
    });
    const copy = JSON.stringify({
      data: mine,
      updated_at: v.draft!.updated_at,
      revision: 4,
    });
    window.localStorage.setItem("arsrapport:demo:G9001:2026", copy);
    const next = missingView([2, 3], 5);
    next.draft!.updated_at = "2027-01-04T10:01:00+00:00";
    // the old code autosaved the copy at its old version: the server answers 409 with its newer draft
    a.saveDraft.mockImplementation(async (...args: unknown[]) =>
      args[3] === next.draft!.updated_at
        ? ok({
            updated_at: "2027-01-04T10:02:00+00:00",
            submission_key: draftKey,
          })
        : {
            ok: false as const,
            problem: {
              status: 409,
              title: "Konflikt",
              detail: "Rapporten har ändrats på en annan enhet.",
              extensions: { draft: next.draft },
            },
          },
    );
    const { rerender } = render(<ReportForm env="demo" view={v} actions={a} />);
    expect(
      screen.getByText("Du har fler ändringar som inte är skickade."),
    ).toBeTruthy();
    choose(1, "Finns kvar");
    fireEvent.change(within(row(1)).getByLabelText("Vikt"), {
      target: { value: "2,8" },
    });
    await act(async () => {
      sendAnswer();
    });
    expect(screen.getByRole("status").textContent).toBe(savedText);
    rerender(<ReportForm env="demo" view={next} actions={a} />);
    expect(screen.queryByText("Kanin1")).toBeNull();
    choose(2, "Död");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    expect(a.saveDraft).not.toHaveBeenCalled();
    expect(local()).toBe(copy);
    fireEvent.click(
      screen.getByRole("button", { name: "Visa hela rapporten" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Fortsätt ändra" }));
    // the refreshed draft is shown, the browser copy waits for the member's choice
    expect(
      screen.getByText("Osparade ändringar på den här enheten"),
    ).toBeTruthy();
    expect(screen.getByDisplayValue("Min oskickade ändring")).toBeTruthy();
    expect(
      within(row(2)).getByRole("radio", { name: "Död", checked: true }),
    ).toBeTruthy();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    expect(a.saveDraft).not.toHaveBeenCalled();
    expect(local()).toBe(copy);
    fireEvent.click(
      screen.getByRole("button", { name: "Använd den lokala kopian" }),
    );
    expect(screen.getByDisplayValue("Bara i webbläsaren")).toBeTruthy();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    const [, , data, updatedAt] = a.saveDraft.mock.calls[0];
    expect(updatedAt).toBe(next.draft!.updated_at); // over the newer draft only by choice, never a 409
    expect((data as { message: string }).message).toBe("Bara i webbläsaren");
    expect(screen.getByDisplayValue("Bara i webbläsaren")).toBeTruthy();
  });

  it("forgets focused answers when a conflict reloads the form", async () => {
    const a = completionActions();
    a.submitCompletion.mockImplementationOnce(() => fail(409));
    const withDeath = (v: ReportView) => {
      const drafted = fromBody(v.draft!.data);
      drafted.rabbits[1] = {
        ...drafted.rabbits[1],
        val: "dod",
        dod: { ar: 2026, manad: 6, dag: null, slaktad: false, anteckning: "" },
      };
      v.draft = { ...v.draft!, data: toDraft(drafted) };
      return v;
    };
    const { rerender } = render(
      <ReportForm env="demo" view={withDeath(missingView())} actions={a} />,
    );
    choose(1, "Finns kvar");
    fireEvent.change(within(row(1)).getByLabelText("Vikt"), {
      target: { value: "2,8" },
    });
    sendAnswer(); // the report changed meanwhile: 409, and the form reloads
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    rerender(
      <ReportForm
        env="demo"
        view={withDeath(missingView([1, 2, 3], 5))}
        actions={a}
      />,
    );
    expect(within(row(1)).queryByRole("radio", { checked: true })).toBeNull();
    choose(2, "Finns kvar");
    fireEvent.change(within(row(2)).getByLabelText("Vikt"), {
      target: { value: "3,1" },
    });
    await act(async () => {
      sendAnswer();
    });
    const [, , sent] = a.submitCompletion.mock.calls[1];
    expect(Object.keys(sent.rabbits)).toEqual(["2"]); // never the draft's death for rabbit 1
  });

  it("offers another tab's browser copy on the way back to the full form", async () => {
    vi.useFakeTimers();
    const a = completionActions();
    const v = missingView();
    const { rerender } = render(<ReportForm env="demo" view={v} actions={a} />);
    choose(1, "Finns kvar");
    fireEvent.change(within(row(1)).getByLabelText("Vikt"), {
      target: { value: "2,8" },
    });
    // another tab saved nothing yet: its only copy is in the browser, at the version before the answer
    const theirs = JSON.stringify({
      data: toDraft({
        ...fromBody(v.draft!.data),
        message: "Från den andra fliken",
      }),
      updated_at: v.draft!.updated_at,
      revision: 4,
      writer: "another tab",
    });
    window.localStorage.setItem("arsrapport:demo:G9001:2026", theirs);
    await act(async () => {
      sendAnswer();
    });
    const next = missingView([2, 3], 5);
    next.draft!.updated_at = "2027-01-04T10:01:00+00:00";
    rerender(<ReportForm env="demo" view={next} actions={a} />);
    fireEvent.click(
      screen.getByRole("button", { name: "Visa hela rapporten" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Fortsätt ändra" }));
    expect(
      screen.getByText("Osparade ändringar på den här enheten"),
    ).toBeTruthy();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    expect(a.saveDraft).not.toHaveBeenCalled();
    expect(local()).toBe(theirs);
  });

  it("takes another tab's newer copy at the same stamps back to the full form", async () => {
    vi.useFakeTimers();
    const a = completionActions();
    const v = missingView();
    const copyOf = (message: string, writer: string) =>
      JSON.stringify({
        data: toDraft({ ...fromBody(v.draft!.data), message }),
        updated_at: v.draft!.updated_at,
        revision: 4,
        writer,
      });
    window.localStorage.setItem(
      "arsrapport:demo:G9001:2026",
      copyOf("Kopia från början", "this tab"),
    );
    render(<ReportForm env="demo" view={v} actions={a} />); // adopts it at mount
    choose(2, "Finns kvar"); // typed here, not sent
    fireEvent.change(within(row(2)).getByLabelText("Vikt"), {
      target: { value: "3,1" },
    });
    // another tab replaces the copy at the same server stamps
    window.localStorage.setItem(
      "arsrapport:demo:G9001:2026",
      copyOf("Nyare i den andra fliken", "another tab"),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Visa hela rapporten" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Fortsätt ändra" }));
    expect(screen.getByDisplayValue("Nyare i den andra fliken")).toBeTruthy();
    expect(
      within(row(2)).getByRole("radio", { name: "Finns kvar", checked: true }),
    ).toBeTruthy();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    const [, , data] = a.saveDraft.mock.calls[0];
    expect((data as { message: string }).message).toBe(
      "Nyare i den andra fliken",
    );
  });

  it("sends only the rows answered on the focused page, never a draft's", async () => {
    const a = completionActions();
    const v = missingView();
    // the member's draft from the full form has a death for rabbit 2, not sent
    const drafted = fromBody(v.draft!.data);
    drafted.rabbits[2] = {
      ...drafted.rabbits[2],
      val: "dod",
      dod: { ar: 2026, manad: 6, dag: null, slaktad: false, anteckning: "" },
    };
    v.draft = { ...v.draft!, data: toDraft(drafted) };
    render(<ReportForm env="demo" view={v} actions={a} />);
    expect(screen.queryByRole("radio", { checked: true })).toBeNull();
    choose(1, "Finns kvar");
    fireEvent.change(within(row(1)).getByLabelText("Vikt"), {
      target: { value: "2,8" },
    });
    await act(async () => {
      sendAnswer();
    });
    expect(screen.getByRole("status").textContent).toBe(savedText);
    const [, , sent] = a.submitCompletion.mock.calls[0];
    expect(Object.keys(sent.rabbits)).toEqual(["1"]);
  });

  it("takes the refreshed draft back to the full form, with unsent answers on top", async () => {
    vi.useFakeTimers();
    const a = completionActions();
    const { rerender } = render(
      <ReportForm env="demo" view={missingView()} actions={a} />,
    );
    choose(1, "Finns kvar");
    fireEvent.change(within(row(1)).getByLabelText("Vikt"), {
      target: { value: "2,8" },
    });
    await act(async () => {
      sendAnswer();
    });
    // another tab saved a change before the answer; the server kept it and moved the version on
    const next = missingView([2, 3], 5);
    const other = "Ändrad i en annan flik";
    next.draft = {
      ...next.draft!,
      data: {
        ...next.draft!.data,
        message: other,
        form: { ...next.draft!.data.form!, message: other },
      },
      updated_at: "2027-01-04T10:05:00+00:00",
    };
    rerender(<ReportForm env="demo" view={next} actions={a} />);
    choose(2, "Död"); // typed here, not sent
    fireEvent.click(
      screen.getByRole("button", { name: "Visa hela rapporten" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Fortsätt ändra" }));
    expect(screen.getByDisplayValue("Ändrad i en annan flik")).toBeTruthy();
    expect(
      within(row(2)).getByRole("radio", { name: "Död", checked: true }),
    ).toBeTruthy();
    fireEvent.change(screen.getByDisplayValue("Ändrad i en annan flik"), {
      target: { value: "Ändrad i en annan flik." },
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    const [, , data, updatedAt] = a.saveDraft.mock.calls[0];
    expect(updatedAt).toBe(next.draft!.updated_at);
    expect((data as { message: string }).message).toBe(
      "Ändrad i en annan flik.",
    );
  });

  it("keeps a typed answer on Ändra without a draft or local copy", () => {
    const v = { ...missingView(), draft: null };
    render(<ReportForm env="demo" view={v} actions={completionActions()} />);
    choose(2, "Finns kvar");
    fireEvent.click(
      screen.getByRole("button", { name: "Visa hela rapporten" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Ändra" }));
    expect(
      within(row(2)).getByRole("radio", { name: "Finns kvar", checked: true }),
    ).toBeTruthy();
  });

  it("retries a timeout with the same key and body", async () => {
    const a = completionActions();
    a.submitCompletion.mockImplementationOnce(() => fail(504));
    const { rerender } = render(
      <ReportForm env="demo" view={missingView([1, 2])} actions={a} />,
    );
    sellOutside();
    sendAnswer();
    fireEvent.click(await screen.findByRole("button", { name: "Försök igen" }));
    expect(await screen.findByText(savedText)).toBeTruthy();
    expect(a.dryRunCompletion).toHaveBeenCalledTimes(1);
    expect(a.submitCompletion).toHaveBeenCalledTimes(2);
    const first = a.submitCompletion.mock.calls[0][2];
    expect(a.submitCompletion.mock.calls[1][2]).toEqual(first);
    expect(first.rabbits["1"].sald?.kopare).toMatchObject({
      name: "Ola Köpare",
    });
    rerender(<ReportForm env="demo" view={missingView([2], 5)} actions={a} />);
    choose(2, "Finns kvar");
    fireEvent.change(within(row(2)).getByLabelText("Vikt"), {
      target: { value: "3" },
    });
    sendAnswer();
    await waitFor(() => expect(a.submitCompletion).toHaveBeenCalledTimes(3));
    expect(a.submitCompletion.mock.calls[2][2].submission_key).not.toBe(
      first.submission_key,
    );
    rerender(<ReportForm env="demo" view={missingView([], 6)} actions={a} />);
    expect(
      screen.getByText("Alla kaniner på listan är besvarade."),
    ).toBeTruthy();
    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.queryByRole("button", { name: "Skicka svar" })).toBeNull();
  });

  it("reload after link completion still shows remaining paper omissions", async () => {
    const v = missingView([2, 3], 5);
    v.report!.source = "link";
    const a = completionActions();
    a.submitCompletion.mockImplementationOnce(() => fail(409));
    const { rerender } = render(
      <ReportForm link env="prod" view={v} actions={a} />,
    );
    expect(
      screen.getByRole("heading", { name: "Kaniner som saknas på blanketten" }),
    ).toBeTruthy();
    expect(screen.getAllByRole("radio", { name: "Finns kvar" })).toHaveLength(
      2,
    );
    expect(row(2)).toBeTruthy();
    expect(row(3)).toBeTruthy();
    choose(2, "Finns kvar");
    sendAnswer();
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    rerender(
      <ReportForm link env="prod" view={missingView([3], 6)} actions={a} />,
    );
    expect(screen.queryByText("Kanin2")).toBeNull();
    expect(row(3)).toBeTruthy();
  });

  it("shows the full receipt when nothing is missing", () => {
    render(
      <ReportForm
        env="demo"
        view={missingView([])}
        actions={completionActions()}
      />,
    );
    expect(
      screen.getByText(/Klart\. Årsrapporten för G9001 kom in/),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Skicka svar" })).toBeNull();
  });

  it("shows the receipt draft notice once", () => {
    render(
      <ReportForm
        env="demo"
        view={missingView([])}
        actions={completionActions()}
      />,
    );
    expect(screen.getByRole("button", { name: "Fortsätt ändra" })).toBeTruthy();
    expect(
      screen.getAllByText(/ändringar som inte är inskickade/i),
    ).toHaveLength(1);
    expect(
      screen.getByText(/Den inskickade rapporten gäller tills du skickar\./),
    ).toBeTruthy();
  });
});

describe("ReportForm", () => {
  it("renders the heading with no sticky offset and no dashboard shell", () => {
    render(
      <ReportForm env="demo" view={view()} actions={actions()} stickyTop={0} />,
    );
    expect(
      screen.getByRole("heading", { level: 1, name: "Årsrapport 2026" }),
    ).toBeTruthy();
    expect(screen.getByText("Besättning G9001 · Gårdsnamn")).toBeTruthy();
    expect(
      screen.getByText(
        "Rapporten gäller kaninerna som fanns i din besättning den 31 december 2026.",
      ),
    ).toBeTruthy();
  });

  it("leads a Gotland member to the old rabbits in Min besättning, not a link without an account (#420)", () => {
    const LINK = "Se över dem under Min besättning";
    render(<ReportForm env="demo" view={view()} actions={actions()} />);
    const toList = screen.getByRole("link", { name: LINK });
    expect(toList.getAttribute("href")).toBe(
      "/stamboken/min-besattning?herd=G9001&tab=individuals&filter=gamla",
    );
    // a typed buyer lives only in this page's memory until Skicka: the list opens beside it (Codex round 2)
    expect(toList.getAttribute("target")).toBe("_blank");
    cleanup();
    render(<ReportForm link env="demo" view={view()} actions={actions()} />);
    expect(screen.queryByRole("link", { name: LINK })).toBeNull();
    cleanup();
    const mellerud = view();
    mellerud.herd = { ...mellerud.herd, genebank: "Mellerudskanin" };
    render(<ReportForm env="demo" view={mellerud} actions={actions()} />);
    expect(screen.queryByRole("link", { name: LINK })).toBeNull();
  });

  it("says a later attestation is no move (#420)", () => {
    const alive = rabbit(2, {
      state: "via_flytt",
      later: { kind: "ATTESTATION", date: "2027-01-05" },
    });
    render(
      <ReportForm
        env="demo"
        view={view({ rabbits: [rabbit(1), alive] })}
        actions={actions()}
      />,
    );
    expect(
      screen.getByText(
        /Rapporterad som levande 5 januari 2027, räknas som kvar/,
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/räknas via flytten/)).toBeNull();
  });

  it("shows older rabbits apart, and sends without an answer for them (#541)", async () => {
    const a = actions();
    const older = rabbit(3, { frivillig: true, birth_date: "2021-05-01" });
    render(
      <ReportForm
        env="demo"
        view={view({ rabbits: [rabbit(1), rabbit(2), older] })}
        actions={a}
      />,
    );
    const part = screen
      .getByRole("heading", { name: "Äldre kaniner" })
      .closest("section")!;
    expect(within(part).getByText(OLDER_TEXT)).toBeTruthy();
    expect(within(part).getByRole("group", { name: /G9001-3\b/ })).toBeTruthy();
    expect(screen.getByText("0 av 2 klara")).toBeTruthy(); // the optional part is not counted
    fillAll();
    send();
    await waitFor(() => expect(a.submitReport).toHaveBeenCalledTimes(1));
    const sent = a.submitReport.mock.calls[0][2] as Submission;
    expect(Object.keys(sent.rabbits).sort()).toEqual(["1", "2"]);
  });

  it("names an older rabbit in its sale dialog and offers the years from its birth (#541)", () => {
    const older = rabbit(3, { frivillig: true, birth_date: "2021-05-01" });
    render(
      <ReportForm
        env="demo"
        view={view({ rabbits: [rabbit(1), older] })}
        actions={actions()}
      />,
    );
    choose(3, "Såld");
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Såld: G9001-3")).toBeTruthy();
    const years = [
      ...(within(dialog).getByLabelText("År") as HTMLSelectElement).options,
    ].map((o) => o.value);
    expect(years[0]).toBe("2021");
  });

  it("keeps the earlier years for a sale saved before the year, on Ändra (#541)", () => {
    // the report wrote the sale: off the optional part, the rabbit comes back from the submission
    const sale = { till: "utanfor", ar: 2025, manad: 6, dag: null };
    const report = {
      ...submittedReport(),
      submitted: { rabbits: { "1": { val: "sald", sald: sale } } as never },
    };
    render(
      <ReportForm env="demo" view={view({ report })} actions={actions()} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Ändra" }));
    fireEvent.click(within(row(1)).getByRole("button", { name: "Ändra" }));
    const years = [
      ...(
        within(screen.getByRole("dialog")).getByLabelText(
          "År",
        ) as HTMLSelectElement
      ).options,
    ].map((o) => o.value);
    expect(years[0]).toBe("2022"); // from the birth: 2025 and a correction to 2024 can be chosen
  });

  it("opens the purchase dialog and closes the litter dialog from the missing parent guidance", async () => {
    const withLitters = {
      ...actions(),
      addLitter: vi.fn(),
      changeLitter: vi.fn(),
      getFathers: vi.fn(() => ok({ hanar: [] })),
      getMothers: vi.fn(() => ok({ honor: [] })),
      reportMissingParent: vi.fn(),
    };
    render(<ReportForm env="demo" view={view()} actions={withLitters} />);
    fireEvent.click(screen.getByRole("button", { name: "Lägg till kull" }));
    const litter = screen.getByRole("dialog", { name: /Lägg till kull/ });
    fireEvent.click(
      within(litter).getByRole("button", {
        name: "Hittar du inte modern eller fadern?",
      }),
    );
    fireEvent.click(
      within(litter).getByRole("button", {
        name: "Lägg till en kanin som saknas",
      }),
    );
    expect(
      await screen.findByRole("dialog", {
        name: /Lägg till en kanin som saknas/,
      }),
    ).toBeTruthy();
    expect(litter.isConnected).toBe(false);
  });

  it("reads the view again after a litter is saved: a parent from the optional part joins the list (#541)", async () => {
    const older = rabbit(3, {
      frivillig: true,
      sex: "female",
      birth_date: "2021-05-01",
    });
    const saved = {
      id: 8,
      litter_number: null,
      birth_date: "2026-05-10",
      mother: "G9001-3",
      father: "G9001-1",
      litter_size: 5,
      litter_size6w: null,
      preliminary: true,
    };
    const withLitters: ReportActions = {
      ...actions(),
      addLitter: vi.fn(() => ok({ id: 8, litters: [saved] })) as never,
      changeLitter: vi.fn() as never,
      getFathers: vi.fn(() =>
        ok({ hanar: [{ id: 1, number: "G9001-1", name: "Hane" }] }),
      ) as never,
      getMothers: vi.fn(() =>
        ok({ honor: [{ id: 3, number: "G9001-3", name: null }] }),
      ) as never,
    };
    render(
      <ReportForm
        env="demo"
        view={view({ rabbits: [rabbit(1), older] })}
        actions={withLitters}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Lägg till kull" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.focus(within(dialog).getByRole("combobox", { name: "Mor" }));
    fireEvent.click(await screen.findByRole("option", { name: "G9001-3" }));
    fireEvent.keyDown(within(dialog).getByRole("combobox", { name: "Far" }), {
      key: "ArrowDown",
    });
    fireEvent.click(
      await screen.findByRole("option", { name: "G9001-1 – Hane" }),
    );
    fireEvent.change(within(dialog).getByLabelText("Född"), {
      target: { value: "2026-05-10" },
    });
    fireEvent.change(within(dialog).getByLabelText("Antal födda"), {
      target: { value: "5" },
    });
    expect(refresh).not.toHaveBeenCalled();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Spara kullen" }),
    );
    await waitFor(() => expect(withLitters.addLitter).toHaveBeenCalled());
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it("offers an older rabbit in Hälsa's defect picker (#541)", () => {
    const older = rabbit(3, { frivillig: true, birth_date: "2021-05-01" });
    render(
      <ReportForm
        env="demo"
        view={view({ rabbits: [older] })}
        actions={actions()}
      />,
    );
    fireEvent.click(screen.getByLabelText("Ja, fyll i"));
    fireEvent.click(screen.getByRole("button", { name: "Lägg till defekt" }));
    const picker = screen.getByRole("option", {
      name: /G9001-3/,
    }).parentElement as HTMLSelectElement;
    expect(picker.value).toBe("3");
  });

  it("takes an older rabbit's answer back, and sends none for it (#541)", async () => {
    const a = actions();
    const older = rabbit(3, { frivillig: true, birth_date: "2021-05-01" });
    render(
      <ReportForm
        env="demo"
        view={view({ rabbits: [rabbit(1), rabbit(2), older] })}
        actions={a}
      />,
    );
    expect(
      within(row(3)).queryByRole("button", { name: "Ta bort svaret" }),
    ).toBeNull();
    choose(3, "Finns kvar");
    fireEvent.click(
      within(row(3)).getByRole("button", { name: "Ta bort svaret" }),
    );
    expect(
      (within(row(3)).getByLabelText("Finns kvar") as HTMLInputElement).checked,
    ).toBe(false);
    fillAll();
    expect(
      within(row(1)).queryByRole("button", { name: "Ta bort svaret" }),
    ).toBeNull(); // the list proper needs its answer
    send();
    await waitFor(() => expect(a.submitReport).toHaveBeenCalledTimes(1));
    const sent = a.submitReport.mock.calls[0][2] as Submission;
    expect(Object.keys(sent.rabbits).sort()).toEqual(["1", "2"]);
  });

  it("drops an older rabbit's errors with its answer (#541)", async () => {
    const older = rabbit(3, { frivillig: true, birth_date: "2021-05-01" });
    render(
      <ReportForm
        env="demo"
        view={view({ rabbits: [rabbit(1), rabbit(2), older] })}
        actions={actions()}
      />,
    );
    fillAll();
    choose(3, "Död");
    send();
    // the box comes after the dry run, with everything else that is missing (#536)
    await waitFor(() =>
      expect(screen.getAllByText(/G9001-3/).length).toBeGreaterThan(1),
    ); // the row and the error box
    fireEvent.click(
      within(row(3)).getByRole("button", { name: "Ta bort svaret" }),
    );
    expect(screen.getAllByText(/G9001-3/)).toHaveLength(1); // the row alone
  });

  it("says how many of the rabbits in the error box the counter leaves out (#636)", async () => {
    const older = rabbit(3, { frivillig: true, birth_date: "2021-05-01" });
    const a = actions();
    render(
      <ReportForm
        env="demo"
        view={view({ rabbits: [rabbit(1), rabbit(2), older] })}
        actions={a}
      />,
    );
    fillAll();
    choose(3, "Död");
    send();
    await screen.findByText("1 kanin är inte klar (1 under Äldre kaniner)");
    expect(screen.getByText("2 av 2 klara")).toBeTruthy();
    choose(2, "Död");
    send();
    await screen.findByText("2 kaniner är inte klara (1 under Äldre kaniner)");
    expect(screen.getByText("1 av 2 klara")).toBeTruthy();
    fireEvent.click(
      within(row(3)).getByRole("button", { name: "Ta bort svaret" }),
    );
    expect(screen.getByText("1 kanin är inte klar")).toBeTruthy();
  });

  it("says how many of the rabbits in the error box are waiting ones (#636)", async () => {
    const waits = { ...waiting, individual_id: 4, number: "G9001-4" };
    const older = rabbit(3, { frivillig: true, birth_date: "2021-05-01" });
    render(
      <ReportForm
        env="demo"
        view={view({
          rabbits: [rabbit(1), rabbit(2), older],
          vantande: [waits],
        })}
        actions={actions()}
      />,
    );
    fillAll();
    choose(4, "Finns kvar");
    fireEvent.change(within(row(4)).getByLabelText("Vikt"), {
      target: { value: "ca 3" },
    });
    send();
    await screen.findByText("1 kanin är inte klar (1 under Väntande kaniner)");
    expect(screen.getByText("2 av 2 klara")).toBeTruthy();
    choose(3, "Död");
    send();
    await screen.findByText(
      "2 kaniner är inte klara (1 under Äldre kaniner, 1 under Väntande kaniner)",
    );
  });

  it("takes back an answer for a rabbit that moved meanwhile, never a sent one (#627)", async () => {
    const a = actions();
    const moved = rabbit(2, {
      state: "via_flytt",
      later: { kind: "TRANSFER", date: "2027-01-05" },
    });
    const { rerender } = render(
      <ReportForm env="demo" view={view()} actions={a} />,
    );
    fillAll();
    const after = view({ rabbits: [rabbit(1), moved] });
    expect(screen.getByText("2 av 2 klara")).toBeTruthy();
    rerender(<ReportForm env="demo" view={after} actions={a} />);
    expect(within(row(2)).getByText(/räknas via flytten/)).toBeTruthy(); // before Skicka says it
    expect(within(row(2)).queryByText("✓ Klar")).toBeNull();
    expect(screen.getByText("1 av 2 klara")).toBeTruthy();
    fireEvent.click(
      within(row(2)).getByRole("button", { name: "Ta bort svaret" }),
    );
    expect(screen.getByText("2 av 2 klara")).toBeTruthy();
    expect(within(row(2)).getByText(/räknas via flytten/)).toBeTruthy();
    send();
    await waitFor(() => expect(a.submitReport).toHaveBeenCalled());
    expect(
      Object.keys((a.submitReport.mock.calls[0][2] as Submission).rabbits),
    ).toEqual(["1"]);

    cleanup();
    const report = {
      ...submittedReport(),
      submitted: { rabbits: { "2": { val: "kvar", vikt: 2.8 } } } as never,
    };
    const b = actions();
    b.dryRun.mockImplementation(() =>
      ok({
        ok: false,
        refusals: [{ individual_id: 2, code: "senare_handelse", message: "x" }],
        warnings: [],
      }),
    );
    render(<ReportForm env="demo" view={{ ...after, report }} actions={b} />);
    fireEvent.click(screen.getByRole("button", { name: "Ändra" }));
    expect(within(row(2)).getByText("✓ Klar")).toBeTruthy(); // the sent answer counts, unchanged
    expect(within(row(2)).queryByText(/räknas via flytten/)).toBeNull();
    fireEvent.change(within(row(2)).getByLabelText("Vikt"), {
      target: { value: "3,1" },
    });
    expect(
      within(row(2)).queryByRole("button", { name: "Ta bort svaret" }),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Skicka ändringarna" }));
    expect(
      await within(row(2)).findByText(
        /senare händelse i Stamboken. Ändra tillbaka till det svar som är inskickat/,
      ),
    ).toBeTruthy();
  });

  it.each(["the dry run", "Skicka"])(
    "never sends old answers with another user's revision after %s refuses a moved rabbit (#627)",
    async (by) => {
      const a = actions();
      const refusals = [
        { individual_id: 2, code: "senare_handelse", message: "x" },
      ];
      if (by === "Skicka")
        a.submitReport.mockImplementation(() => fail(422, { refusals }));
      else
        a.dryRun.mockImplementation(() =>
          ok({ ok: false, refusals, warnings: [] }),
        );
      const at = (revision: number, vikt: number) =>
        view({
          report: {
            ...submittedReport(),
            revision,
            submitted: {
              rabbits: { "1": { val: "kvar", vikt } },
            } as never,
          },
        });
      const { rerender } = render(
        <ReportForm env="demo" view={at(1, 2.8)} actions={a} />,
      );
      // another user changes rabbit 1 before the page would be read again
      refresh.mockImplementation(() =>
        rerender(<ReportForm env="demo" view={at(2, 4.1)} actions={a} />),
      );
      const again = () =>
        fireEvent.click(
          screen.getByRole("button", { name: "Skicka ändringarna" }),
        );
      fireEvent.click(screen.getByRole("button", { name: "Ändra" }));
      choose(2, "Finns kvar");
      fireEvent.change(within(row(2)).getByLabelText("Vikt"), {
        target: { value: "3,1" },
      });
      again();
      const error = await within(row(2)).findByText(/senare händelse/);
      again();
      await waitFor(() => expect(a.dryRun).toHaveBeenCalledTimes(2));
      const bodies = [...a.dryRun.mock.calls, ...a.submitReport.mock.calls].map(
        (call) => call[2] as Submission,
      );
      expect(bodies.map((b) => b.revision)).toEqual(bodies.map(() => 1)); // the server answers 409 to it
      expect(error.textContent).toBe(
        "Kaninen har en senare händelse i Stamboken. Ladda om sidan. Hjälper inte det kan genbanksansvarig rätta.",
      );
    },
  );

  it("takes back a changed answer for a moved rabbit whose sent one is Ej angiven (#627)", async () => {
    const a = actions();
    const moved = rabbit(2, {
      state: "via_flytt",
      later: { kind: "TRANSFER", date: "2027-01-05" },
    });
    const rabbits = {
      "1": { val: "kvar", vikt: 2.8 },
      "2": { val: "ej_angiven" },
    } as Record<string, BodyEntry>;
    const report = {
      ...submittedReport(),
      submitted: { rabbits } as never,
    };
    const draft = {
      data: toDraft(
        fromBody({ rabbits: { ...rabbits, "2": { val: "kvar", vikt: 3.1 } } }),
      ),
      updated_at: "2027-01-04T10:00:00+00:00",
      submission_key: null,
      own: true,
    };
    render(
      <ReportForm
        env="demo"
        view={view({ report, draft, rabbits: [rabbit(1), moved] })}
        actions={a}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Fortsätt ändra" }));
    fireEvent.click(
      within(row(2)).getByRole("button", { name: "Ta bort svaret" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Skicka ändringarna" }));
    await waitFor(() => expect(a.submitReport).toHaveBeenCalled());
    expect(
      Object.keys((a.submitReport.mock.calls[0][2] as Submission).rabbits),
    ).toEqual(["1"]);
  });

  it.each([
    ["manager", "2 av 2 klara"], // the server takes it unchanged
    ["owner", "1 av 2 klara"], // and refuses it
  ] as const)(
    "counts a moved rabbit's sent Ej angiven as the server does for %s (#627)",
    (access, counter) => {
      const report = {
        ...submittedReport(),
        submitted: {
          rabbits: {
            "1": { val: "kvar", vikt: 2.8 },
            "2": { val: "ej_angiven" },
          },
        } as never,
      };
      const moved = rabbit(2, {
        state: "via_flytt",
        later: { kind: "TRANSFER", date: "2027-01-05" },
      });
      render(
        <ReportForm
          env="demo"
          view={view({ access, report, rabbits: [rabbit(1), moved] })}
          actions={actions()}
        />,
      );
      fireEvent.click(screen.getByRole("button", { name: "Ändra" }));
      expect(screen.getByText(counter)).toBeTruthy();
    },
  );

  it("encourages submitting an empty list before suggesting ending the herd", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2099-01-31T12:00:00Z"));
    render(
      <ReportForm
        env="demo"
        view={view({ rabbits: [] })}
        actions={actions()}
      />,
    );
    expect(
      screen.getByText(/Saknas en kanin eller kull\? Skicka in i tid ändå\./)
        .textContent,
    ).toContain("till och med 1 mars 2099.");
    expect(
      screen.getByText(/Har du inga kaniner kvar\?/).textContent,
    ).toContain(
      "Skicka in rapporten i tid ändå. Har du inga kaniner kvar? Välj Jag avslutar min besättning.",
    );
  });

  it("does not tell an editor to submit before the round opens", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-30T12:00:00Z"));
    const base = view({ rabbits: [], access: "manager" });
    render(
      <ReportForm
        env="demo"
        view={{ ...base, round: { ...base.round, open: false } }}
        actions={actions()}
      />,
    );
    expect(screen.getByText(/Har du inga kaniner kvar\?/)).toBeTruthy();
    expect(screen.queryByText(/Skicka in/)).toBeNull();
  });

  it("still asks for an empty report after the support deadline", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2099-02-01T12:00:00Z"));
    render(
      <ReportForm
        env="demo"
        view={view({ rabbits: [] })}
        actions={actions()}
      />,
    );
    expect(
      screen.getByText(/Sista dag för stödet var 31 januari 2099/),
    ).toBeTruthy();
    expect(screen.queryByText(/Skicka in i tid ändå/)).toBeNull();
    expect(
      screen.getByText(/Skicka in rapporten ändå\. Har du inga kaniner kvar\?/),
    ).toBeTruthy();
  });

  it("says an empty list with older rabbits below in its own words (#541)", () => {
    const older = rabbit(3, { frivillig: true, birth_date: "2021-05-01" });
    render(
      <ReportForm
        env="demo"
        view={view({ rabbits: [older] })}
        actions={actions()}
      />,
    );
    expect(
      screen.getByText(
        /Stamboken vet inte om någon av kaninerna i G9001 levde den 31 december 2026\. De står under Äldre kaniner nedan\./,
      ),
    ).toBeTruthy();
    expect(
      screen.queryByText(/Stamboken har inga kaniner registrerade/),
    ).toBeNull();
  });

  it("says an older rabbit's sale outside the genebank lacks its buyer (#541)", () => {
    const draft = {
      data: {
        rabbits: {
          "3": {
            val: "sald",
            sald: { till: "utanfor", ar: 2024, manad: 6, dag: null },
          },
        },
      },
      updated_at: "2026-12-31T11:00:00+00:00",
      submission_key: null,
      own: true,
    } as unknown as ReportView["draft"];
    const older = rabbit(3, { frivillig: true, birth_date: "2021-05-01" });
    render(
      <ReportForm
        env="demo"
        view={view({ rabbits: [rabbit(1), older], draft })}
        actions={actions()}
      />,
    );
    expect(
      within(row(3)).getByText(
        "Fyll i köparen, eller välj såld utanför genbanken.",
      ),
    ).toBeTruthy();
  });

  it("goes on from the list's last weight into the older rabbits (#541)", () => {
    const older = rabbit(3, { frivillig: true, birth_date: "2021-05-01" });
    render(
      <ReportForm
        env="demo"
        view={view({ rabbits: [rabbit(1), older] })}
        actions={actions()}
      />,
    );
    for (const n of [1, 3]) choose(n, "Finns kvar");
    fireEvent.keyDown(within(row(1)).getByLabelText("Vikt"), { key: "Enter" });
    expect(document.activeElement).toBe(within(row(3)).getByLabelText("Vikt"));
  });

  it("says under Hälsa that injuries from accidents need not be reported", () => {
    // a tester asked whether Hälsa means only diseases and defects (2026-12-05)
    render(<ReportForm env="demo" view={view()} actions={actions()} />);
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

  it("shows the search, labelled, only from 15 rabbits", () => {
    const { unmount } = render(
      <ReportForm env="demo" view={view()} actions={actions()} />,
    );
    expect(screen.queryByLabelText("Hitta en kanin")).toBeNull();
    expect(screen.getByText("0 av 2 klara")).toBeTruthy(); // counter and filters stay
    unmount();
    const many = Array.from({ length: 15 }, (_, i) => rabbit(i + 1));
    render(
      <ReportForm
        env="demo"
        view={view({ rabbits: many })}
        actions={actions()}
      />,
    );
    expect(screen.getByLabelText("Hitta en kanin")).toBeTruthy();
  });

  it("filters the rabbits bought this year", () => {
    const v = view({
      rabbits: [
        rabbit(1),
        rabbit(2, { kopt: { datum: "2026-05-14", fran: "G9002" } }),
      ],
    });
    render(<ReportForm env="demo" view={v} actions={actions()} />);
    fireEvent.click(screen.getByRole("button", { name: "Köpta" }));
    expect(screen.queryByRole("group", { name: /G9001-1\b/ })).toBeNull();
    expect(within(row(2)).getByText("Köpt 14 maj")).toBeTruthy();
  });

  it("lists a sale given without its day under Sålda by its month (5.3)", () => {
    const sale = {
      individual_id: 2,
      number: "G9001-2",
      name: "Testkanin 2",
      to_herd: "G9002",
    };
    render(
      <ReportForm
        env="demo"
        view={view({
          sales: [
            { ...sale, date: "2026-05-31", day_known: false },
            {
              ...sale,
              individual_id: 3,
              name: null,
              date: "2026-06-14",
              day_known: true,
            },
          ],
        })}
        actions={actions()}
      />,
    );
    const items = screen.getAllByRole("listitem").map((li) => li.textContent);
    expect(items).toContain("G9001-2 Testkanin 2 till G9002, maj 2026");
    expect(items).toContain("G9001-2 till G9002, 14 juni 2026");
  });

  it("lists the herd's cases with the queue in plain words (S8)", () => {
    const arenden: ReportCase[] = [
      {
        id: 9,
        what: "kop_saknas",
        number: "G9002-2511",
        photos: 2,
        state: "tolkas",
      },
      {
        id: 8,
        what: "kopanmalan",
        number: "G9002-77",
        photos: 0,
        state: "vantar",
      },
      {
        id: 7,
        what: "forsaljning",
        number: "G9001-1",
        photos: 0,
        state: "arbetar",
      },
      { id: 6, what: "foto", number: "G9001-3", photos: 1, state: "vantar" },
      {
        id: 4,
        what: "kop_saknas",
        number: "G9002-2512",
        photos: 1,
        state: "registrerad",
      },
      { id: 5, what: "inskick", number: null, photos: 1, state: "klart" },
    ];
    const { unmount } = render(
      <ReportForm env="demo" view={view({ arenden })} actions={actions()} />,
    );
    const card = screen
      .getByRole("heading", {
        name: "Ärenden hos genbanksansvarig",
      })
      .closest("section")!;
    expect(
      within(card as HTMLElement)
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual([
      "Ärende 9 · Köpt kanin finns inte i registret: G9002-2511 · Väntar på att fotot läses",
      "Ärende 8 · Anmält köp: G9002-77 · Väntar på genbanksansvarig",
      "Ärende 7 · Försäljning av G9001-1 · Genbanksansvarig arbetar med det",
      "Ärende 6 · Foto av intyget: G9001-3 · Väntar på genbanksansvarig",
      "Ärende 4 · Köpt kanin finns inte i registret: G9002-2512 · Registrerad, genbanksansvarig avslutar ärendet",
      "Ärende 5 · Inskick med 1 foto · Klart",
    ]);
    unmount();
    // nothing with the queue: no section
    render(<ReportForm env="demo" view={view()} actions={actions()} />);
    expect(
      screen.queryByRole("heading", { name: "Ärenden hos genbanksansvarig" }),
    ).toBeNull();
  });

  it("lists the köpbegäran of the year with their state (#542)", () => {
    const base = {
      name: null,
      seller: "G9002",
      date: "2026-05-14",
      reason: null,
    };
    const kopbegaranden: PurchaseRequest[] = [
      {
        ...base,
        id: 1,
        number: "G9002-1",
        name: "Kanel",
        state: "vantar",
        escalated: false,
      },
      { ...base, id: 2, number: "G9002-2", state: "vantar", escalated: true },
      { ...base, id: 3, number: "G9002-3", state: "godkand", escalated: false },
      {
        ...base,
        id: 4,
        number: "G9002-4",
        state: "avvisad",
        escalated: true,
        reason: "Inte såld.",
      },
      {
        ...base,
        id: 5,
        number: "G9002-5",
        seller: "GX1",
        state: "vantar",
        escalated: true,
      },
      {
        ...base,
        id: 6,
        number: "G9002-6",
        date: null, // #761
        state: "vantar",
        escalated: false,
      },
    ];
    const { unmount } = render(
      <ReportForm
        env="demo"
        view={view({ kopbegaranden })}
        actions={actions()}
      />,
    );
    const card = screen
      .getByRole("heading", { name: "Köp du har begärt" })
      .closest("section")!;
    expect(
      within(card as HTMLElement)
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual([
      "G9002-1 Kanel från G9002 · väntar på svar från G9002",
      "G9002-2 från G9002 · hos genbanksansvarig",
      "G9002-3 från G9002 · registrerad i din besättning",
      "G9002-4 från G9002 · inte godkänd: Inte såld.",
      "G9002-5 (såld utanför genbanken) · hos genbanksansvarig",
      "G9002-6 från G9002 · väntar på svar från G9002, säljdatum okänt",
    ]);
    unmount();
    render(<ReportForm env="demo" view={view()} actions={actions()} />);
    expect(
      screen.queryByRole("heading", { name: "Köp du har begärt" }),
    ).toBeNull();
  });

  it("offers only active herds of the genebank but the seller's own and GX1, and sends the herd code", async () => {
    vi.useFakeTimers();
    render(<ReportForm env="demo" view={view()} actions={actions()} />);
    choose(1, "Såld");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    const box = screen.getByRole("combobox", { name: "Köparens besättning" });
    fireEvent.mouseDown(box);
    expect(screen.getByText("G9002 – Pappersbesättning")).toBeTruthy();
    expect(screen.queryByText(/G9003/)).toBeNull(); // not active
    expect(screen.queryByText(/G9001 –/)).toBeNull(); // the seller's own
    expect(screen.queryByText(/GX1/)).toBeNull(); // its own choice
    fireEvent.click(screen.getByText("G9002 – Pappersbesättning"));
    fireEvent.change(screen.getByLabelText("Månad"), {
      target: { value: "6" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Spara försäljningen" }),
    );
    expect(within(row(1)).getByText(/Såld till G9002, juni 2026/)).toBeTruthy();
  });

  it("brings the weight back when Ej vägd is turned off again", () => {
    render(<ReportForm env="demo" view={view()} actions={actions()} />);
    choose(1, "Finns kvar");
    const vikt = () =>
      within(row(1)).getByLabelText("Vikt") as HTMLInputElement;
    fireEvent.change(vikt(), { target: { value: "3,3" } });
    const ejVagd = within(row(1)).getByRole("button", { name: "Ej vägd" });
    fireEvent.click(ejVagd);
    expect(vikt().value).toBe("");
    fireEvent.click(ejVagd);
    expect(vikt().value).toBe("3,3");
  });

  it("does not autosave over Skicka: the timer is cancelled and a late answer is dropped", async () => {
    vi.useFakeTimers();
    const a = actions();
    render(<ReportForm env="demo" view={view()} actions={a} />);
    choose(1, "Finns kvar");
    fireEvent.change(within(row(1)).getByLabelText("Vikt"), {
      target: { value: "3" },
    });
    choose(2, "Finns kvar");
    fireEvent.change(within(row(2)).getByLabelText("Vikt"), {
      target: { value: "3" },
    });
    send(); // at once, before the 2 s autosave
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(a.submitReport).toHaveBeenCalledTimes(1);
    expect(a.saveDraft).not.toHaveBeenCalled();
  });

  it("saves the held-back changes when Skicka is refused", async () => {
    vi.useFakeTimers();
    const a = actions();
    a.dryRun = vi.fn(() =>
      ok({
        ok: false,
        refusals: [{ code: "x", message: "Nej", individual_id: 1 }],
        warnings: [],
      }),
    ) as unknown as typeof a.dryRun;
    render(<ReportForm env="demo" view={view()} actions={a} />);
    choose(1, "Finns kvar");
    fireEvent.change(within(row(1)).getByLabelText("Vikt"), {
      target: { value: "3" },
    });
    choose(2, "Finns kvar");
    fireEvent.change(within(row(2)).getByLabelText("Vikt"), {
      target: { value: "3" },
    });
    send(); // before the 2 s autosave; the dry run refuses
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(a.dryRun).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2500);
    });
    expect(a.submitReport).not.toHaveBeenCalled();
    expect(a.saveDraft).toHaveBeenCalled();
  });

  it("waits for blur, omits saved details from Skicka and keeps private input out of drafts", async () => {
    vi.useFakeTimers();
    const a = actions();
    let finish!: () => void;
    saveReportContact.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = () => resolve({ ok: true });
      }),
    );
    saveReportConsent.mockResolvedValueOnce({
      ok: true,
      data: { publicering_version: 8 },
    });
    saveAccount.mockResolvedValueOnce({
      ok: true,
      data: { konto: "••67" },
    });
    render(
      <ReportForm
        env="demo"
        view={view({
          member_details: {
            mode: "main",
            contact: {
              address: "Testvägen 1",
              postal_code: "123 45",
              city: "Testort",
              phone: "",
              email: "test@example.org",
            },
            publicering: null,
            publicering_version: null,
            konto: "••••5512",
          },
        })}
        actions={a}
      />,
    );
    expect(screen.getByDisplayValue("Testvägen 1")).toBeTruthy();
    expect(screen.getByText("E-post: test@example.org")).toBeTruthy();
    expect(screen.getByText("Konto för stödet: ••••5512")).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "Ja" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Nytt konto för stödet" }),
    );
    fireEvent.click(screen.getByRole("radio", { name: "Bankgiro" }));
    fireEvent.change(screen.getByLabelText("Kontonummer"), {
      target: { value: "123-4567" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Byt e-postadress" }));
    fireEvent.change(screen.getByLabelText("Ny e-postadress"), {
      target: { value: "ny@example.org" },
    });
    const phone = screen.getByLabelText("Telefon");
    fireEvent.change(phone, { target: { value: "010-000 00 01" } });
    fillAll();
    const privateData =
      /matrikel|Testvägen|Testort|123 45|123-4567|010-000|example\.org/;
    expect(local()).toBeTruthy();
    expect(local()).not.toMatch(privateData);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2500);
    });
    expect(a.saveDraft).toHaveBeenCalled();
    expect(JSON.stringify(a.saveDraft.mock.calls)).not.toMatch(privateData);
    expect(JSON.stringify({ ...window.sessionStorage })).not.toMatch(
      privateData,
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Spara kontot" }));
    });
    expect(screen.getByText("Sparat i matrikeln: konto.")).toBeTruthy();
    expect(screen.getByText("Publiceringsval sparade")).toBeTruthy();
    fireEvent.blur(phone);
    send();
    expect(a.dryRun).not.toHaveBeenCalled();
    await act(async () => {
      finish();
    });
    for (const action of [a.dryRun, a.submitReport]) {
      expect(action).toHaveBeenCalledTimes(1);
      expect(action.mock.calls[0][2]).not.toHaveProperty("matrikel");
    }
  });

  it("sends a failed contact edit and an unsaved account with Skicka", async () => {
    const a = actions();
    saveReportContact.mockResolvedValueOnce({
      ok: false,
      problem: { detail: "Försök igen." },
    });
    render(
      <ReportForm
        env="demo"
        view={view({
          member_details: {
            mode: "main",
            contact: {
              address: "",
              postal_code: "",
              city: "",
              phone: "",
              email: "",
            },
            publicering: null,
            publicering_version: null,
            konto: null,
          },
        })}
        actions={a}
      />,
    );
    const city = screen.getByLabelText("Ort");
    fireEvent.change(city, { target: { value: "Testort" } });
    fireEvent.blur(city);
    expect(await screen.findByText("Försök igen.")).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "Nytt konto för stödet" }),
    );
    fireEvent.click(screen.getByRole("radio", { name: "Plusgiro" }));
    fireEvent.change(screen.getByLabelText("Kontonummer"), {
      target: { value: "12345-6" },
    });
    fillAll();
    send();
    await waitFor(() => expect(a.submitReport).toHaveBeenCalled());
    expect(a.submitReport.mock.calls[0][2].matrikel).toEqual({
      adress: { city: "Testort" },
      konto: { typ: "plusgiro", konto: "12345-6" },
    });
  });

  it("sends nothing of Dina uppgifter when the main member changed nothing", async () => {
    const a = actions();
    const details = {
      mode: "main" as const,
      contact: {
        address: "",
        postal_code: "",
        city: "",
        phone: "",
        email: "",
      },
      publicering: null,
      publicering_version: null,
      konto: null,
    };
    render(
      <ReportForm
        env="demo"
        view={view({ member_details: details })}
        actions={a}
      />,
    );
    expect(screen.getByText("Inget konto för stödet i matrikeln")).toBeTruthy();
    fillAll();
    send();
    await waitFor(() => expect(a.submitReport).toHaveBeenCalled());
    expect((a.submitReport.mock.calls[0][2] as Submission).matrikel).toBe(
      undefined,
    );
  });

  it("the link's receipt lists changes to confirm and expired ones, and offers an account last", () => {
    render(
      <ReportForm
        link
        env="prod"
        accountOffer
        view={view({
          access: "code",
          source: "link",
          report: submittedReport(),
          member_details: {
            mode: "link",
            changes: [
              {
                falt: "telefon",
                state: "vantar",
                expires_at: "2027-01-17T13:32:00+00:00",
              },
              {
                falt: "konto",
                state: "forfallen",
                expires_at: "2027-01-01T10:00:00+00:00",
              },
            ],
          },
        })}
        actions={actions()}
      />,
    );
    expect(
      screen.getByText(
        "Du har ändringar att bekräfta i mejlet (telefon). Bekräfta senast 17 januari 2027.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(/Ändringen av konto gällde till 1 januari 2027/),
    ).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Skapa konto" }).getAttribute("href"),
    ).toBe("/auth/sign-in");
  });

  it("tells an owner who is not the main member who changes the details", () => {
    render(
      <ReportForm
        env="demo"
        view={view({ member_details: { mode: "none" } })}
        actions={actions()}
      />,
    );
    expect(
      screen.getByText(
        "Huvudmedlemmen ändrar kontaktuppgifterna, kontot för stödet och svaret om Koharen.",
      ),
    ).toBeTruthy();
    expect(screen.queryByLabelText("Telefon")).toBeNull();
    expect(screen.queryByRole("link", { name: "Gå till profilen" })).toBeNull();
  });

  const endingChoice = (details: ReportView["member_details"]) => {
    render(
      <ReportForm
        env="demo"
        view={view({ member_details: details })}
        actions={actions()}
      />,
    );
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Jag avslutar min besättning" }),
    );
    // both choices, locked together (Jonas 2026-11-29)
    const radios = [
      "Jag vill vara kvar i föreningen som medlem utan besättning",
      "Jag vill även avsluta mitt medlemskap",
    ].map((name) => screen.getByRole("radio", { name }) as HTMLInputElement);
    return {
      disabled: radios.map((r) => r.disabled),
      note: !!screen.queryByText(ENDS_MEMBERSHIP_MAIN_ONLY),
    };
  };

  it("locks the choice to end the membership for others than the main member (#330)", () => {
    expect(endingChoice({ mode: "none" })).toEqual({
      disabled: [true, true],
      note: true,
    });
  });

  it("sends the report's membership choice, not a draft's, for others than the main member (#330)", async () => {
    // a draft from Dra tillbaka, or another person's, may hold a choice the radios no longer let this one change
    const a = actions();
    const data = toDraft(
      fromBody({
        rabbits: {} as never,
        ending_genbank: true,
        membership_after_end: "avsluta_medlemskap",
      } as never),
    );
    render(
      <ReportForm
        env="demo"
        view={view({
          member_details: { mode: "none" },
          draft: {
            data,
            updated_at: "2027-01-04T10:00:00+00:00",
            submission_key: null,
            own: true,
          },
        })}
        actions={a}
      />,
    );
    const ends = screen.getByRole("radio", {
      name: "Jag vill även avsluta mitt medlemskap",
    }) as HTMLInputElement;
    expect(ends.checked).toBe(false);
    fillAll();
    await act(async () => send());
    expect(a.dryRun.mock.calls[0][2]).toMatchObject({
      ending_genbank: true,
      membership_after_end: null,
    });
  });

  it("lets the main member choose to end the membership (#330)", () => {
    expect(
      endingChoice({
        mode: "main",
        contact: {
          address: "",
          postal_code: "",
          city: "",
          phone: "",
          email: "",
        },
        publicering: null,
        publicering_version: null,
        konto: null,
      }),
    ).toEqual({ disabled: [false, false], note: false });
  });

  it("counts done rabbits and keeps a row that became done under 'Inte klara'", () => {
    render(<ReportForm env="demo" view={view()} actions={actions()} />);
    expect(screen.getByText("0 av 2 klara")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Inte klara \(2\)/ }));
    choose(1, "Finns kvar");
    fireEvent.change(within(row(1)).getByLabelText("Vikt"), {
      target: { value: "3" },
    });
    expect(screen.getByText("1 av 2 klara")).toBeTruthy();
    expect(row(1)).toBeTruthy(); // the snapshot keeps it, with its ✓ Klar
    expect(within(row(1)).getByText("✓ Klar")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /Inte klara \(1\)/ }),
    ).toBeTruthy();
  });

  it("moves from one weight field to the next one that lacks a weight", () => {
    render(
      <ReportForm
        env="demo"
        view={view({ rabbits: [rabbit(1), rabbit(2), rabbit(3)] })}
        actions={actions()}
      />,
    );
    for (const n of [1, 2, 3]) choose(n, "Finns kvar");
    fireEvent.change(within(row(2)).getByLabelText("Vikt"), {
      target: { value: "3" },
    });
    fireEvent.keyDown(within(row(1)).getByLabelText("Vikt"), { key: "Enter" });
    expect(document.activeElement).toBe(within(row(3)).getByLabelText("Vikt"));
  });

  it("restores the choice when the sale dialog is closed unsaved", () => {
    render(<ReportForm env="demo" view={view()} actions={actions()} />);
    choose(1, "Finns kvar");
    choose(1, "Såld");
    fireEvent.click(screen.getByRole("button", { name: "Avbryt" }));
    expect(
      (within(row(1)).getByLabelText("Finns kvar") as HTMLInputElement).checked,
    ).toBe(true);
    expect(
      (within(row(1)).getByLabelText("Såld") as HTMLInputElement).checked,
    ).toBe(false);
  });

  it("does not count a sale outside the genebank only in the draft as klar: its buyer is gone", () => {
    const draft = {
      data: {
        rabbits: {
          "1": {
            val: "sald",
            sald: { till: "utanfor", ar: 2026, manad: 6, dag: null },
          },
        },
      },
      updated_at: "2026-12-31T11:00:00+00:00",
      submission_key: null,
      own: true,
    } as unknown as ReportView["draft"];
    render(
      <ReportForm env="demo" view={view({ draft })} actions={actions()} />,
    );
    expect(within(row(1)).queryByText("✓ Klar")).toBeNull();
    const needs = "Fyll i köparen, eller välj såld utanför genbanken.";
    expect(within(row(1)).getByText(needs)).toBeTruthy(); // the row says what it lacks (rc 2.33.0, fynd G)
    fireEvent.click(within(row(1)).getByRole("button", { name: "Ändra" }));
    fireEvent.click(screen.getByRole("radio", { name: "Ja" })); // the buyer has e-mail (before 2027)
    fireEvent.change(screen.getByLabelText(/Köparens namn/), {
      target: { value: "Ola Köpare" },
    });
    fireEvent.change(screen.getByLabelText(/^Postort/), {
      target: { value: "Visby" },
    });
    fireEvent.change(screen.getByLabelText(/^Gatuadress/), {
      target: { value: "Testgatan 1" },
    });
    fireEvent.change(screen.getByLabelText(/^Postnummer/), {
      target: { value: "623 55" },
    });
    fireEvent.change(screen.getByLabelText(/^E-post/), {
      target: { value: "ola@example.invalid" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Spara försäljningen" }),
    );
    expect(within(row(1)).getByText("✓ Klar")).toBeTruthy();
    expect(within(row(1)).queryByText(needs)).toBeNull();
  });

  it("keeps Nej, såld utanför genbanken after a reload: the choice holds nothing about the buyer (rc 2.33.0, fynd G)", async () => {
    vi.useFakeTimers();
    const a = actions();
    const first = render(<ReportForm env="demo" view={view()} actions={a} />);
    choose(1, "Såld");
    fireEvent.click(screen.getByLabelText("Utanför genbanken"));
    const no = { name: "Nej, såld utanför genbanken" };
    fireEvent.click(screen.getByRole("radio", no));
    fireEvent.change(screen.getByLabelText("Månad"), {
      target: { value: "4" },
    });
    fireEvent.change(screen.getByLabelText(/^Dag/), {
      target: { value: "10" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Spara försäljningen" }),
    );
    expect(within(row(1)).getByText("✓ Klar")).toBeTruthy();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    const [, , data] = a.saveDraft.mock.calls[0];
    expect(JSON.stringify(data)).not.toMatch(/"kopare"/);
    first.unmount();
    forgetTabWrites(); // the reload: the tab's module memory starts over
    const draft = {
      data: JSON.parse(JSON.stringify(data)),
      updated_at: "2026-12-31T11:00:00+00:00",
      submission_key: null,
      own: true,
    } as unknown as ReportView["draft"];
    render(
      <ReportForm env="demo" view={view({ draft })} actions={actions()} />,
    );
    expect(
      within(row(1)).getByText(/Såld till utanför genbanken, 10 april 2026/),
    ).toBeTruthy();
    expect(within(row(1)).getByText("✓ Klar")).toBeTruthy();
    fireEvent.click(within(row(1)).getByRole("button", { name: "Ändra" }));
    expect((screen.getByRole("radio", no) as HTMLInputElement).checked).toBe(
      true,
    );
  });

  it("lets go of a kept buyer once the row is no longer a sale outside the genebank (FB6)", () => {
    const kept = {
      data: {
        rabbits: {
          "1": {
            val: "sald",
            sald: {
              till: "utanfor",
              ar: 2026,
              manad: 6,
              dag: 1,
              kopare_id: 7,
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
        env="demo"
        view={view({
          draft: kept,
          rabbits: [rabbit(1, { kept_buyer_date: "2026-06-01" })],
        })}
        actions={actions()}
      />,
    );
    fireEvent.click(within(row(1)).getByRole("button", { name: "Ändra" }));
    expect(screen.getByText(/Köparen finns sparad/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Avbryt" }));
    choose(1, "Finns kvar");
    choose(1, "Såld");
    expect(screen.queryByText(/Köparen finns sparad/)).toBeNull();
  });

  // Jonas 2026-11-26: before the first Skicka the dialog registers the sale at once, after Sälj's tick box.
  const ACK =
    "Jag har tagit del av informationen och vill ta bort kaninen från min besättning.";
  const sellingActions = () => ({
    ...actions(),
    sellNow: vi.fn<(...args: unknown[]) => Promise<unknown>>(() =>
      ok({ operation_id: "op" }),
    ),
    undoSale: vi.fn<(...args: unknown[]) => Promise<unknown>>(() => ok(null)),
  });
  const typeSaleOutside = () => {
    choose(1, "Såld");
    fireEvent.click(screen.getByLabelText("Utanför genbanken"));
    fireEvent.click(screen.getByRole("radio", { name: "Ja" })); // e-mail, before 2027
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
  };
  const spara = () =>
    fireEvent.click(
      screen.getByRole("button", { name: "Spara försäljningen" }),
    );

  it("keeps an older rabbit's sale for Skicka instead of registering it at once (#541)", async () => {
    // one sold before the year would leave the form at once, and no receipt would show it
    const a = sellingActions();
    const older = rabbit(3, { frivillig: true, birth_date: "2021-05-01" });
    render(
      <ReportForm
        env="demo"
        view={view({ rabbits: [rabbit(1), rabbit(2), older] })}
        actions={a as never}
      />,
    );
    choose(3, "Såld");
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
    fireEvent.change(screen.getByLabelText("År"), {
      target: { value: "2024" },
    });
    fireEvent.change(screen.getByLabelText("Månad"), {
      target: { value: "6" },
    });
    spara();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(a.sellNow).not.toHaveBeenCalled();
    fillAll();
    send();
    await waitFor(() => expect(a.submitReport).toHaveBeenCalledTimes(1));
    const sent = a.submitReport.mock.calls[0][2] as Submission;
    expect(sent.rabbits["3"]).toMatchObject({
      val: "sald",
      sald: { ar: 2024, manad: 6 },
    });
  });

  it("keeps a sale before the year for Skicka after its rabbit left the optional part (#541)", () => {
    // a litter made the rabbit seen: off the part, its draft's sale from the year before stays
    const draft = {
      data: {
        rabbits: {
          "1": {
            val: "sald",
            sald: { till: "G9002", ar: 2025, manad: 6, dag: null },
          },
        },
      },
      updated_at: "2026-12-31T11:00:00+00:00",
      submission_key: null,
      own: true,
    } as unknown as ReportView["draft"];
    const a = sellingActions();
    render(
      <ReportForm env="demo" view={view({ draft })} actions={a as never} />,
    );
    fireEvent.click(within(row(1)).getByRole("button", { name: "Ändra" }));
    const years = [
      ...(
        within(screen.getByRole("dialog")).getByLabelText(
          "År",
        ) as HTMLSelectElement
      ).options,
    ].map((o) => o.value);
    expect(years[0]).toBe("2022");
    spara();
    expect(screen.queryByRole("dialog")).toBeNull(); // no tick box: not registered at once
    expect(a.sellNow).not.toHaveBeenCalled();
  });

  it("keeps the earlier years when a draft moves a sent sale into the year (#541)", () => {
    const sale = { till: "G9002", ar: 2024, manad: 6, dag: null };
    const report = {
      ...submittedReport(),
      submitted: { rabbits: { "1": { val: "sald", sald: sale } } as never },
    };
    render(
      <ReportForm env="demo" view={view({ report })} actions={actions()} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Ändra" }));
    fireEvent.click(within(row(1)).getByRole("button", { name: "Ändra" }));
    fireEvent.change(screen.getByLabelText("År"), {
      target: { value: "2026" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Spara försäljningen" }),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(within(row(1)).getByRole("button", { name: "Ändra" }));
    const years = [
      ...(
        within(screen.getByRole("dialog")).getByLabelText(
          "År",
        ) as HTMLSelectElement
      ).options,
    ].map((o) => o.value);
    expect(years[0]).toBe("2022"); // 2024 can be chosen back
  });

  it("shows a tappable sale checkbox with its validation message", () => {
    render(
      <ReportForm
        env="demo"
        view={view()}
        actions={sellingActions() as never}
      />,
    );
    choose(1, "Såld");
    spara();
    const box = screen.getByRole<HTMLInputElement>("checkbox", {
      name: ACK,
      description: "Kryssa i rutan för att registrera försäljningen.",
    });
    const label = box.closest("label")!;
    expect(label.querySelector("svg")).toBeTruthy();
    expect(
      parseFloat(getComputedStyle(label).minHeight),
    ).toBeGreaterThanOrEqual(44);
    expect(box.getAttribute("aria-invalid")).toBe("true");
    expect(box.checked).toBe(false);
    fireEvent.click(screen.getByText(ACK));
    expect(box.checked).toBe(true);
    expect(box.getAttribute("aria-invalid")).toBe("false");
    expect(box.hasAttribute("aria-describedby")).toBe(false);
  });

  it("registers a sale at once once the box is ticked, then lets go of the row and reads the view again", async () => {
    vi.useFakeTimers();
    const a = sellingActions();
    render(<ReportForm env="demo" view={view()} actions={a as never} />);
    a.dryRun.mockImplementation(() =>
      ok({
        ok: false,
        refusals: [{ individual_id: 1, code: "vikt_saknas", message: "x" }],
        warnings: [],
      }),
    );
    choose(1, "Finns kvar"); // an entry the sale must take away, with its error (#627)
    await act(async () => send());
    expect(screen.getByText("1 kanin är inte klar")).toBeTruthy();
    typeSaleOutside();
    expect(
      screen.getByText(
        "Köparen får ett mejl om vad föreningen sparar. Du kan ångra försäljningen i 7 dagar.",
      ),
    ).toBeTruthy();
    spara();
    expect(
      screen.getByText("Kryssa i rutan för att registrera försäljningen."),
    ).toBeTruthy();
    expect(a.sellNow).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText(ACK));
    await act(async () => {
      spara();
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(a.sellNow).toHaveBeenCalledTimes(1);
    const [herdCode, year, id, sald] = a.sellNow.mock.calls[0] as unknown as [
      string,
      number,
      number,
      { till: string; manad: number; kopare: { name: string } },
    ];
    expect([
      herdCode,
      year,
      id,
      sald.till,
      sald.manad,
      sald.kopare.name,
    ]).toEqual(["G9001", 2026, 1, "utanfor", 6, "Ola Köpare"]);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText("1 kanin är inte klar")).toBeNull();
    expect(refresh).toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    const data = a.saveDraft.mock.calls.at(-1)?.[2];
    expect(data?.rabbits["1"]).toBeUndefined(); // the register holds the sale now, not the draft
  });

  it("leaves a late sale to Skicka, which asks for the reason", () => {
    const a = sellingActions();
    const round = {
      start_date: "2025-12-31",
      deadline: "2026-01-31",
      end_date: "2026-03-01",
      activated: true,
      open: false,
    };
    render(
      <ReportForm
        env="demo"
        view={view({ access: "manager", round })}
        actions={a as never}
      />,
    );
    typeSaleOutside();
    expect(screen.queryByLabelText(ACK)).toBeNull();
    spara();
    expect(a.sellNow).not.toHaveBeenCalled();
  });

  it("counts the year's sales the report did not write among Sålda", () => {
    const report = {
      ...submittedReport(),
      submitted: {
        rabbits: { "1": { val: "kvar", vikt: 2.8 } },
        salda_direkt: [{ individual_id: 3 }, { individual_id: 4 }],
      } as never,
    };
    render(
      <ReportForm env="demo" view={view({ report })} actions={actions()} />,
    );
    expect(screen.getByText("Sålda").previousElementSibling?.textContent).toBe(
      "2",
    );
  });

  it("uses singular receipt labels for one rabbit in each category", () => {
    const v = view({
      report: {
        ...submittedReport(),
        submitted: {
          rabbits: { "1": { val: "dod" }, "2": { val: "ej_angiven" } },
          salda_direkt: [
            { individual_id: 3, till: "G9002", ar: 2026, manad: 5, dag: 2 },
          ],
        },
      },
    });
    render(<ReportForm env="demo" view={v} actions={actions()} />);
    for (const label of ["Död", "Såld", "Ej angiven"])
      expect(screen.getByText(label).previousElementSibling?.textContent).toBe(
        "1",
      );
  });

  it("keeps the dialog open with the server's refusal", async () => {
    const a = sellingActions();
    a.sellNow.mockImplementationOnce(() =>
      fail(422, {
        refusals: [
          {
            individual_id: 1,
            code: "kopare",
            message: "Ange köparens postadress.",
          },
        ],
      }),
    );
    render(<ReportForm env="demo" view={view()} actions={a as never} />);
    typeSaleOutside();
    fireEvent.click(screen.getByLabelText(ACK));
    await act(async () => spara());
    expect(
      within(screen.getByRole("dialog")).getByText("Ange köparens postadress."),
    ).toBeTruthy();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("lets Ångra försäljning close after a call that never reached the server (#689)", async () => {
    const a = sellingActions();
    a.undoSale.mockImplementation(() => Promise.reject(new Error("offline")));
    const moved = rabbit(2, {
      state: "via_flytt",
      later: { kind: "TRANSFER", date: "2027-01-05" },
      undo: 56,
      undo_to: "G9002",
    });
    render(
      <ReportForm
        env="demo"
        view={view({ rabbits: [rabbit(1), moved] })}
        actions={a as never}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Ångra" }));
    const dialog = screen.getByRole("dialog");
    await act(async () =>
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Ångra försäljning" }),
      ),
    );
    expect(within(dialog).getByRole("alert")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Avbryt" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("offers Ångra on a sale of the year and on a rabbit counted by its move, and asks first", async () => {
    const a = sellingActions();
    const sales = [
      {
        individual_id: 3,
        number: "G9001-3",
        to_herd: "GX1",
        date: "2026-06-30",
        day_known: false, // the month only
        undo: 55,
      },
    ];
    const moved = rabbit(2, {
      state: "via_flytt",
      later: { kind: "TRANSFER", date: "2027-01-05" },
      undo: 56,
      undo_to: "G9002",
    });
    render(
      <ReportForm
        env="demo"
        view={view({ sales, rabbits: [rabbit(1), moved] })}
        actions={a as never}
      />,
    );
    const BACK =
      "Försäljningen av G9001-2 till G9002 den 5 januari 2027 ångras. Kaninen kommer tillbaka till din besättning.";
    const NOTE =
      "Försäljningen av G9001-3 i juni 2026 ångras. Kaninen kommer tillbaka till din besättning, och köparens uppgifter tas bort.";
    for (const [i, id, note] of [
      [0, 56, BACK], // the row comes before "Sålda under 2026"; sold to G9002, a herd in the genebank
      [1, 55, NOTE], // sold outside the genebank
    ] as const) {
      fireEvent.click(screen.getAllByRole("button", { name: "Ångra" })[i]);
      const dialog = screen.getByRole("dialog");
      expect(within(dialog).getByText(note)).toBeTruthy();
      // none of the history row's words, nor the genetics note for the manager
      expect(dialog.textContent).not.toMatch(
        /Flytt|genetikstatistik|\d{4}-\d{2}-\d{2}/,
      );
      expect(a.undoSale).toHaveBeenCalledTimes(i); // nothing undone before the question is answered
      await act(async () =>
        fireEvent.click(
          within(dialog).getByRole("button", { name: "Ångra försäljning" }),
        ),
      );
      expect(a.undoSale.mock.calls[i].slice(0, 3)).toEqual(["G9001", 2026, id]);
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    }
    expect(refresh).toHaveBeenCalled();
  });

  it.each(["saveDraft", "submitReport"] as const)(
    "keeps the buyer when %s reloads a transferred waiting rabbit",
    async (action) => {
      vi.useFakeTimers();
      const a = actions();
      a[action].mockImplementationOnce(() =>
        fail(400, { code: "vantande_andrade" }),
      );
      const v = view({ rabbits: [rabbit(1)], vantande: [waiting] });
      const { rerender } = render(
        <ReportForm env="demo" view={v} actions={a} />,
      );
      sellOutside();
      const pending = within(
        screen.getByRole("group", { name: /G9002-2601 Kanel/ }),
      );
      fireEvent.click(pending.getByLabelText("Finns kvar"));
      fireEvent.change(pending.getByLabelText("Vikt"), {
        target: { value: "2,8" },
      });
      if (action === "saveDraft")
        await act(() => vi.advanceTimersByTimeAsync(2100));
      else await act(async () => send());
      expect(refresh).toHaveBeenCalledTimes(1);

      const next = view({
        rabbits: [
          ...v.rabbits,
          rabbit(waiting.individual_id, {
            number: waiting.number,
            kopt: { datum: "2026-05-14", fran: waiting.from },
          }),
        ],
      });
      rerender(<ReportForm env="demo" view={next} actions={a} />);
      await act(() => vi.advanceTimersByTimeAsync(2100));
      const draft = a.saveDraft.mock.calls.at(-1)![2];
      expect(draft.rabbits[waiting.individual_id]).toMatchObject({
        val: "kvar",
        vikt: 2.8,
      });
      expect(draft).not.toHaveProperty("vantande");
      await act(async () => send());
      expect(a.submitReport).toHaveBeenCalledTimes(
        action === "saveDraft" ? 1 : 2,
      );
      expect(
        a.submitReport.mock.calls.at(-1)![2].rabbits[1].sald.kopare,
      ).toMatchObject({
        email: "ola@example.invalid",
      });
    },
  );

  it("holds a buyer outside the genebank in memory only: the draft and localStorage never get it", async () => {
    vi.useFakeTimers();
    const a = actions();
    render(<ReportForm env="demo" view={view()} actions={a} />);
    sellOutside();
    expect(
      within(row(1)).getByText(/Såld till utanför genbanken, juni 2026/),
    ).toBeTruthy();
    expect(local()).not.toMatch(/Ola|kopare/);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    expect(a.saveDraft).toHaveBeenCalledTimes(1);
    const [, , data] = a.saveDraft.mock.calls[0];
    expect(JSON.stringify(data)).not.toMatch(/Ola|Visby|kopare/);
    expect(data.rabbits["1"].sald.till).toBe("utanfor");
    expect(local()).toBeNull(); // the server confirmed
  });

  it("shows 'Markera resten' on a long list only once the last row has been seen", () => {
    let fire: (e: { isIntersecting: boolean }[]) => void = () => {};
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(cb: typeof fire) {
          fire = cb;
        }
        observe() {}
        disconnect() {}
      },
    );
    const many = Array.from({ length: 31 }, (_, i) => rabbit(i + 1));
    render(
      <ReportForm
        env="demo"
        view={view({ rabbits: many })}
        actions={actions()}
      />,
    );
    expect(
      screen.queryByRole("button", { name: "Markera resten som finns kvar" }),
    ).toBeNull();
    act(() => fire([{ isIntersecting: true }]));
    fireEvent.click(
      screen.getByRole("button", { name: "Markera resten som finns kvar" }),
    );
    expect(
      screen.getByText(
        /Markera 31 kaniner som finns kvar\? Vuxna kaniner behöver ändå vikt eller Ej vägd\./,
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Ja, markera" }));
    expect(screen.getByText("0 av 31 klara")).toBeTruthy(); // adults still need a weight
    expect(
      (within(row(5)).getByLabelText("Finns kvar") as HTMLInputElement).checked,
    ).toBe(true);
  });

  it("clears the missing choices when the remaining rabbits are marked Finns kvar", async () => {
    const a = actions();
    const rabbits = Array.from({ length: 31 }, (_, i) =>
      rabbit(i + 1, { adult: false }),
    );
    a.dryRun.mockImplementationOnce(() =>
      ok({
        ok: false,
        refusals: rabbits.map((r) => ({
          individual_id: r.id,
          code: "inte_klar",
          message: "",
        })),
        warnings: [],
      }),
    );
    render(<ReportForm env="demo" view={view({ rabbits })} actions={a} />);
    send();
    await screen.findByText("31 kaniner är inte klara");
    fireEvent.click(
      screen.getByRole("button", { name: "Markera resten som finns kvar" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Ja, markera" }));
    expect(screen.getByText("31 av 31 klara")).toBeTruthy();
    expect(screen.queryByText("31 kaniner är inte klara")).toBeNull();
  });

  it("keeps an unreadable weight out of Skicka and says so at the row (#562)", async () => {
    const a = actions();
    render(<ReportForm env="demo" view={view()} actions={a} />);
    fillAll();
    fireEvent.change(within(row(2)).getByLabelText("Vikt"), {
      target: { value: "ca 3" },
    });
    send();
    await screen.findByText("1 kanin är inte klar");
    expect(
      (a.dryRun.mock.calls[0][2] as { rabbits: object }).rabbits,
    ).not.toHaveProperty("2");
    expect(
      within(row(2)).getAllByText("Ange vikten i kilo, till exempel 2,8."),
    ).toHaveLength(1);
    expect(a.submitReport).not.toHaveBeenCalled();
  });

  it("puts every refusal in a focused error box with a link per rabbit and one to Hälsa", async () => {
    const a = actions();
    a.dryRun.mockImplementation(() =>
      ok({
        ok: false,
        refusals: [
          { individual_id: 2, code: "vikt_saknas", message: "x" },
          { individual_id: null, code: "halsa_saknas", message: "x" },
        ],
        warnings: [],
      }),
    );
    render(<ReportForm env="demo" view={view()} actions={a} />);
    choose(1, "Finns kvar");
    fireEvent.change(within(row(1)).getByLabelText("Vikt"), {
      target: { value: "3" },
    });
    send();
    const heading = await screen.findByText("1 kanin är inte klar");
    const errorBox = heading.closest("div")!;
    await waitFor(() => expect(document.activeElement).toBe(errorBox));
    expect(
      within(errorBox).getByRole("link", { name: /G9001-2/ }),
    ).toBeTruthy();
    expect(
      within(errorBox).getByRole("link", {
        name: "Välj Inga sjukdomsfall eller defekter, eller Ja.",
      }),
    ).toBeTruthy();
    expect(a.submitReport).not.toHaveBeenCalled();
    fireEvent.click(
      within(errorBox).getByRole("button", {
        name: "Visa bara dem som inte är klara",
      }),
    );
    expect(screen.getAllByRole("group", { name: /G9001-/ })).toHaveLength(1);
  });

  it("shows the save note once, next to Skicka", () => {
    render(<ReportForm env="demo" view={view()} actions={actions()} />);
    expect(screen.getAllByText(/^Inte inskickad\. /)).toHaveLength(1);
  });

  it("names the rabbit in a receipt warning", async () => {
    const a = actions();
    a.submitReport.mockImplementationOnce(() =>
      ok({
        ...receipt,
        warnings: [
          {
            individual_id: 1,
            code: "vikt_ovanlig",
            message: "Stämmer 7,2 kg?",
          },
        ],
      }),
    );
    render(<ReportForm env="demo" view={view()} actions={a} />);
    fillAll();
    send();
    expect(
      await screen.findByText(/G9001-1 Kanin1: Stämmer 7,2 kg\?/),
    ).toBeTruthy();
  });

  it("retries a timed-out Skicka with the same key and body, without a new dry run, and then shows the receipt", async () => {
    const a = actions();
    a.submitReport
      .mockImplementationOnce(() => fail(408)) // the server committed; the answer was lost
      .mockImplementationOnce(() => ok(receipt));
    render(<ReportForm env="demo" view={view()} actions={a} />);
    fillAll();
    send();
    expect(
      await screen.findAllByText(
        "Vi vet inte om rapporten kom fram. Tryck Försök igen. Den skickas inte två gånger.",
      ),
    ).not.toHaveLength(0);
    // the form is read-only until the answer comes
    expect(
      (within(row(1)).getByLabelText("Vikt") as HTMLInputElement).closest(
        "fieldset[disabled]",
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Försök igen" }));
    const headline = await screen.findByText(
      /Klart\. Årsrapporten för G9001 kom in/,
    );
    await waitFor(() => expect(document.activeElement).toBe(headline)); // a screen reader hears it
    expect(a.dryRun).toHaveBeenCalledTimes(1);
    expect(a.submitReport).toHaveBeenCalledTimes(2);
    const [first, second] = a.submitReport.mock.calls.map(
      (c) => c[2] as Submission,
    );
    expect(second).toEqual(first);
    expect(first.submission_key).toMatch(/^[0-9a-f-]{36}$/);
    expect(refresh).toHaveBeenCalled();
  });

  it("autosaves 2 s after the last change, and loads the server's draft on a 409", async () => {
    vi.useFakeTimers();
    const a = actions();
    a.saveDraft.mockImplementationOnce(() =>
      fail(409, {
        revision: null,
        draft: {
          data: { rabbits: { "2": { val: "kvar", vikt: 3 } } },
          updated_at: "2026-12-31T11:00:00+00:00",
          submission_key: null,
          own: false,
        },
      }),
    );
    render(<ReportForm env="demo" view={view()} actions={a} />);
    choose(1, "Finns kvar");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1900);
    });
    expect(a.saveDraft).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(a.saveDraft).toHaveBeenCalledTimes(1);
    expect(
      screen.getAllByText(
        "Rapporten har ändrats på en annan enhet. Vi har läst in den senaste.",
      ),
    ).not.toHaveLength(0);
    expect(
      (within(row(2)).getByLabelText("Finns kvar") as HTMLInputElement).checked,
    ).toBe(true);
    expect(
      (within(row(1)).getByLabelText("Finns kvar") as HTMLInputElement).checked,
    ).toBe(false);
  });

  it("shows the receipt for a submitted report, with Ändra and Dra tillbaka", () => {
    const v = view({
      report: {
        id: 1,
        status: "submitted",
        source: "login",
        revision: 0,
        submission_id: 1,
        received_at: "2027-01-03T13:32:00+00:00",
        report_date: "2027-01-03",
        on_time: true,
        submitted: {
          rabbits: {
            "1": { val: "kvar", vikt: 2.8 },
            "2": {
              val: "dod",
              dod: {
                ar: 2026,
                manad: 3,
                dag: null,
                slaktad: false,
                anteckning: null,
              },
            },
          } as never,
        },
        not_stated: [],
        can_complete_missing: false,
        can_change: true,
        can_withdraw: true,
        withdraw_until: "2027-01-10T13:32:00+00:00",
        villkor: { hane: true, hona: true, kull: false, i_tid: true },
      },
    });
    render(<ReportForm env="demo" view={v} actions={actions()} />);
    expect(
      screen.getByText(
        /Klart\. Årsrapporten för G9001 kom in 3 januari 2027 kl\. 14\.32\./,
      ),
    ).toBeTruthy();
    expect(screen.getByText("✗ Kull")).toBeTruthy();
    expect(screen.getByRole("status", { name: "" }).textContent).toBe(
      "Inskickad",
    ); // the time is in the heading only
    expect(screen.getByRole("button", { name: "Dra tillbaka" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Ändra" }));
    expect(screen.queryByText(/Skicka in i tid ändå/)).toBeNull();
    expect(
      (within(row(1)).getByLabelText("Finns kvar") as HTMLInputElement).checked,
    ).toBe(true);
    expect(
      screen.getByRole("button", { name: "Skicka ändringarna" }),
    ).toBeTruthy();
  });

  it("takes empty buyer fields on Ändra for the sale outside the report holds", () => {
    const sale = { till: "utanfor", ar: 2026, manad: 6, dag: null };
    const report = {
      ...submittedReport(),
      submitted: { rabbits: { "1": { val: "sald", sald: sale } } as never },
    };
    render(
      <ReportForm env="demo" view={view({ report })} actions={actions()} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Ändra" }));
    fireEvent.click(within(row(1)).getByRole("button", { name: "Ändra" }));
    expect(
      screen.getByText(/Lämna fälten tomma om köparen är rätt/),
    ).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "Spara försäljningen" }),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("offers Dra tillbaka to a link with a sale, and says a pending sale waits", () => {
    // FB5: the withdrawal leaves the owner's sale standing, so it is offered
    const sale = {
      "1": {
        val: "sald",
        sald: { till: "G9002", ar: 2026, manad: 3, dag: null },
      },
    } as never;
    render(
      <ReportForm
        link
        env="demo"
        view={view({
          access: "code",
          can_sell: false,
          forslag: [
            {
              individual_id: 1,
              to_herd: "G9002",
              sale_date: "2026-03-31",
              state: "foreslagen",
            },
          ],
          report: {
            id: 1,
            status: "submitted",
            source: "link",
            revision: 0,
            submission_id: 1,
            received_at: "2027-01-03T13:32:00+00:00",
            report_date: "2027-01-03",
            on_time: true,
            submitted: { rabbits: sale },
            not_stated: [],
            can_complete_missing: false,
            can_change: true,
            can_withdraw: true,
            withdraw_until: "2027-01-10T13:32:00+00:00",
            villkor: { hane: true, hona: true, kull: true, i_tid: true },
          },
        })}
        actions={actions()}
      />,
    );
    expect(screen.getByRole("button", { name: "Dra tillbaka" })).toBeTruthy();
    expect(screen.getByText(PENDING_SALE_TEXT)).toBeTruthy();
  });

  it("tells a role that may sell that Dra tillbaka undoes the report's sales (#329)", () => {
    const shown = (v: ReturnType<typeof view>, link?: true) => {
      render(
        <ReportForm link={link} env="demo" view={v} actions={actions()} />,
      );
      fireEvent.click(screen.getByRole("button", { name: "Dra tillbaka" }));
      const text = screen.getByRole("dialog").textContent ?? "";
      cleanup();
      return text;
    };
    expect(shown(view({ report: submittedReport() }))).toContain(
      "Försäljningar som registrerades när rapporten skickades ångras, och de som väntar tas bort.",
    );
    const link = shown(
      view({ access: "code", can_sell: false, report: submittedReport() }),
      true,
    );
    expect(link).toContain("Försäljningar som väntar tas bort.");
    expect(link).not.toContain("ångras");
  });

  it("says an unchanged sale still waits after Ändra for a role that may sell (#329)", () => {
    const sale = {
      "1": {
        val: "sald",
        sald: { till: "G9002", ar: 2026, manad: 3, dag: null },
      },
    } as never;
    render(
      <ReportForm
        env="demo"
        view={view({
          forslag: [
            {
              individual_id: 1,
              to_herd: "G9002",
              sale_date: "2026-03-31",
              state: "foreslagen",
            },
          ],
          report: { ...submittedReport(), submitted: { rabbits: sale } },
        })}
        actions={actions()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Ändra" }));
    expect(within(row(1)).getByText(PENDING_SALE_TEXT)).toBeTruthy();
  });

  it("says a changed sale no longer waits for a role that may sell, since Skicka registers it (#329)", () => {
    const sale = (dag: number | null) =>
      ({
        "1": { val: "sald", sald: { till: "G9002", ar: 2026, manad: 3, dag } },
      }) as never;
    render(
      <ReportForm
        env="demo"
        view={view({
          forslag: [
            {
              individual_id: 1,
              to_herd: "G9002",
              sale_date: "2026-03-31",
              state: "foreslagen",
            },
          ],
          report: { ...submittedReport(), submitted: { rabbits: sale(null) } },
          draft: {
            data: toDraft(fromBody({ rabbits: sale(15) })),
            updated_at: "2027-01-04T10:00:00+00:00",
            submission_key: null,
            own: true,
          },
        })}
        actions={actions()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Fortsätt ändra" }));
    expect(within(row(1)).queryByText(PENDING_SALE_TEXT)).toBeNull();
  });

  it("says a sale waits from the receipt until the refresh, then from the view alone", async () => {
    // a retry after a timeout gets the first receipt, though the sale may have been approved meanwhile
    const a = actions();
    a.submitReport.mockImplementation(() =>
      ok({ ...receipt, summary: { ...receipt.summary, salda: 1, vantar: 1 } }),
    );
    const { rerender } = render(
      <ReportForm env="demo" view={view()} actions={a} />,
    );
    fillAll();
    send();
    expect(await screen.findByText(PENDING_SALE_TEXT)).toBeTruthy();
    expect(refresh).toHaveBeenCalled();
    const refreshed = (state: "foreslagen" | "godkand") =>
      view({
        report: submittedReport(),
        forslag: [
          {
            individual_id: 1,
            to_herd: "G9002",
            sale_date: "2026-10-03",
            state,
          },
        ],
      });
    rerender(<ReportForm env="demo" view={refreshed("godkand")} actions={a} />);
    expect(
      screen.getByText(/Klart\. Årsrapporten för G9001 kom in/),
    ).toBeTruthy();
    expect(screen.queryByText(PENDING_SALE_TEXT)).toBeNull();
    rerender(
      <ReportForm env="demo" view={refreshed("foreslagen")} actions={a} />,
    );
    expect(screen.getByText(PENDING_SALE_TEXT)).toBeTruthy();
  });

  it("keeps the receipt's waiting sale while a fetch from before Skicka brings the view before it", async () => {
    // Opus on #435: a new copy of the old view is not the refreshed one
    const a = actions();
    a.submitReport.mockImplementation(() =>
      ok({ ...receipt, summary: { ...receipt.summary, salda: 1, vantar: 1 } }),
    );
    const { rerender } = render(
      <ReportForm env="demo" view={view()} actions={a} />,
    );
    fillAll();
    send();
    expect(await screen.findByText(PENDING_SALE_TEXT)).toBeTruthy();
    rerender(<ReportForm env="demo" view={view()} actions={a} />);
    expect(screen.getByText(PENDING_SALE_TEXT)).toBeTruthy();
  });

  it("says the round is closed instead of showing the form", () => {
    render(
      <ReportForm
        env="demo"
        view={view({
          round: {
            start_date: null,
            deadline: null,
            end_date: null,
            activated: true,
            open: false,
          },
        })}
        actions={actions()}
      />,
    );
    expect(
      screen.getByText(
        "Rundan är stängd. Kontakta genbanksansvarig om något behöver ändras.",
      ),
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Skicka årsrapporten" }),
    ).toBeNull();
  });

  it("lets an editor request a purchase after the round ends", async () => {
    const a = actions();
    a.findPurchaseRabbit.mockReturnValue(
      ok({ number: "G9002-79", name: null, herd: "G9002" }),
    );
    render(
      <ReportForm
        env="demo"
        view={view({
          access: "manager",
          round: {
            ...view().round,
            start_date: "2025-12-31",
            end_date: "2026-03-30",
            open: false,
          },
        })}
        actions={a}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Lägg till en kanin som saknas" }),
    );
    fireEvent.change(screen.getByLabelText("Kaninens nummer"), {
      target: { value: "G9002-79" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Fortsätt" }));
    expect(
      await screen.findByRole("button", { name: "Skicka begäran till G9002" }),
    ).toHaveProperty("disabled", false);
  });

  it("says when the round opens instead of that it is closed", () => {
    render(
      <ReportForm
        env="demo"
        view={view({
          round: {
            start_date: "2999-12-31",
            deadline: null,
            end_date: null,
            activated: true,
            open: false,
          },
        })}
        actions={actions()}
      />,
    );
    expect(screen.getByText("Rundan öppnar 31 december 2999.")).toBeTruthy();
  });

  it("serialises autosaves: the second goes out only after the first is answered, with the version it returned", async () => {
    vi.useFakeTimers();
    const a = actions();
    let release: (v: unknown) => void = () => {};
    a.saveDraft
      .mockImplementationOnce(() => new Promise((r) => (release = r)))
      .mockImplementationOnce(() =>
        ok({ updated_at: "2026-12-31T10:00:02+00:00", submission_key: null }),
      );
    render(<ReportForm env="demo" view={view()} actions={a} />);
    choose(1, "Finns kvar");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    choose(2, "Finns kvar"); // while the first save is in flight
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    expect(a.saveDraft).toHaveBeenCalledTimes(1);
    await act(async () => {
      release({
        ok: true,
        data: { updated_at: "2026-12-31T10:00:01+00:00", submission_key: null },
      });
    });
    expect(a.saveDraft).toHaveBeenCalledTimes(2);
    expect(a.saveDraft.mock.calls[1][3]).toBe("2026-12-31T10:00:01+00:00");
    expect(a.saveDraft.mock.calls[1][2].rabbits["2"]).toBeTruthy();
  });

  it("keeps a half-filled death and a disease without a count in the draft", async () => {
    vi.useFakeTimers();
    const a = actions();
    render(<ReportForm env="demo" view={view()} actions={a} />);
    choose(1, "Död"); // no month yet
    fireEvent.click(screen.getByLabelText("Ja, fyll i"));
    fireEvent.change(screen.getByLabelText("Annat, vad"), {
      target: { value: "Förkylning" },
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    const data = a.saveDraft.mock.calls[0][2];
    expect(data.form.rabbits["1"].val).toBe("dod");
    expect(data.form.diseases.annat.namn).toBe("Förkylning");
  });

  it("after a 409 with no draft reloads the view and shows the current receipt", async () => {
    vi.useFakeTimers();
    const a = actions();
    a.saveDraft.mockImplementationOnce(() => fail(409, { draft: null }));
    const { rerender } = render(
      <ReportForm env="demo" view={view()} actions={a} />,
    );
    choose(1, "Finns kvar");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    expect(refresh).toHaveBeenCalled();
    rerender(
      <ReportForm
        env="demo"
        view={view({ report: submittedReport() })}
        actions={a}
      />,
    );
    expect(
      screen.getByText(/Klart\. Årsrapporten för G9001 kom in/),
    ).toBeTruthy();
  });

  it("treats a rejected server action as an error box on the dry run, and as a timeout on Skicka", async () => {
    const a = actions();
    a.dryRun.mockImplementationOnce(() => Promise.reject(new Error("network")));
    render(<ReportForm env="demo" view={view()} actions={a} />);
    fillAll();
    send();
    expect(
      await screen.findByText("Det gick inte att nå servern. Försök igen."),
    ).toBeTruthy();
    a.submitReport
      .mockImplementationOnce(() => Promise.reject(new Error("network")))
      .mockImplementationOnce(() => ok(receipt));
    send();
    await screen.findAllByText(/Vi vet inte om rapporten kom fram/);
    fireEvent.click(screen.getByRole("button", { name: "Försök igen" }));
    expect(
      await screen.findByText(/Klart\. Årsrapporten för G9001 kom in/),
    ).toBeTruthy();
    const [first, second] = a.submitReport.mock.calls.map((c) => c[2]);
    expect(second).toEqual(first);
  });

  it("keeps the local copy apart per data environment and never saves across one", async () => {
    vi.useFakeTimers();
    const a = actions();
    render(<ReportForm env="demo" view={view()} actions={a} />);
    choose(1, "Finns kvar");
    expect(Object.keys(window.localStorage)).toEqual([
      "arsrapport:demo:G9001:2026",
    ]);
    document.cookie = "sb_mode=prod"; // switched while the demo form is open
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    expect(a.saveDraft).not.toHaveBeenCalled();
    cleanup();
    render(<ReportForm env="prod" view={view()} actions={actions()} />);
    expect(
      (within(row(1)).getByLabelText("Finns kvar") as HTMLInputElement).checked,
    ).toBe(false);
    document.cookie = "sb_mode=; max-age=0";
  });

  // Another tab switched and switched back: what is typed after that must be saved, not only look saved.
  it("goes on saving when the tab's own environment comes back", async () => {
    vi.useFakeTimers();
    const a = actions();
    render(<ReportForm env="demo" view={view()} actions={a} />);
    const wait = (ms: number) =>
      act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });
    choose(1, "Finns kvar");
    document.cookie = "sb_mode=prod";
    await wait(2100);
    expect(a.saveDraft).not.toHaveBeenCalled();
    expect(screen.getByText(/Inte sparat: du har bytt läge/)).toBeTruthy();

    choose(2, "Finns kvar"); // still kept in the browser
    expect(window.localStorage.getItem("arsrapport:demo:G9001:2026")).toContain(
      '"2"',
    );
    document.cookie = "sb_mode=demo";
    await wait(8000);
    expect(a.saveDraft).toHaveBeenCalled();
    expect(Object.keys(a.saveDraft.mock.calls.at(-1)![2].rabbits)).toEqual(
      expect.arrayContaining(["1", "2"]),
    );
    expect(screen.queryByText(/Inte sparat: du har bytt läge/)).toBeNull();
    document.cookie = "sb_mode=; max-age=0";
  });

  it("keeps the server's newer draft over an older local copy until the user chooses", async () => {
    vi.useFakeTimers(); // Codex 1: autosave never sends the old copy with the new updated_at
    const draft = {
      data: { rabbits: { "2": { val: "kvar", vikt: 3 } } } as never,
      updated_at: "2026-12-31T11:00:00+00:00",
      submission_key: null,
      own: false,
    };
    const copy = (updated_at: string) =>
      window.localStorage.setItem(
        "arsrapport:demo:G9001:2026",
        JSON.stringify({
          data: { rabbits: { "1": { val: "kvar", vikt: 2 } } },
          updated_at,
          revision: null,
        }),
      );
    const kvar = () =>
      [1, 2].map(
        (n) =>
          (within(row(n)).getByLabelText("Finns kvar") as HTMLInputElement)
            .checked,
      );

    copy(draft.updated_at); // edited from the version the server still has
    render(
      <ReportForm env="demo" view={view({ draft })} actions={actions()} />,
    );
    expect(kvar()).toEqual([true, false]);
    cleanup();

    copy("2026-12-31T10:00:00+00:00"); // edited from an older one
    const a = actions();
    render(<ReportForm env="demo" view={view({ draft })} actions={a} />);
    expect(kvar()).toEqual([false, true]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(a.saveDraft).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", { name: "Använd den lokala kopian" }),
    );
    expect(kvar()).toEqual([true, false]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    expect(a.saveDraft).toHaveBeenCalledTimes(1); // the user's choice
    expect(a.saveDraft.mock.calls[0][2].rabbits["1"].val).toBe("kvar");
    expect(a.saveDraft.mock.calls[0][3]).toBe(draft.updated_at);
    cleanup();
    forgetTabWrites(); // a new page load: the mock's answer above is not this view's history

    copy("2026-12-31T10:00:00+00:00");
    render(
      <ReportForm env="demo" view={view({ draft })} actions={actions()} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Behåll den sparade" }));
    expect(local()).toBeNull();
    expect(kvar()).toEqual([false, true]);
  });

  it("stamps the local copy with the version a save returned while a newer edit waits", async () => {
    vi.useFakeTimers();
    const a = actions();
    let release: (v: unknown) => void = () => {};
    a.saveDraft.mockImplementationOnce(() => new Promise((r) => (release = r)));
    render(<ReportForm env="demo" view={view()} actions={a} />);
    choose(1, "Finns kvar");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    choose(2, "Finns kvar"); // while the first save is in flight
    await act(async () => {
      release({
        ok: true,
        data: { updated_at: "2026-12-31T10:00:01+00:00", submission_key: null },
      });
    });
    const kept = JSON.parse(local()!);
    expect(kept.updated_at).toBe("2026-12-31T10:00:01+00:00");
    expect(kept.data.rabbits["2"].val).toBe("kvar");
  });

  it("gives a draft with no key (from Dra tillbaka) a new submission key", async () => {
    vi.useFakeTimers();
    const a = actions();
    const spent = "11111111-1111-4111-8111-111111111111";
    a.saveDraft.mockImplementationOnce(() =>
      fail(409, {
        revision: null,
        draft: {
          data: { rabbits: {} },
          updated_at: "2026-12-31T11:00:00+00:00",
          submission_key: null,
        },
      }),
    );
    render(
      <ReportForm
        env="demo"
        view={view({
          draft: {
            data: { rabbits: {} } as never,
            updated_at: "2026-12-31T10:00:00+00:00",
            submission_key: spent,
            own: true,
          },
        })}
        actions={a}
      />,
    );
    choose(1, "Finns kvar");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    choose(2, "Finns kvar");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    expect(a.saveDraft.mock.calls[0][4]).toBe(spent);
    expect(a.saveDraft.mock.calls[1][4]).not.toBe(spent);
  });

  it("locks editing and Skicka while a conflict reload is pending, and unlocks when the view arrives", async () => {
    vi.useFakeTimers();
    const a = actions();
    a.saveDraft.mockImplementationOnce(() => fail(409, { draft: null }));
    const { rerender } = render(
      <ReportForm env="demo" view={view()} actions={a} />,
    );
    choose(1, "Finns kvar");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    expect(screen.getAllByText("Hämtar senaste versionen…")).not.toHaveLength(
      0,
    );
    expect(
      within(row(1)).getByLabelText("Finns kvar").matches(":disabled"),
    ).toBe(true);
    expect(
      (
        screen.getByRole("button", {
          name: "Skicka årsrapporten",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    rerender(<ReportForm env="demo" view={view()} actions={a} />);
    expect(screen.queryByText("Hämtar senaste versionen…")).toBeNull();
    expect(
      within(row(1)).getByLabelText("Finns kvar").matches(":disabled"),
    ).toBe(false);
  });

  it("closes the sale dialog when a reload starts, and after 10 s stays locked with a full-reload button; a late view still syncs", async () => {
    vi.useFakeTimers();
    const a = actions();
    a.saveDraft.mockImplementationOnce(() => fail(409, { draft: null }));
    const { rerender } = render(
      <ReportForm env="demo" view={view()} actions={a} />,
    );
    choose(1, "Finns kvar");
    choose(2, "Såld"); // the dialog opens while the first save is on its way
    expect(screen.getByRole("dialog")).toBeTruthy();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(screen.getByRole("button", { name: "Ladda om sidan" })).toBeTruthy();
    expect(
      within(row(1)).getByLabelText("Finns kvar").matches(":disabled"),
    ).toBe(true);
    rerender(<ReportForm env="demo" view={view()} actions={a} />); // the late answer
    expect(screen.queryByRole("button", { name: "Ladda om sidan" })).toBeNull();
    expect(
      within(row(1)).getByLabelText("Finns kvar").matches(":disabled"),
    ).toBe(false);
    expect(
      (within(row(1)).getByLabelText("Finns kvar") as HTMLInputElement).checked,
    ).toBe(false); // reset from the reloaded view
  });

  // Next shows the view object from before the save again when the user comes Back (Jonas 2026-11-26).
  const savedDraft = (rabbits: Record<string, { val: string }>) =>
    view({
      draft: {
        data: { rabbits },
        updated_at: "2026-12-31T10:00:00+00:00",
        submission_key: null,
        own: true,
      },
    } as never);
  const checked = (n: number) =>
    (within(row(n)).getByLabelText("Finns kvar") as HTMLInputElement).checked;
  // saveDraft as the server answers it: a save from an older version gets the 409
  const server = () => {
    let at: string | null = null;
    let stored: unknown = null;
    return vi.fn(
      (_h: string, _y: number, data: unknown, seen: string | null) => {
        if (seen !== at)
          return fail(409, {
            draft: {
              data: stored,
              updated_at: at,
              submission_key: null,
              own: true,
            },
          });
        stored = data;
        at = "2026-12-31T10:00:00+00:00";
        return ok({ updated_at: at, submission_key: null });
      },
    );
  };
  const answerLater = () => {
    let answer!: () => void;
    const call = new Promise((resolve) => {
      answer = () =>
        resolve({
          ok: true,
          data: {
            updated_at: "2026-12-31T10:00:00+00:00",
            submission_key: null,
          },
        });
    });
    return { call, answer };
  };

  it("reads the page again when Back brings a view from before its own save, and saves on without a conflict", async () => {
    vi.useFakeTimers();
    const a = actions();
    a.saveDraft.mockImplementation(server());
    const before = view();
    const first = render(<ReportForm env="demo" view={before} actions={a} />);
    choose(1, "Finns kvar");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    expect(a.saveDraft).toHaveBeenCalledTimes(1);
    first.unmount(); // to the profile, and Back
    const { rerender } = render(
      <ReportForm env="demo" view={before} actions={a} />,
    );
    await act(async () => {}); // the reload asks for the page once the writes on their way have answered
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(screen.getAllByText("Hämtar senaste versionen…")).not.toHaveLength(
      0,
    );
    expect(
      within(row(2)).getByLabelText("Finns kvar").matches(":disabled"),
    ).toBe(true);
    rerender(
      <ReportForm
        env="demo"
        view={savedDraft({ "1": { val: "kvar" } })}
        actions={a}
      />,
    );
    expect(checked(1)).toBe(true);
    expect(screen.getAllByText(/sparat \(senast 11\.00\)/)).not.toHaveLength(0);
    choose(2, "Finns kvar");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    expect(a.saveDraft).toHaveBeenCalledTimes(2);
    expect(a.saveDraft.mock.calls[1][3]).toBe("2026-12-31T10:00:00+00:00");
    expect(screen.queryByText(/annan enhet/)).toBeNull();
  });

  it("keeps a change made just before leaving, when Back reads the page again", async () => {
    vi.useFakeTimers();
    const a = actions();
    const before = view();
    const first = render(<ReportForm env="demo" view={before} actions={a} />);
    choose(1, "Finns kvar");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    choose(2, "Finns kvar"); // left before its autosave: only the local copy has it
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    first.unmount();
    const { rerender } = render(
      <ReportForm env="demo" view={before} actions={a} />,
    );
    await act(async () => {}); // the reload asks for the page once the writes on their way have answered
    expect(refresh).toHaveBeenCalledTimes(1);
    rerender(
      <ReportForm
        env="demo"
        view={savedDraft({ "1": { val: "kvar" } })}
        actions={a}
      />,
    );
    expect([checked(1), checked(2)]).toEqual([true, true]);
    expect(
      screen.queryByText("Osparade ändringar på den här enheten"),
    ).toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    expect(a.saveDraft).toHaveBeenCalledTimes(2);
    expect(a.saveDraft.mock.calls[1][2]).toMatchObject({
      rabbits: { "1": { val: "kvar" }, "2": { val: "kvar" } },
    });
  });

  it("waits for a save still on its way when Back comes first, then reads the page again", async () => {
    vi.useFakeTimers();
    const a = actions();
    const later = answerLater();
    a.saveDraft.mockImplementationOnce(() => later.call);
    const before = view();
    const first = render(<ReportForm env="demo" view={before} actions={a} />);
    choose(1, "Finns kvar");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    expect(a.saveDraft).toHaveBeenCalledTimes(1);
    first.unmount(); // Back before the save has answered
    const { rerender } = render(
      <ReportForm env="demo" view={before} actions={a} />,
    );
    expect(screen.getAllByText("Hämtar senaste versionen…")).not.toHaveLength(
      0,
    );
    expect(refresh).not.toHaveBeenCalled(); // not before the save is in
    await act(async () => {
      later.answer();
    });
    await act(async () => {}); // the reload asks for the page once the writes on their way have answered
    expect(refresh).toHaveBeenCalledTimes(1);
    rerender(
      <ReportForm
        env="demo"
        view={savedDraft({ "1": { val: "kvar" } })}
        actions={a}
      />,
    );
    expect(checked(1)).toBe(true);
  });

  it("reads a view again after a save from another page of the same report", async () => {
    vi.useFakeTimers();
    const a = actions();
    const ordinary = view();
    render(<ReportForm env="demo" view={ordinary} actions={a} />).unmount();
    // the paper page of the same report has its own view and the same draft
    const other = render(<ReportForm env="demo" view={view()} actions={a} />);
    choose(1, "Finns kvar");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    other.unmount();
    render(<ReportForm env="demo" view={ordinary} actions={a} />);
    await act(async () => {}); // the reload asks for the page once the writes on their way have answered
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("shows the reload on the receipt too, with Ladda om sidan when it does not answer", async () => {
    vi.useFakeTimers();
    const a = actions();
    const sent = view({ report: submittedReport() } as never);
    render(<ReportForm env="demo" view={sent} actions={a} />).unmount();
    const other = render(<ReportForm env="demo" view={view()} actions={a} />);
    choose(1, "Finns kvar");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    other.unmount();
    render(<ReportForm env="demo" view={sent} actions={a} />);
    expect(screen.getAllByText("Hämtar senaste versionen…")).not.toHaveLength(
      0,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(screen.getByRole("button", { name: "Ladda om sidan" })).toBeTruthy();
  });

  it("leaves a newer local copy alone when an older save answers", async () => {
    vi.useFakeTimers();
    const a = actions();
    const later = answerLater();
    a.saveDraft.mockImplementationOnce(() => later.call);
    render(<ReportForm env="demo" view={view()} actions={a} />);
    choose(1, "Finns kvar");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    // a form mounted later (Back, another tab) wrote its own copy meanwhile
    const key = Object.keys(window.localStorage).find((k) =>
      k.startsWith("arsrapport:"),
    )!;
    window.localStorage.setItem(
      key,
      JSON.stringify({
        data: { rabbits: { "2": { val: "kvar" } } },
        updated_at: null,
        revision: null,
        writer: "a form mounted later",
      }),
    );
    await act(async () => {
      later.answer();
    });
    expect(local()).toContain('"2"');
  });

  it("waits for every save the old form still has queued before it reads the page again", async () => {
    vi.useFakeTimers();
    const a = actions();
    const first = answerLater();
    const second = answerLater();
    a.saveDraft
      .mockImplementationOnce(() => first.call)
      .mockImplementationOnce(() => second.call);
    const before = view();
    const old = render(<ReportForm env="demo" view={before} actions={a} />);
    choose(1, "Finns kvar");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    choose(2, "Finns kvar"); // its autosave waits behind the first save
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    expect(a.saveDraft).toHaveBeenCalledTimes(1);
    old.unmount();
    render(<ReportForm env="demo" view={before} actions={a} />);
    await act(async () => {
      first.answer();
    });
    expect(a.saveDraft).toHaveBeenCalledTimes(2); // the old form sends the queued one
    expect(refresh).not.toHaveBeenCalled();
    await act(async () => {
      second.answer();
    });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("leaves another form's local copy alone when a late save meets a conflict", async () => {
    vi.useFakeTimers();
    const a = actions();
    let answer!: (v: unknown) => void;
    a.saveDraft.mockImplementationOnce(
      () => new Promise((resolve) => (answer = resolve)),
    );
    render(<ReportForm env="demo" view={view()} actions={a} />);
    choose(1, "Finns kvar");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    const key = Object.keys(window.localStorage).find((k) =>
      k.startsWith("arsrapport:"),
    )!;
    window.localStorage.setItem(
      key,
      JSON.stringify({
        data: { rabbits: { "2": { val: "kvar" } } },
        updated_at: null,
        revision: null,
        writer: "a form mounted later",
      }),
    );
    await act(async () => {
      answer({
        ok: false,
        problem: {
          status: 409,
          title: "t",
          detail: "x",
          extensions: {
            draft: {
              data: { rabbits: {} },
              updated_at: "2026-12-31T11:00:00+00:00",
              submission_key: null,
              own: true,
            },
          },
        },
      });
    });
    expect(local()).toContain('"2"');
  });

  it("waits for a Skicka still being checked when Back comes first", async () => {
    vi.useFakeTimers();
    const a = actions();
    let checked!: (v: unknown) => void;
    a.dryRun.mockImplementationOnce(
      () => new Promise((resolve) => (checked = resolve)),
    );
    const before = view();
    const old = render(<ReportForm env="demo" view={before} actions={a} />);
    fillAll();
    send();
    old.unmount(); // Back while the dry run is on its way
    render(<ReportForm env="demo" view={before} actions={a} />);
    expect(screen.getAllByText("Hämtar senaste versionen…")).not.toHaveLength(
      0,
    );
    await act(async () => {});
    expect(refresh).not.toHaveBeenCalled();
    await act(async () => {
      checked({ ok: true, data: { ok: true, refusals: [], warnings: [] } });
    });
    expect(a.submitReport).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalled();
  });

  it("reads a view again that holds another draft version than the last one this tab saved", async () => {
    vi.useFakeTimers();
    const a = actions();
    const first = render(<ReportForm env="demo" view={view()} actions={a} />);
    choose(1, "Finns kvar");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    first.unmount();
    // a page read before that save answered, shown for the first time
    render(<ReportForm env="demo" view={view()} actions={a} />);
    await act(async () => {});
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("does not let a retry overwrite the copy another form wrote since", async () => {
    vi.useFakeTimers();
    const a = actions();
    a.saveDraft.mockImplementation(() => fail(502)); // offline
    render(<ReportForm env="demo" view={view()} actions={a} />);
    choose(1, "Finns kvar");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    const key = Object.keys(window.localStorage).find((k) =>
      k.startsWith("arsrapport:"),
    )!;
    window.localStorage.setItem(
      key,
      JSON.stringify({
        data: { rabbits: { "2": { val: "kvar" } } },
        updated_at: null,
        revision: null,
        writer: "a form mounted later",
      }),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5100); // the retry
    });
    expect(local()).toContain('"2"');
  });

  it("offers Ladda om sidan when a write on its way does not answer", async () => {
    vi.useFakeTimers();
    const a = actions();
    a.saveDraft.mockImplementationOnce(() => new Promise(() => {}));
    const before = view();
    const old = render(<ReportForm env="demo" view={before} actions={a} />);
    choose(1, "Finns kvar");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    old.unmount();
    render(<ReportForm env="demo" view={before} actions={a} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(screen.getByRole("button", { name: "Ladda om sidan" })).toBeTruthy();
  });

  it("takes only the view its own reload brings, not one another refresh brought meanwhile", async () => {
    vi.useFakeTimers();
    const a = actions();
    const later = answerLater();
    a.saveDraft.mockImplementationOnce(() => later.call);
    const before = view();
    const old = render(<ReportForm env="demo" view={before} actions={a} />);
    choose(1, "Finns kvar");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    old.unmount();
    const { rerender } = render(
      <ReportForm env="demo" view={before} actions={a} />,
    );
    rerender(<ReportForm env="demo" view={view()} actions={a} />); // read before the save
    expect(screen.getAllByText("Hämtar senaste versionen…")).not.toHaveLength(
      0,
    );
    await act(async () => {
      later.answer();
    });
    rerender(
      <ReportForm
        env="demo"
        view={savedDraft({ "1": { val: "kvar" } })}
        actions={a}
      />,
    );
    expect(screen.queryByText("Hämtar senaste versionen…")).toBeNull();
    expect(checked(1)).toBe(true);
  });

  it("does not read the page again on Back when nothing was saved from it", async () => {
    const a = actions();
    const before = view();
    render(<ReportForm env="demo" view={before} actions={a} />).unmount();
    render(<ReportForm env="demo" view={before} actions={a} />);
    await act(async () => {});
    expect(refresh).not.toHaveBeenCalled();
  });

  it("an error link clears the search and filter and focuses the control that needs input", async () => {
    const a = actions();
    a.dryRun.mockImplementation(() =>
      ok({
        ok: false,
        refusals: [{ individual_id: 2, code: "vikt_saknas", message: "x" }],
        warnings: [],
      }),
    );
    const many = Array.from({ length: 15 }, (_, i) => rabbit(i + 1));
    render(
      <ReportForm env="demo" view={view({ rabbits: many })} actions={a} />,
    );
    choose(2, "Finns kvar");
    send();
    const link = await screen.findByRole("link", { name: /G9001-2/ });
    fireEvent.change(screen.getByLabelText("Hitta en kanin"), {
      target: { value: "Kanin1" },
    });
    expect(screen.queryByRole("group", { name: /G9001-2\b/ })).toBeNull();
    fireEvent.click(link);
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(row(2)).getByLabelText("Vikt"),
      ),
    );
    expect(
      (screen.getByLabelText("Hitta en kanin") as HTMLInputElement).value,
    ).toBe("");
  });

  it("drops a row's refusal when the row is edited", async () => {
    const a = actions();
    a.dryRun.mockImplementation(() =>
      ok({
        ok: false,
        refusals: [{ individual_id: 2, code: "inte_klar", message: "x" }],
        warnings: [],
      }),
    );
    render(<ReportForm env="demo" view={view()} actions={a} />);
    choose(2, "Död");
    fireEvent.change(within(row(2)).getByLabelText("År"), {
      target: { value: "2026" },
    });
    send();
    const box = (await screen.findByText("1 kanin är inte klar")).closest(
      "div",
    )!;
    expect(box.textContent).not.toContain("Välj månad."); // a death's year is enough (#167)
    choose(2, "Finns kvar");
    expect(screen.queryByText("1 kanin är inte klar")).toBeNull();
  });

  it("repeats the save state in the sticky bar, hidden from screen readers", () => {
    render(<ReportForm env="demo" view={view()} actions={actions()} />);
    const line = screen.getByText("Sparas medan du skriver");
    expect(line.getAttribute("aria-hidden")).toBe("true");
  });

  it("puts Skicka after the rabbit list in the DOM", () => {
    render(<ReportForm env="demo" view={view()} actions={actions()} />);
    const send = screen.getByRole("button", { name: "Skicka årsrapporten" });
    expect(
      row(2).compareDocumentPosition(send) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("leaves focus alone when an edit clears one of several errors", async () => {
    const a = actions();
    a.dryRun.mockImplementation(() =>
      ok({
        ok: false,
        refusals: [
          { individual_id: 1, code: "vikt_saknas", message: "x" },
          { individual_id: 2, code: "vikt_saknas", message: "x" },
        ],
        warnings: [],
      }),
    );
    render(<ReportForm env="demo" view={view()} actions={a} />);
    choose(1, "Finns kvar");
    choose(2, "Finns kvar");
    send();
    const box = (await screen.findByText("2 kaniner är inte klara")).closest(
      "div",
    )!;
    await waitFor(() => expect(document.activeElement).toBe(box));
    const weight = within(row(1)).getByLabelText("Vikt");
    weight.focus();
    fireEvent.change(weight, { target: { value: "3" } });
    expect(screen.getByText("1 kanin är inte klar")).toBeTruthy();
    expect(document.activeElement).toBe(weight);
  });

  it("shows Dragen tillbaka after a withdrawal and locks the confirmation while it runs", async () => {
    const a = actions();
    let release: (v: unknown) => void = () => {};
    a.withdrawReport.mockImplementation(
      () => new Promise((r) => (release = r)),
    );
    render(
      <ReportForm
        env="demo"
        view={view({ report: submittedReport() })}
        actions={a}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Dra tillbaka" }));
    expect(
      screen.getByText("Vill du bara rätta något? Använd Ändra i stället."),
    ).toBeTruthy();
    expect(
      screen
        .getByRole("button", { name: "Dra tillbaka rapporten" })
        .className.includes("confirmDanger"),
    ).toBe(true);
    fireEvent.click(
      screen.getByRole("button", { name: "Dra tillbaka rapporten" }),
    );
    expect(
      (
        screen.getByRole("button", {
          name: "Dra tillbaka rapporten",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    await act(async () => {
      release({
        ok: true,
        data: {
          draft: {
            data: { rabbits: {} },
            updated_at: "2026-12-31T10:00:03+00:00",
          },
        },
      });
    });
    expect(
      await screen.findAllByText(/Dragen tillbaka .* Inte inskickad/),
    ).not.toHaveLength(0);
  });

  it("promises no saved answers when a manager withdraws after the round has closed", async () => {
    const a = actions();
    a.withdrawReport.mockImplementation(() => ok({ draft: null }));
    const closed = view({ report: submittedReport(), access: "manager" });
    // the page was opened on the last day: `open` is from then
    closed.round = { ...closed.round, end_date: "2020-03-30", open: true };
    render(<ReportForm env="demo" view={closed} actions={a} />);
    fireEvent.click(screen.getByRole("button", { name: "Dra tillbaka" }));
    expect(screen.getByText(/^Rapporten dras tillbaka\./)).toBeTruthy();
    expect(screen.getByText(/svaren sparas inte\.$/)).toBeTruthy();
    expect(screen.queryByText(/Det du fyllt i/)).toBeNull();
    fireEvent.change(screen.getByLabelText("Varför dras rapporten tillbaka?"), {
      target: { value: "Fel besättning" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Dra tillbaka rapporten" }),
    );
    expect(
      await screen.findAllByText(/Dragen tillbaka .* Inte inskickad/),
    ).not.toHaveLength(0);
    expect(screen.queryByText(/Det du fyllt i/)).toBeNull();
  });

  // #304: the server cleared the text; this browser still holds a copy of it
  describe("redacted report discards local copy with old text", () => {
    const KEY = "arsrapport:demo:G9001:2026";
    const old = "2027-01-04T10:00:00.000000+00:00";
    const cleared = "2027-01-05T10:00:00.000000+00:00";
    const copyAt = (
      updated_at: string | null,
      revision: number | null,
      rensad?: string,
    ) => {
      const state = fromBody({ rabbits: {} } as never);
      const data = toDraft({
        ...state,
        message: "Vaktpost",
        reason: "Vaktpost",
      });
      window.localStorage.setItem(
        KEY,
        JSON.stringify({ data: { ...data, rensad }, updated_at, revision }),
      );
    };
    const drafted = (updated_at: string) => ({
      data: toDraft(fromBody({ rabbits: {} } as never)),
      updated_at,
      submission_key: null,
      own: true,
    });

    it.each([
      ["a draft without a report", old, null, null],
      ["a first save that never came through", null, null, null],
      ["a change of a report", old, 4, 5],
      ["a report without a draft", null, 4, 5],
      ["a copy without stamps", undefined, undefined, 5],
      // a report withdrawn after the closing leaves neither a report nor a draft, as before the first save
      ["a copy with the stamps of nothing saved", null, null, null, null],
    ])(
      "drops %s and never saves it again",
      async (_, at, rev, now, stamp: string | null = cleared) => {
        vi.useFakeTimers();
        const a = actions();
        copyAt(at as string | null, rev as number | null);
        const report =
          now === null ? null : { ...submittedReport(), revision: now };
        render(
          <ReportForm
            env="demo"
            view={view({
              report: report as never,
              draft: stamp ? drafted(stamp) : null,
              rensad: cleared,
            })}
            actions={a}
          />,
        );
        const change = screen.queryByRole("button", { name: "Fortsätt ändra" });
        if (change) fireEvent.click(change);
        expect(
          screen.queryByText("Osparade ändringar på den här enheten"),
        ).toBeNull();
        expect(screen.queryByDisplayValue("Vaktpost")).toBeNull();
        expect(window.localStorage.getItem(KEY)).toBeNull();
        choose(1, "Finns kvar");
        await act(async () => {
          await vi.advanceTimersByTimeAsync(2100);
        });
        expect(a.saveDraft).toHaveBeenCalledTimes(1);
        expect(JSON.stringify(a.saveDraft.mock.calls)).not.toContain(
          "Vaktpost",
        );
        const [saved] = a.saveDraft.mock.calls as unknown as [
          [string, number, { rensad?: string }],
        ];
        expect(saved[2].rensad).toBe(cleared); // the server takes only answers read after the clearing
      },
    );

    it("reads the report again when the answers here are from before the clearing", async () => {
      vi.useFakeTimers();
      const a = actions();
      const draft = drafted("2027-01-06T10:00:00.000000+00:00");
      a.saveDraft.mockImplementationOnce(() =>
        fail(409, { draft, revision: null, rensad: cleared }),
      );
      render(<ReportForm env="demo" view={view()} actions={a} />);
      choose(1, "Finns kvar");
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2100);
      });
      expect(refresh).toHaveBeenCalled();
    });

    it("sends an offered copy as from before a clearing that came while it was on offer", async () => {
      vi.useFakeTimers();
      const a = actions();
      copyAt(old, null);
      const { rerender } = render(
        <ReportForm env="demo" view={view()} actions={a} />,
      );
      // read again under the form, as after a saved litter
      rerender(
        <ReportForm env="demo" view={view({ rensad: cleared })} actions={a} />,
      );
      fireEvent.click(
        screen.getByRole("button", { name: "Använd den lokala kopian" }),
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2100);
      });
      expect(a.saveDraft).toHaveBeenCalledTimes(1);
      const [saved] = a.saveDraft.mock.calls as unknown as [
        [string, number, { rensad?: string }],
      ];
      expect(saved[2].rensad).toBeUndefined(); // so the server refuses it
    });

    it("shows the cleared answers when a report sent again after a timeout is withdrawn late", async () => {
      const a = actions();
      a.withdrawReport.mockImplementation(() =>
        ok({ draft: null, rensad: cleared }),
      );
      const report = {
        ...submittedReport(),
        submitted: { ...submittedReport()!.submitted, message: "Vaktpost" },
      };
      const { rerender } = render(
        <ReportForm
          env="demo"
          view={view({ report: report as never })}
          actions={a}
        />,
      );
      fireEvent.click(screen.getByRole("button", { name: "Ändra" }));
      expect(screen.getByDisplayValue("Vaktpost")).toBeTruthy();
      a.submitReport.mockImplementationOnce(() => fail(504, {}));
      fireEvent.change(within(row(1)).getByLabelText("Vikt"), {
        target: { value: "3,1" },
      });
      fireEvent.click(
        screen.getByRole("button", { name: "Skicka ändringarna" }),
      );
      fireEvent.click(
        await screen.findByRole("button", { name: "Försök igen" }),
      );
      await screen.findByText(/^Klart\./);
      rerender(
        <ReportForm
          env="demo"
          view={view({
            report: { ...submittedReport(), revision: 2 } as never,
            rensad: cleared,
          })}
          actions={a}
        />,
      );
      fireEvent.click(screen.getByRole("button", { name: "Dra tillbaka" }));
      fireEvent.click(
        screen.getByRole("button", { name: "Dra tillbaka rapporten" }),
      );
      await screen.findAllByText(/Dragen tillbaka .* Inte inskickad/);
      expect(screen.queryByDisplayValue("Vaktpost")).toBeNull();
    });

    it("keeps a copy from after a clearing this page has not read yet", () => {
      copyAt(null, 1, "2027-01-09T10:00:00.000000+00:00");
      render(
        <ReportForm
          env="demo"
          view={view({ rensad: cleared })}
          actions={actions()}
        />,
      );
      expect(window.localStorage.getItem(KEY)).toContain("Vaktpost");
    });

    it("still offers a copy edited after the clearing", () => {
      copyAt(null, 1, cleared);
      render(
        <ReportForm
          env="demo"
          view={view({
            draft: drafted("2027-01-06T10:00:00.000000+00:00"),
            rensad: cleared,
          })}
          actions={actions()}
        />,
      );
      expect(
        screen.getByRole("button", { name: "Använd den lokala kopian" }),
      ).toBeTruthy();
    });
  });

  // #304: the nightly job deleted the draft under a manager's open form
  it.each([
    ["", undefined],
    [" with the only mark of its clearing", "2027-03-29T10:00:00.000000+00:00"],
  ])(
    "offers the answers again when the draft they were saved in is gone%s",
    async (_, rensad) => {
      vi.useFakeTimers();
      const a = actions();
      a.saveDraft.mockImplementationOnce(() =>
        fail(409, { draft: null, revision: null, rensad: null }),
      );
      const at = "2027-03-30T10:00:00.000000+00:00";
      const data = toDraft(fromBody({ rabbits: {} } as never));
      const { rerender } = render(
        <ReportForm
          env="demo"
          view={view({
            draft: { data, updated_at: at, submission_key: null, own: true },
            rensad,
          })}
          actions={a}
        />,
      );
      choose(1, "Finns kvar");
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2100);
      });
      rerender(<ReportForm env="demo" view={view()} actions={a} />);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(100);
      });
      fireEvent.click(
        screen.getByRole("button", { name: "Använd den lokala kopian" }),
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2100);
      });
      expect(a.saveDraft).toHaveBeenCalledTimes(2);
      const [, , sent, updated] = a.saveDraft.mock.calls[1] as unknown as [
        string,
        number,
        { rabbits: Record<string, { val: string }> },
        string | null,
      ];
      expect(sent.rabbits[1].val).toBe("kvar");
      expect(updated).toBeNull();
    },
  );

  it("waits for the refreshed view after its own Skicka and Dra tillbaka, so neither sends a stale revision", async () => {
    const a = actions();
    a.withdrawReport.mockImplementation(() =>
      ok({
        draft: {
          data: { rabbits: {} },
          updated_at: "2027-01-03T14:00:00+00:00",
        },
      }),
    );
    const at = (revision: number) =>
      view({ report: { ...submittedReport(), revision } as never });
    const { rerender } = render(
      <ReportForm env="demo" view={at(0)} actions={a} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Ändra" }));
    fireEvent.change(within(row(1)).getByLabelText("Vikt"), {
      target: { value: "3,1" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Skicka ändringarna" }));
    await screen.findByText(/^Klart\./);
    const button = (name: string | RegExp) =>
      screen.getByRole("button", { name }) as HTMLButtonElement;
    // The receipt is up, but the view still holds revision 0, which the change replaced.
    expect(button("Dra tillbaka").disabled).toBe(true);
    expect(button("Ändra").disabled).toBe(true);
    rerender(<ReportForm env="demo" view={at(1)} actions={a} />);
    expect(button("Dra tillbaka").disabled).toBe(false);
    fireEvent.click(button("Dra tillbaka"));
    fireEvent.click(button("Dra tillbaka rapporten"));
    await waitFor(() => expect(a.withdrawReport).toHaveBeenCalledTimes(1));
    expect(a.withdrawReport.mock.calls[0][2]).toBe(1);
    // The form is back, but the view still holds the withdrawn report: Skicka waits for the one without it.
    expect(
      (
        (await screen.findByRole("button", {
          name: /^Skicka/,
        })) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    rerender(<ReportForm env="demo" view={view()} actions={a} />);
    expect(button(/^Skicka/).disabled).toBe(false);
  });

  it.each(["sent", "cancelled"])(
    "restores the litter and reloads the parents after a %s purchase",
    async (outcome) => {
      const mother = { id: 11, number: "G9001-2411", name: "Mor ett" };
      const newMother = {
        id: 13,
        number: "G9002-2413",
        name: "Mor två",
        vantande: true,
        fran: "G9002",
      };
      const father = { id: 12, number: "G9001-2412", name: "Far ett" };
      const getMothers = vi.fn(() => ok({ honor: [mother] }));
      const getFathers = vi.fn(() => ok({ hanar: [father] }));
      const api = {
        ...actions(),
        addLitter: vi.fn(() =>
          ok({ pending_id: 7, litters: [], vantande_kullar: [] }),
        ),
        changeLitter: vi.fn(),
        getFathers,
        getMothers,
        reportMissingParent: vi.fn(),
      };
      api.findPurchaseRabbit.mockReturnValue(
        ok({ ...newMother, herd: "G9002" }),
      );
      api.requestPurchase.mockImplementation(() => {
        getMothers.mockImplementation(() => ok({ honor: [mother, newMother] }));
        return ok({ id: 8, escalated: false });
      });
      render(<ReportForm env="demo" view={view()} actions={api} />);
      const click = (name: string) =>
        fireEvent.click(
          within(screen.getByRole("dialog")).getByRole("button", { name }),
        );
      fireEvent.click(screen.getByRole("button", { name: "Lägg till kull" }));
      for (const [label, parent] of [
        ["Mor", mother],
        ["Far", father],
      ] as const) {
        fireEvent.keyDown(screen.getByLabelText(label), { key: "ArrowDown" });
        fireEvent.click(
          await screen.findByRole("option", {
            name: `${parent.number} – ${parent.name}`,
          }),
        );
      }
      const fields = [
        ["Född", "2026-07-06"],
        ["Antal födda", "7"],
        ["Levande vid 6 veckor", "0"],
      ] as const;
      for (const [label, value] of fields)
        fireEvent.change(screen.getByLabelText(label), { target: { value } });
      click("Hittar du inte modern eller fadern?");
      click("Lägg till en kanin som saknas");
      if (outcome === "sent") {
        fireEvent.change(screen.getByLabelText("Kaninens nummer"), {
          target: { value: newMother.number },
        });
        click("Fortsätt");
        fireEvent.change(await screen.findByLabelText("Säljdatum"), {
          target: { value: "2026-06-01" },
        });
        click("Skicka begäran till G9002");
        await screen.findByText(/Begäran är skickad/);
        fireEvent.click(screen.getByText("Stäng", { selector: "button" }));
      } else click("Avbryt");
      await screen.findByDisplayValue("G9001-2411 – Mor ett");
      expect(screen.getByDisplayValue("G9001-2412 – Far ett")).toBeTruthy();
      for (const [label, value] of fields)
        expect(screen.getByLabelText(label)).toHaveProperty("value", value);
      expect(getMothers).toHaveBeenCalledTimes(2);
      expect(getFathers).toHaveBeenCalledTimes(2);
      if (outcome === "sent") {
        fireEvent.keyDown(screen.getByLabelText("Mor"), { key: "ArrowDown" });
        fireEvent.click(await screen.findByRole("option", { name: /Mor två/ }));
        click("Spara kullen");
        await screen.findByText(/Kullen är sparad och väntar/);
        click("Klart");
      } else click("Avbryt");
      fireEvent.click(screen.getByRole("button", { name: "Lägg till kull" }));
      for (const label of ["Mor", "Far", ...fields.map(([label]) => label)])
        expect(screen.getByLabelText(label)).toHaveProperty("value", "");
    },
  );

  it("offers Bekräfta antalet for a litter without its count born (#566)", () => {
    const lacking = {
      id: 7,
      litter_number: null,
      birth_date: "2026-05-10",
      mother: "G9001-1",
      mother_name: null,
      father: null,
      father_name: null,
      litter_size: null,
      litter_size6w: null,
      preliminary: false,
    };
    const withLitters: ReportActions = {
      ...actions(),
      addLitter: vi.fn() as never,
      getFathers: vi.fn(() => ok({ hanar: [] })) as never,
      getMothers: vi.fn(() => ok({ honor: [] })) as never,
      changeLitter: vi.fn() as never,
    };
    render(
      <ReportForm
        env="demo"
        view={view({ litters: [lacking] })}
        actions={withLitters}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Bekräfta antalet" }),
    ).toBeTruthy();
  });

  it("closes Bekräfta antalet without saving, on Avbryt and on Escape (#689)", async () => {
    const litter = {
      id: 7,
      litter_number: null,
      birth_date: "2026-05-10",
      mother: "G9001-1",
      mother_name: null,
      father: "G9001-3",
      father_name: null,
      litter_size: 5,
      litter_size6w: null,
      preliminary: false,
    };
    const withLitters: ReportActions = {
      ...actions(),
      addLitter: vi.fn() as never,
      getFathers: vi.fn(() => ok({ hanar: [] })) as never,
      getMothers: vi.fn(() => ok({ honor: [] })) as never,
      changeLitter: vi.fn() as never,
    };
    render(
      <ReportForm
        env="demo"
        view={view({ litters: [litter] })}
        actions={withLitters}
      />,
    );
    for (const close of [
      () => fireEvent.click(screen.getByRole("button", { name: "Avbryt" })),
      () => fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" }),
    ]) {
      fireEvent.click(screen.getByRole("button", { name: "Bekräfta antalet" }));
      close();
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    }
  });

  it("offers Bekräfta antalet for a litter without its six-week count (#828)", () => {
    const lacking = {
      id: 7,
      litter_number: null,
      birth_date: "2026-05-10",
      mother: "G9001-1",
      mother_name: null,
      father: "G9001-3",
      father_name: null,
      litter_size: 5,
      litter_size6w: null,
      preliminary: false,
    };
    const withLitters: ReportActions = {
      ...actions(),
      addLitter: vi.fn() as never,
      getFathers: vi.fn(() => ok({ hanar: [] })) as never,
      getMothers: vi.fn(() => ok({ honor: [] })) as never,
      changeLitter: vi.fn() as never,
    };
    render(
      <ReportForm
        env="demo"
        view={view({ litters: [lacking] })}
        actions={withLitters}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Bekräfta antalet" }));
    expect(
      within(screen.getByRole("dialog")).getByText(
        /Antalet vid 6 veckor saknas/,
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/Vi räknar just nu/)).toBeNull();
  });

  it("adds a litter from Kullar under Y and confirms a preliminary count", async () => {
    const preliminary = {
      id: 7,
      litter_number: null,
      birth_date: "2026-05-10",
      mother: "G9001-1",
      father: "G9001-3",
      litter_size: 5,
      litter_size6w: 5,
      preliminary: true,
    };
    const a = actions();
    const changed = { ...preliminary, litter_size6w: 4, preliminary: false };
    const changeLitter = vi.fn(() => ok({ id: 7, litters: [changed] }));
    const withLitters: ReportActions = {
      ...a,
      addLitter: vi.fn() as never,
      getFathers: vi.fn(() => ok({ hanar: [] })) as never,
      getMothers: vi.fn(() => ok({ honor: [] })) as never,
      changeLitter: changeLitter as never,
    };
    const shown = view({ litters: [preliminary] });
    render(<ReportForm env="demo" view={shown} actions={withLitters} />);
    expect(screen.getAllByText(/\(preliminärt\)/).length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Lägg till kull" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Bekräfta antalet" }));
    fireEvent.change(screen.getByLabelText("Levande vid 6 veckor"), {
      target: { value: "4" },
    });
    // the dialog's own button is the last one with the name
    const buttons = screen.getAllByRole("button", { name: "Bekräfta antalet" });
    fireEvent.click(buttons[buttons.length - 1]);
    await waitFor(() =>
      expect(changeLitter).toHaveBeenCalledWith(
        "G9001",
        2026,
        7,
        { litter_size6w: 4, only_if_missing: true },
        "demo",
        undefined,
      ),
    );
    await waitFor(() =>
      expect(screen.queryAllByText(/\(preliminärt\)/)).toHaveLength(0),
    );
    // the litter is written, the view is not: Back reads the page again
    cleanup();
    render(<ReportForm env="demo" view={shown} actions={withLitters} />);
    await act(async () => {}); // the reload asks for the page once the writes on their way have answered
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("lists litters as a table with a summary line", () => {
    const l = (id: number, n: number | null, size: number, pre: boolean) => ({
      id,
      litter_number: n,
      birth_date: "2026-05-10",
      mother: "G9001-1",
      mother_name: "Astrid",
      father: null,
      litter_size: size,
      litter_size6w: size - 1,
      preliminary: pre,
    });
    render(
      <ReportForm
        env="demo"
        view={view({ litters: [l(1, 12, 5, false), l(2, null, 3, true)] })}
        actions={actions()}
      />,
    );
    expect(
      screen.getByText(
        "2 kullar, 8 födda, 6 levande vid 6 veckor (preliminärt)",
      ),
    ).toBeTruthy();
    for (const h of [
      "Kull",
      "Född",
      "Mor",
      "Far",
      "Födda",
      "Levande vid 6 veckor",
    ])
      expect(screen.getByRole("columnheader", { name: h })).toBeTruthy();
    const rows = screen.getAllByRole("row");
    expect(rows).toHaveLength(3);
    expect(rows[1].textContent).toContain("12");
    // the mother by name too, as the paper form has her (Ida 2026-12-05)
    expect(rows[1].textContent).toContain("G9001-1Astrid");
    expect(rows[2].textContent).toContain("Får nummer när ett intyg skrivs");
    expect(rows[2].textContent).toContain("(preliminärt)");
    expect(rows[1].textContent).not.toContain("preliminärt");
  });

  // #858: a count nobody filled in is said to be missing, never added as 0.
  const counted = (
    id: number,
    born: number | null,
    alive: number | null,
    preliminary = false,
  ) => ({
    id,
    litter_number: id,
    birth_date: "2026-05-10",
    mother: "G9001-1",
    father: null,
    litter_size: born,
    litter_size6w: alive,
    preliminary,
  });
  it.each([
    [
      "one litter without a 6-week count",
      [counted(1, 6, null)],
      "1 kull, 6 födda. Antalet vid 6 veckor saknas för 1 kull.",
    ],
    [
      "litters with and without a 6-week count",
      [counted(1, 6, null), counted(2, 5, 4), counted(3, 4, null)],
      "3 kullar, 15 födda. 4 levande vid 6 veckor i 1 kull. Antalet vid 6 veckor saknas för 2 kullar.",
    ],
    [
      "a preliminary count beside a missing one",
      [counted(1, 6, null), counted(2, 5, 4, true), counted(3, 3, 3)],
      "3 kullar, 14 födda. 7 levande vid 6 veckor i 2 kullar (preliminärt). Antalet vid 6 veckor saknas för 1 kull.",
    ],
    [
      "a litter without a born count",
      [counted(1, null, 2), counted(2, 1, 1)],
      "2 kullar, 1 född i 1 kull. 3 levande vid 6 veckor. Antalet födda saknas för 1 kull.",
    ],
    [
      "a litter without either count",
      [counted(1, null, null)],
      "1 kull. Antalet födda saknas för 1 kull. Antalet vid 6 veckor saknas för 1 kull.",
    ],
    [
      "a count of 0",
      [counted(1, 6, 0)],
      "1 kull, 6 födda, 0 levande vid 6 veckor",
    ],
  ])("sums up %s", (_case, litters, summary) => {
    render(
      <ReportForm env="demo" view={view({ litters })} actions={actions()} />,
    );
    expect(screen.getByText(summary)).toBeTruthy();
  });

  it("offers no litter button without the litter actions", () => {
    render(<ReportForm env="demo" view={view()} actions={actions()} />);
    expect(screen.queryByRole("button", { name: "Lägg till kull" })).toBeNull();
  });
});

describe("Ej vägd without a reason (#654)", () => {
  it("drops the ask for a weight or reason once the herd ends", async () => {
    const a = actions();
    a.dryRun.mockImplementation(() =>
      ok({
        ok: false,
        refusals: [
          { individual_id: 1, code: "vikt_saknas", message: "x" },
          { individual_id: 2, code: "vikt_ogiltig", message: "x" },
        ],
        warnings: [],
      }),
    );
    render(<ReportForm env="demo" view={view()} actions={a} />);
    choose(1, "Finns kvar");
    fireEvent.click(within(row(1)).getByRole("button", { name: "Ej vägd" }));
    send();
    await within(row(1)).findByText("Välj varför kaninen inte är vägd.");
    fireEvent.click(screen.getByLabelText("Jag avslutar min besättning"));
    expect(screen.queryByText("Välj varför kaninen inte är vägd.")).toBeNull();
    expect(
      within(row(2)).getByText("Ange vikten i kilo, till exempel 2,8."),
    ).toBeTruthy();
  });

  it("asks for the reason at the row and in the box, and points at the reason, not the weight", async () => {
    const a = actions();
    a.dryRun.mockImplementation(() =>
      ok({
        ok: false,
        refusals: [{ individual_id: 1, code: "vikt_saknas", message: "x" }],
        warnings: [],
      }),
    );
    render(<ReportForm env="demo" view={view()} actions={a} />);
    choose(1, "Finns kvar");
    fireEvent.click(within(row(1)).getByRole("button", { name: "Ej vägd" }));
    send();
    const text = "Välj varför kaninen inte är vägd.";
    const box = (await screen.findByText("1 kanin är inte klar")).closest(
      "div",
    )!;
    expect(box.textContent).toContain(text);
    expect(within(row(1)).getByText(text)).toBeTruthy();
    expect(screen.queryByText(/behöver vikt eller Ej vägd/)).toBeNull();
    const group = within(row(1)).getByRole("group", {
      name: "Varför vägdes den inte?",
    });
    expect(
      document.getElementById(group.getAttribute("aria-describedby")!)
        ?.textContent,
    ).toBe(text);
    fireEvent.click(within(box).getByRole("link", { name: /G9001-1/ }));
    expect(document.activeElement?.textContent).toBe("Hann inte väga");

    // "Annat …" left empty is the same missing reason, at its text field
    fireEvent.click(within(row(1)).getByRole("button", { name: "Annat …" }));
    send();
    await within(row(1)).findByText(text);
    const field = within(row(1)).getByLabelText("Annat skäl");
    expect(field.getAttribute("aria-invalid")).toBe("true");
    fireEvent.click(
      within(screen.getByRole("alert")).getByRole("link", { name: /G9001-1/ }),
    );
    expect(document.activeElement).toBe(field);
  });
});

describe("a day the month lacks, and an answer the server cannot read", () => {
  const described = (el: HTMLElement) =>
    document.getElementById(el.getAttribute("aria-describedby") ?? "")
      ?.textContent;
  const dayOfDeath = (day: string) => {
    choose(2, "Död");
    fireEvent.change(within(row(2)).getByLabelText("År"), {
      target: { value: "2026" },
    });
    fireEvent.change(within(row(2)).getByLabelText("Månad (frivillig)"), {
      target: { value: "2" },
    });
    const field = within(row(2)).getByLabelText("Dag (frivillig)");
    fireEvent.change(field, { target: { value: day } });
    return field;
  };

  it("says so at the day, and Skicka names the rabbit in the box without sending the day", async () => {
    const a = actions();
    render(<ReportForm env="demo" view={view()} actions={a} />);
    const day = dayOfDeath("30");
    expect(day.getAttribute("aria-invalid")).toBe("true");
    expect(described(day)).toBe("Skriv en dag från 1 till 28.");
    send();
    const box = (await screen.findByText("1 kanin är inte klar")).closest(
      "div",
    )!;
    expect(within(box).getByRole("link", { name: /G9001-2/ })).toBeTruthy();
    expect(box.textContent).toContain("Skriv en dag från 1 till 28.");
    expect(
      (a.dryRun.mock.calls[0][2] as Submission).rabbits["2"],
    ).toBeUndefined(); // the server never sees 30 February
    expect(a.submitReport).not.toHaveBeenCalled();
    // said once in the row: the row's error, which the day field now points at (Opus on #472)
    expect(
      within(row(2)).getAllByText("Skriv en dag från 1 till 28."),
    ).toHaveLength(1);
    expect(described(day)).toBe("Skriv en dag från 1 till 28.");
  });

  it("takes the day once the month has it", () => {
    render(<ReportForm env="demo" view={view()} actions={actions()} />);
    const day = dayOfDeath("28");
    expect(day.getAttribute("aria-invalid")).toBe("false");
    expect(within(row(2)).queryByText(/Skriv en dag/)).toBeNull();
  });

  it.each([400, 422])(
    "includes the half answer with the HTTP %i row error",
    async (status) => {
      const a = actions();
      const message = "Ange vikten i kilo, till exempel 2,8.";
      a.dryRun.mockImplementationOnce(() =>
        fail(
          status,
          status === 400
            ? { individual_id: 1, field: "vikt" }
            : { refusals: [{ individual_id: 1, code: "fel", message }] },
          message,
        ),
      );
      render(<ReportForm env="demo" view={view()} actions={a} />);
      choose(1, "Finns kvar");
      fireEvent.change(within(row(1)).getByLabelText("Vikt"), {
        target: { value: "2800" },
      });
      choose(2, "Död");
      send();
      const box = await screen.findByRole("alert");
      expect(
        within(box).getByRole("link", { name: /G9001-1/ }).parentElement
          ?.textContent,
      ).toContain(message);
      expect(
        within(box).getByRole("link", { name: /G9001-2/ }).parentElement
          ?.textContent,
      ).toContain("Välj år.");
      expect(a.submitReport).not.toHaveBeenCalled();
    },
  );

  it("keeps a refused weight through a failed retry until validation succeeds", async () => {
    const a = actions();
    const message = "Ange vikten i kilo, till exempel 2,8.";
    a.dryRun
      .mockImplementationOnce(() =>
        fail(400, { field: "vikt", individual_id: 2 }, message),
      )
      .mockImplementationOnce(() => fail(502, {}, "Bad Gateway"));
    render(<ReportForm env="demo" view={view()} actions={a} />);
    fillAll();
    send();
    await within(row(2)).findByText(message);
    send();
    await screen.findByText(/felkod 502/);
    expect(within(row(2)).getByText(message)).toBeTruthy();
    expect(within(row(2)).queryByText("✓ Klar")).toBeNull();
    expect(screen.getByText("1 av 2 klara")).toBeTruthy();
    expect(a.submitReport).not.toHaveBeenCalled();
    a.submitReport.mockImplementationOnce(() => fail(504));
    send();
    await screen.findByRole("button", { name: "Försök igen" });
    expect(within(row(2)).getByText("✓ Klar")).toBeTruthy();
    expect(screen.getByText("2 av 2 klara")).toBeTruthy();
  });

  it("clears only missing choices made optional by ending the herd", async () => {
    const a = actions();
    a.dryRun.mockImplementationOnce(() =>
      ok({
        ok: false,
        refusals: [
          { individual_id: 1, code: "inte_klar", message: "" },
          { individual_id: 3, code: "vikt_ogiltig", message: "" },
        ],
        warnings: [],
      }),
    );
    render(
      <ReportForm
        env="demo"
        view={view({ rabbits: [rabbit(1), rabbit(2), rabbit(3)] })}
        actions={a}
      />,
    );
    choose(2, "Död");
    choose(3, "Finns kvar");
    fireEvent.change(within(row(3)).getByLabelText("Vikt"), {
      target: { value: "abc" },
    });
    send();
    await screen.findByText("3 kaniner är inte klara");
    fireEvent.click(screen.getByLabelText("Jag avslutar min besättning"));
    expect(screen.getByText("1 av 3 klara")).toBeTruthy();
    expect(within(row(1)).getByText("✓ Klar")).toBeTruthy();
    expect(within(row(2)).getByText("Välj år.")).toBeTruthy();
    expect(within(row(3)).queryByText("✓ Klar")).toBeNull();
    expect(screen.getByText("2 kaniner är inte klara")).toBeTruthy();
  });

  it("never shows a refused row as Klar, and counts it as not klar (#481)", async () => {
    const a = actions();
    a.dryRun.mockImplementation(() =>
      fail(
        400,
        { field: "vikt", individual_id: 2 },
        "Ange vikten i kilo, till exempel 2,8.",
      ),
    );
    render(<ReportForm env="demo" view={view()} actions={a} />);
    fillAll();
    expect(within(row(2)).getByText("✓ Klar")).toBeTruthy();
    send();
    await screen.findByText("1 kanin är inte klar");
    expect(within(row(2)).queryByText("✓ Klar")).toBeNull();
    expect(screen.getByText("1 av 2 klara")).toBeTruthy();
    fireEvent.change(within(row(2)).getByLabelText("Vikt"), {
      target: { value: "2,9" },
    });
    expect(within(row(2)).getByText("✓ Klar")).toBeTruthy();
    expect(screen.getByText("2 av 2 klara")).toBeTruthy();
  });

  it("shows a 400 about one rabbit at its row, until its own field changes", async () => {
    const a = actions();
    a.dryRun.mockImplementation(() =>
      fail(
        400,
        { field: "vikt", individual_id: 2 },
        "Ange vikten i kilo, till exempel 2,8.",
      ),
    );
    render(<ReportForm env="demo" view={view()} actions={a} />);
    fillAll();
    send();
    const box = (await screen.findByText("1 kanin är inte klar")).closest(
      "div",
    )!;
    expect(within(box).getByRole("link", { name: /G9001-2/ })).toBeTruthy();
    expect(
      within(row(2)).getByText("Ange vikten i kilo, till exempel 2,8."),
    ).toBeTruthy();
    // the hull is not what the server could not read (Codex on #472)
    fireEvent.change(within(row(2)).getByLabelText(/^Hull/), {
      target: { value: "high" },
    });
    expect(screen.getByText("1 kanin är inte klar")).toBeTruthy();
    fireEvent.change(within(row(2)).getByLabelText("Vikt"), {
      target: { value: "2,9" },
    });
    expect(screen.queryByText("1 kanin är inte klar")).toBeNull();
  });

  it("stops Skicka at the day also when the herd ends, where the server takes a row without an answer", async () => {
    const a = actions();
    render(<ReportForm env="demo" view={view()} actions={a} />);
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Jag avslutar min besättning" }),
    );
    const day = dayOfDeath("30");
    send();
    const box = (await screen.findByText("1 kanin är inte klar")).closest(
      "div",
    )!;
    expect(box.textContent).toContain("Skriv en dag från 1 till 28.");
    expect(a.submitReport).not.toHaveBeenCalled();
    fireEvent.change(day, { target: { value: "28" } });
    send();
    await waitFor(() => expect(a.dryRun).toHaveBeenCalledTimes(2));
    const body = a.dryRun.mock.calls[1][2] as Submission;
    expect(body.rabbits["2"]).toMatchObject({
      val: "dod",
      dod: { ar: 2026, manad: 2, dag: 28 },
    });
  });

  it("stops Skicka at a death without its year when the herd ends (#167: a Död it chose needs its year)", async () => {
    const a = actions();
    render(<ReportForm env="demo" view={view()} actions={a} />);
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Jag avslutar min besättning" }),
    );
    choose(2, "Död");
    send();
    const box = (await screen.findByText("1 kanin är inte klar")).closest(
      "div",
    )!;
    expect(box.textContent).toContain("Välj år.");
    expect(a.submitReport).not.toHaveBeenCalled();
  });

  it("says every rabbit that is not klar in one box, as the counter counts them (#536)", async () => {
    const a = actions();
    a.dryRun.mockImplementation(() =>
      ok({
        ok: false,
        refusals: [1, 2].map((id) => ({
          individual_id: id,
          code: "inte_klar",
          message: "Välj Finns kvar, Död eller Såld.",
        })),
        warnings: [],
      }),
    );
    render(<ReportForm env="demo" view={view()} actions={a} />);
    choose(2, "Död");
    send();
    const box = (await screen.findByText("2 kaniner är inte klara")).closest(
      "div",
    )!;
    expect(box.textContent).toContain("Välj år."); // the half answer's own text, not the server's
    expect(box.textContent?.split("Välj Finns kvar").length).toBe(2); // the unanswered rabbit, once
    expect(
      (a.dryRun.mock.calls[0][2] as Submission).rabbits["2"],
    ).toBeUndefined();
    expect(a.submitReport).not.toHaveBeenCalled();
  });

  it("keeps a note's 400 when Slaktad changes, and lets go when the note does", async () => {
    const a = actions();
    a.dryRun.mockImplementation(() =>
      fail(
        400,
        { field: "anteckning", individual_id: 2 },
        "Skriv inga kontaktuppgifter i anteckningen.",
      ),
    );
    render(<ReportForm env="demo" view={view()} actions={a} />);
    dayOfDeath("28");
    send();
    await screen.findByText("1 kanin är inte klar");
    fireEvent.click(
      within(
        within(row(2)).getByRole("group", { name: "Slaktad" }),
      ).getByLabelText("Ja"),
    );
    expect(screen.getByText("1 kanin är inte klar")).toBeTruthy();
    fireEvent.change(within(row(2)).getByLabelText("Anteckning"), {
      target: { value: "Gammal" },
    });
    expect(screen.queryByText("1 kanin är inte klar")).toBeNull();
  });

  it("sends a report past a moved rabbit's half answer: the move counts it, and its row may not show", async () => {
    const a = actions();
    const { rerender } = render(
      <ReportForm env="demo" view={view()} actions={a} />,
    );
    choose(2, "Död");
    const moved = view({
      rabbits: [
        rabbit(1),
        rabbit(2, {
          state: "via_flytt",
          later: { kind: "TRANSFER", date: "2027-01-05" },
        }),
      ],
    });
    rerender(<ReportForm env="demo" view={moved} actions={a} />);
    send();
    await waitFor(() => expect(a.dryRun).toHaveBeenCalled());
    expect(
      (a.dryRun.mock.calls[0][2] as Submission).rabbits["2"],
    ).toBeUndefined();
  });

  it("never drops a moved rabbit's answer for an unreadable weight (#562)", async () => {
    const a = actions();
    const { rerender } = render(
      <ReportForm env="demo" view={view()} actions={a} />,
    );
    fillAll();
    fireEvent.change(within(row(2)).getByLabelText("Vikt"), {
      target: { value: "ca 3" },
    });
    const moved = view({
      rabbits: [
        rabbit(1),
        rabbit(2, {
          state: "via_flytt",
          later: { kind: "TRANSFER", date: "2027-01-05" },
        }),
      ],
    });
    rerender(<ReportForm env="demo" view={moved} actions={a} />);
    send();
    await waitFor(() => expect(a.dryRun).toHaveBeenCalled());
    await waitFor(() => expect(row(2).textContent).toContain("Ange vikten"));
    expect(a.submitReport).not.toHaveBeenCalled();
  });

  it("never drops a moved rabbit's sent answer for a death without its year (#562)", async () => {
    const a = actions();
    const report = {
      ...submittedReport(),
      submitted: {
        rabbits: {
          "1": { val: "kvar", vikt: 2.8 },
          "2": { val: "kvar", vikt: 2.8 },
        },
      } as never,
    };
    const rabbits = [
      rabbit(1),
      rabbit(2, {
        state: "via_flytt",
        later: { kind: "TRANSFER", date: "2027-01-05" },
      }),
    ];
    render(
      <ReportForm env="demo" view={view({ report, rabbits })} actions={a} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Ändra" }));
    choose(2, "Död");
    fireEvent.click(screen.getByRole("button", { name: "Skicka ändringarna" }));
    await waitFor(() => expect(row(2).textContent).toContain("Välj år."));
    expect(a.submitReport).not.toHaveBeenCalled();
  });

  it("says what the disease boxes take, as the paper form does", () => {
    render(<ReportForm env="demo" view={view()} actions={actions()} />);
    fireEvent.click(screen.getByLabelText("Ja, fyll i"));
    const hint =
      "Antal: hur många kaniner som fick sjukdomen. Ålder: hur gamla de var, till exempel 8 veckor eller 2 år.";
    expect(described(screen.getByLabelText("Myxomatos, antal kaniner"))).toBe(
      hint,
    );
    expect(described(screen.getByLabelText("Myxomatos, ålder"))).toBe(hint);
  });
});

describe("Få hjälp (#473)", () => {
  const helpActions = () => {
    const a = actions();
    return Object.assign(a, { askForHelp: vi.fn(() => ok({ id: 41 })) });
  };
  const openHelp = () => {
    fireEvent.click(screen.getByRole("button", { name: "Få hjälp" }));
    return screen.getByRole("dialog", { name: "Få hjälp" });
  };

  it("sends the member's question from the link page and shows the case number", async () => {
    const a = helpActions();
    render(<ReportForm link env="prod" view={view()} actions={a} />);
    const dialog = openHelp();
    expect(dialog.textContent).toContain(
      "Har du en fråga om din rapport eller dina kaniner? Skriv den här. Genbanksansvarig läser den och svarar dig via mejl.",
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Skicka" }));
    expect(within(dialog).getByRole("alert").textContent).toBe(
      "Skriv din fråga.",
    );
    expect(a.askForHelp).not.toHaveBeenCalled();
    fireEvent.change(within(dialog).getByLabelText("Din fråga"), {
      target: { value: "  Hur räknar jag ungarna?  " },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Skicka" }));
    expect((await within(dialog).findByRole("status")).textContent).toBe(
      "Tack! Vi har fått din fråga (ärende 41). Genbanksansvarig svarar dig via mejl.",
    );
    expect(a.askForHelp).toHaveBeenCalledWith(
      "G9001",
      2026,
      { text: "Hur räknar jag ungarna?" },
      "prod",
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Stäng" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Få hjälp" })).toBeNull(),
    );
  });

  it("locks the question while it is sent", async () => {
    const a = helpActions();
    let answer!: (r: { ok: true; data: { id: number } }) => void;
    a.askForHelp.mockImplementationOnce(
      () => new Promise((resolve) => (answer = resolve)),
    );
    render(<ReportForm link env="prod" view={view()} actions={a} />);
    const dialog = openHelp();
    const field = within(dialog).getByLabelText(
      "Din fråga",
    ) as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: "Fråga" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Skicka" }));
    await waitFor(() => expect(field.readOnly).toBe(true));
    await act(async () => answer({ ok: true, data: { id: 7 } }));
    expect(within(dialog).getByRole("status").textContent).toContain(
      "(ärende 7)",
    );
  });

  it("is on the logged-in page too, but not for the genebank's editors nor without the action", () => {
    render(<ReportForm env="demo" view={view()} actions={helpActions()} />);
    expect(screen.getByRole("button", { name: "Få hjälp" })).toBeTruthy();
    cleanup();
    render(
      <ReportForm
        env="demo"
        view={view({ access: "manager" })}
        actions={helpActions()}
      />,
    );
    expect(screen.queryByRole("button", { name: "Få hjälp" })).toBeNull();
    cleanup();
    render(<ReportForm env="demo" view={view()} actions={actions()} />);
    expect(screen.queryByRole("button", { name: "Få hjälp" })).toBeNull();
  });

  it("shows the server's words, and its own fallback by page when there are none", async () => {
    const a = helpActions();
    const cap =
      "Du har redan skickat fem frågor för den här rapporten. Svara på kvittot om du vill lägga till något.";
    a.askForHelp
      .mockImplementationOnce(() => fail(409, {}, cap))
      .mockImplementationOnce(() => fail(502, {}, "HTTP 502 Bad Gateway"));
    render(<ReportForm link env="prod" view={view()} actions={a} />);
    const dialog = openHelp();
    fireEvent.change(within(dialog).getByLabelText("Din fråga"), {
      target: { value: "Fråga" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Skicka" }));
    expect((await within(dialog).findByRole("alert")).textContent).toBe(cap);
    fireEvent.click(within(dialog).getByRole("button", { name: "Skicka" }));
    await within(dialog).findByText(/felkod 502/);
    expect(within(dialog).getByRole("alert").textContent).toBe(
      "Frågan kunde inte skickas på grund av ett fel hos oss. Det du skrev finns kvar. Försök igen om en stund, eller svara på mejlet med länken (felkod 502).",
    );
    expect(
      (within(dialog).getByLabelText("Din fråga") as HTMLTextAreaElement).value,
    ).toBe("Fråga");
    cleanup();
    a.askForHelp.mockImplementationOnce(() => fail(500, {}, ""));
    render(<ReportForm env="demo" view={view()} actions={a} />);
    const logged = openHelp();
    fireEvent.change(within(logged).getByLabelText("Din fråga"), {
      target: { value: "Fråga" },
    });
    fireEvent.click(within(logged).getByRole("button", { name: "Skicka" }));
    await within(logged).findByText(/felkod 500/);
    expect(within(logged).getByRole("alert").textContent).toBe(
      "Frågan kunde inte skickas på grund av ett fel hos oss. Det du skrev finns kvar. Försök igen om en stund, eller rapportera felet via Tyck till (felkod 500).",
    );
  });

  it("points the link page's errors to Få hjälp, and the logged-in page's to Tyck till", async () => {
    const a = helpActions();
    a.dryRun.mockImplementation(() => fail(502, {}, "Bad Gateway"));
    render(<ReportForm link env="prod" view={view()} actions={a} />);
    fillAll();
    send();
    const error = await screen.findByText(/felkod 502/);
    expect(error.textContent).toBe(
      "Rapporten kunde inte skickas på grund av ett fel hos oss. Det du skrev finns kvar. Försök igen om en stund, eller fråga genbanksansvarig via Få hjälp (felkod 502).",
    );
    fireEvent.click(within(error).getByRole("button", { name: "Få hjälp" }));
    expect(screen.getByRole("dialog", { name: "Få hjälp" })).toBeTruthy();
    cleanup();
    render(<ReportForm env="demo" view={view()} actions={a} />);
    fillAll();
    send();
    expect((await screen.findByText(/felkod 502/)).textContent).toContain(
      "eller rapportera felet via Tyck till (felkod 502).",
    );
  });
});
