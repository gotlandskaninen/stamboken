import { test, expect, type Locator, type Page } from "@playwright/test";
import { loginInline } from "../e2e-shared/auth";

// Back closes the open dialog and keeps the page (#689). Nothing is saved: every dialog is closed again.
// The yearly report's dialog is in arsrapport-typer.spec.ts, which owns the rounds.

const MEMBER = { username: "test-member", password: "test-member-pass" };
const ADMIN = { username: "test-admin", password: "test-admin-pass" };

// Where Back would land if it left the page.
const BEFORE = "/stamboken/alla-kaniner";

async function backCloses(page: Page, path: string, opener: Locator) {
  await page.goto(BEFORE);
  await page.goto(path);
  const dialog = page.getByRole("dialog");
  // the first tap may come before React has hydrated the page
  const open = () =>
    expect(async () => {
      if (!(await dialog.isVisible())) await opener.click({ timeout: 2000 });
      await expect(dialog).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 60_000 });
  await open();
  const url = page.url();
  const scrolled = await page.evaluate(() => window.scrollY);

  await page.goBack();
  await expect(dialog).toBeHidden();
  expect(page.url()).toBe(url);
  expect(await page.evaluate(() => window.scrollY)).toBe(scrolled);
  // Forward opens nothing
  await page.goForward();
  await expect(dialog).toBeHidden();

  await open();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  expect(page.url()).toBe(url);
  // and no extra step is left: the next Back leaves the page
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`${BEFORE}$`));
}

for (const width of [375, 1280]) {
  test.describe(`Bakåt stänger rutan, ${width} px`, () => {
    test.use({ viewport: { width, height: 812 } });

    test("Min besättning: begär en köpt kanin", async ({ page }) => {
      await backCloses(
        page,
        "/stamboken/min-besattning",
        page.getByRole("button", { name: "Begär en kanin du har köpt" }),
      );
    });

    test("Kullar: numrera om kullarna", async ({ page }) => {
      await backCloses(
        page,
        "/stamboken/min-besattning?tab=breeding",
        page.getByRole("button", { name: "Numrera om kullarna 2024" }),
      );
    });

    test("Profil: lägg till person", async ({ page, context }) => {
      await loginInline(page, context, MEMBER);
      await backCloses(
        page,
        "/stamboken/profil",
        page.getByRole("button", { name: "Lägg till person" }),
      );
    });

    test.describe("Administrera", () => {
      test.use({ storageState: "e2e/.auth/admin.json" });

      test("adminpanelen: logga ut alla", async ({ page }) => {
        await backCloses(
          page,
          "/stamboken/admin/system/online",
          page.getByRole("button", { name: /Logga ut alla/ }),
        );
      });

      test("matrikeln: nytt medlemskap", async ({ page, context }) => {
        await loginInline(page, context, ADMIN);
        await backCloses(
          page,
          "/medlem/matrikel",
          page.getByRole("button", { name: "Nytt medlemskap" }),
        );
      });
    });
  });
}
