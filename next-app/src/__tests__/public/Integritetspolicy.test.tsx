import React from "react";
import { afterEach, describe, it, expect, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import IntegritetspolicyPage from "@/app/(app)/(public)/integritetspolicy/page";

vi.mock("@/components/public/PageHeader", () => ({ PageHeader: () => null }));

const listings = vi.hoisted(() => ({ on: false }));
vi.mock("@/lib/marknad-server", () => ({
  siteListingsEnabled: async () => listings.on,
}));

afterEach(cleanup);

const ADS = "När du annonserar eller svarar på en annons";
const text = async (on: boolean) => {
  listings.on = on;
  const { container } = render(await IntegritetspolicyPage());
  return container.textContent!.replace(/\s+/g, " ");
};

describe("Integritetspolicy and the ads (#60)", () => {
  it("says nothing about the ads while they are off", async () => {
    const page = await text(false);
    expect(screen.queryByRole("heading", { name: ADS })).toBeNull();
    expect(page).toContain("Det fristående forumet ska ersättas");
    expect(page).toContain("ändrades senast den 30 december 2026");
    expect(page).not.toContain("svar_kod");
    expect(page).not.toContain("Har kaninen eller kullen en annons");
  });

  it("has the ads' section after the buyer's, and the closed forum, once on", async () => {
    const page = await text(true);
    const headings = screen
      .getAllByRole("heading", { level: 2 })
      .map((h) => h.textContent);
    expect(headings.indexOf(ADS)).toBe(
      headings.indexOf("När du köper en kanin av en medlem") + 1,
    );
    expect(page).toContain("Annonsen visas i 90 dagar");
    // corrected to what the code does (PR 824)
    expect(page).toContain("och för genbanksansvariga och administratörer");
    expect(page).toContain(
      "föräldrarnas namn. Saknar en förälder namn trycks numret",
    );
    expect(page).toContain("30 dagar efter sitt slutdatum");
    expect(page).toContain("inom två dygn");
    expect(page).toContain("senast 90 dagar efter att anmälan är avgjord");
    expect(page).toContain("visas bilden bara om den har krysset");
    expect(page).toContain("medlemmar, genbanksansvariga och administratörer");
    expect(page).toContain("kan sluta visas tidigare");
    expect(page).toContain("en kaka (svar_kod) i tio minuter");
    expect(page).toContain("sparar vi också vilket konto och medlemskap");
    expect(page).toContain("ingår i medlemskapet (avtal)");
    expect(page).toContain("väljer du vilka bilder som ska vara med");
    expect(page).toContain(
      "Meddelanden och anmälningar raderas efter 30 dagar.",
    );
    expect(page).toContain("Forumet är stängt för nya inlägg.");
    expect(page).not.toContain("Det fristående forumet ska ersättas");
    expect(page).toContain("ändrades senast den 30 december 2026");
  });
});
