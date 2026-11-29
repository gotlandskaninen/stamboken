import { test, expect, type Page } from "@playwright/test";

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
