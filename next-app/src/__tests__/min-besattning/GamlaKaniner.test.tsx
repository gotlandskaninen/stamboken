import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import "@/i18n";
import { renderWithPickers } from "../withPickers";

const getOldRabbits = vi.fn();
const settleOldRabbits = vi.fn();
const refresh = vi.fn();
const nav = vi.hoisted(() => ({ search: "" }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh }),
  useSearchParams: () => new URLSearchParams(nav.search),
}));
vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("@/lib/mode-context", () => ({ useMode: () => "prod" }));
vi.mock(
  "@/app/(app)/stamboken/(dashboard)/min-besattning/gamlaKaninerActions",
  () => ({
    getOldRabbits: (...a: unknown[]) => getOldRabbits(...a),
    settleOldRabbits: (...a: unknown[]) => settleOldRabbits(...a),
  }),
);

import { GamlaKaninerList } from "@/app/(app)/stamboken/(dashboard)/min-besattning/GamlaKaninerList";
import KaninerTab from "@/app/(app)/stamboken/(dashboard)/min-besattning/KaninerTab";
import {
  ReportDeathDialog,
  unknownDateNote,
} from "@/components/individual/ReportDeathDialog";

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  getOldRabbits.mockReset();
  settleOldRabbits.mockReset();
  refresh.mockReset();
  nav.search = "";
});

const old = (number: string, over: object = {}) => ({
  id: Number(number.slice(-4)),
  number,
  name: null,
  sex: "female",
  birth_date: "2015-05-01",
  seen: "2019-12-31",
  certificate: true,
  ...over,
});

const list = (onSaved = vi.fn()) =>
  render(
    <GamlaKaninerList
      herdNumber="G9001"
      year={2026}
      rabbits={[old("G9001-1501"), old("G9001-1502", { certificate: false })]}
      onSaved={onSaved}
    />,
  );

const choose = (...numbers: string[]) =>
  numbers.forEach((n) =>
    fireEvent.click(screen.getByRole("checkbox", { name: `Välj ${n}` })),
  );

