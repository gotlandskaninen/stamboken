import React from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  screen,
  within,
  waitFor,
} from "@testing-library/react";
import { renderWithPickers as render } from "../withPickers";
import {
  ReportForm,
  forgetTabWrites,
} from "@/app/(app)/stamboken/(dashboard)/arsrapport/ReportForm";
import {
  emptyState,
  toDraft,
  type PendingLitter,
} from "@/app/(app)/stamboken/(dashboard)/arsrapport/lib";
import { rabbit, submittedReport, view, waiting } from "./fixtures";
import { uploadPhoto } from "@/app/(app)/stamboken/(dashboard)/arsrapport/rabbitActions";
import "@/i18n";

// The tab is in the testmiljö: demo takes an explicit sb_mode cookie (#320).
beforeEach(() => {
  document.cookie = "sb_mode=demo; path=/";
});

vi.mock(
  "@/app/(app)/stamboken/(dashboard)/arsrapport/rabbitActions",
  async (original) => ({
    ...(await original<object>()),
    uploadPhoto: vi.fn(),
  }),
);
vi.mock("@/app/(app)/stamboken/(dashboard)/inskick/ny/prepare", () => ({
  prepare: async (file: File) => file,
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/redux/api/apiSlice", () => ({
  useFetchIndividualsQuery: () => ({ isFetching: false }),
}));
afterEach(() => {
  cleanup();
  forgetTabWrites();
  localStorage.clear();
  vi.useRealTimers();
});
const badge = "Väntar på köpet";
const mother = { id: 21, number: "G9002-2411", name: "Kanel" };
const father = { id: 34, number: "G9002-2421", name: "Peppar" };
const states = ["vantar", "klar", "inaktuell"] as const;
const rows: PendingLitter[] = states.map((state, index) => ({
  id: index + 1,
  mother,
  father,
  state,
  birth_date: ["2026-05-14", "2026-02-01", "2026-06-05"][index],
  litter_size: 4,
  litter_size6w: index === 1 ? 2 : null,
}));
const ok = <T,>(data: T) => Promise.resolve({ ok: true as const, data });
const actions = {
  saveDraft: vi.fn(),
  dryRun: vi.fn(),
  submitReport: vi.fn(),
  withdrawReport: vi.fn(),
  reportPurchase: vi.fn(),
  sendPurchasePhotos: vi.fn(),
  findPurchaseRabbit: vi.fn(),
  searchPurchaseRabbits: vi.fn(),
  requestPurchase: vi.fn(),
  getGenebankHerds: vi.fn(),
  getMothers: () =>
    ok({ honor: [{ ...mother, vantande: true, fran: "G9002" }] }),
  getFathers: () => ok({ hanar: [father] }),
  addLitter: () =>
    ok({ pending_id: 1, litters: [], vantande_kullar: rows.slice(0, 1) }),
  changeLitter: vi.fn(),
  deletePendingLitter: vi.fn(() => ok({ vantande_kullar: rows.slice(0, 2) })),
  dryRunCompletion: vi.fn(),
  submitCompletion: vi.fn(),
};

