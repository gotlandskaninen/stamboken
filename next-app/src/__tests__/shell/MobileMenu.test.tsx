import "@testing-library/jest-dom/vitest";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import type { UserContext } from "@/lib/user-context";
import { SnackbarProvider } from "@/components/SnackbarProvider";
import { MobileMenu } from "@/components/shell/MobileMenu";

const mocks = vi.hoisted(() => ({
  user: null as UserContext | null,
  pendingCount: 0,
}));

vi.mock("@/lib/user-context", () => ({ useUser: () => mocks.user }));
vi.mock("@/lib/mode-context", () => ({ useMode: () => "demo" }));
vi.mock("@/redux/api/memberApplicationsEndpoints", () => ({
  usePendingMemberApplicationCountQuery: () => ({
    data: { pending: mocks.pendingCount },
  }),
}));
vi.mock("@/redux/api/apiSlice", () => ({ apiSlice: { util: {} } }));
vi.mock("@/hooks/useAppDispatch", () => ({ useAppDispatch: () => vi.fn() }));
vi.mock("@/app/(app)/(auth)/actions", () => ({
  setMode: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/stamboken/alla-kaniner",
}));

beforeAll(async () => {
  await import("@/i18n");
});

function userFixture(overrides: Partial<UserContext> = {}): UserContext {
  return {
    id: 1,
    email: "owner@example.test",
    fullname: "Test Owner",
    username: "owner",
    validated: true,
    is_admin: false,
    is_manager: null,
    is_owner: ["G1274"],
    is_matrikel_admin: false,
    profile_picture: null,
    google_picture: null,
    google_name: null,
    google_email: null,
    use_google_picture: false,
    v2_prod_access: false,
    ...overrides,
  };
}

function renderMenu(props: Partial<Parameters<typeof MobileMenu>[0]> = {}) {
  render(<MobileMenu onNavigate={vi.fn()} onTyckTill={vi.fn()} {...props} />, {
    wrapper: SnackbarProvider,
  });
  return screen.getByRole("navigation", { name: "Mobilmeny" });
}

afterEach(cleanup);
beforeEach(() => {
  mocks.user = userFixture();
  mocks.pendingCount = 0;
});

describe("MobileMenu", () => {
  // [who, user, works in the queue (a helper does), sees Genetik]
  it.each<[string, Partial<UserContext> | null, boolean, boolean]>([
    ["an owner", {}, false, false],
    ["a helper in the queue", {}, true, false],
    ["an empty manager list", { is_manager: [] }, false, false],
    ["a manager", { is_manager: [2] }, false, true],
    ["an admin", { is_admin: true }, false, true],
    ["a user not yet loaded", null, false, false],
  ])("Genetik for %s", (_, user, worksInQueue, sees) => {
    mocks.user = user && userFixture(user);
    const nav = renderMenu({ worksInQueue });
    expect(!!within(nav).queryByRole("link", { name: "Genetik" })).toBe(sees);
  });

  it("gives a plain owner the main pages, help and account, and no Administrera", () => {
    const nav = renderMenu({ onTour: vi.fn() });

    expect(within(nav).getByText("Min besättning")).toBeInTheDocument();
    expect(within(nav).getByText("Resurser")).toBeInTheDocument();
    expect(within(nav).queryByText("Administrera")).toBeNull();
    expect(within(nav).queryByText("Matrikel")).toBeNull();
    expect(within(nav).getByText("Hjälp och konto")).toBeInTheDocument();
    for (const name of ["Profil", "Notiser", "Mina inskick", "Manual"])
      expect(within(nav).getByRole("link", { name })).toBeInTheDocument();
    for (const name of ["Tyck till", "Logga ut"])
      expect(within(nav).getByRole("button", { name })).toBeInTheDocument();
    expect(within(nav).queryByRole("button", { name: /Byt till/ })).toBeNull();
  });

  it("shows Administrera with the member items to a member admin", () => {
    mocks.user = userFixture({ is_matrikel_admin: true });
    mocks.pendingCount = 2;
    const nav = renderMenu();

    expect(within(nav).getByText("Administrera")).toBeInTheDocument();
    expect(
      within(nav).getByRole("link", { name: "Medlemsansökningar (2)" }),
    ).toHaveAttribute("href", "/medlem/ansokningar");
    expect(within(nav).getByRole("link", { name: "Matrikel" })).toBeVisible();
    expect(within(nav).getByRole("link", { name: "Statistik" })).toBeVisible();
  });

  it("shows Administrera with Registrera kanin to a helper who works in the queue (#334)", () => {
    mocks.user = userFixture({ is_owner: null });
    const nav = renderMenu({ worksInQueue: true });

    expect(within(nav).getByText("Administrera")).toBeInTheDocument();
    expect(
      within(nav).getByRole("link", { name: "Registrera kanin" }),
    ).toHaveAttribute("href", "/stamboken/registrera");
    expect(within(nav).getByRole("link", { name: "Handbok" })).toHaveAttribute(
      "href",
      "/stamboken/handbok",
    );
    expect(within(nav).queryByRole("link", { name: "Matrikel" })).toBeNull();
    expect(within(nav).queryByRole("link", { name: "Adminpanel" })).toBeNull();
  });

  it("leaves Registrera kanin out for a member admin outside the queue", () => {
    mocks.user = userFixture({ is_matrikel_admin: true });
    const nav = renderMenu();
    expect(
      within(nav).queryByRole("link", { name: "Registrera kanin" }),
    ).toBeNull();
    expect(within(nav).queryByRole("link", { name: "Handbok" })).toBeNull();
  });

  it("leaves out Min besättning for a user without a herd", () => {
    mocks.user = userFixture({ is_owner: [] });
    const nav = renderMenu();
    expect(within(nav).queryByText("Min besättning")).toBeNull();
    expect(within(nav).getByText("Alla kaniner")).toBeInTheDocument();
  });

  it("counts what needs a queue worker on Inkorg and the unread on Notiser", () => {
    const nav = renderMenu({ worksInQueue: true, unread: 4, needsYou: 2 });
    expect(
      within(nav).getByRole("link", { name: "Inkorg 2 ärenden behöver dig" }),
    ).toHaveTextContent("Inkorg2");
    expect(
      within(nav).getByRole("link", { name: /Notiser/ }),
    ).toHaveTextContent("4");
  });

  it("offers the mode switch only with a label", () => {
    mocks.user = userFixture({ v2_prod_access: true });
    const nav = renderMenu({
      modeLabel: "Byt till testmiljön",
      onModeSwitch: vi.fn(),
    });
    expect(
      within(nav).getByRole("button", { name: "Byt till testmiljön" }),
    ).toBeInTheDocument();
  });
});

describe("MobileMenu: Annonser (#60)", () => {
  const items = (listings?: "prod") => {
    mocks.user = { is_owner: ["G1"], listings } as unknown as UserContext;
    render(<MobileMenu onNavigate={vi.fn()} onTyckTill={vi.fn()} />, {
      wrapper: SnackbarProvider,
    });
    const links = screen
      .getAllByRole("link")
      .map((a) => [a.textContent, a.getAttribute("href")].join(" "));
    cleanup();
    return links;
  };

  it("adds Annonser while the public ads are on, and changes nothing else", () => {
    const off = items();
    const on = items("prod");
    expect(off.join()).not.toContain("annonser");
    expect(on.filter((link) => !off.includes(link))).toEqual([
      "Annonser /stamboken/annonser",
    ]);
    expect(on).toHaveLength(off.length + 1);
  });
});
