import { test, expect } from "../e2e-shared/test";

// Genetik's four tabs do not fit a phone (#671): opened from a link or reloaded,
// the selected one must still be in full view. MUI scrolls to it only once.
test("a linked tab on Genetik is fully visible at 375 px", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/stamboken/genetik?tab=inavelsgranser");
  await expect(page.getByLabel("Bra upp till (%)")).toBeVisible({
    timeout: 15000,
  });
  await expect(
    page.getByRole("tab", { name: "Inavelsgränser" }),
  ).toBeInViewport({ ratio: 0.99 });
});
