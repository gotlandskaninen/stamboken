import React from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";

// #647: Skicka and the autosave carry the report revision the answers were edited from. A page that reads the view
// again under open answers never lends them another user's revision, and the member's own steps give no conflict.
const refresh = vi.fn();
vi.mock("@/redux/api/apiSlice", () => ({
  useFetchIndividualsQuery: () => ({ isFetching: false }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock(
  "@/app/(app)/stamboken/(dashboard)/arsrapport/AddRabbit",
  async (original) => ({
    ...(await original<object>()),
    AddRabbitDialog: ({
      onClose,
    }: {
      onClose: (registered: unknown[]) => void;
    }) => (
      <button
        type="button"
        onClick={() =>
          onClose([[{ id: 3, number: "G9001-3", listed: true }, null]])
        }
      >
        Registrerad
      </button>
    ),
  }),
);

import {
  ReportForm,
  type ReportActions,
  forgetTabWrites,
} from "@/app/(app)/stamboken/(dashboard)/arsrapport/ReportForm";
import type {
  BodyEntry,
  DraftData,
  PendingLitter,
  RabbitView,
  ReportView,
  Submission,
} from "@/app/(app)/stamboken/(dashboard)/arsrapport/lib";
import { rabbit, submittedReport, view, waiting } from "./fixtures";
import "@/i18n";

beforeEach(() => {
  document.cookie = "sb_mode=demo; path=/";
  forgetTabWrites();
  window.scrollTo = vi.fn();
  window.localStorage.clear();
  refresh.mockReset();
  vi.useFakeTimers({ shouldAdvanceTime: true });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const ok = <T,>(data: T) => Promise.resolve({ ok: true as const, data });
const conflict = (extensions: Record<string, unknown> = {}) =>
  Promise.resolve({
    ok: false as const,
    problem: {
      status: 409,
      title: "t",
      detail: "Rapporten har ändrats.",
      extensions,
    },
  });
const kvar = (vikt: number): BodyEntry => ({ val: "kvar", vikt });
const litter: PendingLitter = {
  id: 1,
  mother: { id: 21, number: "G9002-2411", name: "Kanel" },
  father: { id: 34, number: "G9002-2421", name: "Peppar" },
  state: "inaktuell",
  birth_date: "2026-05-14",
  litter_size: 4,
  litter_size6w: null,
};

// The server's rules for the revision and the draft's version, as submit(), withdraw() and save_draft() in
// app/utils/arsrapport.py. Only a submission, a completion and Dra tillbaka move the revision.
function server(
  revision: number | null,
  sent: Record<string, BodyEntry> = {},
  notStated: number[] = [],
) {
  const s = {
    revision,
    last: revision ?? 0,
    sent,
    notStated,
    draft: null as { data: DraftData; updated_at: string } | null,
    rabbits: [rabbit(1), rabbit(2)] as RabbitView[],
    over: {} as Partial<ReportView>,
    saves: 0,
  };
  const submitted = (rabbits: Record<string, BodyEntry>) => {
    s.last += 1;
    s.revision = s.last;
    s.sent = rabbits;
    s.draft = null;
  };
  const read = (): ReportView =>
    view({
      rabbits: s.rabbits,
      report:
        s.revision === null
          ? null
          : {
              ...submittedReport(),
              revision: s.revision,
              not_stated: s.notStated,
              can_complete_missing: s.notStated.length > 0,
              submitted: { rabbits: s.sent } as never,
            },
      draft: s.draft && { ...s.draft, submission_key: null, own: true },
      ...s.over,
    });
  const receipt = () =>
    ok({
      submission_id: 1,
      report_id: 1,
      created_at: "2027-01-03T13:32:00+00:00",
      source: "login",
      summary: { kvar: 2, doda: 0, salda: 0, ej_angivna: 0 },
      matrikel: [],
      warnings: [],
    });
  const a = {
    saveDraft: vi.fn(
      (
        _h: string,
        _y: number,
        data: DraftData,
        updatedAt: string | null,
        _k: string,
        rev: number | null,
      ) => {
        const first =
          s.draft === null && updatedAt === null && rev === s.revision;
        if (!first && (!s.draft || s.draft.updated_at !== updatedAt))
          return conflict({ draft: s.draft });
        s.saves += 1;
        s.draft = {
          data,
          updated_at: `2027-01-03T10:00:${String(s.saves).padStart(2, "0")}+00:00`,
        };
        return ok({ updated_at: s.draft.updated_at, submission_key: null });
      },
    ),
    dryRun: vi.fn(() => ok({ ok: true, refusals: [], warnings: [] })),
    dryRunCompletion: vi.fn(() => ok({ ok: true, refusals: [], warnings: [] })),
    submitReport: vi.fn((_h: string, _y: number, body: Submission) => {
      if (body.revision !== s.revision) return conflict();
      submitted(body.rabbits);
      return receipt();
    }),
    submitCompletion: vi.fn(
      (
        _h: string,
        _y: number,
        body: { revision: number; rabbits: Record<string, BodyEntry> },
      ) => {
        if (body.revision !== s.revision) return conflict();
        s.notStated = s.notStated.filter((id) => !body.rabbits[id]);
        submitted({ ...s.sent, ...body.rabbits });
        return receipt();
      },
    ),
    withdrawReport: vi.fn((_h: string, _y: number, rev: number) => {
      if (rev !== s.revision) return conflict();
      s.revision = null;
      s.draft = {
        data: { rabbits: s.sent } as never,
        updated_at: "2027-01-03T11:00:00+00:00",
      };
      return ok(read());
    }),
    sellNow: vi.fn((_h: string, _y: number, id: number) => {
      s.rabbits = s.rabbits.filter((r) => r.id !== id);
      return ok({ operation_id: "op" });
    }),
    undoSale: vi.fn(() => {
      s.rabbits = s.rabbits.map((r) => (r.id === 2 ? rabbit(2) : r));
      return ok(null);
    }),
    addLitter: vi.fn(),
    changeLitter: vi.fn(),
    getFathers: vi.fn(),
    getMothers: vi.fn(),
    deletePendingLitter: vi.fn(() => {
      s.over = {};
      return ok({ vantande_kullar: [] });
    }),
    searchPurchaseRabbits: vi.fn(() => ok({ items: [] })),
    findPurchaseRabbit: vi.fn(() =>
      Promise.resolve({
        ok: false,
        problem: { status: 422, extensions: { code: "inte_i_stamboken" } },
      }),
    ),
    getGenebankHerds: vi.fn(() =>
      Promise.resolve({
        success: true,
        herds: [{ herd: "G9002", herd_name: null, is_active: true }],
      }),
    ),
  };
  const form = () => (
    <ReportForm
      env="demo"
      view={read()}
      actions={a as unknown as ReportActions}
    />
  );
  return {
    s,
    a,
    // B's Skicka on another device: the revision moves on and the herd's draft goes
    another: (rabbits: Record<string, BodyEntry>) => submitted(rabbits),
    open: () => {
      const { rerender } = render(form());
      // the new view comes from the server, after what the page had under way
      refresh.mockImplementation(
        () => void setTimeout(() => rerender(form()), 50),
      );
    },
  };
}

const row = (n: number) =>
  document.getElementById(`rabbit-${n}`) as HTMLElement;
const weigh = (n: number, vikt: string) => {
  const choice = within(row(n)).getByLabelText(
    "Finns kvar",
  ) as HTMLInputElement;
  if (!choice.checked) fireEvent.click(choice);
  fireEvent.change(within(row(n)).getByLabelText("Vikt"), {
    target: { value: vikt },
  });
};
const press = async (name: string | RegExp) => {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });
  await act(() => vi.advanceTimersByTimeAsync(200)); // the new view, in a render of its own
};
const skicka = () => press(/^Skicka (årsrapporten|ändringarna)$/);
const autosaved = () => act(() => vi.advanceTimersByTimeAsync(2100));
const NOTE = /Rapporten har ändrats på en annan enhet/;

// The member's own steps that read the view again under open answers.
const sell = async () => {
  fireEvent.click(within(row(2)).getByLabelText("Såld"));
  fireEvent.keyDown(screen.getByLabelText("Köparens besättning"), {
    key: "ArrowDown",
  });
  fireEvent.click(await screen.findByRole("option", { name: "G9002" }));
  fireEvent.change(screen.getByLabelText("Månad"), { target: { value: "6" } });
  fireEvent.click(screen.getByLabelText(/^Jag har tagit del av/));
  await press("Spara försäljningen");
};
const undo = async () => {
  await press("Ångra");
  await press("Ångra försäljning");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
};
const removeLitter = async () => {
  await press(/^Ta bort kullen född/);
  await press("Ta bort");
};
const addRabbit = async (s: ReturnType<typeof server>["s"]) => {
  await press("Lägg till en kanin som saknas");
  fireEvent.change(screen.getByLabelText("Kaninens nummer"), {
    target: { value: "G9001-3" },
  });
  await press("Fortsätt");
  s.rabbits = [...s.rabbits, rabbit(3)];
  await press("Registrerad");
};
const soldLater = rabbit(2, {
  state: "via_flytt",
  later: { kind: "TRANSFER", date: "2027-01-05" },
  undo: 56,
  undo_to: "G9002",
});
type Step = [
  string,
  number | null,
  (s: ReturnType<typeof server>["s"]) => Promise<void>,
  Partial<ReturnType<typeof server>["s"]>,
];
const steps: Step[] = [
  ["a sale registered at once", null, sell, {}], // only before the first Skicka
  ["Ångra", null, undo, { rabbits: [rabbit(1), soldLater] }],
  ["Ångra", 1, undo, { rabbits: [rabbit(1), soldLater] }],
  ["a litter", null, removeLitter, { over: { vantande_kullar: [litter] } }],
  ["a litter", 1, removeLitter, { over: { vantande_kullar: [litter] } }],
  ["a new rabbit", null, addRabbit, {}],
  ["a new rabbit", 1, addRabbit, {}],
];

it.each(steps)(
  "tells the member that another user sent the report, after %s on revision %s (#647)",
  async (_, revision, step, over) => {
    const { s, a, another, open } = server(revision, { "1": kvar(2.8) });
    Object.assign(s, over);
    open();
    if (revision !== null) await press("Ändra");
    weigh(1, "3,1");
    another({ "1": kvar(4.1) });
    await step(s); // reads the view again, now with the other user's revision
    await skicka();
    expect(a.submitReport).toHaveBeenCalledTimes(1);
    expect(a.submitReport.mock.calls[0][2].revision).toBe(revision);
    expect(s.sent).toEqual({ "1": kvar(4.1) }); // not written over
    expect(screen.getByText(NOTE)).toBeTruthy();
    expect(
      screen.getByText(
        "Det du ändrade här är inte skickat. Klicka Ändra och fyll i det igen.",
      ),
    ).toBeTruthy();
    // and not stuck: the change goes on top of the other user's report
    await press("Ändra");
    expect(within(row(1)).getByLabelText("Vikt")).toHaveProperty(
      "value",
      "4,1",
    );
    weigh(1, "3,1");
    await skicka();
    expect(s.sent["1"]).toMatchObject({ val: "kvar", vikt: 3.1 });
    expect(screen.queryByText(NOTE)).toBeNull();
  },
);

it.each(steps)(
  "sends the member's own answers after %s on revision %s, with no false conflict (#647)",
  async (_, revision, step, over) => {
    const { s, a, open } = server(revision, { "1": kvar(2.8) });
    Object.assign(s, over);
    open();
    if (revision !== null) await press("Ändra");
    weigh(1, "3,1");
    await autosaved();
    await step(s);
    weigh(1, "3,2");
    await autosaved();
    await skicka();
    expect(a.submitReport).toHaveBeenCalledTimes(1);
    expect(s.sent["1"]).toMatchObject({ val: "kvar", vikt: 3.2 });
    expect(screen.queryByText(NOTE)).toBeNull();
  },
);

it("saves no draft over another user's report (#647)", async () => {
  const { s, a, another, open } = server(1, { "1": kvar(2.8) });
  s.over = { vantande_kullar: [litter] };
  open();
  await press("Ändra");
  another({ "1": kvar(4.1) });
  await removeLitter();
  weigh(1, "3,1");
  await autosaved();
  expect(a.saveDraft.mock.calls[0][5]).toBe(1);
  expect(s.draft).toBeNull();
  expect(screen.getByText(NOTE)).toBeTruthy();
});

it("goes on from the member's own Skicka, change and Dra tillbaka (#647)", async () => {
  const { s, a, open } = server(null);
  open();
  weigh(1, "3,1");
  await skicka();
  for (const vikt of ["3,2", "3,3"]) {
    await press("Ändra");
    weigh(1, vikt);
    await autosaved();
    await skicka();
  }
  await press("Dra tillbaka");
  await press("Dra tillbaka rapporten");
  weigh(1, "3,4");
  await autosaved();
  await skicka();
  await press("Ändra");
  weigh(1, "3,5");
  await skicka();
  expect(a.submitReport.mock.calls.map((c) => c[2].revision)).toEqual([
    null,
    1,
    2,
    null,
    4,
  ]);
  expect(s.sent["1"]).toMatchObject({ vikt: 3.5 });
  expect(screen.queryByText(NOTE)).toBeNull();
});

it("goes on from the member's own answer for a rabbit the paper left out (#647)", async () => {
  const { s, open } = server(
    1,
    { "1": kvar(2.8), "2": { val: "ej_angiven" } },
    [2],
  );
  open();
  weigh(2, "2,9");
  await press("Skicka svar");
  expect(s.revision).toBe(2);
  await press("Visa hela rapporten");
  await press("Ändra");
  weigh(1, "3,1");
  await skicka();
  expect(s.sent).toMatchObject({ "1": { vikt: 3.1 }, "2": { vikt: 2.9 } });
  expect(screen.queryByText(NOTE)).toBeNull();
});

// Skicka meets a registered purchase (vantande_andrade): the answers are kept, and the view is read again under them.
const registered = () =>
  Promise.resolve({
    ok: false,
    problem: {
      status: 400,
      title: "t",
      detail: "x",
      extensions: { code: "vantande_andrade" },
    },
  }) as never;

it("tells the member of another user's report when a registered purchase reads the view again (#647)", async () => {
  const { s, a, another, open } = server(null);
  s.over = { vantande: [waiting] };
  open();
  weigh(1, "3,1");
  another({ "1": kvar(4.1) });
  s.over = {};
  s.rabbits = [...s.rabbits, rabbit(3)];
  a.submitReport.mockImplementationOnce(registered);
  await skicka();
  await autosaved();
  expect(s.sent).toEqual({ "1": kvar(4.1) });
  expect(screen.getByText(NOTE)).toBeTruthy();
});

it("saves no kept answers over another user's draft after a registered purchase (#647)", async () => {
  const { s, a, open } = server(null);
  s.over = { vantande: [waiting] };
  open();
  weigh(1, "3,1");
  await autosaved();
  const other = { ...s.draft!, updated_at: "2027-01-03T10:30:00+00:00" };
  s.draft = other;
  s.over = {};
  s.rabbits = [...s.rabbits, rabbit(3)];
  a.submitReport.mockImplementationOnce(registered);
  await skicka();
  await autosaved();
  expect(s.draft).toBe(other);
  expect(screen.getByText(NOTE)).toBeTruthy();
});
