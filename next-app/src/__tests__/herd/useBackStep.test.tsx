import React from "react";
import { describe, it, expect, afterEach, vi } from "vitest";
import {
  render,
  screen,
  cleanup,
  fireEvent,
  act,
} from "@testing-library/react";
import { BackStep, useBackStep } from "@/hooks/useBackStep";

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
  it.each([false, true])(
    "lets an earlier dialog's late Back pass the next one (Registrera en till; Next rewrote the entry: %s)",
    async (rewritten) => {
      const first = vi.fn(() => false);
      const next = vi.fn(() => false);
      const { rerender } = render(<Dialog key="a" onBack={first} />);
      // the save's revalidatePath: Next writes its own state on the entry, without the flag
      if (rewritten) window.history.replaceState({ __NA: true }, "");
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
    },
  );

  it("stays on the kullista when the next dialog closes before the late Back lands", async () => {
    window.history.pushState({ kullista: true }, "");
    const { rerender } = render(<Dialog key="a" onBack={() => false} />);
    window.history.replaceState({ __NA: true }, ""); // the save's revalidatePath, as above
    fireEvent.click(screen.getByRole("button", { name: "Stäng" }));
    rerender(<Dialog key="b" onBack={() => false} />);
    fireEvent.click(screen.getByRole("button", { name: "Stäng" }));
    await landed();
    expect(window.history.state?.kullista).toBe(true); // the next one had no entry yet: not past the page
  });
});

describe("BackStep", () => {
  const Page = ({
    open,
    navigating,
  }: {
    open: boolean;
    navigating?: React.RefObject<boolean>;
  }) => open && <BackStep onBack={() => false} navigating={navigating} />;

  it("takes its entry back when the dialog closes, but not when the page is on its way elsewhere (#676)", async () => {
    window.history.pushState({ page: true }, "");
    const { rerender } = render(<Page open />);
    expect(window.history.state?.backStep).toBe(true);
    rerender(<Page open={false} />);
    await landed();
    expect(window.history.state?.page).toBe(true);

    const navigating = { current: false };
    rerender(<Page open navigating={navigating} />);
    navigating.current = true; // router.replace has been called, and lands after the dialog has closed
    rerender(<Page open={false} navigating={navigating} />);
    window.history.replaceState({ next: true }, "");
    await landed();
    expect(window.history.state?.next).toBe(true);
    expect(navigating.current).toBe(false);
  });
});
