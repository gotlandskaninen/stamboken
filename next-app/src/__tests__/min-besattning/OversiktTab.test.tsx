import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { renderWithPickers as render } from "../withPickers";
import "@/i18n";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh }),
}));
vi.mock("@/lib/mode-context", () => ({ useMode: () => "prod" }));
const sale = {
  findSaleRabbit: vi.fn(),
  sendSaleRequest: vi.fn(),
  approveSaleRequest: vi.fn(),
  rejectSaleRequest: vi.fn(),
  saleDateUnknown: vi.fn(),
  retractSaleRequest: vi.fn(),
};
vi.mock("@/app/(app)/stamboken/(dashboard)/min-besattning/actions", () => sale);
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
  // a litter past six weeks with kits without a fate: a Kullista to-do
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
    bunnies_undecided: 2,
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

const renderTab = (
  individuals = [{ number: "G9001-2102" }],
  matings: unknown[] = breedings,
) =>
  render(
    <OversiktTab
      herd={{ herd: "G9001", individuals }}
      breedings={matings as any}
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
      screen.getByRole("link", {
        name: /Majros.*2 ungar i kullistan är obestämda/,
      }),
    ).toHaveAttribute(
      "href",
      "/stamboken/min-besattning?tab=breeding&herd=G9001&breeding=41",
    );
    expect(screen.getByRole("link", { name: /Lilja × Bruno/ })).toHaveAttribute(
      "href",
      "/stamboken/min-besattning?tab=breeding&herd=G9001&breeding=42",
    );
  });

  it("does not remind the seller of a mating when the doe was sold before a birth (#355)", () => {
    renderTab(
      [{ number: "G9001-2101" }],
      [breedings[0], { ...breedings[1], mother_moved: true }],
    );
    expect(
      screen.queryByRole("link", { name: /Lilja × Bruno/ }),
    ).not.toBeInTheDocument();
    // nor is she one of the herd's ongoing pregnancies
    expect(screen.getByText("Inga pågående parningar.")).toBeInTheDocument();
    // the litter's own to-do does not depend on where the doe is
    expect(screen.getByRole("link", { name: /Majros/ })).toBeInTheDocument();
  });

  it("reminds the buyer of a mating taken over, whose doe came late in the gestation (#355)", () => {
    renderTab(undefined, [{ ...breedings[1], mother_moved: true }]);
    expect(
      screen.getByRole("link", { name: /Lilja × Bruno/ }),
    ).toHaveTextContent("Registrera födsel eller ta bort parningen.");
  });

  it("still reminds the seller of a doe sold after she may have littered, without asking to remove the mating (#355)", () => {
    renderTab(
      [{ number: "G9001-2101" }],
      [{ ...breedings[1], mother_moved: false }],
    );
    const row = screen.getByRole("link", { name: /Lilja × Bruno/ });
    expect(row).toHaveTextContent(
      "Registrera födseln om kullen föddes innan hon flyttade. Annars hör kullen till köparen.",
    );
    expect(row).not.toHaveTextContent("ta bort parningen");
    expect(screen.getByText(/Beräknad kull/)).toBeInTheDocument();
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

  it("gives no row for a confirmed count, no roster rows and fewer registered rabbits than the count (#526)", () => {
    renderWith([litter({ individuals: [{}, {}] })]);
    expect(screen.queryByText(/Majros/)).not.toBeInTheDocument();
  });

  it("gives no row when every kit has a fate, whatever is registered", () => {
    renderWith([litter({ individuals: [] })]);
    expect(screen.queryByText(/Majros/)).not.toBeInTheDocument();
  });

  it("asks for the 6-week count when it is missing", () => {
    renderWith([litter({ litter_size6w: null })]);
    expect(
      screen.getByText(/Fyll i antal levande vid 6 veckor/),
    ).toBeInTheDocument();
  });

  it("asks to confirm the 6-week count when it is preliminary", () => {
    renderWith([litter({ litter_size6w_preliminary: true })]);
    expect(
      screen.getByText(/Bekräfta antal levande vid 6 veckor/),
    ).toBeInTheDocument();
  });

  it("names both problems in one row", () => {
    renderWith([litter({ litter_size6w: null, bunnies_undecided: 2 })]);
    expect(
      screen.getByText(
        /Fyll i antal levande vid 6 veckor; 2 ungar i kullistan är obestämda\./,
      ),
    ).toBeInTheDocument();
  });

  it("says how many kits in the roster have no fate", () => {
    renderWith([litter({ bunnies_undecided: 1 })]);
    expect(
      screen.getByText(/1 unge i kullistan är obestämd/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Fyll i antal/)).not.toBeInTheDocument();
  });

  it("is not shown for a litter born over a year ago", () => {
    renderWith([
      litter({
        birth_date: daysAgo(400),
        litter_size6w: null,
      }),
    ]);
    expect(screen.queryByText(/Majros/)).not.toBeInTheDocument();
  });

  it("is shown until the day before the first birthday, also over a leap day", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date(2028, 1, 29, 12, 0)); // 29 Feb 2028, midday
      renderWith([litter({ birth_date: "2027-03-01", litter_size6w: null })]);
      expect(screen.getByText(/Majros/)).toBeInTheDocument();
      cleanup();
      renderWith([litter({ birth_date: "2027-02-28", litter_size6w: null })]);
      expect(screen.queryByText(/Majros/)).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("is not shown before six weeks", () => {
    renderWith([
      litter({
        birth_date: daysAgo(30),
        litter_size6w: null,
      }),
    ]);
    expect(screen.queryByText(/Majros/)).not.toBeInTheDocument();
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

describe("OversiktTab försäljning som köparen begär (#374)", () => {
  const request = {
    id: 7,
    number: "G2-2501",
    name: "Kanel",
    sale_date: "2026-06-01",
    state: "vantar" as const,
    reason: null,
    herd: "G9001",
    holder_name: "Anna Andersson",
    created_at: "2026-06-02T10:00:00+00:00",
    escalated: false,
  };
  const renderWith = (saleRequests: unknown) =>
    render(
      <OversiktTab
        herd={{ herd: "G9001", individuals: [] }}
        breedings={[]}
        herdNumber="G9001"
        genebankId={1}
        saleRequests={saleRequests as any}
        onGoTab={vi.fn()}
        onNewLitter={vi.fn()}
        onNewMating={vi.fn()}
      />,
    );

  it("lets the seller correct the date and approve", async () => {
    sale.approveSaleRequest.mockResolvedValue({
      success: true,
      data: { state: "godkand" },
    });
    renderWith({ to_answer: [request], sent: [] });
    fireEvent.click(
      screen.getByRole("button", {
        name: "G9001 (Anna Andersson) ber dig godkänna försäljningen av G2-2501 Kanel.",
      }),
    );
    const date = screen.getByLabelText(/Säljdatum/, { selector: "input" });
    expect(date).toHaveValue("2026-06-01");
    fireEvent.change(date, { target: { value: "2026-05-20" } });
    fireEvent.click(
      screen.getByRole("button", { name: "Godkänn försäljningen" }),
    );
    await waitFor(() =>
      expect(sale.approveSaleRequest).toHaveBeenCalledWith(
        7,
        "2026-05-20",
        "prod",
        false, // the seller's own answer, not the queue's (#542)
      ),
    );
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it("asks the seller for a date nobody has given (#761)", async () => {
    sale.approveSaleRequest.mockClear();
    sale.saleDateUnknown.mockResolvedValue({
      success: true,
      data: { state: "vantar" },
    });
    const undated = { ...request, sale_date: null };
    renderWith({
      to_answer: [undated],
      sent: [{ ...undated, id: 8, herd: "G2", holder_name: null }],
    });
    expect(
      screen.getByText(
        "G2-2501 Kanel från G2: väntar på svar från säljaren. Säljdatumet är okänt.",
      ),
    ).toBeInTheDocument();
    const row = screen.getByRole("button", {
      name: "G9001 (Anna Andersson) ber dig godkänna försäljningen av G2-2501 Kanel. Säljdatumet är okänt.",
    });
    fireEvent.click(row);
    const date = screen.getByLabelText(/Säljdatum/, { selector: "input" });
    expect(date).toHaveValue("");
    const approve = screen.getByRole("button", {
      name: "Godkänn försäljningen",
    });
    expect(approve).toBeDisabled();
    fireEvent.change(date, { target: { value: "2026-05-20" } });
    expect(approve).toBeEnabled();
    fireEvent.click(
      screen.getByRole("button", { name: "Jag vet inte datumet" }),
    );
    await waitFor(() =>
      expect(sale.saleDateUnknown).toHaveBeenCalledWith(7, "prod"),
    );
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(sale.approveSaleRequest).not.toHaveBeenCalled();
  });

  it("offers no way out of a date the buyer has given, or after a no (#761)", () => {
    const refused = { ...request, sale_date: null, reason: "Inte såld." };
    for (const row of [request, refused]) {
      renderWith({ to_answer: [row], sent: [] });
      fireEvent.click(screen.getByRole("button", { name: /ber dig godkänna/ }));
      expect(
        screen.queryByRole("button", { name: "Jag vet inte datumet" }),
      ).not.toBeInTheDocument();
      cleanup();
    }
  });

  it("asks the seller for a reason before rejecting", async () => {
    sale.rejectSaleRequest.mockResolvedValue({
      success: false,
      error: "Begäran är redan besvarad.",
    });
    renderWith({ to_answer: [request], sent: [] });
    fireEvent.click(screen.getByRole("button", { name: /ber dig godkänna/ }));
    fireEvent.click(screen.getByRole("button", { name: "Avvisa" }));
    const reject = screen.getByRole("button", { name: "Avvisa begäran" });
    expect(reject).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Skäl/), {
      target: { value: "Inte såld" },
    });
    fireEvent.click(reject);
    await waitFor(() =>
      expect(sale.rejectSaleRequest).toHaveBeenCalledWith(
        7,
        "Inte såld",
        "prod",
        false,
      ),
    );
    expect(
      await screen.findByText("Begäran är redan besvarad."),
    ).toBeInTheDocument();
  });

  it("shows the buyer the rabbit and its herd before sending", async () => {
    sale.findSaleRabbit.mockResolvedValue({
      success: true,
      data: { number: "G2-2501", name: "Kanel", herd: "G2" },
    });
    sale.sendSaleRequest.mockResolvedValue({ success: true, data: { id: 8 } });
    renderWith({ to_answer: [], sent: [] });
    fireEvent.click(
      screen.getByRole("button", { name: "Begär en kanin du har köpt" }),
    );
    // the form of a number, not one that looks saved (#444)
    expect(screen.getByLabelText("Individnummer")).toHaveAttribute(
      "placeholder",
      "GXXXX-XXXX",
    );
    fireEvent.change(screen.getByLabelText("Individnummer"), {
      target: { value: "g2-2501" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sök" }));
    expect(
      await screen.findByText("G2-2501 Kanel står i besättning G2."),
    ).toBeInTheDocument();
    expect(sale.findSaleRabbit).toHaveBeenCalledWith(
      "G9001",
      "g2-2501",
      "prod",
    );
    const send = screen.getByRole("button", { name: "Skicka begäran" });
    expect(send).toBeDisabled();
    fireEvent.change(
      screen.getByLabelText(/Säljdatum/, { selector: "input" }),
      {
        target: { value: "2026-06-01" },
      },
    );
    fireEvent.click(send);
    expect(
      await screen.findByText(/Begäran är skickad till G2/),
    ).toBeInTheDocument();
    expect(sale.sendSaleRequest).toHaveBeenCalledWith(
      "G9001",
      "G2-2501",
      "G2",
      "2026-06-01",
      "prod",
    );
  });

  it("lists the buyer's requests, with a rejection's reason", async () => {
    sale.retractSaleRequest.mockResolvedValue({
      success: true,
      data: { state: "atertagen" },
    });
    renderWith({
      to_answer: [],
      sent: [
        { ...request, herd: "G2", holder_name: null },
        {
          ...request,
          id: 9,
          number: "G2-2502",
          name: null,
          herd: "G2",
          state: "avvisad",
          reason: "Inte såld",
        },
      ],
    });
    expect(
      screen.getByText("G2-2501 Kanel från G2: väntar på svar från säljaren."),
    ).toBeInTheDocument();
    expect(
      screen.getByText("G2-2502 från G2: avvisad. Skäl: Inte såld"),
    ).toBeInTheDocument();
    cleanup();
    renderWith({
      to_answer: [{ ...request, id: 10, escalated: true }],
      sent: [{ ...request, herd: "G2", holder_name: null, escalated: true }],
    });
    expect(
      screen.getByText(
        "G2-2501 Kanel från G2: hos genbanksansvarig, som avgör försäljningen.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: /Frågan ligger nu hos genbanksansvarig, men du kan fortfarande svara\./,
      }),
    ).toBeInTheDocument();
    cleanup();
    renderWith({
      to_answer: [],
      sent: [{ ...request, herd: "GX1", holder_name: null, escalated: true }],
    });
    expect(
      screen.getByText(
        "G2-2501 Kanel utanför genbanken: hos genbanksansvarig, som avgör försäljningen.",
      ),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Dra tillbaka" }));
    await waitFor(() =>
      expect(sale.retractSaleRequest).toHaveBeenCalledWith(7, "prod"),
    );
  });
});
