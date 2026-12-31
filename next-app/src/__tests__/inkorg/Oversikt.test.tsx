import "@testing-library/jest-dom/vitest";
import "@/i18n";
import { useContext, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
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
    (el.getBoundingClientRect = () => ({ bottom: y }) as DOMRect);

  it("marks a cut text, which may stay cut", () => {
    const el = article("<div data-case-text></div>");
    size(el.firstElementChild!, 900, 300);
    expect(fitCase(el)).toBeNull();
    expect(el.dataset.cut).toBe("true");
  });

  it("says when what must be seen is cut away", () => {
    const el = article("<div data-case-text><p data-keep></p></div>");
    bottom(el.firstElementChild!, 300);
    bottom(el.querySelector("p")!, 400);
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
