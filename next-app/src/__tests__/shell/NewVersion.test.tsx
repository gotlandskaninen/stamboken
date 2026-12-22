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
const assign = vi.fn();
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
      <p>Text</p>
      <button type="button">Död</button>
      <textarea aria-label="Fält" />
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
  vi.stubGlobal("location", {
    origin: window.location.origin,
    reload,
    assign,
  });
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
  assign.mockClear();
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

  it("reloads an untouched page, also after a link, plain text or the menu was clicked", async () => {
    render(<Page />);
    fireEvent.click(screen.getByText("Meny"));
    fireEvent.click(screen.getByText("Länk"));
    fireEvent.click(screen.getByText("Text"));
    await comeBack();
    expect(reload).toHaveBeenCalledTimes(1);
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
  ])("shows the row and keeps the page with %s", async (_, touch) => {
    render(<Page />);
    touch();
    await comeBack();
    expect(reload).not.toHaveBeenCalled();
    expect(row()?.textContent).toContain(
      "Stamboken har uppdaterats. Spara det du håller på med och ladda sedan om sidan.",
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
    server = versionAnswer("gammal");
    await comeBack();
    expect(row()).toBeNull();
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

  it("tells that a refused save saved nothing, and never lets it end", async () => {
    const answers = [
      new Response("Server Action unavailable.", {
        status: 409,
        headers: { "x-nextjs-action-not-found": "1" },
      }),
      Response.json({ version: "ny" }),
      new Response("the API's own conflict", { status: 409 }),
    ];
    server = () => answers.shift()!;
    render(<Page />);
    fireEvent.input(screen.getByLabelText("Fält"));
    const settled = vi.fn();
    window.fetch("/stamboken/a", { method: "POST" }).then(settled, settled);
    await flush();
    expect(settled).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
    expect(row()?.textContent).toContain("det du gjorde nyss sparades inte");
    expect((await window.fetch("/api/v2/x")).status).toBe(409);
    // React and Next are stuck behind the unanswered call: links and Back load in full.
    fireEvent.click(screen.getByText("Länk"), { ctrlKey: true });
    expect(assign).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Länk"));
    expect(assign).toHaveBeenCalledWith(`http://localhost:3000${LINK}`);
    window.dispatchEvent(new PopStateEvent("popstate"));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("moves into an open MUI dialog, which hides the rest of the page", async () => {
    render(<Page />);
    document.body.insertAdjacentHTML(
      "beforeend",
      '<div class="MuiModal-root"><div class="MuiDialog-paper"></div></div>',
    );
    await comeBack();
    expect(document.querySelector(".MuiDialog-paper")?.contains(row())).toBe(
      true,
    );
  });
});
