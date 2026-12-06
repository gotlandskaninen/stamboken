import { describe, it, expect, afterEach, vi, beforeAll } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { SalesCertificateDialog } from "@/components/individual/SalesCertificateDialog";

const mode = vi.hoisted(() => ({ value: "prod" }));
const herdQuery = vi.hoisted(() => vi.fn());
vi.mock("@/lib/mode-context", () => ({ useMode: () => mode.value }));
vi.mock("@/redux/api/apiSlice", () => ({ useFetchHerdQuery: herdQuery }));

beforeAll(async () => {
  await import("@/i18n");
});

afterEach(() => {
  cleanup();
  mode.value = "prod";
  herdQuery.mockReset();
});

const RABBITS = [
  { number: "G1-2112", name: "Saga", alive: true },
  { number: "G1-2111", name: "Majken", alive: true },
  { number: "G1-2010", name: "Borta", alive: false },
];

function open() {
  herdQuery.mockReturnValue({
    data: { individuals: RABBITS },
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  });
  render(
    <SalesCertificateDialog
      open
      onClose={vi.fn()}
      herd="G1"
      individualNumber="G1-2112"
    />,
  );
}

const href = () =>
  screen
    .getByRole("link", { name: "Ladda ner försäljningsbevis (PDF)" })
    .getAttribute("href");
const checked = (label: string) =>
  (screen.getByLabelText(label) as HTMLInputElement).checked;

describe("SalesCertificateDialog", () => {
  it("lists the herd's living rabbits and starts from the one it was opened from", () => {
    open();
    expect(herdQuery).toHaveBeenCalledWith("G1", { skip: false });
    expect(checked("G1-2111 Majken")).toBe(false);
    expect(checked("G1-2112 Saga")).toBe(true);
    expect(screen.queryByLabelText("G1-2010 Borta")).toBeNull();
    expect(href()).toBe("/api/v2/forsaljningsbevis.pdf?nummer=G1-2112");
  });

  it("puts several rabbits for one buyer on one download, in the list's order", () => {
    open();
    fireEvent.click(screen.getByLabelText("G1-2111 Majken"));
    expect(href()).toBe(
      "/api/v2/forsaljningsbevis.pdf?nummer=G1-2111&nummer=G1-2112",
    );
  });

  it("offers no download when no rabbit is chosen", () => {
    open();
    fireEvent.click(screen.getByLabelText("G1-2112 Saga"));
    expect(screen.queryByRole("link")).toBeNull();
    const button = screen.getByRole("button", {
      name: "Ladda ner försäljningsbevis (PDF)",
    }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
  });

  it("says that a buyer who uses Stamboken needs no certificate", () => {
    open();
    screen.getByText(/Använder köparen Stamboken behövs inget bevis/);
  });

  it("sends the test environment to the real Stamboken", () => {
    mode.value = "demo";
    open();
    expect(herdQuery).toHaveBeenCalledWith("G1", { skip: true });
    expect(screen.queryByRole("link")).toBeNull();
    screen.getByText(/i den riktiga Stamboken, inte i testmiljön/);
  });
});
