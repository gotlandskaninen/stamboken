import { test, expect } from "../e2e-shared/test";

// Helper: land on the dashboard and wait for the topbar nav to render.
async function waitForTopbar(page: import("@playwright/test").Page) {
  await page.goto("/stamboken/min-besattning", { waitUntil: "networkidle" });
  await expect(page.getByText("Min besättning").first()).toBeVisible({
    timeout: 15000,
  });
}

test.describe("i18n - default Swedish language", () => {
  test("html lang attribute is sv by default", async ({ page }) => {
    await page.goto("/stamboken/min-besattning");
    expect(await page.locator("html").getAttribute("lang")).toBe("sv");
  });

  test("topbar shows Swedish labels by default", async ({ page }) => {
    await waitForTopbar(page);
    await expect(page.getByText("Min besättning").first()).toBeVisible();
    await expect(page.getByText("Alla kaniner").first()).toBeVisible();
    await expect(page.getByText("Provparning").first()).toBeVisible();
  });
});

// The switch is off until the English is complete (#768)
test("there is no language button", async ({ page }) => {
  await waitForTopbar(page);
  await expect(page.getByRole("button", { name: /Byt språk/ })).toHaveCount(0);
});
