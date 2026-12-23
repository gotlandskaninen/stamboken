import "@testing-library/jest-dom/vitest";
import "@/i18n";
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
  waitFor,
} from "@testing-library/react";
import {
  ModeBand,
  ModeSwitchButton,
  ModeSwitchProvider,
} from "@/components/shell/ModeSwitch.client";

const mocks = vi.hoisted(() => {
  const refresh = vi.fn();
  return {
    refresh,
    router: { refresh }, // one object, as Next's
    user: { v2_prod_access: true },
    mode: "demo",
    setMode: vi.fn<(mode: string) => Promise<void>>(),
    dispatch: vi.fn(),
    pathname: "/stamboken/a",
    search: "",
  };
});
vi.mock("@/lib/user-context", () => ({ useUser: () => mocks.user }));
vi.mock("@/lib/mode-context", () => ({ useMode: () => mocks.mode }));
vi.mock("@/hooks/useAppDispatch", () => ({
  useAppDispatch: () => mocks.dispatch,
}));
vi.mock("@/redux/api/apiSlice", () => ({
  apiSlice: { util: { resetApiState: () => "reset" } },
}));
vi.mock("@/app/(app)/(auth)/actions", () => ({ setMode: mocks.setMode }));
vi.mock("next/navigation", () => ({
  useRouter: () => mocks.router,
  usePathname: () => mocks.pathname,
  useSearchParams: () => new URLSearchParams(mocks.search),
}));

const TO_PROD = "Byt till riktiga stamboken";
const TO_DEMO = "Byt till testmiljön";
const TRIED = "sb-onboarding-tried-demo";
const cookie = (mode: string) => (document.cookie = `sb_mode=${mode}`);
const button = (name: string) => screen.queryByRole("button", { name });
const Page = () => (
  <ModeSwitchProvider>
    <ModeBand />
    <ModeSwitchButton to="demo" />
  </ModeSwitchProvider>
);
const show = (mode: "demo" | "prod") => {
  mocks.mode = mode;
  mocks.pathname = "/stamboken/a";
  mocks.search = "";
  cookie(mode);
  return render(<Page />);
};
/** Asks from the button on the page and answers yes. */
const switchFrom = (name: string) => {
  fireEvent.click(button(name)!);
  fireEvent.click(button(`Ja, b${name.slice(1)}`)!);
};

beforeAll(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});
beforeEach(() => {
  localStorage.clear();
  mocks.user = { v2_prod_access: true };
  mocks.setMode.mockImplementation(async (mode) => {
    cookie(mode);
  });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  document.cookie = "sb_mode=; max-age=0";
});

