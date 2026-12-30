import { test, expect } from "../e2e-shared/test";

// The matrikel guide is for those who keep the member register: admins and
// matrikel admins read it. Other logged-in users get a 404 for the page and
// its screenshots (they live outside public/); visitors who are not logged in
// are sent to sign in, as on every page under /medlem.

test("an admin reads the guide, its pictures and its anchors", async ({
  page,
}) => {
  await page.goto("/medlem/matrikel");
  await page.getByRole("link", { name: "Guide", exact: true }).click();
  await expect(page).toHaveURL(/\/medlem\/guide$/);
  await expect(
    page.getByRole("heading", { level: 1, name: "Guide för matrikeln" }),
  ).toBeVisible();

  // An old link to a section, opened from somewhere else, leads to its page.
  await page.goto("about:blank");
  await page.goto("/medlem/guide#koppla-ett-konto");
  await expect(page).toHaveURL(/\/medlem\/guide\/koppla-ett-konto$/);
  await page.getByRole("link", { name: "← Till guiden" }).first().click();
  await page
    .getByRole("searchbox", { name: "Sök i guiden" })
    .fill("betalat avgiften");
  await expect(
    page.getByRole("link", { name: "Notera betald avgift" }),
  ).toBeVisible();

  // Who may do what is in the table's head, so it stays on a phone.
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/medlem/guide/koppla-en-besättning");
  await expect(
    page.getByRole("columnheader", { name: "Ny besättning" }),
  ).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 800 });

  await page.goto("/medlem/guide/hela-guiden");
  const shot = page.getByRole("img", { name: "Matrikeln" });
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
});

const TEXTS = [
  "/medlem/guide",
  "/medlem/guide/koppla-ett-konto",
  "/medlem/guide/hela-guiden",
  "/medlem/guide/sokindex",
];

test.describe("a breeder", () => {
  test.use({ storageState: "e2e/.auth/gk-owner.json" });

  test("gets 404 for the guide and its pictures", async ({ page, request }) => {
    for (const text of TEXTS) {
      const res = await page.goto(text);
      expect(res?.status(), text).toBe(404);
    }
    expect(
      (await request.get("/medlem/guide/bild/matrikel.png")).status(),
    ).toBe(404);
  });
});

test.describe("someone not logged in", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("is sent to sign in for the guide, and gets 404 for its pictures", async ({
    page,
    request,
  }) => {
    // Like every page under /medlem: the middleware asks for a login first.
    for (const text of TEXTS) {
      await page.goto(text);
      await expect(page, text).toHaveURL(/\/auth\/sign-in/);
    }
    expect(
      (await request.get("/medlem/guide/bild/matrikel.png")).status(),
    ).toBe(404);
  });
});
