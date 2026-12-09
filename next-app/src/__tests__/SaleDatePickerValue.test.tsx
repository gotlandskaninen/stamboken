import "@testing-library/jest-dom/vitest";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { renderWithPickers as render } from "./withPickers";
import { SaleDatePicker } from "@/components/individual/SaleDatePicker";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const input = () =>
  screen.getByLabelText(/Säljdatum/, { selector: "input" }) as HTMLInputElement;
const LATER = "Säljdatumet kan inte vara senare än i dag.";

describe("SaleDatePicker (modern-web 451-1, Codex 2026-12-09)", () => {
  it("sends no date after today, and says why", () => {
    const changed = vi.fn();
    render(<SaleDatePicker value="" onChange={changed} />);
    fireEvent.change(input(), { target: { value: "2099-01-01" } });
    expect(changed).toHaveBeenLastCalledWith("");
    expect(screen.getByText(LATER)).toBeInTheDocument();
  });

  it("takes today's date after Stockholm's midnight, the form open since before (Codex 2026-12-09)", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-09T22:59:00Z")); // 23.59 in Stockholm
    const changed = vi.fn();
    render(<SaleDatePicker value="" onChange={changed} />);
    vi.setSystemTime(new Date("2026-12-09T23:00:30Z")); // 00.00, the 10th
    fireEvent.change(input(), { target: { value: "2026-12-10" } });
    expect(changed).toHaveBeenLastCalledWith("2026-12-10");
  });

  it("takes a date from outside whole: the refused one and its text go", () => {
    let set: (value: string) => void = () => {};
    const sent: string[] = [];
    function Parent() {
      const [value, setValue] = useState("");
      set = setValue;
      return (
        <SaleDatePicker
          value={value}
          onChange={(next) => {
            sent.push(next);
            setValue(next);
          }}
        />
      );
    }
    render(<Parent />);
    fireEvent.change(input(), { target: { value: "2099-01-01" } });
    expect(screen.getByText(LATER)).toBeInTheDocument();
    act(() => set("2020-05-01")); // "Fyll i från fotot"
    expect(input().value).toBe("2020-05-01");
    expect(screen.queryByText(LATER)).toBeNull();
    act(() => set("")); // the reading gone
    expect(input().value).toBe("");
    expect(sent).toEqual([""]); // what was shown is what the parent has
  });
});
