import React from "react";
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import "@/i18n";
import { HerdHistorySection } from "@/components/individual/HerdHistorySection";
import type {
  HerdRef,
  HerdTrackingHistory,
  HerdTrackingPeriod,
  HerdTrackingRow,
} from "@/lib/herdTracking";

afterEach(cleanup);

const herd = (code: string, name: string | null, outside = false): HerdRef => ({
  id: 1,
  herd: code,
  herd_name: name,
  outside_genebank: outside,
  label: outside ? "Såld utanför genbanken" : name ? `${code} – ${name}` : code,
});

const row = (over: Partial<HerdTrackingRow>): HerdTrackingRow => ({
  id: 1,
  date: "2024-01-01",
  kind: "BIRTH",
  herd: herd("G1274", "Lundbergs"),
  from_herd: null,
  voided_at: null,
  voided_reason: null,
  voided_operation_id: null,
  operation_id: "op",
  created_at: "2024-01-01T10:00:00+00:00",
  confirmed: null,
  notes: null,
  buyer: null,
  can_void: false,
  can_undo_sale: false,
  can_undo_operation: false,
  report: null,
  ...over,
});

const history = (
  over: Partial<HerdTrackingHistory> = {},
): HerdTrackingHistory => ({
  individual: { id: 7, number: "G1274-2401" },
  viewer: { can_manage: false },
  death_report: null,
  rows: [
    row({
      id: 4,
      date: "2025-09-30",
      kind: "TRANSFER",
      herd: herd("GX1", "Utanför", true),
      can_void: true,
    }),
    row({
      id: 3,
      date: "2025-06-01",
      kind: "TRANSFER",
      herd: herd("G1300", "Erikssons"),
      voided_at: "2025-06-02T08:00:00+00:00",
      voided_reason: "Fel köpare",
    }),
    row({ id: 2, date: "2025-01-15", kind: "ATTESTATION" }),
    row({ id: 1 }),
  ],
  periods: [
    {
      herd: herd("G1274", "Lundbergs"),
      from_date: "2024-01-01",
      to_date: "2025-09-30",
      start_kind: "BIRTH",
      start_row_id: 1,
      attestation_ids: [2],
    },
    {
      herd: herd("GX1", "Utanför", true),
      from_date: "2025-09-30",
      to_date: null,
      start_kind: "TRANSFER",
      start_row_id: 4,
      attestation_ids: [],
    },
  ],
  ...over,
});

