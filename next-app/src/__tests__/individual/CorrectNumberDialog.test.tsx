import React from "react";
import { describe, it, expect, afterEach, beforeAll, vi } from "vitest";
import {
  act,
  render,
  screen,
  cleanup,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import { ThemeProvider, createTheme } from "@mui/material/styles";
import type { Individual } from "@/redux/api/apiSlice";
import type {
  CorrectionAnswer,
  CorrectionPlace,
  CorrectionPlan,
} from "@/app/(app)/stamboken/(dashboard)/individ/[number]/correction-types";

const { correct, explain, litterNumber, user } = vi.hoisted(() => ({
  correct: vi.fn(),
  explain: vi.fn(),
  litterNumber: { get: vi.fn(), change: vi.fn() },
  user: { value: {} as Record<string, unknown> },
}));
vi.mock("@/app/(app)/stamboken/(dashboard)/individ/[number]/actions", () => ({
  updateIndividual: vi.fn(),
  getGenebankHerds: vi.fn(() => new Promise(() => {})),
  voidHerdTracking: vi.fn(),
  correctHerdTracking: vi.fn(),
  undoHerdTrackingOperation: vi.fn(),
  correctIndividualNumber: correct,
}));
vi.mock(
  "@/app/(app)/stamboken/(dashboard)/individ/[number]/audit-types",
  () => ({}),
);
vi.mock("@/app/(app)/stamboken/(dashboard)/min-besattning/actions", () => ({
  getColors: vi.fn().mockResolvedValue({}),
  getCorrectionLitters: vi.fn().mockResolvedValue([]),
  suggestIndividualNumber: vi
    .fn()
    .mockResolvedValue({ success: true, data: {} }),
  getRenumberExplanation: explain,
  askRegistrationHelp: vi.fn(),
  getLitterNumber: litterNumber.get,
  changeLitterNumber: litterNumber.change,
}));
vi.mock("@/components/audit/AuditTimeline", () => ({ default: () => null }));
// the parent pickers search the server (RTK Query): a plain field that names the rabbit by its number
vi.mock("@/components/herd/IndividualAutocomplete", () => ({
  IndividualAutocomplete: ({
    label,
    value,
    onChange,
  }: {
    label: string;
    value: string | null;
    onChange: (v: { number: string } | null) => void;
  }) => (
    <input
      aria-label={label}
      value={value ?? ""}
      onChange={(e) =>
        onChange(e.target.value ? { number: e.target.value } : null)
      }
    />
  ),
}));
vi.mock("@/components/individual/PedigreeSection", () => ({
  PedigreeSection: () => null,
}));
vi.mock("@/components/individual/HealthSection", () => ({
  HealthSection: () => null,
  latest: () => undefined,
}));
vi.mock("@/components/individual/HerdHistorySection", () => ({
  HEADING_ID: "herd-history-heading",
  HerdHistorySection: () => null,
}));
vi.mock("@/components/individual/NotesSection", () => ({
  NotesSection: () => null,
}));
vi.mock("@/components/tyck-till/TyckTillDialog.client", () => ({
  TyckTillLink: () => null,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(""),
}));
vi.mock("@/lib/mode-context", () => ({ useMode: () => "prod" }));
vi.mock("@/lib/user-context", () => ({ useUser: () => user.value }));
vi.mock("@/components/SnackbarProvider", () => ({
  useSnackbar: () => ({ showSnackbar: vi.fn() }),
}));
vi.mock("@/components/individual/photo-actions", () => ({
  listPhotos: vi.fn(async () => ({
    ok: true,
    data: { individual_id: 1, photos: [], may_edit: false, max: 8 },
  })),
}));
vi.mock("@/contexts/NotificationContext", () => ({
  useNotifications: () => ({ addNotification: vi.fn() }),
}));

import { IndividualDetail } from "@/app/(app)/stamboken/(dashboard)/individ/[number]/individual-detail";

beforeAll(async () => {
  await import("@/i18n");
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const individual = {
  id: 1,
  number: "G1-2511",
  name: "Vide",
  herd: "G1",
  genebank_id: 1,
  alive: true,
} as Individual;

const MENU = "Rätta nummer, kull eller föräldrar";
const openMenu = () => {
  render(
    <ThemeProvider theme={createTheme()}>
      <IndividualDetail individual={individual} history={null} />
    </ThemeProvider>,
  );
  // a single choice stands on the page itself, and a viewer with none has no menu either
  const more = screen.queryByRole("button", { name: "Mer" });
  if (more) fireEvent.click(more);
};

const litter = {
  id: 5,
  herd: "G1",
  litter_number: 1,
  birth_date: "2025-02-20",
  year: 2025,
  mother: { id: 7, number: "G1-1911", name: null },
  father: { id: 8, number: "G2-1711", name: null },
};
const places: CorrectionPlace[] = [
  { position: 1, number: "G1-2511", kind: "own", choosable: false },
  {
    position: 2,
    number: "G1-2512",
    kind: "sibling",
    choosable: true,
    sibling: { id: 2, number: "G1-2512", name: "Fibbla" },
  },
  { position: 3, number: "G1-2513", kind: "free", choosable: true },
];
const answer: CorrectionAnswer = {
  kind: "place",
  rabbit: { id: 1, number: "G1-2511", name: "Vide" },
  litter,
  places,
  suggested: null,
};
// The server's shape, taken from a real preview answer: the plan's place is the whole place
const plan = (over: Partial<CorrectionPlan> = {}): CorrectionPlan => ({
  rabbit: { id: 1, number: "G1-2511", name: "Vide", new_number: "G1-2512" },
  sibling: { id: 2, number: "G1-2512", name: "Fibbla", new_number: "G1-2511" },
  place: places[1],
  parents: [null, null],
  rows: [],
  todo: ["Pappersintyg för Vide: stryk det som är fel."],
  needs_reason: true,
  expected: "abc",
  ...over,
});
const ok = (data: CorrectionAnswer) => ({ success: true, data });
const problem = (title: string, extra = {}) => ({
  success: false,
  problem: { status: 409, title, detail: `detail ${title}`, ...extra },
});

const openDialog = async () => {
  fireEvent.click(await screen.findByRole("button", { name: MENU }));
  await screen.findByText("Vad är fel?");
};
const toTiles = async () => {
  await openDialog();
  fireEvent.click(await screen.findByText("Fel plats i kullen"));
  fireEvent.click(await screen.findByRole("radio", { name: /byt med Fibbla/ }));
};

describe("Rätta nummer, kull eller föräldrar", () => {
  it("is offered to a manager of the rabbit's genebank and to an admin only", () => {
    for (const [u, shown] of [
      [{ is_manager: [1] }, true],
      [{ is_manager: [2] }, false],
      [{ is_admin: true }, true],
      [{ is_owner: ["G1"] }, false],
    ] as const) {
      user.value = u;
      correct.mockResolvedValue(ok(answer));
      openMenu();
      expect(!!screen.queryByRole("button", { name: MENU })).toBe(shown);
      cleanup();
    }
  });

  it("says so and lets go when a call never reaches the server (#689)", async () => {
    user.value = { is_admin: true };
    correct
      .mockResolvedValueOnce(ok(answer))
      .mockRejectedValueOnce(new Error("offline"));
    openMenu();
    await toTiles();
    const next = screen.getByRole("button", { name: "Fortsätt" });
    fireEvent.click(next);
    expect(await screen.findByText(/nå servern/)).toBeTruthy();
    expect(next).toHaveProperty("disabled", false);
  });

  it("offers Numret följer inte kullen instead when the number is off the litter", async () => {
    user.value = { is_admin: true };
    correct
      .mockResolvedValueOnce(problem("number_off_litter"))
      .mockResolvedValueOnce(ok({ ...answer, kind: "follow", suggested: 3 }));
    openMenu();
    await openDialog();
    expect(await screen.findByText("Numret följer inte kullen")).toBeTruthy();
    expect(screen.queryByText("Fel plats i kullen")).toBeNull();
    expect(correct.mock.calls[1][1]).toMatchObject({ kind: "follow" });
  });

  it("names a former place's holder the reader may not see as en annan kanin", async () => {
    user.value = { is_admin: true };
    const hidden: CorrectionPlace = {
      position: 3,
      number: "G1-2513",
      kind: "former",
      choosable: true,
      former: { own: false, number: null, name: null, until: "2025-06-01" },
    };
    correct.mockResolvedValueOnce(
      ok({ ...answer, places: [places[0], places[1], hidden] }),
    );
    openMenu();
    await openDialog();
    fireEvent.click(await screen.findByText("Fel plats i kullen"));
    fireEvent.click(
      await screen.findByRole("radio", { name: /tidigare en annan kanin/ }),
    );
    expect(
      screen.getByText(
        "En annan kanin hade G1-2513 till 2025-06-01. Ett gammalt intyg med det numret leder sedan till Vide.",
      ),
    ).toBeTruthy();
  });

  it("shows the swap and calls it Byt nummer; Anledning is required", async () => {
    user.value = { is_admin: true };
    correct
      .mockResolvedValueOnce(ok(answer)) // probe
      .mockResolvedValueOnce(ok({ ...answer, plan: plan() })); // preview
    openMenu();
    await toTiles();
    expect(
      screen.getByText("Vide och Fibbla byter nummer med varandra."),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Fortsätt" }));
    await screen.findByText("Så här blir det");
    expect(screen.getByText("Får också nytt nummer")).toBeTruthy();
    expect(correct.mock.calls[1][1]).toMatchObject({
      position: 2,
      confirm: false,
    });
    fireEvent.click(screen.getByRole("button", { name: "Byt nummer" }));
    await screen.findByText("Skriv varför numret rättas.");
    expect(correct).toHaveBeenCalledTimes(2); // nothing was saved
  });

  it("saves with the expected token and shows the receipt", async () => {
    user.value = { is_admin: true };
    correct
      .mockResolvedValueOnce(ok(answer))
      .mockResolvedValueOnce(ok({ ...answer, plan: plan() }))
      .mockResolvedValueOnce(ok({ ...answer, plan: plan() }));
    openMenu();
    await toTiles();
    fireEvent.click(screen.getByRole("button", { name: "Fortsätt" }));
    await screen.findByText("Så här blir det");
    fireEvent.change(screen.getByLabelText(/Anledning/), {
      target: { value: "Fel siffra" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Byt nummer" }));
    await screen.findByText("Vide har nu nummer G1-2512");
    expect(correct.mock.calls[2][1]).toMatchObject({
      confirm: true,
      expected: "abc",
      reason: "Fel siffra",
      position: 2,
    });
    expect(screen.getByRole("button", { name: "Kopiera listan" })).toBeTruthy();
    expect(screen.getByText(/Det gamla numret går att välja/)).toBeTruthy();
  });

  it("on 409 changed saves nothing and shows the new plan", async () => {
    user.value = { is_admin: true };
    const fresh = plan({ expected: "new", todo: ["Ny sak att göra."] });
    correct
      .mockResolvedValueOnce(ok(answer))
      .mockResolvedValueOnce(ok({ ...answer, plan: plan() }))
      .mockResolvedValueOnce(
        problem("changed", { answer: { ...answer, plan: fresh } }),
      );
    openMenu();
    await toTiles();
    fireEvent.click(screen.getByRole("button", { name: "Fortsätt" }));
    await screen.findByText("Så här blir det");
    fireEvent.change(screen.getByLabelText(/Anledning/), {
      target: { value: "x" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Byt nummer" }));
    await waitFor(() =>
      expect(screen.getByText(/Inget är sparat\./)).toBeTruthy(),
    );
    expect(screen.getByText("Ny sak att göra.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Byt nummer" })).toBeTruthy();
  });

  it("gives a litter without a number its own number first, then corrects", async () => {
    user.value = { is_manager: [1] };
    correct
      .mockResolvedValueOnce(
        problem("no_litter_number", {
          litter: { ...litter, litter_number: null },
        }),
      )
      .mockResolvedValueOnce(ok(answer));
    litterNumber.get.mockResolvedValue({
      success: true,
      data: {
        litter_number: null,
        low: 1,
        high: 3,
        registered: 1,
        renumbered: 0,
        may_change: true,
      },
    });
    litterNumber.change.mockResolvedValue({
      success: true,
      data: { litter_number: 2 },
    });
    openMenu();
    await openDialog();
    fireEvent.click(
      await screen.findByRole("button", { name: "Ge kullen ett nummer" }),
    );
    await screen.findByText("Lås upp kullnumret?");
    expect(litterNumber.get).toHaveBeenCalledWith(5);
    fireEvent.change(await screen.findByLabelText(/Kullnummer/), {
      target: { value: "2" },
    });
    // Back closes the dialog on top only, and not while it saves (#676)
    const back = () =>
      act(() => void window.dispatchEvent(new PopStateEvent("popstate")));
    const unlock = () => screen.queryByText("Lås upp kullnumret?");
    back();
    await waitFor(() => expect(unlock()).toBeNull());
    fireEvent.click(
      screen.getByRole("button", { name: "Ge kullen ett nummer" }),
    );
    fireEvent.change(await screen.findByLabelText(/Kullnummer/), {
      target: { value: "2" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Ändra kullnumret/ }));
    back();
    expect(unlock()).not.toBeNull();
    // the probe again: now the places of the numbered litter
    await waitFor(() => expect(correct).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(
        screen
          .getByRole("button", { name: /Fel plats i kullen/ })
          .getAttribute("aria-disabled"),
      ).not.toBe("true"),
    );
    expect(litterNumber.change.mock.calls[0].slice(0, 2)).toEqual([5, 2]);
    expect(
      screen.queryByRole("button", { name: "Ge kullen ett nummer" }),
    ).toBeNull();
    expect(explain).not.toHaveBeenCalled();
  });

  it("saves the tattoo note it showed, and shows the new line when the number changed", async () => {
    user.value = { is_manager: [1] };
    const line = (n: string) =>
      `Feltatuerad: i örat står G1-2519. Rätt nummer är ${n}.`;
    correct
      .mockResolvedValueOnce(ok(answer))
      .mockResolvedValueOnce(
        ok({ kind: "tattoo", note: line("G1-2511"), expected: "first" }),
      )
      .mockResolvedValueOnce(
        problem("changed", {
          answer: { kind: "tattoo", note: line("G1-2513"), expected: "fresh" },
        }),
      );
    openMenu();
    await openDialog();
    fireEvent.click(await screen.findByText("Kaninen är feltatuerad"));
    expect(
      screen.getByLabelText("I örat står").getAttribute("placeholder"),
    ).toBe("till exempel GXXXX-XXXX");
    fireEvent.change(screen.getByLabelText("I örat står"), {
      target: { value: "G1-2519" },
    });
    await screen.findByText(line("G1-2511"));
    fireEvent.click(screen.getByRole("button", { name: "Spara anteckningen" }));
    await screen.findByText(line("G1-2513"));
    expect(correct.mock.calls[2][1]).toMatchObject({
      kind: "tattoo",
      confirm: true,
      expected: "first",
    });
    expect(screen.getByText(/Inget är sparat\./)).toBeTruthy();
  });

  it("the tattoo receipt says nothing about an old number, since none changed", async () => {
    user.value = { is_manager: [1] };
    const line = "Feltatuerad: i örat står G1-2519. Rätt nummer är G1-2511.";
    correct
      .mockResolvedValueOnce(ok(answer))
      .mockResolvedValueOnce(ok({ kind: "tattoo", note: line, expected: "e" }))
      .mockResolvedValueOnce(
        ok({ kind: "tattoo", note: line, expected: null }),
      );
    openMenu();
    await openDialog();
    fireEvent.click(await screen.findByText("Kaninen är feltatuerad"));
    fireEvent.change(screen.getByLabelText("I örat står"), {
      target: { value: "G1-2519" },
    });
    await screen.findByText(line);
    fireEvent.click(screen.getByRole("button", { name: "Spara anteckningen" }));
    await screen.findByText("Anteckningen är sparad");
    expect(screen.queryByText(/Det gamla numret/)).toBeNull();
  });
});

describe("Fel kull and Hela kullen (#484 step 5)", () => {
  const family = {
    mother: litter.mother,
    father: litter.father,
    birth_date: "2025-06-20",
  };
  const moved: CorrectionAnswer = {
    kind: "litter",
    how: "existing",
    rabbit: answer.rabbit,
    litter,
    family,
    target: {
      id: 9,
      litter_number: 2,
      birth_date: "2025-06-20",
      litter_size: 5,
      kits: 1,
      mating_date: null,
    },
    places: [
      { position: 1, number: "G1-2521", kind: "free", choosable: true },
      { position: 2, number: "G1-2522", kind: "row", choosable: true },
      { position: 3, number: "G1-2523", kind: "row", choosable: false },
    ],
    suggested: 1,
  };
  const movePlan = {
    rabbit: { id: 1, number: "G1-2511", name: "Vide", new_number: "G1-2521" },
    place: moved.places![0],
    todo: [
      "Kullen som kaninen lämnar, född 2025-02-20, har inga kaniner kvar.",
    ],
    needs_reason: true,
    expected: "fam",
  };
  const toForm = async (title: string) => {
    await openDialog();
    fireEvent.click(await screen.findByText(title));
    return (await screen.findByLabelText("Född")) as HTMLInputElement;
  };

  it("finds the litter, offers its open rows but not a dead one, and moves the rabbit there", async () => {
    user.value = { is_manager: [1] };
    correct
      .mockResolvedValueOnce(ok(answer)) // probe
      .mockResolvedValueOnce(ok(moved)) // Hitta kullen
      .mockResolvedValueOnce(ok({ ...moved, plan: movePlan as never }))
      .mockResolvedValueOnce(ok({ ...moved, plan: movePlan as never }));
    openMenu();
    const born = await toForm("Kaninen ligger i fel kull");
    expect(born.value).toBe("2025-02-20");
    expect(screen.getByLabelText<HTMLInputElement>("Mor").value).toBe(
      "G1-1911",
    );
    fireEvent.change(born, { target: { value: "2025-06-20" } });
    fireEvent.click(screen.getByRole("button", { name: "Hitta kullen" }));
    await screen.findByText(
      "Kull 2 finns, född 2025-06-20. 5 födda, 1 kanin i Stamboken.",
    );
    expect(correct.mock.calls[1][1]).toEqual({
      kind: "litter",
      mother: "G1-1911",
      father: "G2-1711",
      birth_date: "2025-06-20",
      confirm: false,
    });
    expect(
      screen.getByRole<HTMLInputElement>("radio", { name: /^1/ }).checked,
    ).toBe(true);
    expect(
      screen.getByRole("radio", { name: /öppen rad i kullistan/ }),
    ).toBeTruthy();
    expect(
      screen.getByRole<HTMLInputElement>("radio", { name: /^3/ }).disabled,
    ).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Fortsätt" }));
    await screen.findByText("G1-2511 blir G1-2521");
    fireEvent.change(screen.getByLabelText(/Anledning/), {
      target: { value: "Fel kull på pappret" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Flytta till kull 2" }));
    await screen.findByText("Vide ligger nu i kull 2");
    expect(correct.mock.calls[3][1]).toMatchObject({
      kind: "litter",
      position: 1,
      confirm: true,
      expected: "fam",
      reason: "Fel kull på pappret",
    });
    expect(screen.getByText(/har inga kaniner kvar/)).toBeTruthy();
  });

  it("says why a place cannot be chosen, and goes back to the places when the chosen one was taken", async () => {
    user.value = { is_manager: [1] };
    const note = "Kaninen kan inte ta en öppen rad i kullen.";
    const [free, row, dead] = moved.places!;
    const fresh = {
      ...moved,
      places: [free, { ...row, choosable: false }, dead],
      notes: [note],
    };
    correct
      .mockResolvedValueOnce(ok(answer))
      .mockResolvedValueOnce(ok({ ...moved, notes: [] }))
      .mockResolvedValueOnce(
        ok({ ...moved, plan: { ...movePlan, place: row } as never }),
      )
      .mockResolvedValueOnce(problem("changed", { answer: fresh }));
    openMenu();
    const born = await toForm("Kaninen ligger i fel kull");
    fireEvent.change(born, { target: { value: "2025-06-20" } });
    fireEvent.click(screen.getByRole("button", { name: "Hitta kullen" }));
    fireEvent.click(await screen.findByRole("radio", { name: /^2/ }));
    fireEvent.click(screen.getByRole("button", { name: "Fortsätt" }));
    fireEvent.change(await screen.findByLabelText(/Anledning/), {
      target: { value: "Fel kull på pappret" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Flytta till kull 2" }));
    expect(await screen.findByText(note)).toBeTruthy();
    expect(screen.getByText(/detail changed/)).toBeTruthy();
    expect(
      screen.getByRole<HTMLInputElement>("radio", { name: /^2/ }).disabled,
    ).toBe(true);
    expect(
      screen.getByRole<HTMLInputElement>("radio", { name: /^1/ }).checked,
    ).toBe(true);
  });

  it("sends the row the place showed, and chooses again when another kit is there now", async () => {
    user.value = { is_manager: [1] };
    const [free, row, dead] = moved.places!;
    const shown = { ...moved, places: [free, { ...row, row: 41 }, dead] };
    const fresh = {
      ...moved,
      places: [free, { ...row, row: 42 }, dead],
      suggested: 1,
    };
    correct
      .mockResolvedValueOnce(ok(answer))
      .mockResolvedValueOnce(ok(shown))
      .mockResolvedValueOnce(problem("changed", { answer: fresh }));
    openMenu();
    const born = await toForm("Kaninen ligger i fel kull");
    fireEvent.change(born, { target: { value: "2025-06-20" } });
    fireEvent.click(screen.getByRole("button", { name: "Hitta kullen" }));
    fireEvent.click(await screen.findByRole("radio", { name: /^2/ }));
    fireEvent.click(screen.getByRole("button", { name: "Fortsätt" }));
    expect(await screen.findByText(/detail changed/)).toBeTruthy();
    expect(correct.mock.calls[2][1]).toMatchObject({ position: 2, row: 41 });
    expect(
      screen.getByRole<HTMLInputElement>("radio", { name: /^1/ }).checked,
    ).toBe(true);
    expect(screen.queryByText("Så här blir det")).toBeNull();
  });

  it("shows the renumber the litter needs from the answer, and saves nothing", async () => {
    user.value = { is_admin: true };
    correct.mockResolvedValueOnce(ok(answer)).mockResolvedValueOnce(
      problem("renumber_needed", {
        explanation: {
          blocked: true,
          title:
            "Kullen ska ha nummer 2, och kullarna efter den får nya nummer",
          why: "Kullen föddes 2025-05-20.",
          litters: [
            {
              breeding_id: 6,
              current_litter_number: 2,
              suggested_litter_number: 3,
              birth_date: "2025-06-20",
              mother: "G1-2011",
              father: "G2-1711",
              rabbits: [
                {
                  number: "G1-2521",
                  new_number: "G1-2531",
                  digital: false,
                  paper: true,
                  sold: false,
                },
              ],
              open_kits: 0,
              affected_individuals: 1,
            },
          ],
          summary: "Numren ändras på 1 registrerad kanin i 1 kull.",
          taken: [],
          mother: "G1-2011",
          father: "G2-1711",
          manager: true,
          may_renumber: true,
          link: {
            herd: "G1",
            year: 2025,
            mother: 3,
            father: 8,
            birth_date: "2025-05-20",
            litter_size: 3,
            mating: null,
          },
        },
      }),
    );
    openMenu();
    const born = await toForm("Kaninen ligger i fel kull");
    fireEvent.change(born, { target: { value: "2025-05-20" } });
    fireEvent.click(screen.getByRole("button", { name: "Hitta kullen" }));
    expect(await screen.findByText("G1-2521 blir G1-2531")).toBeTruthy();
    expect(
      screen.getByText("Kom tillbaka hit och rätta kaninen."),
    ).toBeTruthy();
    const open = screen.getByRole("link", {
      name: "Öppna Kullar och parningar för G1",
    });
    const href = new URL(open.getAttribute("href") ?? "", "http://x");
    expect(href.searchParams.get("tillbaka")).toBe("individ:1");
    expect(explain).not.toHaveBeenCalled();
    expect(correct).toHaveBeenCalledTimes(2);
  });

  it("leads a new date that breaks the order to the litter's card, then Numrera om", async () => {
    user.value = { is_admin: true };
    correct.mockResolvedValueOnce(ok(answer)).mockResolvedValueOnce(
      problem("renumber_needed", {
        explanation: {
          blocked: true,
          title:
            "Kullen ska ha nummer 1, och kullarna efter den får nya nummer",
          why: "Kullen föddes 2025-01-20.",
          litters: [],
          summary: "",
          taken: [],
          mother: "G1-1911",
          father: "G2-1711",
          manager: true,
          may_renumber: true,
          link: {
            herd: "G1",
            year: 2025,
            breeding: 5,
            from_date: "2025-02-20",
            birth_date: "2025-01-20",
          },
        },
      }),
    );
    openMenu();
    const born = await toForm("Hela kullen har fel uppgifter");
    fireEvent.change(born, { target: { value: "2025-01-20" } });
    fireEvent.click(screen.getByRole("button", { name: "Fortsätt" }));
    expect(
      await screen.findByText(
        /Öppna kullen född 2025-02-20 under Kullar och parningar och ändra födelsedatum till 2025-01-20/,
      ),
    ).toBeTruthy();
    expect(screen.getByText(/Välj sedan Numrera om för 2025/)).toBeTruthy();
    const open = screen.getByRole("link", {
      name: "Öppna Kullar och parningar för G1",
    });
    const href = new URL(open.getAttribute("href") ?? "", "http://x");
    expect(href.searchParams.get("breeding")).toBe("5");
    expect(href.searchParams.get("numrera_om")).toBeNull();
    expect(href.searchParams.get("tillbaka")).toBe("individ:1");
  });

  it("lists each reason a correction is refused for", async () => {
    user.value = { is_admin: true };
    const errors = [
      "Födelsedatum kan inte vara före faderns födelsedatum.",
      "Parningsdatum kan inte vara före faderns födelsedatum.",
    ];
    correct
      .mockResolvedValueOnce(ok(answer))
      .mockResolvedValueOnce(problem("refused", { errors }));
    openMenu();
    const born = await toForm("Hela kullen har fel uppgifter");
    fireEvent.change(born, { target: { value: "2025-01-20" } });
    fireEvent.click(screen.getByRole("button", { name: "Fortsätt" }));
    const alert = await screen.findByRole("alert");
    expect(
      Array.from(alert.querySelectorAll("li")).map((li) => li.textContent),
    ).toEqual(errors);
    expect(screen.queryByRole("button", { name: "Rätta hela kullen" })).toBe(
      null,
    );
  });

  it("offers the date of the mother's litter with the same father", async () => {
    user.value = { is_admin: true };
    correct
      .mockResolvedValueOnce(ok(answer))
      .mockResolvedValueOnce(
        problem("near_litter", { use_date: "2025-07-01" }),
      );
    openMenu();
    const born = await toForm("Kaninen ligger i fel kull");
    fireEvent.change(born, { target: { value: "2025-07-20" } });
    fireEvent.click(screen.getByRole("button", { name: "Hitta kullen" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Använd 2025-07-01" }),
    );
    expect(born.value).toBe("2025-07-01");
  });

  it("asks for a new 6-week count when the litter's count born was lowered before Spara", async () => {
    user.value = { is_manager: [1] };
    const asked: CorrectionAnswer = {
      ...moved,
      places: undefined,
      suggested: undefined,
      missing: ["litter_size6w"],
    };
    correct
      .mockResolvedValueOnce(ok(answer)) // probe
      .mockResolvedValueOnce(ok(asked)) // Hitta kullen: how many at 6 weeks?
      .mockResolvedValueOnce(ok(moved)) // Hitta kullen, with 4
      .mockResolvedValueOnce(ok({ ...moved, plan: movePlan as never }))
      .mockResolvedValueOnce(
        problem("changed", {
          field: "litter_size6w",
          answer: { ...asked, target: { ...moved.target!, litter_size: 3 } },
        }),
      );
    openMenu();
    const born = await toForm("Kaninen ligger i fel kull");
    fireEvent.change(born, { target: { value: "2025-06-20" } });
    fireEvent.click(screen.getByRole("button", { name: "Hitta kullen" }));
    fireEvent.change(await screen.findByLabelText("Antal vid 6 veckor"), {
      target: { value: "4" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Hitta kullen" }));
    fireEvent.click(await screen.findByRole("button", { name: "Fortsätt" }));
    fireEvent.change(await screen.findByLabelText(/Anledning/), {
      target: { value: "Fel kull på pappret" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Flytta till kull 2" }));
    expect(await screen.findByText(/detail changed/)).toBeTruthy();
    expect(
      screen.getByLabelText<HTMLInputElement>("Antal vid 6 veckor").value,
    ).toBe("");
    expect(
      screen.getByText(
        "Kull 2 finns, född 2025-06-20. 3 födda, 1 kanin i Stamboken.",
      ),
    ).toBeTruthy();
  });

  it("forgets the counts of one new litter when the search changes, and shows the plan's before Spara", async () => {
    user.value = { is_manager: [1] };
    const target = {
      id: null,
      litter_number: 3,
      birth_date: "2025-08-01",
      litter_size: null,
      kits: 0,
      mating_date: null,
    };
    const asked: CorrectionAnswer = {
      ...moved,
      how: "new",
      target,
      places: undefined,
      suggested: undefined,
      missing: ["litter_size", "litter_size6w"],
    };
    const created: CorrectionAnswer = {
      ...moved,
      how: "new",
      target: { ...target, litter_size: 5 },
    };
    correct
      .mockResolvedValueOnce(ok(answer)) // probe
      .mockResolvedValueOnce(ok(asked)) // Hitta kullen: how many were born?
      .mockResolvedValueOnce(ok(created)) // Hitta kullen, with the counts
      .mockResolvedValueOnce(
        ok({
          ...created,
          // the plan's counts, as the server read them: 2 at 6 weeks saved meanwhile, not the 4 typed
          plan: {
            ...movePlan,
            counts: { litter_size: 5, litter_size6w: 2, written: false },
          } as never,
        }),
      )
      .mockResolvedValueOnce(ok(asked)); // another date: another new litter
    openMenu();
    const born = await toForm("Kaninen ligger i fel kull");
    fireEvent.change(born, { target: { value: "2025-08-01" } });
    fireEvent.click(screen.getByRole("button", { name: "Hitta kullen" }));
    fireEvent.change(await screen.findByLabelText("Antal födda"), {
      target: { value: "5" },
    });
    fireEvent.change(screen.getByLabelText("Antal vid 6 veckor"), {
      target: { value: "4" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Hitta kullen" }));
    fireEvent.click(await screen.findByRole("button", { name: "Fortsätt" }));
    await screen.findByText("G1-2511 blir G1-2521");
    expect(screen.getByText("Antal födda").nextSibling?.textContent).toBe("5");
    expect(
      screen.getByText("Antal vid 6 veckor").nextSibling?.textContent,
    ).toBe("2");
    fireEvent.click(screen.getByRole("button", { name: "Tillbaka" }));
    fireEvent.click(await screen.findByRole("button", { name: "Tillbaka" }));
    const again = (await screen.findByLabelText("Född")) as HTMLInputElement;
    fireEvent.change(again, { target: { value: "2025-08-03" } });
    fireEvent.click(screen.getByRole("button", { name: "Hitta kullen" }));
    expect(
      (await screen.findByLabelText<HTMLInputElement>("Antal födda")).value,
    ).toBe("");
    expect(correct.mock.calls[4][1]).not.toHaveProperty("litter_size");
    expect(correct.mock.calls[4][1]).not.toHaveProperty("litter_size6w");
  });

  it("corrects the whole litter's mother and says how many rabbits it applies to", async () => {
    user.value = { is_manager: [1] };
    const whole = {
      kind: "parents" as const,
      how: "whole" as const,
      rabbit: answer.rabbit,
      litter,
      family: {
        ...family,
        mother: { id: 3, number: "G1-2011", name: null },
        birth_date: "2025-02-20",
      },
      plan: {
        kits: [
          { id: 1, number: "G1-2511", name: "Vide", new_number: "G1-2511" },
          { id: 2, number: "G1-2512", name: "Fibbla", new_number: "G1-2512" },
        ],
        litter_number: 1,
        warnings: ["Dräktigheten är 40 dagar."],
        todo: [],
        needs_reason: true,
        expected: "whole",
      },
    };
    correct
      .mockResolvedValueOnce(ok(answer))
      .mockResolvedValueOnce(ok(whole as never))
      .mockResolvedValueOnce(ok(whole as never));
    openMenu();
    await toForm("Hela kullen har fel uppgifter");
    fireEvent.change(screen.getByLabelText("Mor"), {
      target: { value: "G1-2011" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Fortsätt" }));
    await screen.findByText(/Gäller 2 kaniner\. Numren ändras inte\./);
    expect(screen.getByText("Varning. Det går ändå att spara.")).toBeTruthy();
    expect(screen.getByText("Dräktigheten är 40 dagar.").tagName).toBe("LI");
    expect(correct.mock.calls[1][1]).toMatchObject({
      kind: "parents",
      mother: "G1-2011",
      father: "G2-1711",
      birth_date: "2025-02-20",
    });
    // Escape and Avbryt ask first, as in the other steps (knappar.md)
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(screen.getByText("Det du har fyllt i sparas inte.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Fortsätt rätta" }));
    fireEvent.click(screen.getByRole("button", { name: "Avbryt" }));
    expect(screen.getByText("Det du har fyllt i sparas inte.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Fortsätt rätta" }));
    fireEvent.change(screen.getByLabelText(/Anledning/), {
      target: { value: "Fel mor" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Rätta hela kullen" }));
    await screen.findByText("Kull 1 är rättad");
    expect(correct.mock.calls[2][1]).toMatchObject({
      kind: "parents",
      confirm: true,
      expected: "whole",
      reason: "Fel mor",
    });
  });
});
