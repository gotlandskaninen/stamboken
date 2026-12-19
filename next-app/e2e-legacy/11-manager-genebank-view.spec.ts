import { test, expect } from "@playwright/test";
import { dismissCookieBanner } from "./helpers/cookie-banner";

test.describe("Manager Genebank View", () => {
  test("manager can view all herds in genebank", async ({ page }) => {
    await page.goto("/genebank");
    await dismissCookieBanner(page);

    const body = page.locator("body");
    // Wait for the genebank view to load — SPA needs time for /api/user + data
    await expect(body).toContainText(/Gotland/i, { timeout: 15000 });

    // The genebank view shows individuals in a table with columns
    await expect(body).toContainText(/Nummer|Namn|Besättning/i);
  });

  test("manager can see individual details in genebank view", async ({
    page,
  }) => {
    await page.goto("/genebank");
    await dismissCookieBanner(page);

    // Wait for genebank data to load
    await expect(page.locator("body")).toContainText(/Gotland/i, {
      timeout: 15000,
    });

    // The genebank view shows individuals directly in a table
    const tableRows = page
      .locator("table tbody tr")
      .filter({ hasText: /[GM]\d+/ });

    // A genebank view with no rows is a failure, not a pass (Phase 20 Task 6,
    // brief step 2).
    await expect(tableRows.first()).toBeVisible({ timeout: 20000 });
    expect(await tableRows.count()).toBeGreaterThan(0);

    // Click first individual row
    await tableRows.first().click();
    await page.waitForLoadState("networkidle");

    // Should navigate to individual detail
    await expect(page.locator("body")).toContainText(/[GM]\d+-\d+/);
  });

  // #484 (ADR-0020): the old app no longer changes the birth date of a litter with registered rabbits for a manager
  // who neither owns nor keeps it. The litter form must show the API's answer, not a generic error or nothing.
  test("manager is told where a litter's birth date is changed now", async ({
    page,
  }) => {
    await page.goto("/herd/G1274");
    await dismissCookieBanner(page);
    await page.getByRole("tab", { name: "Kullar och parningar" }).click();

    // The seed litter of G1274-2112 and G1398-2011, born 2023-05-15, with registered kits.
    const litter = page
      .locator("tr")
      .filter({ hasText: "G1274-2112" })
      .filter({ hasText: "G1398-2011" })
      .first();
    await expect(litter).toBeVisible({ timeout: 20000 });
    await litter.click();
    await page.getByRole("button", { name: /födselinformation/i }).click();

    // The date picker's label is not tied to its input, so find the input in the birth section's box.
    const birthDate = page
      .locator("div.formBox", {
        has: page.getByText("Födelsedatum", { exact: true }),
      })
      .getByRole("textbox")
      .first();
    await expect(birthDate).toHaveValue("2023-05-15");
    await birthDate.fill("2023-05-16");
    await page.getByRole("button", { name: /^Spara$/ }).click();

    await expect(
      page.getByText(/födelsedatum ändras nu i nya Stamboken/).first(),
    ).toBeVisible();
    await expect(page.getByText(/Något gick fel/)).toHaveCount(0);
  });
});