describe("Gamla kaniner att se över (#420)", () => {
  it("lists each rabbit with what the register knows and shows no choice before one is chosen", () => {
    list();
    expect(screen.getByText(/inte hört något om dem efter 2024/)).toBeVisible();
    expect(screen.getAllByText("senast i Stamboken 2019-12-31")).toHaveLength(
      2,
    );
    expect(screen.getByText("utan intyg")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Lever" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getAllByRole("link", { name: "Kaninens sida" })[0],
    ).toHaveAttribute("href", "/stamboken/individ/G9001-1501");
  });

  it("saves Lever at once for the chosen rabbits and says they join the report", async () => {
    const onSaved = vi.fn();
    settleOldRabbits.mockResolvedValue({
      success: true,
      // the server says which the report's list now shows: the second has no certificate
      results: [
        { number: "G9001-1501", rapport: true },
        { number: "G9001-1502", rapport: false },
      ],
    });
    list(onSaved);
    fireEvent.click(screen.getByRole("checkbox", { name: "Markera alla (2)" }));
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: "Lever" })),
    );
    expect(settleOldRabbits).toHaveBeenCalledWith(
      "G9001",
      [
        { id: 1501, number: "G9001-1501" },
        { id: 1502, number: "G9001-1502" },
      ],
      { val: "lever" },
      "prod",
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "2 kaniner är sparade som levande. 1 av dem kommer med i årsrapporten för 2026, som bara tar kaniner med intyg.",
    );
    expect(onSaved).toHaveBeenCalled();
  });

  it("shows a refused rabbit's reason at the rabbit and keeps it chosen", async () => {
    settleOldRabbits.mockResolvedValue({
      success: true,
      results: [
        { number: "G9001-1501" },
        { number: "G9001-1502", error: "Året är före kaninens födelse." },
      ],
    });
    list();
    choose("G9001-1501", "G9001-1502");
    fireEvent.click(screen.getByRole("button", { name: "Död, datum okänt" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByLabelText("Slaktad"));
    fireEvent.change(within(dialog).getByLabelText("År, om du vet det"), {
      target: { value: "2014" },
    });
    await act(async () =>
      fireEvent.click(within(dialog).getByRole("button", { name: "Spara" })),
    );
    expect(settleOldRabbits).toHaveBeenCalledWith(
      "G9001",
      [
        { id: 1501, number: "G9001-1501" },
        { id: 1502, number: "G9001-1502" },
      ],
      { val: "dod", dod: { ar: 2014, slaktad: true } },
      "prod",
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "1 kanin är markerad som död.",
    );
    expect(screen.getAllByRole("alert").map((a) => a.textContent)).toEqual([
      "1 kanin kunde inte sparas. Skälet står vid kaninen.",
      "Året är före kaninens födelse.",
    ]);
    expect(
      screen.getByRole("checkbox", { name: "Välj G9001-1502" }),
    ).toBeChecked();
    expect(
      screen.getByRole("checkbox", { name: "Välj G9001-1501" }),
    ).not.toBeChecked();
  });

  it("refuses a year that is no year before it asks the server", () => {
    list();
    choose("G9001-1501");
    fireEvent.click(screen.getByRole("button", { name: "Död, datum okänt" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("År, om du vet det"), {
      target: { value: "19" },
    });
    expect(
      within(dialog).getByRole("button", { name: "Spara" }),
    ).toBeDisabled();
  });

  it("sells outside the genebank with year and month, and asks why there is no bevis from 2027", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2027, 3, 10));
    settleOldRabbits.mockResolvedValue({
      success: true,
      results: [{ number: "G9001-1501" }],
    });
    list();
    choose("G9001-1501");
    fireEvent.click(
      screen.getByRole("button", { name: "Såld utanför genbanken" }),
    );
    const dialog = screen.getByRole("dialog");
    const save = within(dialog).getByRole("button", { name: "Spara" });
    fireEvent.change(within(dialog).getByLabelText(/^År/), {
      target: { value: "2027" },
    });
    expect(save).toBeDisabled(); // no month
    fireEvent.change(within(dialog).getByLabelText(/^Månad/), {
      target: { value: "2" },
    });
    expect(save).toBeDisabled(); // no reason from 2027
    expect(
      within(dialog).queryByRole("option", {
        name: "Framgår inte av underlaget",
      }),
    ).not.toBeInTheDocument();
    fireEvent.change(
      within(dialog).getByLabelText(/Varför saknas försäljningsbeviset/),
      { target: { value: "annan" } },
    );
    await act(async () => fireEvent.click(save));
    expect(settleOldRabbits).toHaveBeenCalledWith(
      "G9001",
      [{ id: 1501, number: "G9001-1501" }],
      { val: "sald", sald: { ar: 2027, manad: 2, dag: null, orsak: "annan" } },
      "prod",
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "1 kanin är såld utanför genbanken.",
    );
  });

  it("promises the report only for a rabbit the server says the report shows", async () => {
    settleOldRabbits.mockResolvedValue({
      success: true,
      results: [{ number: "G9001-1501", rapport: true }],
    });
    list();
    choose("G9001-1501");
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: "Lever" })),
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "1 kanin är sparad som levande. Den kommer med i årsrapporten för 2026.",
    );
  });

  it("binds a choice to the rabbit, not its number, across a reload (Codex round 2)", async () => {
    // A is refused, C saved; on the reload B has A's old number (a renumbering): B is not chosen
    settleOldRabbits.mockResolvedValue({
      success: true,
      results: [
        {
          number: "G9001-1501",
          error: "Kaninen står inte längre på listan. Ladda om sidan.",
        },
        { number: "G9001-1502" },
      ],
    });
    const { rerender } = list();
    choose("G9001-1501", "G9001-1502");
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: "Lever" })),
    );
    expect(
      screen.getByRole("checkbox", { name: "Välj G9001-1501" }),
    ).toBeChecked();
    rerender(
      <GamlaKaninerList
        herdNumber="G9001"
        year={2026}
        rabbits={[old("G9001-1501", { id: 2001 })]}
        onSaved={vi.fn()}
      />,
    );
    expect(
      screen.getByRole("checkbox", { name: "Välj G9001-1501" }),
    ).not.toBeChecked();
    expect(screen.queryByText(/står inte längre på listan/)).toBeNull();
    expect(screen.queryByText(/valda/)).toBeNull();
  });

  it("clears a refusal's message when the next save succeeds", async () => {
    settleOldRabbits.mockResolvedValueOnce({
      success: true,
      results: [
        { number: "G9001-1501", error: "Året är före kaninens födelse." },
      ],
    });
    settleOldRabbits.mockResolvedValueOnce({
      success: true,
      results: [{ number: "G9001-1501", rapport: true }],
    });
    list();
    choose("G9001-1501");
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: "Lever" })),
    );
    expect(screen.getByText(/kunde inte sparas/)).toBeVisible();
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: "Lever" })),
    );
    expect(screen.queryByText(/kunde inte sparas/)).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent(
      "1 kanin är sparad som levande.",
    );
  });

  it("says so when no rabbit is left", () => {
    render(
      <GamlaKaninerList
        herdNumber="G9001"
        year={2026}
        rabbits={[]}
        onSaved={vi.fn()}
      />,
    );
    expect(screen.getByText("Inga kaniner att se över just nu.")).toBeVisible();
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
  });

  it("shows the server's message when nothing could be sent", async () => {
    settleOldRabbits.mockResolvedValue({
      success: false,
      error: "Det gick inte just nu. Försök igen.",
    });
    list();
    choose("G9001-1501");
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: "Lever" })),
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Det gick inte just nu. Försök igen.",
    );
  });
});

