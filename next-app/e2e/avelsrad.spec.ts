import { test, expect } from "../e2e-shared/test";

// The made-up text from `flask seed create` (cli/seed.py, _avelsrad_text). Auth: storageState gk-owner.
test("Avelsråd öppnas från menyn Resurser", async ({ page }) => {
  await page.goto("/stamboken/min-besattning");
  const link = page.getByRole("link", { name: "Avelsråd" });
  // A click before React has hydrated the menu button is lost.
  await expect(async () => {
    await page.getByRole("button", { name: "Resurser" }).click();
    await expect(link).toBeVisible({ timeout: 1000 });
  }).toPass();
  await link.click();
  await expect(page).toHaveURL(/\/stamboken\/avelsrad$/);
  await expect(
    page.getByRole("heading", { level: 1, name: "Avelsråd" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { level: 2, name: "Påhittade testråd" }),
  ).toBeVisible();
});
