import React from "react";
import { describe, it, expect, afterEach, vi } from "vitest";
import {
  render,
  screen,
  cleanup,
  fireEvent,
  act,
} from "@testing-library/react";
import {
  afterBackStep,
  BackStep,
  leavePage,
  useBackStep,
} from "@/hooks/useBackStep";
import { BackDialog } from "@/components/BackDialog";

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

const browserBack = async () => {
  act(() => window.history.back());
  await landed();
};

describe("BackDialog (#689)", () => {
  function Page({ busy = false }: { busy?: boolean }) {
    const [open, setOpen] = React.useState(false);
    const [inner, setInner] = React.useState(false);
    return (
      <>
        <button type="button" onClick={() => setOpen(true)}>
          Öppna
        </button>
        <BackDialog
          open={open}
          onClose={busy ? undefined : () => setOpen(false)}
          transitionDuration={0}
        >
          <button type="button" onClick={() => setInner(true)}>
            En till
          </button>
          <button type="button" onClick={() => setOpen(false)}>
            Avbryt
          </button>
          <button
            type="button"
            onClick={() => {
              setInner(false);
              setOpen(false);
            }}
          >
            Stäng båda
          </button>
          <BackDialog
            open={inner}
            onClose={() => setInner(false)}
            transitionDuration={0}
          >
            <p>Inre rutan</p>
            <button type="button" onClick={() => setInner(false)}>
              Stäng inre
            </button>
            <button
              type="button"
              onClick={() => {
                setInner(false);
                setOpen(false);
              }}
            >
              Spara båda
            </button>
          </BackDialog>
        </BackDialog>
      </>
    );
  }
  const click = async (name: string) => {
    fireEvent.click(screen.getByRole("button", { name }));
    await landed();
  };
  const onPage = () => window.history.state?.page === true;
  const start = async (busy?: boolean) => {
    window.history.pushState({ page: true }, "");
    render(<Page busy={busy} />);
    await click("Öppna");
    expect(onPage()).toBe(false);
  };

  it("Back closes the dialog and stays on the page, unseen by the router", async () => {
    const router = vi.fn();
    window.addEventListener("popstate", router);
    await start();
    await browserBack();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(onPage()).toBe(true);
    expect(router).not.toHaveBeenCalled();
    window.removeEventListener("popstate", router);
  });

  it.each(["Avbryt", "Escape"])("%s leaves no extra step", async (how) => {
    await start();
    if (how === "Escape")
      fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    else fireEvent.click(screen.getByRole("button", { name: how }));
    await landed();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(onPage()).toBe(true);
  });

  it("closes one dialog at a time", async () => {
    await start();
    await click("En till");
    await browserBack();
    expect(screen.queryByText("Inre rutan")).toBeNull();
    expect(screen.getByRole("dialog")).toBeTruthy();
    await browserBack();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(onPage()).toBe(true);
  });

  it("closing the inner one keeps the outer one's step", async () => {
    await start();
    await click("En till");
    await click("Stäng inre");
    expect(onPage()).toBe(false);
    await browserBack();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(onPage()).toBe(true);
  });

  it("closing both at once leaves no extra step", async () => {
    await start();
    await click("En till");
    await click("Spara båda");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(onPage()).toBe(true);
  });

  it("stays open, and keeps the page, while it cannot close", async () => {
    await start(true);
    await browserBack();
    await browserBack();
    expect(screen.getByRole("dialog")).toBeTruthy();
    await click("Avbryt");
    expect(onPage()).toBe(true);
  });

  it("afterBackStep goes on when the dialog's step is gone", async () => {
    await start();
    const go = vi.fn(() => expect(onPage()).toBe(true));
    act(() => afterBackStep(go));
    expect(go).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Avbryt" }));
    await landed();
    expect(go).toHaveBeenCalledOnce();
    expect(onPage()).toBe(true);
  });
});
