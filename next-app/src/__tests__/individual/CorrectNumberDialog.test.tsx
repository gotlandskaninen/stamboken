import React from "react";
import { describe, it, expect, afterEach, beforeAll, vi } from "vitest";
import {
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
vi.mock("@/components/herd/IndividualCard", () => ({
  IndividualCard: ({ actions }: { actions?: React.ReactNode }) =>
    actions ?? null,
}));
vi.mock("@/components/individual/PedigreeSection", () => ({
  PedigreeSection: () => null,
}));
vi.mock("@/components/individual/HealthSection", () => ({
  HealthSection: () => null,
}));
vi.mock("@/components/individual/HerdHistorySection", () => ({
  HEADING_ID: "herd-history-heading",
  HerdHistorySection: () => null,
}));
vi.mock("@/components/individual/NotesSection", () => ({
  NotesSection: () => null,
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
  // a viewer with no action at all gets no menu button
  const more = screen.queryByRole("button", { name: "Fler åtgärder" });
  if (more) fireEvent.click(more);
};

const litter = {
  id: 5,
  herd: "G1",
  litter_number: 1,
  birth_date: "2025-02-20",
  year: 2025,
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
  fireEvent.click(await screen.findByRole("menuitem", { name: MENU }));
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
      expect(!!screen.queryByRole("menuitem", { name: MENU })).toBe(shown);
      cleanup();
    }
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
    fireEvent.click(screen.getByRole("button", { name: /Ändra kullnumret/ }));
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
