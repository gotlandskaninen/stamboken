import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const getBoughtRabbits = vi.fn();
const moveBoughtRabbits = vi.fn();
const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("@/lib/mode-context", () => ({ useMode: () => "prod" }));
vi.mock(
  "@/app/(app)/stamboken/(dashboard)/min-besattning/boughtRabbitsActions",
  () => ({
    getBoughtRabbits: (...a: unknown[]) => getBoughtRabbits(...a),
    moveBoughtRabbits: (...a: unknown[]) => moveBoughtRabbits(...a),
  }),
);

import { BoughtRabbitsCard } from "@/app/(app)/stamboken/(dashboard)/min-besattning/BoughtRabbitsCard";

afterEach(() => {
  cleanup();
  getBoughtRabbits.mockReset();
  moveBoughtRabbits.mockReset();
  refresh.mockReset();
});

const rabbit = (number: string, name: string | null = null) => ({
  number,
  name,
  genebank: "Gotland",
  bought_on: "2026-12-07",
  herd: "G2",
  move_date: "2026-12-10",
});
const answer = (...rabbits: object[]) =>
  getBoughtRabbits.mockResolvedValue({ success: true, rabbits });

describe("the question about bought rabbits (#507)", () => {
  it("shows nothing without waiting rabbits", async () => {
    answer();
    const { container } = render(<BoughtRabbitsCard />);
    await vi.waitFor(() => expect(getBoughtRabbits).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it("asks in the singular for one rabbit and lists it", async () => {
    answer(rabbit("G1-2111", "Pelle"));
    render(<BoughtRabbitsCard />);
    expect(
      await screen.findByText(
        "Du har 1 köpt kanin som väntar. Flytta den till din besättning?",
      ),
    ).toBeVisible();
    expect(
      screen.getByText(/G1-2111 Pelle: till G2, 2026-12-10/),
    ).toBeVisible();
  });

  it("asks in the plural and sends the numbers, then says it is done and reloads", async () => {
    answer(rabbit("G1-2111"), rabbit("G1-2112"));
    moveBoughtRabbits.mockResolvedValue({
      success: true,
      rabbits: [rabbit("G1-2111"), rabbit("G1-2112")],
    });
    render(<BoughtRabbitsCard />);
    expect(
      await screen.findByText(
        "Du har 2 köpta kaniner som väntar. Flytta dem till din besättning?",
      ),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Flytta till G2" }));
    expect(
      await screen.findByText("2 kaniner är flyttade till din besättning."),
    ).toBeVisible();
    expect(moveBoughtRabbits).toHaveBeenCalledWith(
      ["G1-2111", "G1-2112"],
      "prod",
    );
    expect(refresh).toHaveBeenCalled();
  });

  it("shows a refusal in the box and keeps the question", async () => {
    answer(rabbit("G1-2111"));
    moveBoughtRabbits.mockResolvedValue({
      success: false,
      error: "Kaninen väntar inte.",
    });
    render(<BoughtRabbitsCard />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Flytta till G2" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Kaninen väntar inte.",
    );
    expect(refresh).not.toHaveBeenCalled();
  });

  it("hides the box on 'Inte nu' and saves nothing", async () => {
    answer(rabbit("G1-2111"));
    const { container } = render(<BoughtRabbitsCard />);
    fireEvent.click(await screen.findByRole("button", { name: "Inte nu" }));
    expect(container).toBeEmptyDOMElement();
    expect(moveBoughtRabbits).not.toHaveBeenCalled();
  });
});
