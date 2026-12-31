import "@testing-library/jest-dom/vitest";
import "@/i18n";
import { useContext, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
}));
vi.mock("@/lib/mode-context", () => ({ useMode: () => "prod" }));

import { QueueBrowser } from "@/app/(app)/stamboken/(dashboard)/inkorg/QueueBrowser";
import { QueueUndoProvider } from "@/app/(app)/stamboken/(dashboard)/inkorg/QueueUndo";
import {
  CaseView,
  fitCase,
} from "@/app/(app)/stamboken/(dashboard)/inkorg/caseView";

// #868: when the case is full instead of cut to the window. jsdom lays nothing out, so everything "fits" here.
let wide = true;
beforeEach(() => {
  wide = true;
  vi.stubGlobal("matchMedia", () => ({ matches: wide }));
  vi.stubGlobal("scrollTo", vi.fn());
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Case() {
  const view = useContext(CaseView)!;
  const [writing, setWriting] = useState(false);
  return (
    <article>
      <button onClick={() => view.open()}>whole</button>
      <button
        onClick={(event) => {
          event.currentTarget.dataset.back = String(view.back());
        }}
      >
        back
      </button>
      <button onClick={() => setWriting((now) => !now)}>write</button>
      {writing && <textarea aria-label="note" />}
    </article>
  );
}

const browser = (selected: number) => (
  <QueueUndoProvider>
    <QueueBrowser
      data={{ items: [], total: 0, groups: [] } as never}
      query={`arende=${selected}`}
      selected={selected}
      stood={null}
      user={{ id: 3 }}
      now={0}
      alarms={null}
      assignment={null}
      people={[]}
      away={null}
    >
      <Case key={selected} />
    </QueueBrowser>
  </QueueUndoProvider>
);
const view = (container: HTMLElement) =>
  container.querySelector("[data-view]")!.getAttribute("data-view");
const click = (name: string) =>
  fireEvent.click(screen.getByRole("button", { name }));

describe("the overview's open case", () => {
  it("is full when asked, and back again", () => {
    const { container } = render(browser(14));
    expect(view(container)).toBe("cut");
    click("whole");
    expect(view(container)).toBe("full");
    click("back");
    expect(screen.getByRole("button", { name: "back" })).toHaveAttribute(
      "data-back",
      "true",
    );
    expect(view(container)).toBe("cut");
  });

  it("is full while a form is open, and what is written stays", async () => {
    const { container } = render(browser(14));
    click("write");
    await waitFor(() => expect(view(container)).toBe("full"));
    fireEvent.change(screen.getByRole("textbox", { name: "note" }), {
      target: { value: "ring henne" },
    });
    // the link closes the case then, rather than cut a box that is written in
    click("back");
    expect(screen.getByRole("button", { name: "back" })).toHaveAttribute(
      "data-back",
      "false",
    );
    expect(screen.getByRole("textbox", { name: "note" })).toHaveValue(
      "ring henne",
    );
    click("write");
    click("back");
    expect(view(container)).toBe("cut");
  });

  it("starts the next case cut", () => {
    const { container, rerender } = render(browser(14));
    click("whole");
    rerender(browser(15));
    expect(view(container)).toBe("cut");
    rerender(browser(14));
    expect(view(container)).toBe("cut");
  });

  it("closes with the first click once the window is under 1100 px", () => {
    const { container } = render(browser(14));
    click("whole");
    wide = false;
    click("back");
    expect(screen.getByRole("button", { name: "back" })).toHaveAttribute(
      "data-back",
      "false",
    );
    expect(view(container)).toBe("full");
  });

  it("closes with the first click when it does not fit cut", () => {
    const { container } = render(browser(14));
    click("whole");
    const article = container.querySelector("article")!;
    Object.defineProperty(article, "scrollHeight", { value: 900 });
    Object.defineProperty(article, "clientHeight", { value: 500 });
    click("back");
    expect(screen.getByRole("button", { name: "back" })).toHaveAttribute(
      "data-back",
      "false",
    );
    expect(view(container)).toBe("full");
  });

  it("measures the cut case under the row as high as it is beside the list", () => {
    const { container } = render(browser(14));
    click("whole");
    const root = document.documentElement;
    // the shortcuts, away while the case is full, take a line of their own
    Object.defineProperty(container.querySelector("header"), "offsetHeight", {
      get: () => (view(container) === "cut" ? 91 : 55),
    });
    const article = container.querySelector("article")!;
    Object.defineProperty(article, "scrollHeight", { value: 600 });
    Object.defineProperty(article, "clientHeight", {
      get: () =>
        root.style.getPropertyValue("--inbox-head") === "91px" ? 564 : 600,
    });
    click("back");
    expect(screen.getByRole("button", { name: "back" })).toHaveAttribute(
      "data-back",
      "false",
    );
    expect(root.style.getPropertyValue("--inbox-head")).toBe("55px");
  });

  it("is beside the list again after the browser's Back", () => {
    const { container } = render(browser(14));
    click("whole");
    act(() => void window.dispatchEvent(new PopStateEvent("popstate")));
    expect(view(container)).toBe("cut");
  });

  it.each([
    [200, true],
    [-900, false],
  ])("back puts focus where it shows: the row at %i px", (top, seen) => {
    const row = document.createElement("button");
    row.id = "case-row-14";
    row.scrollIntoView = () => {};
    row.getBoundingClientRect = () => ({ top, bottom: top + 70 }) as DOMRect;
    document.body.append(row);
    const { container } = render(browser(14));
    click("whole");
    click("back");
    expect(view(container)).toBe("cut");
    expect(document.activeElement === row).toBe(seen);
    expect(document.activeElement).not.toBe(document.body);
    row.remove();
  });

  it("has nothing to switch under 1100 px", () => {
    wide = false;
    const { container } = render(browser(14));
    click("whole");
    click("write");
    expect(view(container)).toBe("cut"); // the style sheet reads it from 1100 px only
  });
});

describe("fitCase", () => {
  const article = (html: string) => {
    const el = document.createElement("article");
    el.innerHTML = html;
    return el;
  };
  const size = (el: Element, scroll: number, client: number) => {
    Object.defineProperty(el, "scrollHeight", { value: scroll });
    Object.defineProperty(el, "clientHeight", { value: client });
  };
  const bottom = (el: Element, y: number) =>
    (el.getBoundingClientRect = () => ({ top: y - 20, bottom: y }) as DOMRect);
  const thread = (inside = "", after = "") => {
    const el = article(
      `<div data-case-text><div data-cuts>${inside}</div>${after}</div>`,
    );
    const cuts = el.querySelector("[data-cuts]")!;
    bottom(el.firstElementChild!, 400);
    bottom(cuts, 300);
    return { el, cuts };
  };

  it("marks what is cut, which may stay cut", () => {
    const { el, cuts } = thread();
    size(cuts, 900, 300);
    expect(fitCase(el)).toBeNull();
    expect(cuts).toHaveAttribute("data-cut", "true");
    expect(el).not.toHaveAttribute("data-whole"); // "Visa hela ärendet"
  });

  it("says that all of it shows", () => {
    const { el, cuts } = thread();
    expect(fitCase(el)).toBeNull();
    expect(cuts).toHaveAttribute("data-cut", "false");
    expect(el).toHaveAttribute("data-whole");
  });

  it.each([
    [310, "fit"], // below the edge
    [290, "fit"], // in the fade
    [260, null],
  ])("says when what must be seen ends at %i of 300", (y, why) => {
    const { el, cuts } = thread("<p data-keep></p>");
    size(cuts, 900, 300);
    bottom(el.querySelector("p")!, y);
    expect(fitCase(el)).toBe(why);
  });

  it("says when the buttons under the messages do not fit", () => {
    const { el } = thread("", "<div data-keep></div>");
    bottom(el.querySelector("[data-keep]")!, 420);
    expect(fitCase(el)).toBe("fit");
  });

  it("cuts the earlier messages first, to the beginning of the latest", () => {
    const { el, cuts } = thread("<p data-keep></p><p></p>");
    cuts.setAttribute("data-cuts", "latest");
    size(cuts, 900, 300);
    const [first, last] = cuts.children;
    first.getBoundingClientRect = () => ({ top: -100, bottom: -50 }) as DOMRect;
    last.getBoundingClientRect = () => ({ top: 100, bottom: 900 }) as DOMRect;
    expect(fitCase(el)).toBe("fit"); // the earlier one must be seen
    expect((cuts as HTMLElement).style.getPropertyValue("--skip")).toBe(
      "200px",
    );
    first.removeAttribute("data-keep");
    expect(fitCase(el)).toBeNull();
    expect(cuts).toHaveAttribute("data-skipped", "true");
  });

  it("says when something was unfolded in what is cut", () => {
    const { el, cuts } = thread("<details open></details>");
    size(cuts, 900, 300);
    bottom(el.querySelector("details")!, 500);
    expect(fitCase(el)).toBe("fit");
  });

  it("says when the head leaves no room", () => {
    const el = article("<div data-case-text></div>");
    size(el, 700, 500);
    expect(fitCase(el)).toBe("fit");
  });

  it("never cuts a form", () => {
    expect(fitCase(article("<form></form>"))).toBe("form");
  });
});
