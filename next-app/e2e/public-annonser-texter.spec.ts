import { expect, test } from "../e2e-shared/test";

// The CI stack runs with the ads on (#60); the off state is covered by vitest.
for (const [width, height] of [
  [375, 812],
  [1280, 900],
]) {
  test.describe(`${width} px`, () => {
    test.use({ viewport: { width, height } });

    test("the policy and the manual say what applies with the ads on", async ({
      page,
    }) => {
      await page.goto("/integritetspolicy");
      await expect(
        page.getByRole("heading", {
          name: "När du annonserar eller svarar på en annons",
        }),
      ).toBeVisible();
      await expect(
        page.getByText("Forumet är stängt för nya inlägg."),
      ).toBeVisible();

      await page.goto("/stamboken-online/manual/hela-manualen");
      await expect(
        page.getByRole("heading", { name: "Annonsera en kanin" }),
      ).toBeVisible();
      await expect(page.getByText("Annonserna är inte öppna än.")).toHaveCount(
        0,
      );
      expect(
        await page.evaluate(() => document.body.scrollWidth),
      ).toBeLessThanOrEqual(width);
    });
  });
}
