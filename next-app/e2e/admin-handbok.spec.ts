import { test, expect } from "../e2e-shared/test";
import { loginAndSaveState } from "../e2e-shared/auth";

// The handbook (genbanksansvarig and administratör) is for those who work in
// the intake queue: admin, genbanksansvarig and genbankshjälpare. Everyone
// else logged in gets 404 for the page and its pictures (they live outside
// public/); visitors who are not logged in are sent to sign in.

const PICTURE = "/stamboken/handbok/bild/admin-desktop.png";

test("an admin reads the handbook from Administrera, with pictures and working anchors", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/stamboken/admin");
  await page.getByRole("button", { name: /Administrera/ }).click();
  await page.getByRole("menuitem", { name: "Handbok" }).click();
  await expect(page).toHaveURL(/\/stamboken\/handbok$/);
  await expect(
    page.getByRole("heading", { level: 1, name: "Handbok" }),
  ).toBeVisible();
  // The coverage gate's route markers stay out of the page.
  await expect(page.getByText("route: /")).toHaveCount(0);

  const shot = page.getByRole("img", { name: "Adminpanelen" }).first();
  await shot.scrollIntoViewIfNeeded();
  await expect
    .poll(() => shot.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);

  const missing = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLAnchorElement>('article a[href^="#"]')]
      .map((a) => a.hash.slice(1))
      .filter((hash) => !document.getElementById(decodeURIComponent(hash))),
  );
  expect(missing).toEqual([]);

  // Links into the manual go to the public page, on this host.
  const intoManual = await page
    .locator('article a[href^="/stamboken-online/manual#"]')
    .count();
  expect(intoManual).toBeGreaterThan(0);
});

test("the handbook is not horizontally scrollable at 375 px", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/stamboken/handbok#inkorg");
  await expect(
    page.getByRole("heading", { level: 1, name: "Handbok" }),
  ).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(375);
});

for (const role of ["helper", "manager"] as const) {
  test.describe(`a queue worker (${role})`, () => {
    // The request fixture inherits the project's admin session; sign it out.
    test.use({ storageState: { cookies: [], origins: [] } });

    test("reads the handbook and its pictures", async ({
      page,
      context,
      request,
    }, testInfo) => {
      await context.clearCookies();
      await loginAndSaveState(
        page,
        context,
        role,
        testInfo.outputPath(`${role}.json`),
      );
      await page.goto("/stamboken/handbok");
      await expect(
        page.getByRole("heading", { level: 1, name: "Handbok" }),
      ).toBeVisible();
      expect((await page.request.get(PICTURE)).status()).toBe(200);
      // A request without the role's cookie is turned away.
      expect((await request.get(PICTURE)).status()).toBe(404);
    });
  });
}

test.describe("a breeder", () => {
  test.use({ storageState: "e2e/.auth/gk-owner.json" });

  test("gets 404 for the handbook and its pictures", async ({
    page,
    request,
  }) => {
    const res = await page.goto("/stamboken/handbok");
    expect(res?.status()).toBe(404);
    expect((await page.request.get(PICTURE)).status()).toBe(404);
    expect((await request.get(PICTURE)).status()).toBe(404);
  });
});

test.describe("someone not logged in", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("is sent to sign in for the handbook, and gets 404 for its pictures", async ({
    page,
    request,
  }) => {
    await page.goto("/stamboken/handbok");
    await expect(page).toHaveURL(/\/auth\/sign-in/);
    expect((await request.get(PICTURE)).status()).toBe(404);
  });
});
