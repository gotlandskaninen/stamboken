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
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { UserContext } from "@/lib/user-context";
import { AdminMenu } from "@/components/shell/AdminMenu";

const mocks = vi.hoisted(() => ({
  user: null as UserContext | null,
  pendingCount: 0,
  hasAnyVisible: vi.fn(),
  push: vi.fn(),
}));

vi.mock("@/lib/user-context", () => ({ useUser: () => mocks.user }));
vi.mock("@/lib/mode-context", () => ({ useMode: () => "demo" }));
vi.mock(
  "@/app/(app)/stamboken/(dashboard)/admin/_components/navConfig",
  async (importOriginal) => ({
    // isMemberAdmin stays real: the tests toggle the role flags.
    ...(await importOriginal<
      typeof import("@/app/(app)/stamboken/(dashboard)/admin/_components/navConfig")
    >()),
    hasAnyVisible: mocks.hasAnyVisible,
  }),
);
vi.mock("@/redux/api/memberApplicationsEndpoints", () => ({
  usePendingMemberApplicationCountQuery: () => ({
    data: { pending: mocks.pendingCount },
  }),
}));
vi.mock("@/redux/api/apiSlice", () => ({ apiSlice: { util: {} } }));
vi.mock("@/hooks/useAppDispatch", () => ({ useAppDispatch: () => vi.fn() }));
vi.mock("@/app/(app)/(auth)/actions", () => ({
  logout: vi.fn(),
  setMode: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push, refresh: vi.fn() }),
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

function openMenu(worksInQueue = false) {
  render(<AdminMenu worksInQueue={worksInQueue} />);
  fireEvent.click(screen.getByRole("button", { name: /Administrera/ }));
}

function expectMemberItems() {
  expect(screen.getByText("Medlemsansökningar")).toBeInTheDocument();
  expect(screen.getByText("Matrikel")).toBeInTheDocument();
  expect(screen.getByText("Statistik")).toBeInTheDocument();
}

afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  mocks.user = userFixture();
  mocks.pendingCount = 0;
  mocks.hasAnyVisible.mockReturnValue(false);
});

describe("AdminMenu", () => {
  it("shows Adminpanel exactly when hasAnyVisible permits it", () => {
    mocks.user = userFixture({ is_admin: true });
    openMenu();
    expect(screen.queryByText("Adminpanel")).not.toBeInTheDocument();
    expect(mocks.hasAnyVisible).toHaveBeenCalledWith(mocks.user);

    cleanup();
    mocks.hasAnyVisible.mockReturnValue(true);
    openMenu();
    expect(screen.getByText("Adminpanel")).toBeInTheDocument();
  });

  it.each([
    ["an admin", { is_admin: true }],
    ["a genebank manager", { is_manager: [1] }],
    ["a matrikel admin", { is_matrikel_admin: true }],
  ])("shows member administration items for %s", (_who, flags) => {
    mocks.user = userFixture(flags);
    openMenu();
    expectMemberItems();
  });

  it("renders nothing for a plain owner", () => {
    render(<AdminMenu />);
    expect(
      screen.queryByRole("button", { name: /Administrera/ }),
    ).not.toBeInTheDocument();
  });

  it("offers Registrera kanin first to those who work in the queue, a helper included (#334)", () => {
    mocks.user = userFixture({ is_owner: null }); // a helper: no panel, no member register
    openMenu(true);
    const items = screen.getAllByRole("menuitem").map((i) => i.textContent);
    expect(items).toEqual(["Registrera kanin", "Handbok"]);
    fireEvent.click(screen.getByText("Registrera kanin"));
    expect(mocks.push).toHaveBeenCalledWith("/stamboken/registrera");
    fireEvent.click(screen.getByText("Handbok"));
    expect(mocks.push).toHaveBeenCalledWith("/stamboken/handbok");

    cleanup();
    mocks.user = userFixture({ is_matrikel_admin: true }); // works in no queue
    openMenu();
    expect(screen.queryByText("Registrera kanin")).not.toBeInTheDocument();
    expect(screen.queryByText("Handbok")).not.toBeInTheDocument();
  });

  it("renders the pending member application count and navigates", () => {
    mocks.user = userFixture({ is_admin: true });
    mocks.pendingCount = 3;
    openMenu();
    fireEvent.click(screen.getByText("Medlemsansökningar (3)"));
    expect(mocks.push).toHaveBeenCalledWith("/medlem/ansokningar");
  });
});
