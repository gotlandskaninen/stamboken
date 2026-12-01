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

// #355: a mating closed without a birth ("Ingen kull") is no pregnancy, and no to-do
describe("OversiktTab and a mating closed with Ingen kull", () => {
  it("shows the open mating, not the closed one", () => {
    render(
      <OversiktTab
        herd={{ herd: "G9001", individuals: [] }}
        breedings={
          [
            ...breedings,
            {
              id: 43,
              mother: "G9001-2103",
              mother_name: "Tussan",
              father: "G9002-2005",
              father_name: "Bruno",
              birth_date: null,
              birth_notes: "Ingen kull",
              breed_date: daysAgo(40),
            },
          ] as any
        }
        herdNumber="G9001"
        genebankId={1}
        onGoTab={vi.fn()}
        onNewLitter={vi.fn()}
        onNewMating={vi.fn()}
      />,
    );
    expect(screen.getAllByText(/Lilja/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Tussan/)).toBeNull();
  });
});
