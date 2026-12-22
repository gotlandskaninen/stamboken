import { test, expect, type Page } from "@playwright/test";

// #679: an open page after a deploy, at 375 px. The dev server has one build, so the server's answer about its
// version and its refusal of an older page's save are mocked. Nothing is saved.
test.use({ viewport: { width: 375, height: 812 } });

const RABBIT = "/stamboken/individ/G1274-2112";

const newBuild = (page: Page) =>
  page.route("**/stamboken/version.json", (route) =>
    route.fulfill({ json: { version: "nästa" } }),
  );
const comeBack = (page: Page) =>
  page.evaluate(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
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
  await page.waitForLoadState();
  await markOld(page);
  await expect(async () => {
    await comeBack(page);
    await expect(row(page)).toBeVisible({ timeout: 1000 });
  }).toPass();
  expect(await isOldPage(page)).toBe(true);
});

test("ett påbörjat namn finns kvar, också efter ett nekat Spara och Ladda om", async ({
  page,
}) => {
  const name = `Påbörjat ${Date.now()}`;
  await editName(page, name);
  await markOld(page);
  await newBuild(page);
  await comeBack(page);
  await expect(row(page)).toContainText("Spara det du håller på med");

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
  await expect(row(page)).toContainText("det du gjorde nyss sparades inte");
  await expect(page.locator("#identity-name")).toHaveValue(name);

  await page.unroute(OLD_PAGES_ONLY); // the page that loads now is the new build's, and its calls are answered
  await row(page).getByRole("button", { name: "Ladda om" }).click();
  await expect.poll(() => isOldPage(page).catch(() => true)).toBe(false);
  await expect(page.locator("#identity-name")).toHaveValue(name);
});

test("efter ett nekat Spara stannar Bakåt och #-länkar på sidan, och menyn går att använda", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 }); // Profil is a menu item that navigates from code
  await editName(page, "Påbörjat");
  await markOld(page);
  await newBuild(page);
  await refuseSaves(page);
  await page.getByRole("button", { name: "Spara", exact: true }).click();
  await expect(row(page)).toContainText("det du gjorde nyss sparades inte");

  // The entry of an open dialog, and a link to a row in the page.
  await page.evaluate(
    () =>
      new Promise((landed) => {
        window.addEventListener("popstate", landed, { once: true });
        history.pushState({ backStep: true }, "");
        history.back();
      }),
  );
  await page.evaluate(() => {
    const link = document.createElement("a");
    link.href = "#identity-name";
    document.querySelector("main")!.append(link);
    link.click();
  });
  await expect(page).toHaveURL(/#identity-name$/);
  await expect(page.locator("#identity-name")).toHaveValue("Påbörjat");
  expect(await isOldPage(page)).toBe(true);

  await page.getByRole("button", { name: /^Konto/ }).click();
  await page.getByRole("menuitem", { name: "Profil" }).click();
  await expect(page).toHaveURL(/\/profil/);
  expect(await isOldPage(page)).toBe(false);
});

for (const width of [375, 1280])
  test(`raden täcker inte flikarna när man rullat ner, i ${width} px`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 812 });
    await page.addInitScript(() =>
      sessionStorage.setItem("sb-reloaded-for", '["nästa"]'),
    ); // the row at once, not a reload
    await newBuild(page);
    await page.goto("/stamboken/min-besattning");
    await expect(async () => {
      await comeBack(page);
      await expect(row(page)).toBeVisible({ timeout: 1000 });
    }).toPass();
    const tabs = page.getByRole("tablist", { name: "Vyer" });
    await expect(tabs).toBeVisible();
    await expect(async () => {
      await page.evaluate(() => window.scrollTo(0, 600));
      expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(400);
      const rowBox = (await row(page).boundingBox())!;
      const tabsBox = (await tabs.boundingBox())!;
      expect(rowBox.y).toBeCloseTo(56, -1); // both stuck
      expect(tabsBox.y).toBeGreaterThanOrEqual(rowBox.y + rowBox.height - 1);
      expect(tabsBox.y).toBeLessThan(rowBox.y + rowBox.height + 4);
    }).toPass({ timeout: 15_000 });
    await testInfo.attach(`flikar-${width}`, {
      body: await page.screenshot(),
      contentType: "image/png",
    });
  });

test.describe("uppladdningen", () => {
  test.use({ storageState: "e2e/.auth/gk-owner-promoted.json" }); // others may not upload

  test("en nekad uppladdning ber inte längre om att sidan ska stå öppen", async ({
    page,
  }) => {
    await page.goto("/stamboken/inskick/ny");
    let refuse = () => {};
    const asked = new Promise<void>((done) => (refuse = done));
    await page.route("**/stamboken/inskick/ny*", async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      await asked;
      await route.fulfill({
        status: 409,
        contentType: "text/plain",
        headers: { "x-nextjs-action-not-found": "1" },
        body: "Server Action unavailable.",
      });
    });
    await newBuild(page);
    const files = page.getByLabel("Valda filer");
    await expect(async () => {
      await page.getByTestId("inskick-files").setInputFiles({
        name: "intyg.png",
        mimeType: "image/png",
        buffer: await page.screenshot(),
      });
      await expect(files).toContainText("Bild 1", { timeout: 2000 });
    }).toPass();
    await page.getByRole("button", { name: "Skicka", exact: true }).click();
    const wait = page.getByText("Stäng inte sidan");
    await expect(wait).toBeVisible();
    refuse();
    await expect(row(page)).toContainText(
      'Det gäller även om det står "Sparar" eller "Skickar" på sidan',
    );
    await expect(wait).toBeHidden();
  });
});

// The answer a proxy gives mid-deploy. The session is not touched.
for (const width of [375, 1280])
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

test.describe("ett anrop som nekas när man redan lämnat sidan", () => {
  test.use({
    storageState: "e2e/.auth/admin.json", // Matrikel has a shell of its own
    viewport: { width: 1280, height: 900 },
  });

  test("syns på nästa sida, som inte laddas om", async ({ page }) => {
    await newBuild(page);
    let answer = () => {};
    const left = new Promise<void>((done) => (answer = done));
    await page.route(OLD_PAGES_ONLY, async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      await left;
      await route.fulfill({
        status: 409,
        contentType: "text/plain",
        headers: { "x-nextjs-action-not-found": "1" },
        body: "Server Action unavailable.",
      });
    });
    // The colours that Redigera fetches: a navigation passes them, while it waits for a save in a transition.
    const asked = page.waitForRequest(
      (r) => r.method() === "POST" && r.url().includes(RABBIT),
    );
    await editName(page, "Påbörjat");
    await asked;
    await markOld(page);
    await page.getByRole("button", { name: "Administrera" }).click();
    await page.getByRole("menuitem", { name: "Matrikel" }).click();
    await expect(
      page.getByRole("heading", { name: "Medlemsmatrikel" }),
    ).toBeVisible();
    await expect(row(page)).toHaveCount(0);

    answer();
    await expect(row(page)).toContainText("det du gjorde nyss sparades inte");
    expect(await isOldPage(page)).toBe(true); // still the same document
  });
});
