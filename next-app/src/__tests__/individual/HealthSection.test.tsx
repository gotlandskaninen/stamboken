import React from "react";
import { describe, it, expect, afterEach } from "vitest";
import {
  render,
  screen,
  cleanup,
  fireEvent,
  within,
} from "@testing-library/react";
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
  it("labels hull in the history as on the paper form", () => {
    const individual = {
      weights: [],
      bodyfat: [
        { date: "2024-03-15", bodyfat: "low" },
        { date: "2023-09-01", bodyfat: "high" },
      ],
    } as unknown as Individual;
    renderWithTheme(<HealthSection individual={individual} />);
    fireEvent.click(screen.getByText("Visa alla mätvärden"));
    const history = screen.getByText("Alla hullbedömningar")
      .nextElementSibling as HTMLElement;
    expect(within(history).getByText("Mager")).toBeDefined();
    expect(within(history).getByText("Fet")).toBeDefined();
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
