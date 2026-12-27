import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { Topbar } from "@/components/shell/Topbar";

const mocks = vi.hoisted(() => ({ user: {} as Record<string, unknown> }));

vi.mock("next/navigation", () => ({
  usePathname: () => "/stamboken/alla-kaniner",
}));
vi.mock("@/components/shell/useAccount", () => ({
  useAccount: () => ({ user: mocks.user, displayName: "", initials: "" }),
}));
vi.mock("@/components/tour/Tour.client", () => ({ useStartTour: () => null }));
vi.mock("@/components/tyck-till/TyckTillDialog.client", () => ({
  TyckTillDialog: () => null,
}));
vi.mock("@/components/shell/NotificationBell", () => ({
  NotificationBell: () => null,
}));
vi.mock("@/components/shell/AvatarMenu", () => ({ AvatarMenu: () => null }));
vi.mock("@/components/shell/AdminMenu", () => ({ AdminMenu: () => null }));
vi.mock("@/components/shell/MobileMenu", () => ({ MobileMenu: () => null }));
vi.mock("@/components/shell/LanguageToggle", () => ({
  LanguageToggle: () => null,
}));

beforeAll(async () => {
  await import("@/i18n");
});
afterEach(cleanup);

describe("Topbar", () => {
  it.each([
    ["an owner", { is_owner: ["G1"], is_manager: null }, false],
    ["a manager", { is_manager: [2] }, true],
    ["an admin", { is_admin: true }, true],
  ])("Genetik in the top links for %s", (_, user, sees) => {
    mocks.user = user;
    render(<Topbar />);
    const nav = screen.getByRole("navigation", { name: "Huvudmeny" });
    expect(!!within(nav).queryByRole("link", { name: "Genetik" })).toBe(sees);
  });

  it.each([
    [2, 5, "Meny, 2 ärenden behöver dig", "2"],
    [120, 5, "Meny, 120 ärenden behöver dig", "99+"],
    [0, 5, "Meny, 5 olästa notiser", "5"],
    [0, 0, "Meny", ""],
  ])(
    "on the phone, with %i cases that need the user and %i unread",
    (needs_you, unread, name, shown) => {
      render(<Topbar inbox={{ works_in_queue: true, needs_you, unread }} />);
      expect(screen.getByRole("button", { name }).textContent).toBe(shown);
      const inkorg = screen.getByRole("link", { name: /^Inkorg/ });
      expect(inkorg.textContent).toBe(needs_you ? `Inkorg${shown}` : "Inkorg");
    },
  );
});
