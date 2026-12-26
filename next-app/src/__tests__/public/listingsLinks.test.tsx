import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import HomePage from "@/app/(app)/(public)/page";
import { PublicFooter } from "@/components/public/PublicFooter";
import { PublicNav } from "@/components/public/PublicNav";

const mocks = vi.hoisted(() => ({
  listings: false,
  cms: [] as { label: string; href: string }[],
}));
vi.mock("@/lib/marknad-server", () => ({
  siteListingsEnabled: async () => mocks.listings,
}));
vi.mock("@/lib/payload-queries", () => ({
  getNavigation: async () => mocks.cms,
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/" }));

afterEach(cleanup);

/** Every link to the forum or the ads, as "text → address". */
const links = () =>
  screen
    .getAllByRole("link", { hidden: true })
    .filter((a) =>
      /annonser|forum|köpa kanin/i.test(
        `${a.getAttribute("href")} ${a.textContent}`,
      ),
    )
    .map((a) => `${a.textContent} → ${a.getAttribute("href")}`);

describe("the website's way to the ads (#60)", () => {
  it.each([
    ["the CMS's menu", [{ label: "Forum", href: "/medlemsforum" }]],
    ["the menu without the CMS", []],
  ])("%s", async (_, cms) => {
    mocks.cms = cms;
    mocks.listings = false;
    render(await PublicNav());
    expect(links()).toEqual(["Forum → /medlemsforum"]);
    cleanup();
    mocks.listings = true;
    render(await PublicNav());
    expect(links()).toEqual(["Annonser → /annonser"]);
  });

  it("the footer", async () => {
    mocks.listings = false;
    render(await PublicFooter());
    expect(links()).toEqual(["Medlemsforum → /medlemsforum"]);
    cleanup();
    mocks.listings = true;
    render(await PublicFooter());
    expect(links()).toEqual(["Annonser → /annonser"]);
  });

  it("the front page, where a buyer is sent to the ads and no forum is promised", async () => {
    mocks.listings = false;
    render(await HomePage());
    expect(links()).toEqual([
      "Medlemsforum → /medlemsforum",
      "Köpa kanin → → /kontakt",
      "Läs mer → → /medlemsforum",
    ]);
    expect(document.body.textContent).toContain("ett forum och en stambok");
    cleanup();
    mocks.listings = true;
    render(await HomePage());
    expect(links()).toEqual([
      "Annonser → /annonser",
      "Köpa kanin → → /annonser",
      "Läs mer → → /annonser",
    ]);
    expect(document.body.textContent).not.toMatch(/forum/i);
  });
});
