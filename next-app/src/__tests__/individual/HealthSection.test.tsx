import React from "react";
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { ThemeProvider, createTheme } from "@mui/material/styles";
import "@/i18n";
import { HealthSection } from "@/components/individual/HealthSection";
import type { Individual } from "@/redux/api/apiSlice";

const theme = createTheme();

function renderWithTheme(ui: React.ReactElement) {
  return render(<ThemeProvider theme={theme}>{ui}</ThemeProvider>);
}

const mockIndividual = {
  weights: [
    { date: "2024-03-15", weight: 3.2 },
    { date: "2023-09-01", weight: 2.8 },
  ],
  bodyfat: [{ date: "2024-03-15", bodyfat: "normal" as const }],
  inbreeding: "8.20",
  MK: "4.10",
} as Individual;

afterEach(cleanup);

describe("HealthSection", () => {
  it("has the weight and hull of a day on one row, newest first (drift #235)", () => {
    const individual = {
      weights: [
        { date: "2022-12-31", weight: 3.6 },
        { date: "2024-06-01", weight: 2.8 },
        { date: "2023-12-31", weight: 3 },
      ],
      bodyfat: [
        { date: "2022-12-31", bodyfat: "high" },
        { date: "2024-06-01", bodyfat: "low" },
      ],
    } as unknown as Individual;
    renderWithTheme(<HealthSection individual={individual} />);
    fireEvent.click(
      screen.getByRole("button", { name: "Visa alla mätvärden" }),
    );
    expect(
      screen
        .getAllByRole("row")
        .map((row) => [...row.children].map((cell) => cell.textContent)),
    ).toEqual([
      ["Datum", "Vikt", "Hull"],
      ["2024-06-01", "2.8 kg", "Mager"],
      ["2023-12-31", "3 kg", ""],
      ["2022-12-31", "3.6 kg", "Fet"],
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Dölj mätvärdena" }));
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("shows expand button when history exists", () => {
    renderWithTheme(<HealthSection individual={mockIndividual} />);
    expect(screen.getByText("Visa alla mätvärden")).toBeDefined();
  });

  it("is silent when there is nothing earlier than the latest", () => {
    const { container } = render(
      <HealthSection
        individual={
          {
            weights: [{ date: "2024-03-15", weight: 3.2 }],
            bodyfat: null,
          } as unknown as Individual
        }
      />,
    );
    expect(container.textContent).toBe("");
  });
});
