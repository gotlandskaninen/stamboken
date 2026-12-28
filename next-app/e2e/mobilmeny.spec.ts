import { test, expect, type Page, type TestInfo } from "../e2e-shared/test";

// The mobile menu is a MUI Drawer (#333): a tap outside, Escape and ✕ close it,
// like the public site's menu. Runs as the owner from the project's storageState.
test.use({ viewport: { width: 375, height: 740 }, hasTouch: true });

const APP = "/stamboken/min-besattning";
const menu = (page: Page) =>
  page.getByRole("navigation", { name: "Mobilmeny" });

// /^Meny/: the name grows with the unread count, and "Stäng menyn" must not match.
const menuButton = (page: Page) => page.getByRole("button", { name: /^Meny/ });

async function open(page: Page) {
  // A click before React has hydrated the menu button is lost.
  await page.waitForFunction(() =>
    Object.keys(document.querySelector('[data-tour="menu"]') ?? {}).some((k) =>
      k.startsWith("__reactFiber"),
    ),
  );
  await menuButton(page).click();
  await expect(menu(page)).toBeVisible();
}

test("Escape closes the menu and focus returns to the menu button", async ({
  page,
}) => {
  await page.goto(APP);
  await open(page);
  await page.keyboard.press("Escape");
  await expect(menu(page)).toBeHidden();
  await expect(menuButton(page)).toBeFocused();
});

test("a tap outside the menu closes it", async ({ page }) => {
  await page.goto(APP);
  await open(page);
  // The drawer is 300 px wide from the left; the backdrop takes the rest.
  await page.mouse.click(350, 400);
  await expect(menu(page)).toBeHidden();
});

test("✕ closes the menu", async ({ page }) => {
  await page.goto(APP);
  await open(page);
  await page.getByRole("button", { name: "Stäng menyn" }).click();
  await expect(menu(page)).toBeHidden();
});

test("choosing a page closes the menu", async ({ page }) => {
  await page.goto(APP);
  await open(page);
  await menu(page).getByRole("link", { name: "Alla kaniner" }).click();
  await expect(page).toHaveURL(/\/stamboken\/alla-kaniner/);
  await expect(menu(page)).toBeHidden();
});

