import { test, expect, type Page } from "../e2e-shared/test";
import { shortWait } from "../e2e-shared/newVersion";

// #679: an open page after a deploy, at 375 px. The dev server has one build, so the server's answer about its
// version and its refusal of an older page's save are mocked. Nothing is saved.
test.use({ viewport: { width: 375, height: 812 } });

const RABBIT = "/stamboken/individ/G1274-2112";

const newBuild = (page: Page) =>
  page.route("**/stamboken/version.json", (route) =>
    route.fulfill({ json: { version: "nästa" } }),
  );
// Only on the page that markOld marked. `next dev` opens its WebSocket anew at this event, and a page that is still
// connecting then never hydrates: the page that the reload brings must not get it.
const comeBack = (page: Page) =>
  page.evaluate(() => {
    if ((window as unknown as { old?: boolean }).old)
      document.dispatchEvent(new Event("visibilitychange"));
  });
const hydrated = (page: Page) =>
  page.waitForFunction(() =>
    Object.keys(document.querySelector("[data-edit-toggle]") ?? {}).some((k) =>
      k.startsWith("__reactFiber"),
    ),
  );
const markOld = (page: Page) =>
  page.evaluate(() => {
    (window as unknown as { old: boolean }).old = true;
  });
const isOldPage = (page: Page) =>
  page.evaluate(() => !!(window as unknown as { old?: boolean }).old);
const row = (page: Page) =>
  page.getByRole("alert").filter({ hasText: "Stamboken har uppdaterats" });
const OLD_PAGES_ONLY = `**${RABBIT}*`;
const refuseSaves = (page: Page) =>
  page.route(OLD_PAGES_ONLY, (route) =>
    route.request().method() === "POST"
      ? route.fulfill({
          status: 409,
          contentType: "text/plain",
          headers: { "x-nextjs-action-not-found": "1" },
          body: "Server Action unavailable.",
        })
      : route.fallback(),
  );
const editName = async (page: Page, name: string) => {
  await page.goto(RABBIT);
  await expect(async () => {
    await page.locator("[data-edit-toggle]").first().click();
    await expect(page.locator("#identity-name")).toBeVisible({ timeout: 1000 });
  }).toPass();
  await page.locator("#identity-name").fill(name);
};

test("en orörd sida laddas om av sig själv, en gång", async ({ page }) => {
  await shortWait(page);
  await page.goto(RABBIT);
  // The menu stays from page to page: opening it is not work that a reload would lose.
  const menu = page.getByRole("button", { name: /^Meny/ });
  await expect(async () => {
    await menu.click();
    await expect(page.getByLabel("Mobilmeny")).toBeVisible({ timeout: 1000 });
  }).toPass();
  await page.keyboard.press("Escape");
  await expect(page.getByLabel("Mobilmeny")).toBeHidden();
  await markOld(page);
  await newBuild(page);
  // Again until it takes: the page may not be hydrated yet.
  await expect(async () => {
    await comeBack(page);
    expect(await isOldPage(page)).toBe(false);
  }).toPass();
  await hydrated(page); // the page after the reload works
  await markOld(page);
  await expect(async () => {
    await comeBack(page);
    await expect(row(page)).toBeVisible({ timeout: 1000 });
  }).toPass();
  expect(await isOldPage(page)).toBe(true);
});

test.describe(() => {
  // The test refuses the save as the new build does.
  test.use({ tillatnaFel: /UnrecognizedActionError/ });
  test("ett påbörjat namn finns kvar, också efter ett nekat Spara och Ladda om", async ({
    page,
  }) => {
    const name = `Påbörjat ${Date.now()}`;
    await editName(page, name);
    await markOld(page);
    await newBuild(page);
    await comeBack(page);
    await expect(row(page)).toContainText("Kopiera först text");

    const save = page.getByRole("button", { name: "Spara", exact: true });
    const [rowBox, saveBox] = [
      (await row(page).boundingBox())!,
      (await save.boundingBox())!,
    ];
    expect(rowBox.y + rowBox.height).toBeLessThan(saveBox.y);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(375);

    await refuseSaves(page);
    await save.click();
    const refused = page
      .getByRole("main")
      .getByRole("alert")
      .filter({ hasText: "det senaste du gjorde sparades inte" });
    await expect(refused).toBeVisible();

    await page.unroute(OLD_PAGES_ONLY); // the page that loads now is the new build's, and its calls are answered
    await refused.getByRole("button", { name: "Ladda om" }).click();
    await expect.poll(() => isOldPage(page).catch(() => true)).toBe(false);
    await expect(page.locator("#identity-name")).toHaveValue(name);
  });
});

// The answer a proxy gives mid-deploy. The session is not touched.
for (const width of [375, 1280])
  test.describe(() => {
    // The 502 is the one the test answers with.
    test.use({ tillatnaFel: /svar 502: .*\/auth\/logga-ut$/ });
    test(`en utloggning som inte gick igenom syns, i ${width} px`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 812 });
      await page.route("**/auth/logga-ut", (route) =>
        route.fulfill({ status: 502, body: "Bad Gateway" }),
      );
      await page.goto(RABBIT);
      const signOut = page
        .getByRole(width === 375 ? "button" : "menuitem", { name: "Logga ut" })
        .filter({ visible: true });
      await expect(async () => {
        await page
          .getByRole("button", { name: width === 375 ? /^Meny/ : /^Konto/ })
          .click();
        await expect(signOut).toBeVisible({ timeout: 1000 });
      }).toPass();
      await signOut.click();
      await expect(
        page
          .getByRole("alert")
          .filter({ hasText: "Du kan fortfarande vara inloggad" }),
      ).toBeVisible();
      await expect(signOut).toHaveCount(0); // the menu has closed
      await expect(page).toHaveURL(new RegExp(RABBIT));
      await testInfo.attach(`utloggning-${width}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    });
  });
