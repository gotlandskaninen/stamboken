import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import "@/i18n";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
// The add dialog is loaded with next/dynamic; a stub that shows its herd is enough.
vi.mock("next/dynamic", () => ({
  default:
    () =>
    ({ herdId }: { herdId: string }) => (
      <div role="dialog" aria-label={`Lägg till kanin i ${herdId}`} />
    ),
}));
for (const card of ["OnboardingChecklist", "BesattningCard", "KontaktCard"])
  vi.doMock(`@/app/(app)/stamboken/(dashboard)/min-besattning/${card}`, () => ({
    default: () => null,
  }));

const { default: OversiktTab } = await import(
  "@/app/(app)/stamboken/(dashboard)/min-besattning/OversiktTab"
);

const daysAgo = (n: number) =>
  new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);

const breedings = [
  // a litter past six weeks with kits still unregistered: a Kullista to-do
  {
    id: 41,
    mother: "G9001-2101",
    mother_name: "Majros",
    father: "G9002-2005",
    birth_date: daysAgo(50),
    breed_date: daysAgo(81),
    litter_number: 3,
    litter_size: 5,
    litter_size6w: 4,
    individuals: [],
  },
  // a mating 40 days ago without a birth: a Parning to-do
  {
    id: 42,
    mother: "G9001-2102",
    mother_name: "Lilja",
    father: "G9002-2005",
    father_name: "Bruno",
    birth_date: null,
    breed_date: daysAgo(40),
  },
];

afterEach(cleanup);

const renderTab = () =>
  render(
    <OversiktTab
      herd={{ herd: "G9001", individuals: [] }}
      breedings={breedings as any}
      herdNumber="G9001"
      genebankId={1}
      onGoTab={vi.fn()}
      onNewLitter={vi.fn()}
      onNewMating={vi.fn()}
    />,
  );

describe("OversiktTab Att göra (#169)", () => {
  it("links each litter and mating to its card under Kullar och parningar", () => {
    renderTab();
    expect(
      screen.getByRole("link", { name: /Majros.*6 veckor/ }),
    ).toHaveAttribute(
      "href",
      "/stamboken/min-besattning?tab=breeding&herd=G9001&breeding=41",
    );
    expect(screen.getByRole("link", { name: /Lilja × Bruno/ })).toHaveAttribute(
      "href",
      "/stamboken/min-besattning?tab=breeding&herd=G9001&breeding=42",
    );
  });
});

