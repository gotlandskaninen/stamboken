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
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/stamboken",
}));

beforeAll(async () => {
  await import("@/i18n");
});

const post = vi.fn<() => Promise<Response>>();
beforeEach(() => {
  vi.stubGlobal("location", { href: "/stamboken" });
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
      render(ui, { wrapper: SnackbarProvider });
      post.mockResolvedValueOnce(new Response(null, { status: 502 }));
      signOut();
      // By role, so not behind an open menu, which hides the page from screen readers.
      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toContain(
        "Det gick inte att logga ut. Du kan fortfarande vara inloggad.",
      );
      expect(window.location.href).toBe("/stamboken");
      expect(post).toHaveBeenCalledWith("/auth/logga-ut", {
        method: "POST",
        keepalive: true,
      });

      post.mockResolvedValueOnce(new Response(null, { status: 204 }));
      signOut();
      await waitFor(() => expect(window.location.href).toBe("/"));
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
it.each([[true], [false]])(
  "the page about a missing account has a way back for one with access: %s",
  async (canSwitch) => {
    render(<DemoAccountMissing canSwitch={canSwitch} />, {
      wrapper: SnackbarProvider,
    });
    const back = screen.queryByRole("button", {
      name: "Byt till riktiga stamboken",
    });
    expect(!!back).toBe(canSwitch);
    if (!back) return;
    fireEvent.click(back);
    await waitFor(() => expect(setMode).toHaveBeenCalledWith("prod"));
  },
);
