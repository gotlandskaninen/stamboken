import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import {
  UnrecognizedActionError,
  unstable_isUnrecognizedActionError,
} from "next/dist/client/components/unrecognized-action-error";
import { NewVersion } from "@/components/shell/NewVersion.client";

const mocks = vi.hoisted(() => ({ path: "/stamboken/a" }));
vi.mock("next/navigation", () => ({
  usePathname: () => mocks.path,
  unstable_isUnrecognizedActionError,
}));

beforeAll(async () => {
  await import("@/i18n");
});

const LINK = "/stamboken/x";
const FIVE_MINUTES = 5 * 60_000;
const reload = vi.fn();
let server: () => Response;
const asked = vi.fn();
let visibility: DocumentVisibilityState;

const versionAnswer = (version: string) => () => Response.json({ version });
const flush = () => act(() => vi.advanceTimersByTimeAsync(0));
const comeBack = async () => {
  document.dispatchEvent(new Event("visibilitychange"));
  await flush();
};
const row = () => screen.queryByRole("alert");

const Page = () => (
  <>
    <header>
      <button type="button">Meny</button>
    </header>
    <main>
      <NewVersion version="gammal" />
      <a href={LINK}>Länk</a>
      <button type="button">Död</button>
      <textarea aria-label="Fält" />
      <span role="spinbutton" tabIndex={0}>
        dag
      </span>
    </main>
  </>
);

beforeEach(() => {
  vi.useFakeTimers();
  mocks.path = "/stamboken/a";
  visibility = "visible";
  vi.spyOn(document, "visibilityState", "get").mockImplementation(
    () => visibility,
  );
  vi.stubGlobal("location", { reload });
  server = versionAnswer("ny");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      asked(url);
      return server();
    }),
  );
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  document.body.removeAttribute("data-tyck-pointing");
  sessionStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  reload.mockClear();
  asked.mockClear();
});

describe("NewVersion (#679)", () => {
  it("does nothing while the server runs the page's version", async () => {
    server = versionAnswer("gammal");
    render(<Page />);
    await comeBack();
    expect(asked).toHaveBeenCalledWith("/stamboken/version.json");
    expect(reload).not.toHaveBeenCalled();
    expect(row()).toBeNull();
  });

  it("reloads an untouched page, also after a link or the menu was used", async () => {
    render(<Page />);
    fireEvent.click(screen.getByText("Meny"));
    const drawer = document.body.appendChild(document.createElement("div"));
    drawer.className = "MuiModal-root MuiDrawer-root";
    fireEvent.keyDown(drawer, { key: "Escape" });
    fireEvent.click(screen.getByText("Länk"));
    await comeBack();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("drops an answer that comes after the shell was replaced, or in a hidden tab", async () => {
    const answers: ((res: Response) => void)[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>((done) => answers.push(done))),
    );
    const { unmount } = render(<Page />);
    await comeBack();
    unmount();
    render(<Page />);
    fireEvent.input(screen.getByLabelText("Fält"));
    answers[0](Response.json({ version: "ny" }));
    await flush();
    expect(reload).not.toHaveBeenCalled();

    cleanup();
    render(<Page />);
    await comeBack();
    visibility = "hidden";
    answers[1](Response.json({ version: "ny" }));
    await flush();
    expect(reload).not.toHaveBeenCalled();
  });

  it("asks every five minutes while the tab shows, never in a hidden one", async () => {
    server = versionAnswer("gammal");
    render(<Page />);
    await act(() => vi.advanceTimersByTimeAsync(FIVE_MINUTES - 1));
    expect(asked).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(FIVE_MINUTES + 1));
    expect(asked).toHaveBeenCalledTimes(2);
    visibility = "hidden";
    await comeBack();
    await act(() => vi.advanceTimersByTimeAsync(10 * FIVE_MINUTES));
    expect(asked).toHaveBeenCalledTimes(2);
  });

  it.each([
    [
      "a typed field",
      () => fireEvent.input(screen.getByLabelText("Fält"), { target: {} }),
    ],
    ["a pressed choice", () => fireEvent.click(screen.getByText("Död"))],
    [
      "an open dialog",
      () => {
        document.body.insertAdjacentHTML(
          "beforeend",
          '<div role="dialog"></div>',
        );
      },
    ],
    // MUI's date field takes both itself: no input event follows
    ["a pasted date", () => fireEvent.paste(screen.getByText("dag"))],
    [
      "a date stepped with an arrow key",
      () => fireEvent.keyDown(screen.getByText("dag"), { key: "ArrowUp" }),
    ],
    [
      "a pointing for Tyck till",
      () => document.body.setAttribute("data-tyck-pointing", ""),
    ],
    [
      "a picture taken in Tyck till, closed since",
      () => {
        const sheet = document.body.appendChild(
          document.createElement("dialog"),
        );
        fireEvent.click(sheet.appendChild(document.createElement("button")));
      },
    ],
  ])("shows the row and keeps the page with %s", async (_, touch) => {
    render(<Page />);
    touch();
    await comeBack();
    expect(reload).not.toHaveBeenCalled();
    expect(row()?.textContent).toContain(
      "Stamboken har uppdaterats. Ladda om sidan innan du fortsätter.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Ladda om" }));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("shows the row where a page warns before leaving", async () => {
    const warn = (e: Event) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    render(<Page />);
    await comeBack();
    window.removeEventListener("beforeunload", warn);
    expect(reload).not.toHaveBeenCalled();
    expect(row()).not.toBeNull();
  });

  it("forgets what was typed on a page that is gone, not in a field that is still there", async () => {
    const { rerender } = render(<Page />);
    const gone = document.body.appendChild(document.createElement("input"));
    fireEvent.input(gone);
    gone.remove();
    mocks.path = "/stamboken/b";
    rerender(<Page />);
    await comeBack();
    expect(reload).toHaveBeenCalledTimes(1);

    sessionStorage.clear();
    fireEvent.input(screen.getByLabelText("Fält"));
    mocks.path = "/stamboken/c";
    rerender(<Page />);
    await comeBack();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("reloads once per version when the servers answer differently", async () => {
    render(<Page />);
    await comeBack();
    cleanup();
    render(<Page />); // the reload met the old server again
    await comeBack();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(row()).not.toBeNull();
  });

  it("shows the row when the tab cannot remember a reload", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    render(<Page />);
    await comeBack();
    expect(reload).not.toHaveBeenCalled();
    expect(row()).not.toBeNull();
  });

  it.each([
    ["a 502", () => new Response("Bad Gateway", { status: 502 })],
    ["a page instead of JSON", () => new Response("<html></html>")],
    [
      "no answer",
      () => {
        throw new TypeError("Failed to fetch");
      },
    ],
  ])("waits after %s", async (_, answer) => {
    server = answer;
    render(<Page />);
    await comeBack();
    expect(reload).not.toHaveBeenCalled();
    expect(row()).toBeNull();
  });

  it("shows the row when a refused call is caught by nothing on the page", async () => {
    render(<Page />);
    const rejected = (reason: Error) =>
      act(async () => {
        window.dispatchEvent(
          Object.assign(new Event("unhandledrejection"), { reason }),
        );
      });
    await rejected(new Error("annat"));
    expect(row()).toBeNull();
    await rejected(new UnrecognizedActionError("x"));
    expect(row()).not.toBeNull();
    server = versionAnswer("gammal"); // asked before the update, answered after the refusal
    await comeBack();
    expect(row()).not.toBeNull();
    server = versionAnswer("ny");
    await comeBack();
    expect(reload).not.toHaveBeenCalled();
  });
});
