import React from "react";
import { describe, it, expect, afterEach, vi } from "vitest";
import {
  render,
  screen,
  cleanup,
  fireEvent,
  act,
} from "@testing-library/react";
import { BackStep, leavePage, useBackStep } from "@/hooks/useBackStep";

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

  it.each([
    ["a link to another page", "/alla-kaniner", {}, true],
    ["a link in a new tab", "/alla-kaniner", { ctrlKey: true }, false],
    ["a link on the same page", "#historik", {}, false],
    ["a menu that calls router.push", leavePage, {}, true],
    [
      "a new address",
      () => fireEvent(window, new Event("beforeunload")),
      {},
      true,
    ],
  ])(
    "takes no entry back after %s, when the page is leaving",
    async (_, go, keys, stays) => {
      window.history.pushState({ page: true }, "");
      const view = (open: boolean) => (
        <>
          <a
            href={typeof go === "string" ? go : "#"}
            onClick={(event) => event.preventDefault()}
          >
            Länk
          </a>
          <Page open={open} />
        </>
      );
      const { rerender } = render(view(true));
      if (typeof go === "string")
        fireEvent.click(screen.getByRole("link"), keys);
      else go();
      rerender(view(false));
      await landed();
      expect(!!window.history.state?.backStep).toBe(stays);

      // the next dialog takes its entry back as usual
      window.history.pushState({ page: true }, "");
      rerender(view(true));
      rerender(view(false));
      await landed();
      expect(window.history.state?.page).toBe(true);
    },
  );

  it("a mail link does not hide that a page is already on its way", async () => {
    const { rerender } = render(
      <>
        <a href="mailto:x@example.com" onClick={(e) => e.preventDefault()}>
          Mejl
        </a>
        <Page open />
      </>,
    );
    leavePage();
    fireEvent.click(screen.getByRole("link"));
    fireEvent(window, new Event("beforeunload"));
    await landed();
    rerender(<Page open={false} />);
    await landed();
    expect(window.history.state?.backStep).toBe(true);
  });

  it.each(["a mail link", "Back while the new page loads"])(
    "the page stays after %s: closing the dialog takes the entry",
    async (how) => {
      window.history.pushState({ page: true }, "");
      const onBack = vi.fn(() => true); // the dialog asks before it closes
      const view = (open: boolean) => (
        <>
          <a
            href={how === "a mail link" ? "mailto:x@example.com" : "/annan"}
            onClick={(event) => event.preventDefault()}
          >
            Länk
          </a>
          {open && <BackStep onBack={onBack} />}
        </>
      );
      const { rerender } = render(view(true));
      fireEvent.click(screen.getByRole("link"));
      if (how === "a mail link") fireEvent(window, new Event("beforeunload"));
      else act(() => window.history.back());
      await landed();
      expect(window.history.state?.backStep).toBe(true);
      rerender(view(false));
      await landed();
      expect(window.history.state?.page).toBe(true);
    },
  );
});