describe("OversiktTab Kullista (#396)", () => {
  const litter = (over: Record<string, unknown>) => ({
    id: 51,
    mother: "G9001-2101",
    mother_name: "Majros",
    father: "G9002-2005",
    birth_date: daysAgo(50),
    breed_date: daysAgo(81),
    litter_size: 6,
    litter_size6w: 5,
    individuals: [{ number: "G9001-2501" }, { number: "G9001-2502" }],
    bunnies_decided: 0,
    bunnies_undecided: 0,
    ...over,
  });
  const renderWith = (b: unknown[]) => {
    render(
      <OversiktTab
        herd={{ herd: "G9001", individuals: [] }}
        breedings={b as any}
        herdNumber="G9001"
        genebankId={1}
        onGoTab={vi.fn()}
        onNewLitter={vi.fn()}
        onNewMating={vi.fn()}
      />,
    );
  };

  it("clears when registered kits plus decided roster rows reach the born count", () => {
    renderWith([litter({ bunnies_decided: 4 })]);
    expect(screen.queryByText(/6 veckor/)).not.toBeInTheDocument();
  });

  it("stays while a kit is unaccounted for", () => {
    renderWith([litter({ bunnies_decided: 2 })]);
    expect(screen.getByText(/6 veckor/)).toBeInTheDocument();
  });

  it("stays when a kit that died before 6 weeks hides a living undecided kit", () => {
    // 6 born, 5 alive at 6 weeks, 4 registered, 1 died row, 1 undecided row
    renderWith([
      litter({
        individuals: [{}, {}, {}, {}],
        bunnies_decided: 1,
        bunnies_undecided: 1,
      }),
    ]);
    expect(screen.getByText(/6 veckor/)).toBeInTheDocument();
  });

  it("stays when undecided rows remain although the counts add up", () => {
    // 6 born, 4 alive at 6 weeks, 2 died + 2 registered + 2 undecided
    renderWith([
      litter({
        litter_size6w: 4,
        individuals: [{}, {}],
        bunnies_decided: 2,
        bunnies_undecided: 2,
      }),
    ]);
    expect(screen.getByText(/6 veckor/)).toBeInTheDocument();
  });

  it("clears when the roster accounts for every born kit", () => {
    // 6 born: 2 registered without rows, 3 culled rows, 1 died row
    renderWith([
      litter({
        litter_size6w: 5,
        individuals: [{}, {}],
        bunnies_decided: 4,
      }),
    ]);
    expect(screen.queryByText(/6 veckor/)).not.toBeInTheDocument();
  });

  it("keeps the 6-week count for a litter without roster rows", () => {
    renderWith([litter({ individuals: [{}, {}, {}, {}] })]);
    expect(screen.getByText(/6 veckor/)).toBeInTheDocument();
  });

  it("is not shown for a litter born over a year ago", () => {
    renderWith([litter({ birth_date: daysAgo(400), bunnies_decided: 0 })]);
    expect(screen.queryByText(/6 veckor/)).not.toBeInTheDocument();
  });

  it("is shown until the day before the first birthday, also over a leap day", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date(2028, 1, 29, 12, 0)); // 29 Feb 2028, midday
      renderWith([litter({ birth_date: "2027-03-01", bunnies_decided: 0 })]);
      expect(screen.getByText(/6 veckor/)).toBeInTheDocument();
      cleanup();
      renderWith([litter({ birth_date: "2027-02-28", bunnies_decided: 0 })]);
      expect(screen.queryByText(/6 veckor/)).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("is not shown before six weeks", () => {
    renderWith([litter({ birth_date: daysAgo(30), bunnies_decided: 0 })]);
    expect(screen.queryByText(/6 veckor/)).not.toBeInTheDocument();
  });
});

describe("OversiktTab Senaste kaninerna (#396)", () => {
  it("lists the newest rabbits by birth date, not by number", () => {
    const mk = (number: string, id: number, birth_date: string) => ({
      number,
      id,
      birth_date,
      is_active: true,
      name: `Kanin${number}`,
    });
    // sorted by number as the API returns them; the newest is G9001-2001
    const individuals = [
      mk("G9001-2001", 6, "2026-09-01"),
      mk("G9001-2101", 1, "2021-01-01"),
      mk("G9001-2102", 2, "2021-02-01"),
      mk("G9001-2103", 3, "2021-03-01"),
      mk("G9001-2104", 4, "2021-04-01"),
      mk("G9001-2105", 5, "2021-05-01"),
    ];
    render(
      <OversiktTab
        herd={{ herd: "G9001", individuals }}
        breedings={[]}
        herdNumber="G9001"
        genebankId={1}
        onGoTab={vi.fn()}
        onNewLitter={vi.fn()}
        onNewMating={vi.fn()}
      />,
    );
    expect(screen.getAllByText(/G9001-2001/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/G9001-2101/)).not.toBeInTheDocument();
  });
});

describe("OversiktTab Snabbåtgärder", () => {
  it("adds a rabbit with the same form as the Kaniner tab", () => {
    renderTab();
    fireEvent.click(screen.getByRole("button", { name: "+ Lägg till kanin" }));
    expect(
      screen.getByRole("dialog", { name: "Lägg till kanin i G9001" }),
    ).toBeInTheDocument();
  });

  it("has no button that cannot be pressed", () => {
    renderTab();
    expect(
      screen.queryByRole("button", { name: /genbanksintyg/ }),
    ).not.toBeInTheDocument();
  });
});