it("shows the seller and explains the pending mother's litter before and after saving", async () => {
  render(<ReportForm env="demo" view={view()} actions={actions} />);
  fireEvent.click(screen.getByRole("button", { name: "Lägg till kull" }));
  fireEvent.focus(screen.getByRole("combobox", { name: "Mor" }));
  const option = await screen.findByRole("option", { name: /Kanel/ });
  expect(within(option).getByText(badge)).toBeTruthy();
  expect(within(option).getByText(/· G9002/)).toBeTruthy();
  fireEvent.click(option);
  expect(
    screen.getByText(
      "Modern står inte i din besättning än. Vi sparar kullen i listan. När köpet är registrerat klickar du på Slutför kullen.",
    ),
  ).toBeTruthy();
  fireEvent.keyDown(screen.getByRole("combobox", { name: "Far" }), {
    key: "ArrowDown",
  });
  fireEvent.click(
    await screen.findByRole("option", { name: "G9002-2421 – Peppar" }),
  );
  fireEvent.change(screen.getByLabelText("Född"), {
    target: { value: "2026-05-14" },
  });
  fireEvent.change(screen.getByLabelText("Antal födda"), {
    target: { value: "4" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Spara kullen" }));
  expect(
    (await within(screen.getByRole("dialog")).findByRole("status")).textContent,
  ).toMatch(/väntar/);
  fireEvent.click(screen.getByRole("button", { name: "Klart" }));
  expect(screen.getByRole("row", { name: /Väntar på köpet/ })).toBeTruthy();
});

it.each([true, false])(
  "shows the three states and removes the inactive litter (link %s)",
  async (link) => {
    render(
      <ReportForm
        env="demo"
        link={link || undefined}
        view={view({ vantande_kullar: rows })}
        actions={actions}
      />,
    );
    const table = within(screen.getByRole("table"));
    const waiting = within(table.getByRole("row", { name: /Väntar på köpet/ }));
    expect(
      waiting.getAllByRole("cell").map((cell) => cell.textContent?.trim()),
    ).toEqual([
      "Kull: Väntar på köpetDu kan slutföra kullen när Kanel står i din besättning.",
      "Född: 14 maj 2026",
      "Mor: G9002-2411Kanel",
      "Far: G9002-2421Peppar",
      "Födda: 4",
      "Levande vid 6 veckor: 4 (preliminärt) Ta bort",
    ]);
    // a waiting litter typed wrong is removed and added again
    expect(
      waiting.getByRole("button", { name: "Ta bort kullen född 14 maj 2026" }),
    ).toBeTruthy();
    const ready = within(table.getByRole("row", { name: /Kan slutföras/ }));
    expect(ready.getByText("Nu finns Kanel i din besättning.")).toBeTruthy();
    expect(
      ready.getByRole("cell", { name: /Levande vid 6 veckor/ }).textContent,
    ).toContain("6 veckor: 2");
    const obsolete = "Ta bort kullen eller skriv till genbanksansvarig.";
    const inactive = within(
      table.getByRole("row", { name: /Köpet är inte registrerat/ }),
    );
    expect(inactive.getByText(obsolete)).toBeTruthy();
    const remove = inactive.getByRole("button", {
      name: "Ta bort kullen född 5 juni 2026",
    });
    actions.deletePendingLitter.mockClear();
    fireEvent.click(remove);
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Avbryt",
      }),
    );
    expect(actions.deletePendingLitter).not.toHaveBeenCalled();
    fireEvent.click(remove);
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Ta bort",
      }),
    );
    await waitFor(() => expect(screen.queryByText(obsolete)).toBeNull());
    expect(actions.deletePendingLitter).toHaveBeenCalledWith(
      "G9001",
      2026,
      3,
      "demo",
    );
    expect(screen.queryByText(obsolete)).toBeNull();
  },
);

it("keeps the row and shows the deletion error below the table", async () => {
  const deletePendingLitter = vi.fn(async () => ({
    ok: false as const,
    problem: { status: 409, title: "Konflikt", detail: "Kullen har ändrats." },
  }));
  render(
    <ReportForm
      env="demo"
      view={view({ vantande_kullar: [rows[2]] })}
      actions={{ ...actions, deletePendingLitter }}
    />,
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Ta bort kullen född 5 juni 2026" }),
  );
  fireEvent.click(
    within(screen.getByRole("dialog")).getByRole("button", { name: "Ta bort" }),
  );
  const error = await screen.findByText(
    /Kullen har ändrats/,
    {},
    { timeout: 5000 },
  );
  // The error can show before the dialog is gone, and an open dialog hides the table from getByRole (#611).
  expect((await screen.findByRole("table")).nextElementSibling).toBe(
    error.closest('[role="alert"]'),
  );
  expect(
    screen.getByRole("row", { name: /Köpet är inte registrerat/ }),
  ).toBeTruthy();
});