describe("the switch", () => {
  it("goes back from the band in testmiljön, after the question", async () => {
    show("demo");
    expect(button(TO_DEMO)).toBeNull(); // the buttons into testmiljön are gone in it
    fireEvent.click(button(TO_PROD)!);
    expect(mocks.setMode).not.toHaveBeenCalled();
    fireEvent.click(button("Ja, byt till riktiga stamboken")!);
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalled());
    expect(mocks.setMode).toHaveBeenCalledWith("prod");
    expect(mocks.dispatch).toHaveBeenCalledWith("reset");
    expect(localStorage.getItem(TRIED)).toBeNull();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("goes to testmiljön from a button on the page, and there is no band in riktiga stamboken", async () => {
    show("prod");
    expect(screen.queryByText("Testmiljö.")).toBeNull();
    switchFrom(TO_DEMO);
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalled());
    expect(mocks.setMode).toHaveBeenCalledWith("demo");
    expect(localStorage.getItem(TRIED)).toBe("1");
  });

  it("changes nothing on Avbryt", async () => {
    show("demo");
    fireEvent.click(button(TO_PROD)!);
    fireEvent.click(button("Avbryt")!);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(mocks.setMode).not.toHaveBeenCalled();
  });

  it("is not offered to an account without access, which still sees that it is in testmiljön", () => {
    mocks.user = { v2_prod_access: false };
    show("demo");
    expect(screen.getByText("Testmiljö.")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it.each([
    ["no answer", () => Promise.reject(new TypeError("Failed to fetch"))],
    // setMode when production does not confirm the access: no error, the cookie stays demo.
    ["an answer that did not switch", async () => {}],
  ])("says so when it fails: %s", async (_, answer) => {
    show("demo");
    mocks.setMode.mockImplementation(answer);
    switchFrom(TO_PROD);
    const dialog = await screen.findByRole("dialog");
    await waitFor(() =>
      expect(dialog).toHaveTextContent(
        "Det gick inte att byta. Du är kvar i testmiljön. Försök igen.",
      ),
    );
    expect(mocks.refresh).not.toHaveBeenCalled();
    expect(mocks.dispatch).not.toHaveBeenCalled();

    mocks.setMode.mockImplementation(async (mode) => {
      cookie(mode);
    });
    fireEvent.click(button("Ja, byt till riktiga stamboken")!);
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalled());
  });

  it("takes an answer that broke off after the cookie for a switch", async () => {
    show("demo");
    mocks.setMode.mockImplementation(async (mode) => {
      cookie(mode);
      throw new TypeError("network error");
    });
    switchFrom(TO_PROD);
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalled());
    expect(screen.queryByText(/Du är kvar i testmiljön/)).toBeNull();
  });

  it("reads out what the switch means, not only the question", () => {
    show("demo");
    fireEvent.click(button(TO_PROD)!);
    expect(screen.getByRole("dialog")).toHaveAccessibleDescription(
      /gäller det du sparar, och andra ser det/,
    );
  });

  it("does not tick the kom igång step when the way to testmiljön fails", async () => {
    show("prod");
    mocks.setMode.mockRejectedValue(new TypeError("Failed to fetch"));
    switchFrom(TO_DEMO);
    await screen.findByText(/Du är kvar i riktiga stamboken/);
    expect(localStorage.getItem(TRIED)).toBeNull();
  });

  it("takes the test host's redirect to production for a switch", async () => {
    show("demo");
    mocks.setMode.mockRejectedValue(
      Object.assign(new Error("NEXT_REDIRECT"), {
        digest: "NEXT_REDIRECT;push;https://example.com/;307;",
      }),
    );
    switchFrom(TO_PROD);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByText(/Det gick inte att byta/)).toBeNull();
  });

  it("cannot be confirmed or closed twice while it waits", async () => {
    show("demo");
    let answer = () => {};
    mocks.setMode.mockImplementation(
      () => new Promise((resolve) => (answer = resolve)),
    );
    switchFrom(TO_PROD);
    expect(
      await screen.findByRole("button", { name: "Byter …" }),
    ).toBeDisabled();
    expect(button("Avbryt")).toBeDisabled();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    // Longer than a dialog takes to close.
    await act(() => new Promise((resolve) => setTimeout(resolve, 500)));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    await act(async () => answer());
  });
});

describe("a switch in another tab", () => {
  const comeBack = (event: "focus" | "visibilitychange") =>
    act(() => {
      (event === "focus" ? window : document).dispatchEvent(new Event(event));
    });

  it.each([
    ["demo", "prod", "focus", /bytt till riktiga stamboken i en annan flik/],
    [
      "prod",
      "demo",
      "visibilitychange",
      /bytt till testmiljön i en annan flik/,
    ],
  ] as const)("%s page, %s cookie: told on %s", (page, other, event, text) => {
    show(page);
    comeBack(event);
    expect(screen.queryByText(text)).toBeNull();
    cookie(other);
    comeBack(event);
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(button("Ladda om sidan")).toBeInTheDocument();
    cookie(page); // switched back over there
    comeBack(event);
    expect(screen.queryByText(text)).toBeNull();
  });

  // The page opened next is read from the other environment: without this it shows under the wrong band.
  it.each([
    ["another page", "pathname", "/stamboken/arsrapport"],
    ["another tab or filter of the page", "search", "tab=breeding"],
  ] as const)("takes the tab along when it goes to %s", (_, part, value) => {
    const { rerender } = show("demo");
    cookie("prod");
    rerender(<Page />);
    expect(mocks.refresh).not.toHaveBeenCalled(); // not under what is being typed
    mocks[part] = value;
    rerender(<Page />);
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it("does not take a sign-out for a switch", () => {
    show("demo");
    document.cookie = "sb_mode=; max-age=0";
    comeBack("focus");
    expect(screen.queryByText(/i en annan flik/)).toBeNull();
  });
});
