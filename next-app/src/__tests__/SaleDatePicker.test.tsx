import "@testing-library/jest-dom/vitest";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { renderWithPickers as render } from "./withPickers";

// A phone: without (pointer: fine) the picker is the mobile one, a dialog. Before the imports: MUI reads it then.
vi.hoisted(() => {
  window.matchMedia = ((media: string) => ({
    matches: false,
    media,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  })) as unknown as typeof window.matchMedia;
});

import { SaleDatePicker } from "@/components/individual/SaleDatePicker";

describe("SaleDatePicker on a phone", () => {
  it("closes the calendar on the day picked (Codex 2026-12-06)", async () => {
    // Its action bar has only Idag: kept open, the one button left would replace the day picked.
    const onChange = vi.fn();
    render(<SaleDatePicker value="" onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Choose date" }));
    const calendar = await screen.findByRole("dialog");
    fireEvent.click(within(calendar).getByRole("gridcell", { name: "1" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(onChange).toHaveBeenLastCalledWith(
      expect.stringMatching(/^\d{4}-\d{2}-01$/),
    );
  });
});
