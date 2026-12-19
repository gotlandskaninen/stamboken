import { test, expect } from "@playwright/test";

test.describe("Register Individual", () => {
  // #484 (ADR-0020): POST /api/individual answers 410; the form is replaced by a note.
  test("owner is sent to the new Stamboken to register a rabbit", async ({
    page,
  }) => {
    await page.goto("/owner");
    await page.waitForLoadState("networkidle");

    // Click the add/register button — legacy shows "Lägg till" in breeding list
    const addButton = page
      .locator("button, a")
      .filter({ hasText: /Ny individ|Lägg till|Registrera/i })
      .first();
    await expect(addButton).toBeVisible({ timeout: 10000 });
    await addButton.click();
    await page.waitForLoadState("networkidle");

    const body = page.locator("body");
    await expect(body).toContainText(/Kaniner registreras nu i nya Stamboken/i);
    await expect(body).not.toContainText(/Lägg till en ny kanin/i);
  });
});
