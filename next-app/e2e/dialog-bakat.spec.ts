import { test, expect, type Locator, type Page } from "../e2e-shared/test";
import { loginInline } from "../e2e-shared/auth";

// Back closes the open dialog and keeps the page (#689). Nothing is saved: every dialog is closed again.
// The yearly report's dialog is in arsrapport-typer.spec.ts, which owns the rounds.

const MEMBER = { username: "test-member", password: "test-member-pass" };
const EMPTY = { username: "test-empty", password: "test-empty-pass" };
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

test.describe("Bakåt på pekskärm och i historiken", () => {
  test.use({
    viewport: { width: 375, height: 812 },
    hasTouch: true,
    isMobile: true,
  });

  const opener = (page: Page) =>
    page.getByRole("button", { name: "Begär en kanin du har köpt" });
  const open = async (page: Page) => {
    await page.goto(BEFORE);
    await page.goto("/stamboken/min-besattning");
    await expect(async () => {
      await opener(page).click({ timeout: 2000 });
      await expect(page.getByRole("dialog")).toBeVisible({ timeout: 1000 });
    }).toPass();
  };

  test("datumväljaren stängs först, och det ifyllda står kvar", async ({
    page,
    context,
  }) => {
    // G1500, which may ask for a rabbit of G1274
    await loginInline(page, context, EMPTY);
    await open(page);
    const request = page.getByRole("dialog", {
      name: "Begär en kanin du har köpt",
    });
    await request.getByRole("textbox").first().fill("G1274-2112");
    await request.getByRole("button", { name: /Sök/ }).click();
    await request.getByRole("button", { name: "Välj datum" }).click();
    // the calendar is a dialog of its own, over the request
    await expect(page.getByRole("grid")).toBeVisible();
    await page.goBack();
    await expect(page.getByRole("grid")).toBeHidden();
    await expect(request.getByRole("textbox").first()).toHaveValue(
      "G1274-2112",
    );
  });

  test("Framåt och sedan Bakåt lämnar sidan direkt", async ({ page }) => {
    await open(page);
    await page.goBack();
    await expect(page.getByRole("dialog")).toBeHidden();
    // the dialog's own step back has landed: there is something to go Forward to
    await page.waitForFunction(
      () =>
        (window as unknown as { navigation: { canGoForward: boolean } })
          .navigation.canGoForward,
    );
    await page.goForward();
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`${BEFORE}$`));
  });

  test("omladdning med öppen ruta: ett Bakåt lämnar sidan", async ({
    page,
  }) => {
    await open(page);
    await page.reload();
    await expect(opener(page)).toBeVisible();
    await expect(page.getByRole("dialog")).toBeHidden();
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`${BEFORE}$`));
  });
});
