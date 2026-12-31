import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { ThemeProvider, createTheme } from "@mui/material/styles";
import "@/i18n";
import {
  LitterRegistrationForm,
  type LitterPrefill,
} from "@/components/herd/LitterRegistrationForm";

vi.mock("@/lib/mode-context", () => ({ useMode: () => "prod" }));
vi.mock("@/components/herd/useFirstLitter", () => ({
  useFirstLitter: () => ({ field: null, waiting: false }),
}));
vi.mock("@/redux/api/apiSlice", async () => ({
  ...(await vi.importActual<object>("@/redux/api/apiSlice")),
  useFetchIndividualsQuery: () => ({
    currentData: {
      items: [],
      total_count: 0,
      page: 1,
      per_page: 20,
      total_pages: 0,
    },
    isFetching: false,
  }),
}));

const KEY = "herdbook-litter-form-prod-G1";
const prefill: LitterPrefill = {
  mother: { number: "G1-2102", name: "Lisa" },
  father: { number: "G1-2005", name: "Bosse" },
  birthDate: "2026-02-10",
  totalBorn: 5,
  matingId: 33,
};
const show = (
  p: LitterPrefill | null,
  onSubmit = vi.fn(async (_d: object) => true),
) => {
  render(
    <ThemeProvider theme={createTheme()}>
      <LitterRegistrationForm
        herdId="G1"
        onSubmit={onSubmit}
        onCancel={() => {}}
        prefill={p}
      />
    </ThemeProvider>,
  );
  return onSubmit;
};
const save = () =>
  fireEvent.click(screen.getByRole("button", { name: /Registrera kull/i }));

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe("LitterRegistrationForm prefilled from a link (#484)", () => {
  it("is filled in and saves on the named open mating", async () => {
    const onSubmit = show(prefill);
    expect(
      (screen.getByLabelText(/Antal födda/) as HTMLInputElement).value,
    ).toBe("5");
    save();
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.calls[0][0]).toMatchObject({
      mother: "G1-2102",
      father: "G1-2005",
      birthDate: "2026-02-10",
      totalBorn: 5,
      matingId: 33,
    });
    expect(screen.queryByText(/påbörjat utkast/)).toBeNull();
  });

  it("wins over a draft of another litter and says so", () => {
    localStorage.setItem(
      KEY,
      JSON.stringify({
        motherNumber: "G1-9999",
        motherName: "Annan",
        totalBorn: "3",
      }),
    );
    show(prefill);
    expect(
      screen.getByText(/Ett påbörjat utkast av en annan kull ersattes/),
    ).toBeTruthy();
    expect(
      (screen.getByLabelText(/Antal födda/) as HTMLInputElement).value,
    ).toBe("5");
  });

  it("is silent when the draft is the same litter, and a form without a link keeps its draft", () => {
    localStorage.setItem(
      KEY,
      JSON.stringify({
        motherNumber: "G1-2102",
        motherName: "Lisa",
        fatherNumber: "G1-2005",
        fatherName: "Bosse",
        totalBorn: "5",
      }),
    );
    show(prefill);
    expect(screen.queryByText(/påbörjat utkast/)).toBeNull();
    cleanup();
    localStorage.setItem(KEY, JSON.stringify({ totalBorn: "7" }));
    show(null);
    expect(
      (screen.getByLabelText(/Antal födda/) as HTMLInputElement).value,
    ).toBe("7");
  });
});
