import { expect, test } from "../e2e-shared/test";

// The CI stack runs with the ads on (#60). Who may read the handbook at all is admin-handbok.spec.ts.
for (const [width, height] of [
  [375, 812],
  [1280, 900],
]) {
  test(`the handbook's sections about ads are open at ${width} px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/stamboken/handbok/hela-handboken");
    await expect(
      page.getByRole("heading", { name: "Ta hand om en anmäld annons" }),
    ).toBeVisible();
    await expect(page.getByText("Annonserna är inte öppna än.")).toHaveCount(0);
  });
}
