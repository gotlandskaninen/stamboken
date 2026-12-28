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
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { setMode } from "@/app/(app)/(auth)/actions";
import { SnackbarProvider } from "@/components/SnackbarProvider";
import { DemoAccountMissing } from "@/components/public/DemoAccountMissing.client";
import { AvatarMenu } from "@/components/shell/AvatarMenu";
import { MobileMenu } from "@/components/shell/MobileMenu";

vi.mock("@/lib/user-context", () => ({ useUser: () => null }));
vi.mock("@/lib/mode-context", () => ({ useMode: () => "demo" }));
vi.mock("@/redux/api/memberApplicationsEndpoints", () => ({
  usePendingMemberApplicationCountQuery: () => ({}),
}));
vi.mock("@/redux/api/apiSlice", () => ({ apiSlice: { util: {} } }));
vi.mock("@/hooks/useAppDispatch", () => ({ useAppDispatch: () => vi.fn() }));
vi.mock("@/app/(app)/(auth)/actions", () => ({ setMode: vi.fn() }));
const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh }),
  usePathname: () => "/stamboken",
}));

beforeAll(async () => {
  await import("@/i18n");
});

const post = vi.fn<() => Promise<Response>>();
beforeEach(() => {
  vi.stubGlobal("location", { href: "/stamboken", hostname: "localhost" });
  vi.stubGlobal("fetch", post);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  post.mockReset();
});

const click = (name: string | RegExp) =>
  fireEvent.click(screen.getByRole("button", { name }));
const SURFACES: [string, React.ReactElement, () => void][] = [
  [
    "the account menu",
    <AvatarMenu key="a" />,
    () => {
      click(/^Konto/);
      fireEvent.click(screen.getByRole("menuitem", { name: "Logga ut" }));
    },
  ],
  [
    "the mobile menu",
    <MobileMenu key="m" onNavigate={vi.fn()} onTyckTill={vi.fn()} />,
    () => click("Logga ut"),
  ],
  [
    "the page without a test account",
    <DemoAccountMissing key="d" />,
    () => click("Logga ut"),
  ],
];

// A Server Action is refused from a page older than the build, and the session would stay.
describe("sign-out (#679)", () => {
  it.each(SURFACES)(
    "from %s: leaves when the server says so, else tells that the session may be open",
    async (_, ui, signOut) => {
      sessionStorage.setItem("inkorg:3:prod:12:mejl", "{}"); // what is typed in the inbox goes (#773)
      sessionStorage.setItem("marknad:3:prod:sok", "{}");
      render(ui, { wrapper: SnackbarProvider });
      post.mockResolvedValueOnce(new Response(null, { status: 502 }));
      signOut();
      // By role, so not behind an open menu, which hides the page from screen readers.
      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toContain(
        "Det gick inte att logga ut. Du kan fortfarande vara inloggad.",
      );
      expect(window.location.href).toBe("/stamboken");
      expect(sessionStorage).toHaveLength(2);
      expect(post).toHaveBeenCalledWith("/auth/logga-ut", {
        method: "POST",
        keepalive: true,
      });

      post.mockResolvedValueOnce(new Response(null, { status: 204 }));
      signOut();
      await waitFor(() => expect(window.location.href).toBe("/"));
      expect(Object.keys(sessionStorage)).toEqual(["marknad:3:prod:sok"]);
    },
  );

  it.each([
    [
      "a page with 200",
      () => Promise.resolve(new Response("<html></html>", { status: 200 })),
    ],
    ["no answer", () => Promise.reject(new TypeError("Failed to fetch"))],
  ])("does not take %s for a sign-out", async (_, answer) => {
    post.mockImplementation(answer);
    render(<DemoAccountMissing />, { wrapper: SnackbarProvider });
    click("Logga ut");
    await screen.findByRole("alert");
    expect(window.location.href).toBe("/stamboken");
  });
});

// #690: an account with access must not have to sign out to leave a testmiljö that lacks it.
describe("the page about an account missing in testmiljön", () => {
  const TO_PROD = "Byt till riktiga stamboken";
  const show = (canSwitch: boolean) =>
    render(<DemoAccountMissing canSwitch={canSwitch} />, {
      wrapper: SnackbarProvider,
    });
  afterEach(() => {
    document.cookie = "sb_mode=; max-age=0";
    vi.mocked(setMode).mockReset();
  });

  it("has no way back without access", () => {
    show(false);
    expect(screen.queryByRole("button", { name: TO_PROD })).toBeNull();
  });

  it("goes back", async () => {
    document.cookie = "sb_mode=demo";
    vi.mocked(setMode).mockImplementation(async (mode) => {
      document.cookie = `sb_mode=${mode}`;
    });
    show(true);
    click(TO_PROD);
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(setMode).toHaveBeenCalledWith("prod");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each([
    ["no answer", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["an answer that did not switch", () => Promise.resolve()],
  ])("says so when it fails: %s", async (_, answer) => {
    document.cookie = "sb_mode=demo";
    vi.mocked(setMode).mockImplementation(answer);
    show(true);
    click(TO_PROD);
    expect((await screen.findByRole("alert")).textContent).toMatch(
      /Det gick inte att byta. Du är kvar i testmiljön/,
    );
  });
});
