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
import { NewVersion } from "@/components/shell/NewVersion.client";

const mocks = vi.hoisted(() => ({ path: "/stamboken/a" }));
vi.mock("next/navigation", () => ({ usePathname: () => mocks.path }));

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
const settle = () => act(() => vi.advanceTimersByTimeAsync(60_000));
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
    // A click beside an open menu; the account menu's backdrop stays in the document (keepMounted).
    const menu = document.body.appendChild(document.createElement("div"));
    menu.className = "MuiModal-root";
    menu.innerHTML = '<div class="MuiBackdrop-root"></div>';
    fireEvent.click(menu.firstElementChild!);
    fireEvent.click(screen.getByText("Länk"));
    await comeBack();
    await settle();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("waits a minute and asks again before it reloads, however often it is asked", async () => {
    render(<Page />);
    await comeBack();
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    await comeBack();
    await act(() => vi.advanceTimersByTimeAsync(29_999));
    expect(reload).not.toHaveBeenCalled();
    expect(sessionStorage.length).toBe(0); // the one reload is not used up yet
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(asked).toHaveBeenCalledTimes(3);
    await settle();
    expect(asked).toHaveBeenCalledTimes(3); // one wait, not one per question
  });

  // `again`: a new wait before the reload, since the server's answer had changed
  it.each<[string, () => void, boolean]>([
    [
      "the server is away",
      () => (server = () => new Response("", { status: 502 })),
      false,
    ],
    ["the tab is hidden", () => (visibility = "hidden"), false],
    ["the old version is back", () => (server = versionAnswer("gammal")), true],
    ["another version has come", () => (server = versionAnswer("nyare")), true],
  ])(
    "does not reload after the wait when %s, but later",
    async (_, change, again) => {
      render(<Page />);
      await comeBack();
      change();
      await settle();
      expect(reload).not.toHaveBeenCalled();
      expect(sessionStorage.length).toBe(0);
      expect(row()).toBeNull();
      visibility = "visible";
      server = versionAnswer("ny");
      await comeBack();
      expect(reload).toHaveBeenCalledTimes(again ? 0 : 1);
      await settle();
      expect(reload).toHaveBeenCalledTimes(1);
    },
  );

  it("counts the minute from the latest change", async () => {
    render(<Page />);
    await comeBack();
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    server = versionAnswer("nyare");
    await comeBack();
    await act(() => vi.advanceTimersByTimeAsync(59_999));
    expect(reload).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("shows the row at once when something is typed during the wait", async () => {
    render(<Page />);
    await comeBack();
    act(() => {
      fireEvent.input(screen.getByLabelText("Fält"));
    });
    expect(row()).not.toBeNull();
    await settle();
    expect(reload).not.toHaveBeenCalled();
  });

  describe("with answers that take time", () => {
    let answers: ((version: string) => Promise<void>)[];
    beforeEach(() => {
      answers = [];
      vi.stubGlobal(
        "fetch",
        vi.fn(
          () =>
            new Promise<Response>((done) =>
              answers.push(async (version) => {
                done(Response.json({ version }));
                await flush();
              }),
            ),
        ),
      );
    });

    it("does not reload on an answer that came after a newer one", async () => {
      render(<Page />);
      await comeBack();
      await answers[0]("ny");
      await settle(); // asks: answers[1]
      await comeBack();
      await answers[2]("nyare");
      await answers[1]("ny");
      expect(reload).not.toHaveBeenCalled();
    });

    it("does not reload on an answer to a question from before the minute was over", async () => {
      render(<Page />);
      await comeBack();
      await answers[0]("ny");
      await act(() => vi.advanceTimersByTimeAsync(59_000));
      await comeBack(); // asks: answers[1]
      await act(() => vi.advanceTimersByTimeAsync(1_000)); // asks: answers[2]
      await answers[1]("ny");
      expect(reload).not.toHaveBeenCalled();
      await answers[2]("ny");
      expect(reload).toHaveBeenCalledTimes(1);
    });

    it("does not reload a tab that was hidden before the answer", async () => {
      render(<Page />);
      await comeBack();
      await answers[0]("ny");
      await settle();
      visibility = "hidden";
      await answers[1]("ny");
      expect(reload).not.toHaveBeenCalled();
      expect(sessionStorage.length).toBe(0);
    });

    it("drops an answer that comes after the shell was replaced", async () => {
      const { unmount } = render(<Page />);
      await comeBack();
      unmount();
      render(<Page />);
      fireEvent.input(screen.getByLabelText("Fält"));
      await answers[0]("ny");
      await settle();
      expect(answers).toHaveLength(1); // no wait was started
      expect(reload).not.toHaveBeenCalled();
    });
  });

  it("does not reload after the wait when the shell is gone", async () => {
    const { unmount } = render(<Page />);
    await comeBack();
    unmount();
    asked.mockClear();
    await settle();
    expect(asked).not.toHaveBeenCalled();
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

  it("forgets what was typed on a page that is gone, not in a field that is still there", async () => {
    const { rerender } = render(<Page />);
    const gone = screen
      .getByRole("main")
      .appendChild(document.createElement("input"));
    fireEvent.input(gone);
    gone.remove();
    mocks.path = "/stamboken/b";
    rerender(<Page />);
    await comeBack();
    await settle();
    expect(reload).toHaveBeenCalledTimes(1);

    sessionStorage.clear();
    fireEvent.input(screen.getByLabelText("Fält"));
    mocks.path = "/stamboken/c";
    rerender(<Page />);
    await comeBack();
    await settle();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("reloads once per version when the servers answer differently", async () => {
    render(<Page />);
    await comeBack();
    await settle();
    cleanup();
    render(<Page />); // the reload met the old server again
    await comeBack();
    await settle();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(row()).not.toBeNull();
  });

  it("shows the row when the tab cannot remember a reload", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    render(<Page />);
    await comeBack();
    await settle();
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
    await settle();
    expect(reload).not.toHaveBeenCalled();
    expect(row()).toBeNull();
  });

  it("shows the row right after a click on the page, whatever the form says of a refused save", async () => {
    render(<Page />);
    fireEvent.click(screen.getByText("Länk")); // Next loads the new build itself
    await flush();
    expect(asked).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Död"));
    await flush();
    expect(row()).not.toBeNull();
    expect(reload).not.toHaveBeenCalled();
  });
});