describe("the Kaniner tab's Att se över", () => {
  const herd = [
    { number: "G9001-1501", name: null, is_active: false, alive: true },
    { number: "G9001-2301", name: "Stina", is_active: true, alive: true },
  ] as never[];

  it("counts the old rabbits and opens their list", async () => {
    getOldRabbits.mockResolvedValue({
      success: true,
      data: { year: 2026, shown: true, rabbits: [old("G9001-1501")] },
    });
    render(<KaninerTab individuals={herd} herdNumber="G9001" genebankId={1} />);
    const chip = await screen.findByRole("button", { name: "Att se över (1)" });
    expect(getOldRabbits).toHaveBeenCalledWith("G9001");
    fireEvent.click(chip);
    expect(
      screen.getByRole("list", { name: "Gamla kaniner att se över" }),
    ).toBeVisible();
    expect(screen.getByText("Visar 1 av 2")).toBeVisible();
  });

  it("has no chip for a genebank that waits, or without old rabbits", async () => {
    for (const data of [
      { year: 2026, shown: false, rabbits: [] },
      { year: 2026, shown: true, rabbits: [] },
    ]) {
      getOldRabbits.mockResolvedValue({ success: true, data });
      render(
        <KaninerTab individuals={herd} herdNumber="G9001" genebankId={1} />,
      );
      await vi.waitFor(() => expect(getOldRabbits).toHaveBeenCalled());
      expect(
        screen.queryByRole("button", { name: /Att se över/ }),
      ).not.toBeInTheDocument();
      cleanup();
      getOldRabbits.mockReset();
    }
  });

  it("opens on the list from the report's link", async () => {
    nav.search = "filter=gamla";
    getOldRabbits.mockResolvedValue({
      success: true,
      data: { year: 2026, shown: true, rabbits: [old("G9001-1501")] },
    });
    render(<KaninerTab individuals={herd} herdNumber="G9001" genebankId={1} />);
    expect(
      await screen.findByRole("list", { name: "Gamla kaniner att se över" }),
    ).toBeVisible();
  });
});

describe("the death dialog's Datum okänt", () => {
  it("builds a note that is never empty, with a known year first", () => {
    expect(unknownDateNote(null, "", false)).toBe("Död, datum okänt");
    expect(unknownDateNote(2019, "", true)).toBe("2019 Slaktad, datum okänt");
    expect(unknownDateNote(2019, " rovdjur ", false)).toBe("2019 rovdjur");
  });

  const dialog = () => {
    const onConfirm = vi.fn();
    renderWithPickers(
      <ReportDeathDialog
        open
        onClose={vi.fn()}
        onConfirm={onConfirm}
        individualName="Stina"
        individualNumber="G9001-1501"
        isSaving={false}
      />,
    );
    return onConfirm;
  };
  const confirm = () =>
    screen.getByRole("button", { name: "Bekräfta dödsrapportering" });

  it("sends no date and the note, with the year if known", () => {
    const onConfirm = dialog();
    fireEvent.click(screen.getByLabelText("Datum okänt"));
    fireEvent.change(screen.getByLabelText("År, om du vet det"), {
      target: { value: "2020" },
    });
    fireEvent.click(confirm());
    expect(onConfirm).toHaveBeenCalledWith(
      null,
      "2020 Död, datum okänt",
      false,
    );
  });

  it("will not send a year that is no year", () => {
    const onConfirm = dialog();
    fireEvent.click(screen.getByLabelText("Datum okänt"));
    fireEvent.change(screen.getByLabelText("År, om du vet det"), {
      target: { value: "20" },
    });
    expect(confirm()).toBeDisabled();
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
