import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { UserContext } from "@/lib/user-context";
import { AvatarMenu } from "@/components/shell/AvatarMenu";

const mocks = vi.hoisted(() => ({
  user: null as UserContext | null,
  mode: "demo",
  pendingCount: 0,
  hasAnyVisible: vi.fn(),
  dispatch: vi.fn(),
  push: vi.fn(),
  refresh: vi.fn(),
  setMode: vi.fn(async () => undefined),
  resetApiState: vi.fn(() => ({ type: "api/resetApiState" })),
}));

vi.mock("@/lib/user-context", () => ({
  useUser: () => mocks.user,
}));

vi.mock("@/lib/mode-context", () => ({
  useMode: () => mocks.mode,
}));

vi.mock(
  "@/app/(app)/stamboken/(dashboard)/admin/_components/navConfig",
  async (importOriginal) => ({
    // isMemberAdmin stays real — the medlem-menu tests toggle the flags.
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

vi.mock("@/redux/api/apiSlice", () => ({
  apiSlice: {
    util: {
      resetApiState: mocks.resetApiState,
    },
  },
}));

vi.mock("@/hooks/useAppDispatch", () => ({
  useAppDispatch: () => mocks.dispatch,
}));

vi.mock("@/app/(app)/(auth)/actions", () => ({
  setMode: mocks.setMode,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: mocks.push,
    refresh: mocks.refresh,
  }),
}));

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

function openMenu() {
  render(<AvatarMenu />);
  fireEvent.click(screen.getByRole("button", { name: /^Konto/ }));
}

afterEach(() => {
  cleanup();
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.user = userFixture();
  mocks.mode = "demo";
  mocks.pendingCount = 0;
  mocks.hasAnyVisible.mockReturnValue(false);
});

describe("AvatarMenu", () => {
  it("names the button after the user and keeps the name inside the label", () => {
    render(<AvatarMenu />);
    expect(
      screen.getByRole("button", { name: "Konto: Test Owner" }),
    ).toHaveTextContent("Test");
  });

  it("has the account items, with Mina inskick, and no admin items", () => {
    mocks.user = userFixture({ is_admin: true });
    mocks.pendingCount = 3;
    openMenu();

    for (const name of ["Profil", "Mina inskick", "Manual", "Logga ut"])
      expect(screen.getByRole("menuitem", { name })).toBeInTheDocument();
    expect(
      screen.getByRole("menuitem", { name: "Mina inskick" }),
    ).toBeInTheDocument();
    for (const text of [
      "Adminpanel",
      "Medlemsansökningar",
      "Matrikel",
      "Statistik",
    ])
      expect(screen.queryByText(text)).not.toBeInTheDocument();
    // The role line is shown for member admins only.
    expect(screen.getByText("Inloggad som administratör")).toBeInTheDocument();
  });

  it("shows no role line to a plain owner", () => {
    openMenu();
    expect(screen.queryByText(/Inloggad som/)).not.toBeInTheDocument();
  });

  it("shows the unread count on Notiser and says it in the button's name", () => {
    render(<AvatarMenu unread={4} />);
    // The pip is aria-hidden, so the name carries the count (Mina inskick left the top bar).
    fireEvent.click(
      screen.getByRole("button", {
        name: "Konto: Test Owner, 4 olästa notiser",
      }),
    );
    expect(screen.getByText("Notiser (4)")).toBeInTheDocument();
  });

  it("shows the mode toggle only for users with production access", () => {
    mocks.user = userFixture({ v2_prod_access: true });

    openMenu();

    expect(
      screen.getByRole("menuitem", {
        name: /Byt till (testmiljön|riktiga stamboken)/,
      }),
    ).toBeInTheDocument();

    cleanup();
    mocks.user = userFixture({ v2_prod_access: false });

    openMenu();

    expect(
      screen.queryByRole("menuitem", {
        name: /Byt till (testmiljön|riktiga stamboken)/,
      }),
    ).not.toBeInTheDocument();
  });

  // A Server Action is refused from a page older than the build (#679), and the session would stay.
  it("signs out at an address that outlives a build, and leaves only when that went well", async () => {
    vi.stubGlobal("location", { href: "/stamboken" });
    const post = vi.fn(async () => new Response(null, { status: 502 }));
    vi.stubGlobal("fetch", post);
    openMenu();
    const signOut = () =>
      fireEvent.click(screen.getByRole("menuitem", { name: "Logga ut" }));
    signOut();
    await vi.waitFor(() => expect(post).toHaveBeenCalled());
    expect(post).toHaveBeenCalledWith("/auth/logga-ut", { method: "POST" });
    expect(window.location.href).toBe("/stamboken");
    post.mockResolvedValue(new Response(null, { status: 204 }));
    signOut();
    await vi.waitFor(() => expect(window.location.href).toBe("/"));
    vi.unstubAllGlobals();
  });

  it("remembers a confirmed switch to testmiljön for the Kom igång list", async () => {
    localStorage.clear();
    mocks.user = userFixture({ v2_prod_access: true });
    mocks.mode = "prod";
    openMenu();
    fireEvent.click(
      screen.getByRole("menuitem", { name: "Byt till testmiljön" }),
    );
    expect(localStorage.getItem("sb-onboarding-tried-demo")).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "Ja, byt till testmiljön" }),
    );
    await vi.waitFor(() =>
      expect(localStorage.getItem("sb-onboarding-tried-demo")).toBe("1"),
    );
    expect(mocks.setMode).toHaveBeenCalledWith("demo");
  });

  it("does not mark testmiljön when switching to riktiga stamboken", async () => {
    localStorage.clear();
    mocks.user = userFixture({ v2_prod_access: true });
    mocks.mode = "demo";
    openMenu();
    fireEvent.click(
      screen.getByRole("menuitem", { name: "Byt till riktiga stamboken" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Ja, byt till riktiga stamboken" }),
    );
    await vi.waitFor(() => expect(mocks.refresh).toHaveBeenCalled());
    expect(localStorage.getItem("sb-onboarding-tried-demo")).toBeNull();
  });
});