test("the account button is hidden; the drawer holds help and account", async ({
  page,
}) => {
  await page.goto(APP);
  await expect(page.getByRole("button", { name: /^Konto/ })).toBeHidden();
  await open(page);
  const nav = menu(page);
  await expect(nav.getByText("Hjälp och konto")).toBeVisible();
  await expect(nav.getByRole("link", { name: "Profil" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Mina inskick" })).toBeVisible();
  await expect(nav.getByRole("button", { name: "Logga ut" })).toBeVisible();
  // The owner has no role, so no Administrera group.
  await expect(nav.getByRole("link", { name: "Matrikel" })).toHaveCount(0);
});

// Pictures for the review of #335, attached to the HTML report. They assert
// nothing; the top-bar measurement is attached as numbers.
async function shoot(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, {
    body: await page.screenshot(),
    contentType: "image/png",
  });
}

test.describe("bilder för granskningen", () => {
  const ROLES = [
    ["medlem", "e2e/.auth/gk-owner.json"],
    ["genbanksansvarig", "e2e/.auth/gk-manager.json"],
    ["admin", "e2e/.auth/admin.json"],
  ] as const;
  for (const [role, storageState] of ROLES) {
    test.describe(role, () => {
      test.use({ storageState, viewport: { width: 390, height: 844 } });
      test(`mobil 390 px, öppen meny (${role})`, async ({ page }, testInfo) => {
        await page.goto("/stamboken/alla-kaniner");
        await open(page);
        await page.waitForTimeout(400); // the drawer's slide-in
        await shoot(page, testInfo, `mobil-390-${role}-overst.png`);
        await menu(page).evaluate((nav) =>
          nav.closest(".MuiDrawer-paper")?.scrollTo(0, nav.scrollHeight),
        );
        await shoot(page, testInfo, `mobil-390-${role}-nederst.png`);
      });
    });
  }

  // The top bar as numbers: the space left between the links and the
  // right-hand group, and each shown item's width (for the roles the test
  // users lack, e.g. a genbanksansvarig with a herd and Inkorg).
  async function measure(page: Page) {
    return page.evaluate(() => {
      const inner = document.querySelector(
        'header:has([data-tour="menu"]) > div',
      ) as HTMLElement;
      const [left, right] = Array.from(inner.children);
      const shown = Array.from(left.querySelectorAll("a, button")).filter(
        (e) => e.getClientRects().length > 0,
      );
      const lastRight = Math.max(
        ...shown.map((e) => e.getBoundingClientRect().right),
      );
      return {
        width: window.innerWidth,
        gap: Math.round(right.getBoundingClientRect().left - lastRight),
        pageOverflow: document.documentElement.scrollWidth > window.innerWidth,
        items: shown.map((e) => [
          (e.textContent ?? "").trim() || e.getAttribute("aria-label"),
          Math.round(e.getBoundingClientRect().width),
        ]),
        right: Math.round(right.getBoundingClientRect().width),
      };
    });
  }

  test.describe("medlem på datorn", () => {
    test.use({ storageState: "e2e/.auth/gk-owner.json", hasTouch: false });
    test("dator 1600 px, Min besättning", async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 1600, height: 900 });
      await page.goto(APP);
      await shoot(page, testInfo, "dator-1600-medlem.png");
      await testInfo.attach("toppraden-medlem.json", {
        body: JSON.stringify(await measure(page), null, 2),
        contentType: "application/json",
      });
    });
  });

  test.describe("admin på datorn", () => {
    test.use({ storageState: "e2e/.auth/admin.json", hasTouch: false });

    for (const width of [1280, 1920]) {
      test(`dator ${width} px, Administrera och kontomenyn`, async ({
        page,
      }, testInfo) => {
        await page.setViewportSize({ width, height: 900 });
        await page.goto("/stamboken/alla-kaniner");
        await shoot(page, testInfo, `dator-${width}-stangd.png`);
        await page.getByRole("button", { name: "Administrera" }).click();
        await expect(
          page.getByRole("menuitem", { name: "Matrikel" }),
        ).toBeVisible();
        await shoot(page, testInfo, `dator-${width}-administrera.png`);
        await page.keyboard.press("Escape");
        await page.getByRole("button", { name: /^Konto/ }).click();
        await expect(
          page.getByRole("menuitem", { name: "Logga ut" }),
        ).toBeVisible();
        await shoot(page, testInfo, `dator-${width}-konto.png`);
      });
    }

    test("toppraden får plats från 1280 px", async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto("/stamboken/alla-kaniner");
      await expect(
        page.getByRole("button", { name: "Administrera" }),
      ).toBeVisible();
      const rows = [];
      for (const width of [1280, 1366, 1440, 1600]) {
        await page.setViewportSize({ width, height: 800 });
        rows.push(await measure(page));
        await testInfo.attach(`toppraden-${width}.png`, {
          body: await page
            .locator('header:has([data-tour="menu"])')
            .screenshot(),
          contentType: "image/png",
        });
      }
      await testInfo.attach("toppraden.json", {
        body: JSON.stringify(rows, null, 2),
        contentType: "application/json",
      });
      // At the breakpoint the admin's bar must leave room for what a
      // genbanksansvarig with a herd also has: Min besättning (115 px) and two
      // unread badges (about 30 px each), plus 8 px; no sideways scroll (#335).
      expect(rows[0].gap).toBeGreaterThanOrEqual(185);
      expect(rows[0].pageOverflow).toBe(false);
    });

    test("under 1280 px finns Administrera i menyn", async ({ page }) => {
      await page.setViewportSize({ width: 1279, height: 800 });
      await page.goto("/stamboken/alla-kaniner");
      await expect(page.getByRole("button", { name: /^Konto/ })).toBeHidden();
      await open(page);
      await expect(
        menu(page).getByRole("link", { name: "Matrikel" }),
      ).toBeVisible();
      await expect(
        menu(page).getByRole("button", { name: "Logga ut" }),
      ).toBeVisible();
    });
  });
});
