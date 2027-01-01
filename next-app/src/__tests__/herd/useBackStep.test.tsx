import React from "react";
import { describe, it, expect, afterEach, vi } from "vitest";
import {
  render,
  screen,
  cleanup,
  fireEvent,
  act,
  waitFor,
} from "@testing-library/react";
import {
  afterBackStep,
  BackStep,
  leavePage,
  useBackStep,
} from "@/hooks/useBackStep";
import { BackDialog } from "@/components/BackDialog";
import { ThemeProvider } from "@mui/material/styles";
import { LocalizationProvider } from "@mui/x-date-pickers/LocalizationProvider";
import { AdapterDateFns } from "@mui/x-date-pickers/AdapterDateFns";
import { MobileDatePicker } from "@mui/x-date-pickers/MobileDatePicker";
import { stambokenTheme } from "@/theme/stamboken";

function Dialog({ onBack }: { onBack: () => boolean }) {
  const leave = useBackStep(onBack);
  return (
    <button type="button" onClick={leave}>
      Stäng
    </button>
  );
}

// Every step in the history has landed (#888), also the one the hook takes when act() lets React close the dialog:
// that is after the wait inside act(), so it is asked for again outside it.
let onTheWay = 0;
for (const step of ["back", "forward"] as const) {
  const take = window.history[step].bind(window.history);
  window.history[step] = () => {
    onTheWay++;
    take();
  };
}
// in the capture phase and before the hook's listener, which stops the event
window.addEventListener(
  "popstate",
  () => {
    onTheWay = Math.max(0, onTheWay - 1);
  },
  true,
);

const landed = async () => {
  const giveUp = Date.now() + 2000; // a step that is never taken has no popstate: the test's own check fails
  do await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  while (onTheWay > 0 && Date.now() < giveUp);
  onTheWay = 0;
};

afterEach(async () => {
  cleanup();
  await landed(); // the next test's dialog takes no entry while this one's step is on its way
});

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
    await waitFor(() => expect(screen.queryByText("Inre rutan")).toBeNull());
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

describe("the browser's history around a dialog (#689)", () => {
  const Page = ({ open }: { open: boolean }) => (
    <>
      <a href={"/annan"} onClick={(event) => event.preventDefault()}>
        Länk
      </a>
      {open && <BackStep onBack={() => false} />}
    </>
  );
  const under = () => {
    window.history.pushState({ before: true }, "");
    window.history.pushState({ page: true }, "");
  };
  const state = () => window.history.state ?? {};

  it("Forward to an entry with no dialog, then Back, leaves the page at once", async () => {
    under();
    const { rerender } = render(<Page open />);
    rerender(<Page open={false} />);
    await landed();
    act(() => window.history.forward());
    await landed();
    act(() => window.history.back());
    await landed();
    expect(state().before).toBe(true);
  });

  it("Back gives up a page on its way: the router sees it", async () => {
    const router = vi.fn();
    under();
    render(<Page open />);
    window.addEventListener("popstate", router);
    fireEvent.click(screen.getByRole("link"));
    act(() => window.history.back());
    await landed();
    expect(router).toHaveBeenCalled();
    window.removeEventListener("popstate", router);
  });

  it("a reload the user stops leaves no extra step", async () => {
    const warn = (event: Event) => event.preventDefault();
    under();
    const { rerender } = render(<Page open />);
    window.addEventListener("beforeunload", warn);
    fireEvent(window, new Event("beforeunload", { cancelable: true }));
    window.removeEventListener("beforeunload", warn);
    await landed();
    rerender(<Page open={false} />);
    await landed();
    expect(state().page).toBe(true);
  });

  it("Back closes a date picker's dialog and keeps the one under it", async () => {
    const onClose = vi.fn();
    const onPickerClose = vi.fn();
    render(
      <ThemeProvider theme={stambokenTheme}>
        <LocalizationProvider dateAdapter={AdapterDateFns}>
          <BackDialog open onClose={onClose}>
            <MobileDatePicker label="Datum" open onClose={onPickerClose} />
          </BackDialog>
        </LocalizationProvider>
      </ThemeProvider>,
    );
    act(() => window.history.back());
    // jsdom's traversal takes longer than a fixed wait on a loaded machine
    await waitFor(() => expect(onPickerClose).toHaveBeenCalled());
    expect(onClose).not.toHaveBeenCalled();
  });
});

// #689: a router.refresh() rewrites the entry's state, and a reload forgets what was in memory
it("remembers a dialog's entry by its key, also after a reload", async () => {
  sessionStorage.clear();
  Object.defineProperty(window, "navigation", {
    configurable: true,
    value: { currentEntry: { key: "dialog-entry" } },
  });
  window.history.pushState({}, "");
  render(<BackStep onBack={() => false} />);
  expect(sessionStorage.getItem("sb-dialog-entries")).toContain("dialog-entry");
  delete (window as { navigation?: unknown }).navigation;
});
