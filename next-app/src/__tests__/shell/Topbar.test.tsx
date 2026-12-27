import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { Topbar } from "@/components/shell/Topbar";

const mocks = vi.hoisted(() => ({
  user: {} as Record<string, unknown>,
  search: "",
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/stamboken/alla-kaniner",
  useSearchParams: () => new URLSearchParams(mocks.search),
}));
vi.mock("@/components/shell/useAccount", () => ({
  useAccount: () => ({ user: mocks.user, displayName: "", initials: "" }),
}));
vi.mock("@/lib/mode-context", () => ({ useMode: () => "prod" }));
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
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  mocks.search = "";
});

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

  const asks = (needs_you: number | null) => {
    const fetched = vi.fn(async (_url: string, _init: RequestInit) =>
      needs_you === null
        ? new Response(null, { status: 500 })
        : Response.json({ needs_you }),
    );
    vi.stubGlobal("fetch", fetched);
    return fetched;
  };
  const inbox = (unread = 5) => ({ works_in_queue: true, unread });

  it.each([
    [2, 5, "Meny, 2 ärenden behöver dig", "2"],
    [120, 5, "Meny, 120 ärenden behöver dig", "99+"],
    [0, 5, "Meny, 5 olästa notiser", "5"],
    [0, 0, "Meny", ""],
    [null, 5, "Meny, 5 olästa notiser", "5"], // it could not be read
  ])(
    "with %s cases that need the user and %i unread",
    async (needs, unread, name, shown) => {
      asks(needs);
      render(<Topbar inbox={inbox(unread)} />);
      const button = await screen.findByRole("button", { name });
      expect(button.textContent).toBe(shown);
      const inkorg = screen.getByRole("link", { name: /^Inkorg/ });
      expect(inkorg.textContent).toBe(needs ? `Inkorg${shown}` : "Inkorg");
    },
  );

  it("asks again on every page and when the layout is read again, and keeps the last known", async () => {
    const says = (text: string) =>
      waitFor(() =>
        expect(screen.getByRole("link", { name: /^Inkorg/ }).textContent).toBe(
          text,
        ),
      );
    const layout = inbox();
    asks(2);
    const { rerender } = render(<Topbar inbox={layout} />);
    await says("Inkorg2");
    asks(3);
    mocks.search = "arende=7";
    rerender(<Topbar inbox={layout} />);
    await says("Inkorg3");
    const failed = asks(null);
    mocks.search = "";
    rerender(<Topbar inbox={layout} />);
    await waitFor(() => expect(failed).toHaveBeenCalledTimes(1));
    await says("Inkorg3");
    asks(0);
    rerender(<Topbar inbox={inbox()} />); // after an action, on the same page
    await says("Inkorg");
  });

  it("does not let a slow answer from the page before win", async () => {
    const answers: ((res: Response) => void)[] = [];
    vi.stubGlobal(
      "fetch",
      (_url: string, { signal }: RequestInit) =>
        new Promise<Response>((resolve, reject) => {
          answers.push(resolve);
          signal!.addEventListener("abort", () => reject(signal!.reason));
        }),
    );
    const layout = inbox();
    const { rerender } = render(<Topbar inbox={layout} />);
    mocks.search = "arende=7";
    rerender(<Topbar inbox={layout} />);
    answers[1](Response.json({ needs_you: 1 }));
    await screen.findByRole("link", { name: /^Inkorg 1/ });
    answers[0](Response.json({ needs_you: 9 }));
    await new Promise((done) => setTimeout(done, 20));
    screen.getByRole("link", { name: /^Inkorg 1/ });
  });

  it("asks nothing for one who does not work in the queue", () => {
    const fetched = asks(4);
    render(<Topbar inbox={{ works_in_queue: false, unread: 5 }} />);
    screen.getByRole("button", { name: "Meny, 5 olästa notiser" });
    expect(fetched).not.toHaveBeenCalled();
  });
});
