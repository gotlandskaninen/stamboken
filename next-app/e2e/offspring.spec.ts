import { test, expect } from "../e2e-shared/test";

// Seed data: G1274-2112 "Visby Vilda" is the mother of G1274-2311 "Visby Junior".
const DOE = "G1274-2112";

test.describe("Kullar och avkommor på kaninsidan", () => {
  test.use({ viewport: { width: 375, height: 800 } });

  test("the numbers first, then the list with links, at 375 px", async ({
    page,
  }) => {
    await page.goto(`/stamboken/individ/${DOE}`);

    await expect(
      page.getByText(/Kullar:\s[1-9]\d* · Avkommor i Stamboken:\s[1-9]/),
    ).toBeVisible({ timeout: 15000 });
    const kit = page.getByRole("link", { name: /G1274-2311.*besättning/ });
    await expect(kit).toBeHidden();

    await page.getByRole("button", { name: "Visa avkommorna" }).click();

    await expect(kit).toBeVisible();
    expect((await kit.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      ),
    ).toBeLessThanOrEqual(0);
    await kit.click();
    await page.waitForURL(/\/stamboken\/individ\/G1274-2311/, {
      timeout: 15000,
    });
  });
});
