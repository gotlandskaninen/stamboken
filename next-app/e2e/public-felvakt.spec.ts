import { test } from "../e2e-shared/test";

// The shared test's own check (#772): each test.fail() provokes one error and must fail on it.

const logga = (page: import("@playwright/test").Page) =>
  page.evaluate(() => console.error("prov: konsolfel"));
const trasig = async (page: import("@playwright/test").Page) => {
  await page.route("**/prov-500", (r) => r.fulfill({ status: 500 }));
  await page.evaluate(() => fetch("/prov-500"));
};

test("konsolfel fäller testet", async ({ page }) => {
  test.fail();
  await page.goto("/integritetspolicy");
  await logga(page);
});
test("ett 500-svar fäller testet", async ({ page }) => {
  test.fail();
  await page.goto("/integritetspolicy");
  await trasig(page);
});
test("ett undantag i adressens sökdel släpper inte ett 500-svar", async ({
  page,
}) => {
  test.fail();
  await page.goto("/integritetspolicy");
  await page.route("**/prov-500**", (r) => r.fulfill({ status: 500 }));
  await page.evaluate(() => fetch("/prov-500?q=https://accounts.google.com/"));
});
test("ofångat fel i ett eget context fäller", async ({ browser, baseURL }) => {
  test.fail();
  const page = await (await browser.newContext({ baseURL })).newPage();
  await page.goto("/integritetspolicy");
  await page.evaluate(() =>
    setTimeout(() => {
      throw new Error("prov: ofångat");
    }),
  );
  await page.waitForTimeout(500);
});
test("404 fäller inte", async ({ page }) => {
  await page.goto("/integritetspolicy");
  await page.evaluate(() => fetch("/finns-inte-prov"));
});
test.describe(() => {
  test.use({ tillatnaFel: /prov: konsolfel|prov-500/ });
  test("tillåtna fel fäller inte", async ({ page }) => {
    await page.goto("/integritetspolicy");
    await logga(page);
    await trasig(page);
  });
});