it("sorts registered and pending litters together and counts only registered kits", () => {
  const registered = {
    id: 1,
    birth_date: "2026-03-20",
    litter_number: 1,
    mother: null,
    father: null,
    litter_size: 5,
    litter_size6w: 3,
    preliminary: false,
  };
  render(
    <ReportForm
      env="demo"
      view={view({ litters: [registered], vantande_kullar: rows })}
      actions={actions}
    />,
  );
  const litters = within(screen.getByRole("table"))
    .getAllByRole("row")
    .slice(1);
  expect(
    litters.map((row) => within(row).getAllByRole("cell")[1].textContent),
  ).toEqual([
    "Född: 1 februari 2026",
    "Född: 20 mars 2026",
    "Född: 14 maj 2026",
    "Född: 5 juni 2026",
  ]);
  expect(
    screen.getByText(
      "1 kull, 5 födda, 3 levande vid 6 veckor. 1 kull väntar på köpet. 1 kull kan slutföras. 1 kull saknar ett registrerat köp.",
    ),
  ).toBeTruthy();
});

it("shows the table and support rule when only a pending litter exists", () => {
  render(
    <ReportForm
      env="demo"
      view={view({ vantande_kullar: [rows[0]] })}
      actions={actions}
    />,
  );
  expect(
    screen.getByText("Ingen kull är registrerad än. 1 kull väntar på köpet."),
  ).toBeTruthy();
  expect(
    screen.getByText(
      /Minst en kull krävs för stödet. En kull räknas för stödet först när den är registrerad./,
    ),
  ).toBeTruthy();
  expect(screen.getByRole("row", { name: /Väntar på köpet/ })).toBeTruthy();
});

it("shows the section on the herd's form and hides it on paper and in completion", () => {
  const ordinary = view({ vantande_kullar: rows });
  const form = render(
    <ReportForm env="demo" view={ordinary} actions={actions} />,
  );
  expect(screen.getByRole("row", { name: /Väntar på köpet/ })).toBeTruthy();
  expect(
    screen.getByRole("button", { name: "Slutför kullen född 1 februari 2026" }),
  ).toBeTruthy();
  form.unmount();
  const paper = render(
    <ReportForm
      env="demo"
      view={{
        ...ordinary,
        access: "helper",
        source: "paper",
        item: {
          id: 5,
          received_at: "2027-01-03T10:00:00Z",
          state: "tagen",
          account_end: "12",
        },
      }}
      actions={actions}
      paper={{
        documentIds: [8],
        intygPending: false,
        archive: vi.fn(),
        leave: vi.fn(),
      }}
      post={5}
    />,
  );
  expect(
    screen.getByRole("heading", { name: "Kullar under 2026" }),
  ).toBeTruthy();
  expect(
    screen.queryByRole("row", { name: /Väntar på köpet|Kan slutföras/ }),
  ).toBeNull();
  expect(
    screen.queryByRole("button", {
      name: "Slutför kullen född 1 februari 2026",
    }),
  ).toBeNull();
  paper.unmount();
  render(
    <ReportForm
      env="demo"
      view={{
        ...ordinary,
        report: {
          ...submittedReport(),
          can_complete_missing: true,
          not_stated: [2],
        },
      }}
      actions={actions}
    />,
  );
  expect(
    screen.queryByRole("row", { name: /Väntar på köpet|Kan slutföras/ }),
  ).toBeNull();
  expect(
    screen.queryByRole("button", {
      name: "Slutför kullen född 1 februari 2026",
    }),
  ).toBeNull();
});

