import { describe, it, expect, afterEach, vi } from "vitest";
import {
  render,
  screen,
  cleanup,
  fireEvent,
  act,
} from "@testing-library/react";
import { useBackStep } from "@/hooks/useBackStep";

function Dialog({ onBack }: { onBack: () => boolean }) {
  const leave = useBackStep(onBack);
  return (
    <button type="button" onClick={leave}>
      Stäng
    </button>
  );
}

const landed = () =>
  act(() => new Promise((resolve) => setTimeout(resolve, 20)));

afterEach(cleanup);

describe("useBackStep", () => {
  it("lets an earlier dialog's late Back pass the next one (Registrera en till)", async () => {
    const first = vi.fn(() => false);
    const next = vi.fn(() => false);
    const { rerender } = render(<Dialog key="a" onBack={first} />);
    // the first dialog leaves, and the next kit's opens before that history.back() has landed
    fireEvent.click(screen.getByRole("button", { name: "Stäng" }));
    rerender(<Dialog key="b" onBack={next} />);
    await landed();
    expect(first).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
    expect(window.history.state?.backStep).toBe(true); // the next one still has its entry

    // the breeder's own Back reaches it
    act(() => window.history.back());
    await landed();
    expect(next).toHaveBeenCalledOnce();
  });
});