describe("HerdHistorySection", () => {
  // The dates carry non-breaking hyphens
  const sentences = () =>
    screen
      .getAllByTestId("ht-period")
      .map((period) => period.textContent?.replace(/\u2011/g, "-"));
  const period = (over: Partial<HerdTrackingPeriod>): HerdTrackingPeriod => ({
    herd: herd("G1274", "Lundbergs"),
    from_date: "2024-01-01",
    to_date: null,
    start_kind: "BIRTH",
    start_row_id: 1,
    attestation_ids: [],
    ...over,
  });
  const moved = (from: HerdRef, to: HerdRef) =>
    history({
      periods: [
        period({ herd: from, to_date: "2026-08-02" }),
        period({
          herd: to,
          from_date: "2026-08-02",
          start_kind: "TRANSFER",
          start_row_id: 2,
        }),
      ],
    });

  it("a sale entered as a correction is still a sale", () => {
    const gone = history();
    gone.periods[1].start_kind = "CORRECTION";
    render(<HerdHistorySection history={gone} />);
    expect(sentences()[0]).toBe("Såld utanför genbankenSåldes 2025-09-30.");
  });

  it("does not call a rabbit sold that came from outside the genebank", () => {
    render(
      <HerdHistorySection
        history={history({
          periods: [period({ herd: herd("GX1", "Utanför", true) })],
        })}
      />,
    );
    expect(sentences()).toEqual(["Utanför genbankenFrån 2024-01-01."]);
  });

  it("tells where the rabbit has lived in sentences, newest first, the outside without a link", () => {
    render(<HerdHistorySection history={history()} />);
    expect(sentences()).toEqual([
      "Såld utanför genbankenSåldes 2025-09-30.",
      "G1274 – LundbergsFödd här 2024-01-01. Såldes härifrån 2025-09-30. 1 årsrapport.",
    ]);
    expect(screen.getAllByRole("link")).toHaveLength(1);
  });

  it("says where a moved rabbit came from and links both herds; a name that is only a dash is none (#676)", () => {
    render(
      <HerdHistorySection
        history={moved(herd("G1909", "Allans"), herd("G2009", "-"))}
      />,
    );
    expect(sentences()).toEqual([
      "G2009Bor här nuKom hit 2026-08-02 från G1909 – Allans.",
      "G1909 – AllansFödd här 2024-01-01. Flyttade härifrån 2026-08-02.",
    ]);
    expect(
      screen
        .getAllByRole("link")
        .map((link) => [link.textContent, link.getAttribute("href")]),
    ).toEqual([
      ["G2009", "/stamboken/min-besattning?herd=G2009"],
      ["G1909 – Allans", "/stamboken/min-besattning?herd=G1909"],
    ]);
  });

  it("does not name who had the rabbit outside the genebank", () => {
    render(
      <HerdHistorySection
        history={moved(herd("GX1", "Annas", true), herd("G2009", null))}
      />,
    );
    expect(sentences()[0]).toBe(
      "G2009Bor här nuKom hit 2026-08-02 från en ägare utanför genbanken.",
    );
  });

  it.each([
    ["a known day", "2024-08-01", "Född här 2024-01-01. Dog 2024-08-01."],
    ["an unknown day", null, "Född här 2024-01-01."],
  ])("a rabbit that died on %s lives nowhere now", (_, deathDate, text) => {
    render(
      <HerdHistorySection
        history={history({ periods: [period({})] })}
        dead
        deathDate={deathDate}
      />,
    );
    expect(sentences()).toEqual([`G1274 – Lundbergs${text}`]);
  });

  it.each([
    ["CORRECTION" as const, "Här från 2024-01-01."],
    ["ATTESTATION" as const, "Rapporterad här 2024-01-01."],
    ["TRANSFER" as const, "Kom hit 2024-01-01."],
  ])(
    "a first period that begins with %s says only what is known",
    (kind, text) => {
      render(
        <HerdHistorySection
          history={history({ periods: [period({ start_kind: kind })] })}
        />,
      );
      expect(sentences()).toEqual([`G1274 – LundbergsBor här nu${text}`]);
    },
  );

  it("'Visa alla händelser' lists rows in the server's order and hides voided rows for owners", () => {
    render(<HerdHistorySection history={history()} />);
    fireEvent.click(
      screen.getByRole("button", { name: "Visa alla händelser" }),
    );
    const rows = screen.getAllByTestId("ht-row");
    expect(rows.map((r) => r.textContent?.slice(0, 10))).toEqual([
      "2025-09-30",
      "2025-01-15",
      "2024-01-01",
    ]);
    expect(screen.queryByText("Fel köpare")).toBeNull();
    fireEvent.click(screen.getByLabelText("Visa ångrade"));
    expect(screen.getByText("Fel köpare")).toBeDefined();
    expect(screen.getByText("Ångrad")).toBeDefined();
  });

  it("shows voided rows by default for managers", () => {
    render(
      <HerdHistorySection
        history={history({ viewer: { can_manage: true } })}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Visa alla händelser" }),
    );
    expect(screen.getByText("Fel köpare")).toBeDefined();
  });

  it("never re-sorts a same-day TRANSFER + replacing BIRTH", () => {
    const sameDay = history({
      rows: [
        row({
          id: 10,
          date: "2024-03-01",
          kind: "TRANSFER",
          herd: herd("G1300", "Erikssons"),
        }),
        row({ id: 11, date: "2024-03-01", kind: "BIRTH" }),
      ],
    });
    render(<HerdHistorySection history={sameDay} />);
    fireEvent.click(
      screen.getByRole("button", { name: "Visa alla händelser" }),
    );
    const rows = screen.getAllByTestId("ht-row");
    expect(rows[0].textContent).toContain("Flytt");
    expect(rows[1].textContent).toContain("Född");
  });

  it("marks unconfirmed Phase 10 transfers", () => {
    render(
      <HerdHistorySection
        history={history({
          rows: [row({ kind: "TRANSFER", confirmed: false })],
        })}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Visa alla händelser" }),
    );
    expect(screen.getByText("ej bekräftad")).toBeDefined();
  });

  it("shows the buyer's name and town only when the API returns them", () => {
    const outside = {
      kind: "TRANSFER" as const,
      herd: herd("GX1", null, true),
    };
    const buyer = { id: 3, name: "Anna Köpare", town: "Visby" };
    const { rerender } = render(
      <HerdHistorySection history={history({ rows: [row(outside)] })} />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Visa alla händelser" }),
    );
    expect(screen.queryByText(/Köpare:/)).toBeNull();
    rerender(
      <HerdHistorySection
        history={history({ rows: [row({ ...outside, buyer })] })}
      />,
    );
    expect(screen.getByText("Köpare: Anna Köpare, Visby")).toBeDefined();
  });

  it("offers Ångra only where the server allows it", () => {
    const onVoid = vi.fn();
    render(<HerdHistorySection history={history()} onVoid={onVoid} />);
    fireEvent.click(
      screen.getByRole("button", { name: "Visa alla händelser" }),
    );
    const buttons = screen.getAllByRole("button", { name: "Ångra" });
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0]);
    expect(onVoid).toHaveBeenCalledWith(expect.objectContaining({ id: 4 }));
  });

  it("links an active row a report wrote to Ändra i årsrapporten, not Ångra", () => {
    const h = history();
    h.rows[0] = {
      ...h.rows[0],
      can_void: false,
      report: { herd: "G1", year: 2025 },
    };
    h.rows[1] = { ...h.rows[1], report: { herd: "G1", year: 2024 } }; // voided: no link
    render(<HerdHistorySection history={h} onVoid={vi.fn()} />);
    fireEvent.click(
      screen.getByRole("button", { name: "Visa alla händelser" }),
    );
    const links = screen.getAllByRole("link", { name: "Ändra i årsrapporten" });
    expect(links).toHaveLength(1);
    expect(links[0].getAttribute("href")).toBe("/stamboken/arsrapport/G1/2025");
    expect(screen.queryByRole("button", { name: "Ångra" })).toBeNull();
  });

  it("shows 'Rätta historiken' only to managers", () => {
    const onCorrect = vi.fn();
    const { rerender } = render(
      <HerdHistorySection history={history()} onCorrect={onCorrect} />,
    );
    expect(
      screen.queryByRole("button", { name: "Rätta historiken" }),
    ).toBeNull();
    rerender(
      <HerdHistorySection
        history={history({ viewer: { can_manage: true } })}
        onCorrect={onCorrect}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Rätta historiken" }));
    expect(onCorrect).toHaveBeenCalled();
  });

  it("handles a failed fetch and an empty history", () => {
    const { rerender } = render(<HerdHistorySection history={null} />);
    expect(
      screen.getByText("Besättningshistoriken kunde inte hämtas."),
    ).toBeDefined();
    rerender(
      <HerdHistorySection history={history({ rows: [], periods: [] })} />,
    );
    expect(
      screen.getByText("Ingen besättningshistorik registrerad."),
    ).toBeDefined();
  });

  it("keeps 'Rätta historiken' for managers when there is no history yet", () => {
    const onCorrect = vi.fn();
    const empty = { rows: [], periods: [] };
    const { rerender } = render(
      <HerdHistorySection history={history(empty)} onCorrect={onCorrect} />,
    );
    expect(
      screen.queryByRole("button", { name: "Rätta historiken" }),
    ).toBeNull();
    rerender(
      <HerdHistorySection
        history={history({ ...empty, viewer: { can_manage: true } })}
        onCorrect={onCorrect}
      />,
    );
    expect(
      screen.getByText("Ingen besättningshistorik registrerad."),
    ).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Rätta historiken" }));
    expect(onCorrect).toHaveBeenCalled();
  });

  it("shows the empty text when every row is hidden as voided", () => {
    const voided = history({
      rows: [
        row({
          id: 1,
          voided_at: "2025-06-02T08:00:00+00:00",
          voided_reason: "Fel",
        }),
      ],
    });
    render(<HerdHistorySection history={voided} />);
    fireEvent.click(
      screen.getByRole("button", { name: "Visa alla händelser" }),
    );
    expect(screen.queryAllByTestId("ht-row")).toHaveLength(0);
    expect(
      screen.getByText("Ingen besättningshistorik registrerad."),
    ).toBeDefined();
    fireEvent.click(screen.getByLabelText("Visa ångrade"));
    expect(screen.getAllByTestId("ht-row")).toHaveLength(1);
  });

  it("shows a buyer who is a member by name, or as a member only (#507)", () => {
    const sale = (buyer: HerdTrackingRow["buyer"]) =>
      history({
        rows: [
          row({
            id: 4,
            date: "2025-09-30",
            kind: "TRANSFER",
            herd: herd("GX1", "Utanför", true),
            buyer,
          }),
        ],
      });
    const { unmount } = render(
      <HerdHistorySection
        history={sale({ member: true, name: "Anna Testsson" })}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Visa alla händelser" }),
    );
    expect(screen.getByText("Köpt av medlemmen Anna Testsson")).toBeDefined();
    unmount();
    render(<HerdHistorySection history={sale({ member: true, name: null })} />);
    fireEvent.click(
      screen.getByRole("button", { name: "Visa alla händelser" }),
    );
    expect(screen.getByText("Köpt av en medlem")).toBeDefined();
  });
});
