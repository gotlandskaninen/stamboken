import "@testing-library/jest-dom/vitest";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { NAV_ITEMS } from "@/components/shell/nav-items";
import { TopbarNav } from "@/components/shell/TopbarNav";

let pathname = "/stamboken/min-besattning";

vi.mock("next/navigation", () => ({
  usePathname: () => pathname,
}));

beforeAll(async () => {
  await import("@/i18n");
});

afterEach(() => {
  pathname = "/stamboken/min-besattning";
  cleanup();
});

describe("TopbarNav", () => {
  it("exports exactly the four breeder dashboard destinations in order", () => {
    expect(NAV_ITEMS.map((item) => item.href)).toEqual([
      "/stamboken/min-besattning",
      "/stamboken/alla-kaniner",
      "/stamboken/genetik",
      "/stamboken/provparning",
    ]);
    expect(NAV_ITEMS.map((item) => item.i18nKey)).toEqual([
      "sidebar.minBesattning",
      "sidebar.allaKaniner",
      "sidebar.genetik",
      "sidebar.provparning",
    ]);
  });

  it("keeps template demo and role-gated destinations out of breeder navigation", () => {
    const demoKeys = [
      "dashboard",
      "projects",
      "orders",
      "invoices",
      "calendar",
      "documentation",
    ];

    expect(NAV_ITEMS.map((item) => item.key)).not.toEqual(
      expect.arrayContaining(demoKeys),
    );
    expect(NAV_ITEMS.every((item) => !item.href.startsWith("/medlem"))).toBe(
      true,
    );
    expect(
      NAV_ITEMS.every((item) => !item.href.toLowerCase().includes("admin")),
    ).toBe(true);
  });

  it("leaves out Genetik for a user without a genebank", () => {
    render(<TopbarNav />);
    expect(screen.queryByRole("link", { name: "Genetik" })).toBeNull();
  });

  it("renders the Swedish dashboard links and Årsrapport in navigation order", () => {
    render(<TopbarNav genetics />);

    const navigation = screen.getByRole("navigation", {
      name: "Huvudmeny",
    });

    expect(
      within(navigation)
        .getAllByRole("link")
        .map((link) => ({
          name: link.textContent,
          href: link.getAttribute("href"),
        })),
    ).toEqual([
      { name: "Min besättning", href: "/stamboken/min-besattning" },
      { name: "Alla kaniner", href: "/stamboken/alla-kaniner" },
      { name: "Genetik", href: "/stamboken/genetik" },
      { name: "Provparning", href: "/stamboken/provparning" },
      { name: "Årsrapport", href: "/stamboken/arsrapport" },
    ]);
  });

  it("leaves out Min besättning for a user without a herd", () => {
    render(<TopbarNav hasHerd={false} />);
    expect(screen.queryByRole("link", { name: "Min besättning" })).toBeNull();
    expect(screen.getByRole("link", { name: "Alla kaniner" })).toBeVisible();
  });

  it("leaves out Blanketter for a user without a herd or a role", () => {
    render(<TopbarNav hasHerd={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Resurser" }));
    expect(screen.queryByRole("link", { name: "Blanketter" })).toBeNull();
    expect(screen.getByRole("link", { name: "Färgatlas" })).toBeVisible();
  });

  it("marks the current dashboard link as the active page", () => {
    pathname = "/stamboken/genetik";

    render(<TopbarNav genetics />);

    expect(screen.getByRole("link", { name: "Genetik" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("keeps a dashboard link active on its nested routes", () => {
    pathname = "/stamboken/genetik/arsrapport";

    render(<TopbarNav genetics />);

    expect(screen.getByRole("link", { name: "Genetik" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("gathers Färgatlas and Avelsråd under Resurser", () => {
    pathname = "/stamboken/fargatlas";
    render(<TopbarNav />);

    const knapp = screen.getByRole("button", { name: "Resurser" });
    expect(knapp).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("link", { name: "Färgatlas" })).toBeNull();

    fireEvent.click(knapp);
    expect(knapp).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("link", { name: "Färgatlas" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    const avelsrad = screen.getByRole("link", { name: "Avelsråd" });
    expect(avelsrad).toHaveAttribute("href", "/stamboken/avelsrad");
    expect(avelsrad).not.toHaveAttribute("target");

    expect(screen.getByRole("link", { name: "Blanketter" })).toHaveAttribute(
      "href",
      "/stamboken/blanketter",
    );

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("link", { name: "Färgatlas" })).toBeNull();
  });
});

describe("TopbarNav: Annonser (#60)", () => {
  it("is there only while the public ads are on", () => {
    render(<TopbarNav />);
    expect(screen.queryByRole("link", { name: "Annonser" })).toBeNull();
    cleanup();
    render(<TopbarNav listings />);
    expect(screen.getByRole("link", { name: "Annonser" })).toHaveAttribute(
      "href",
      "/stamboken/annonser",
    );
  });
});
