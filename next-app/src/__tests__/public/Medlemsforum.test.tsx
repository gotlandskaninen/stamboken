import React from "react";
import { afterEach, describe, it, expect, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import MedlemsforumPage from "@/app/(app)/(public)/medlemsforum/page";

vi.mock("@/components/public/PageHeader", () => ({
  PageHeader: ({ lede }: { lede: string }) => lede,
}));

const listings = vi.hoisted(() => ({ on: false }));
vi.mock("@/lib/marknad-server", () => ({
  siteListingsEnabled: async () => listings.on,
}));

afterEach(cleanup);

describe("Medlemsforum (#337)", () => {
  it("sends the reader to the ads once they are on, and still to the old posts (#60)", async () => {
    listings.on = true;
    const { container } = render(await MedlemsforumPage());
    listings.on = false;
    expect(container.textContent).toContain("stängt för nya inlägg");
    expect(container.textContent).not.toContain("Till forumet");
    expect(
      screen
        .getByRole("link", { name: "Till annonserna" })
        .getAttribute("href"),
    ).toBe("/annonser");
    expect(
      screen.getByRole("link", { name: "forum.gotlandskaninen.se" }),
    ).toBeTruthy();
  });

  it("promises no account and says how to advertise without one", async () => {
    const { container } = render(await MedlemsforumPage());
    expect(container.textContent).not.toContain("föreningen skapar");
    expect(container.textContent).toContain("utan konto");
    expect(container.textContent).not.toMatch(/sluten/i); // anyone can read the ads
    expect(
      screen.getByRole("link", { name: "genbanksansvarig" }),
    ).toHaveProperty("pathname", "/kontakt");
  });
});