it("finishes the ready litter with its saved parents, date and edited counts", async () => {
  const ready = { ...rows[1], litter_size6w: 0 };
  const addLitter = vi.fn(() =>
    ok({ id: 8, litters: [], vantande_kullar: [] }),
  );
  render(
    <ReportForm
      env="demo"
      view={view({ vantande_kullar: [ready] })}
      actions={{ ...actions, addLitter }}
    />,
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Slutför kullen född 1 februari 2026" }),
  );
  expect(screen.getByDisplayValue(/Kanel/)).toBeTruthy();
  expect(screen.getByDisplayValue(/Peppar/)).toBeTruthy();
  expect(screen.getByDisplayValue(ready.birth_date)).toBeTruthy();
  expect(screen.getByDisplayValue("4")).toBe(
    screen.getByLabelText("Antal födda"),
  );
  expect(screen.getByDisplayValue("0")).toBe(
    screen.getByLabelText("Levande vid 6 veckor"),
  );
  fireEvent.change(screen.getByLabelText("Levande vid 6 veckor"), {
    target: { value: "3" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Spara kullen" }));
  await within(screen.getByRole("dialog")).findByText(
    /Kullen är registrerad i Stamboken/,
  );
  expect(addLitter).toHaveBeenCalledWith(
    "G9001",
    2026,
    {
      pending_id: ready.id,
      mother_id: mother.id,
      father_id: father.id,
      birth_date: ready.birth_date,
      litter_size: 4,
      litter_size6w: 3,
    },
    "demo",
    undefined,
  );
  fireEvent.click(screen.getByRole("button", { name: "Klart" }));
  expect(
    screen.queryByRole("row", { name: /Väntar på köpet|Kan slutföras/ }),
  ).toBeNull();
});

it("drops a vanished waiting answer from the next autosave and submission", async () => {
  vi.useFakeTimers();
  const api = {
    ...actions,
    saveDraft: vi.fn().mockResolvedValue({
      ok: true,
      data: { updated_at: "2027-01-03T13:32:00Z" },
    }),
    dryRun: vi.fn().mockResolvedValue({
      ok: true,
      data: { ok: true, warnings: [], refusals: [] },
    }),
    submitReport: vi.fn().mockResolvedValue({
      ok: true,
      data: {
        id: 7,
        source: "login",
        created_at: "2027-01-03T13:32:00Z",
        summary: { kvar: 0, doda: 0, salda: 0, ej_angivna: 0 },
        matrikel: [],
        warnings: [],
      },
    }),
  };
  const original = view({ rabbits: [], vantande: [waiting] });
  const form = render(<ReportForm env="demo" view={original} actions={api} />);
  fireEvent.click(screen.getByRole("radio", { name: "Finns kvar" }));
  fireEvent.change(screen.getByLabelText("Vikt"), { target: { value: "2,8" } });
  await act(() => vi.advanceTimersByTimeAsync(2100));
  expect(
    api.saveDraft.mock.calls[0][2].vantande[waiting.individual_id].val,
  ).toBe("kvar");
  form.rerender(
    <ReportForm
      env="demo"
      view={{ ...original, vantande: [] }}
      actions={api}
    />,
  );
  expect(
    screen.queryByRole("heading", { name: "Väntande kaniner" }),
  ).toBeNull();
  fireEvent.change(screen.getByLabelText(/Meddelande till genbanksansvarig/), {
    target: { value: "Köpet återtaget." },
  });
  await act(() => vi.advanceTimersByTimeAsync(2100));
  const draft = api.saveDraft.mock.calls[1][2];
  for (const copy of [draft, draft.form]) {
    expect(copy.vantande ?? {}).toEqual({});
    expect(copy.rabbits).toEqual({});
  }
  await act(async () =>
    fireEvent.click(
      screen.getByRole("button", { name: "Skicka årsrapporten" }),
    ),
  );
  const submission = api.submitReport.mock.calls[0][2];
  expect(submission.vantande ?? {}).toEqual({});
  expect(submission.rabbits).toEqual({});
});

it("sends a kit certificate under its litter with the member's answer", async () => {
  const submitted = { number: "G9001-2611", answer: "sald" as const };
  const sendKit = vi.fn(() =>
    ok({ id: 8, vantande_kullar: [{ ...rows[0], ungar: [submitted] }] }),
  );
  vi.mocked(uploadPhoto).mockResolvedValue({
    ok: true,
    data: { item_id: 17, document_id: 23 },
  });
  URL.createObjectURL = vi.fn(() => "blob:kit");
  URL.revokeObjectURL = vi.fn();
  render(
    <ReportForm
      env="demo"
      view={view({ vantande_kullar: [rows[0]] })}
      actions={{ ...actions, sendKit }}
    />,
  );
  fireEvent.click(
    screen.getByRole("button", { name: /^Lämna en unges intyg, kullen född/ }),
  );
  const dialog = within(
    screen.getByRole("dialog", { name: "Lämna en unges intyg" }),
  );
  const number = dialog.getByLabelText("Ungens nummer") as HTMLInputElement;
  expect(number.value).toBe("G9001-");
  fireEvent.change(number, { target: { value: submitted.number } });
  expect(
    dialog.getByRole("group", { name: "Den 31 december 2026" }),
  ).toBeTruthy();
  fireEvent.click(dialog.getByRole("radio", { name: "Finns kvar" }));
  fireEvent.change(dialog.getByLabelText(/Vikt/), { target: { value: "2,8" } });
  expect(dialog.queryByLabelText(/Köparens besättning/)).toBeNull();
  expect(dialog.queryByLabelText("Såld den (frivilligt)")).toBeNull();
  fireEvent.click(dialog.getByRole("radio", { name: "Såld" }));
  fireEvent.change(dialog.getByLabelText("Såld den (frivilligt)"), {
    target: { value: "2026-10-12" },
  });
  fireEvent.change(dialog.getByLabelText(/Köparens besättning/), {
    target: { value: "G9002" },
  });
  expect(dialog.queryByLabelText(/Vikt/)).toBeNull(); // only a kept kit's weight is asked for
  const send = dialog.getByRole("button", {
    name: "Skicka intyget",
  }) as HTMLButtonElement;
  expect(send.disabled).toBe(true);
  fireEvent.change(dialog.getByLabelText(/Välj foto Foto av intyget/), {
    target: { files: [new File(["kit"], "intyg.jpg", { type: "image/jpeg" })] },
  });
  await dialog.findByText("Fotot är uppladdat.");
  expect(uploadPhoto).toHaveBeenCalledWith(
    "G9001",
    2026,
    expect.any(FormData),
    "demo",
    "inskick",
  );
  fireEvent.click(send);
  await screen.findByText("G9001-2611 · intyg inskickat · såld");
  expect(sendKit).toHaveBeenCalledWith(
    "G9001",
    2026,
    1,
    {
      ...submitted,
      document_id: 23,
      weight: null,
      buyer_herd: "G9002",
      sold_on: "2026-10-12",
    },
    "demo",
  );
});

it("takes a kit weight written with kg (#562)", async () => {
  const submitted = { number: "G9001-2611", answer: "kvar" as const };
  const sendKit = vi.fn(() =>
    ok({ id: 8, vantande_kullar: [{ ...rows[0], ungar: [submitted] }] }),
  );
  vi.mocked(uploadPhoto).mockResolvedValue({
    ok: true,
    data: { item_id: 17, document_id: 23 },
  });
  URL.createObjectURL = vi.fn(() => "blob:kit");
  URL.revokeObjectURL = vi.fn();
  render(
    <ReportForm
      env="demo"
      view={view({ vantande_kullar: [rows[0]] })}
      actions={{ ...actions, sendKit }}
    />,
  );
  fireEvent.click(
    screen.getByRole("button", { name: /^Lämna en unges intyg, kullen född/ }),
  );
  const dialog = within(
    screen.getByRole("dialog", { name: "Lämna en unges intyg" }),
  );
  const number = dialog.getByLabelText("Ungens nummer") as HTMLInputElement;
  expect(number.value).toBe("G9001-");
  fireEvent.change(number, { target: { value: submitted.number } });
  expect(
    dialog.getByRole("group", { name: "Den 31 december 2026" }),
  ).toBeTruthy();
  fireEvent.click(dialog.getByRole("radio", { name: "Finns kvar" }));
  fireEvent.change(dialog.getByLabelText(/Vikt/), {
    target: { value: "2,8 kg" },
  });
  fireEvent.change(dialog.getByLabelText(/Välj foto Foto av intyget/), {
    target: { files: [new File(["kit"], "intyg.jpg", { type: "image/jpeg" })] },
  });
  await dialog.findByText("Fotot är uppladdat.");
  fireEvent.click(dialog.getByRole("button", { name: "Skicka intyget" }));
  await waitFor(() => expect(sendKit).toHaveBeenCalled());
  expect(sendKit.mock.calls[0]).toContainEqual(
    expect.objectContaining({ weight: "2.8" }),
  );
});

it("prefills a registered kit even when the draft has answers for other waiting rabbits", () => {
  render(
    <ReportForm
      env="demo"
      actions={actions}
      view={view({
        rabbits: [rabbit(4, { svar: { val: "kvar", vikt: 2.8 } })],
        draft: {
          data: { ...toDraft(emptyState()), vantande: { 3: { val: "kvar" } } },
          own: true,
          updated_at: "2027-01-03T13:32:00Z",
          submission_key: null,
        },
      })}
    />,
  );
  expect(
    (screen.getByRole("radio", { name: "Finns kvar" }) as HTMLInputElement)
      .checked,
  ).toBe(true);
  expect((screen.getByLabelText("Vikt") as HTMLInputElement).value).toBe("2,8");
});

// #756: the kit's certificate written off, with what the litter already says filled in
it.each([
  ["none", {}, false],
  ["part", { Färg: "Blå" }, true],
  [
    "all",
    { Färg: "Blå", Ögonfärg: "Brun", Klofärg: "Mörk", "Färg på buken": "Vit" },
    true,
  ],
])(
  "sends a kit certificate with its transcription: %s",
  async (_, typed, any) => {
    const sendKit = vi.fn(() => ok({ id: 8, vantande_kullar: [] }));
    vi.mocked(uploadPhoto).mockResolvedValue({
      ok: true,
      data: { item_id: 17, document_id: 23 },
    });
    URL.createObjectURL = vi.fn(() => "blob:kit");
    URL.revokeObjectURL = vi.fn();
    render(
      <ReportForm
        env="demo"
        view={view({ vantande_kullar: [rows[0]] })}
        actions={{ ...actions, sendKit }}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: /^Lämna en unges intyg, kullen född/,
      }),
    );
    const dialog = within(
      screen.getByRole("dialog", { name: "Lämna en unges intyg" }),
    );
    fireEvent.change(dialog.getByLabelText("Ungens nummer"), {
      target: { value: "G9001-2611" },
    });
    fireEvent.click(dialog.getByRole("radio", { name: "Finns kvar" }));
    expect(
      dialog.queryByRole("button", { name: "Skriv av intyget" }),
    ).toBeNull();
    fireEvent.change(dialog.getByLabelText(/Välj foto Foto av intyget/), {
      target: {
        files: [new File(["kit"], "intyg.jpg", { type: "image/jpeg" })],
      },
    });
    await dialog.findByText("Fotot är uppladdat.");
    const leaving = () =>
      !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
    expect(leaving()).toBe(true); // an unsent photo
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    fireEvent.click(await dialog.findByRole("button", { name: "Fortsätt" }));
    fireEvent.click(dialog.getByRole("button", { name: "Skriv av intyget" }));
    expect(dialog.getAllByDisplayValue("G9001-2611")).toHaveLength(2);
    expect(dialog.getByDisplayValue("2026-05-14")).toBeTruthy();
    expect(dialog.getByDisplayValue("4")).toBeTruthy();
    // #786: the parents are the member's to copy off the paper, never filled in
    for (const who of ["far", "mor"])
      expect(
        document.querySelector<HTMLInputElement>(`[name="${who}-genbanksnr"]`)!
          .value,
      ).toBe("");
    expect(dialog.queryByDisplayValue(father.number)).toBeNull();
    for (const [label, value] of Object.entries(typed))
      fireEvent.change(dialog.getByLabelText(label), { target: { value } });
    fireEvent.click(dialog.getByRole("button", { name: "Skicka intyget" }));
    await waitFor(() => expect(sendKit).toHaveBeenCalled());
    await waitFor(() => expect(leaving()).toBe(false)); // sent: nothing to lose
    const body = (sendKit.mock.calls[0] as unknown[])[3] as {
      transcription?: Record<string, unknown>;
    };
    if (!any) return expect(body.transcription).toBeUndefined();
    expect(body.transcription).toMatchObject({
      genbanksnr: "G9001-2611",
      fodelsedatum: "2026-05-14",
      fodda_i_kullen: "4",
      farg: "Blå",
    });
    expect(body.transcription).not.toHaveProperty("far");
    expect(body.transcription).not.toHaveProperty("mor");
  },
);
