import { test, expect, type Page } from "@playwright/test";

/**
 * #690: the switch between riktiga stamboken and testmiljön, on the stack that has both (see
 * access-rules.spec.ts). At 375 px, where the band has least room.
 */
test.use({ viewport: { width: 375, height: 812 } });

const PROMOTED = {
  username: "test-gk-owner-promoted",
  password: "test-gk-owner-promoted-pass",
};
const OWNER = { username: "test-gk-owner", password: "test-gk-owner-pass" };

async function signIn(
  page: Page,
  { username, password }: { username: string; password: string },
) {
  await page.goto("/auth/sign-in");
  await page.locator("#username").fill(username);
  await page.locator("#password").fill(password);
  await page.getByRole("button", { name: "Logga in", exact: true }).click();
  await page.waitForURL(/\/stamboken\//, { timeout: 30000 });
}

const band = (page: Page) =>
  page.getByRole("alert").filter({ hasText: /återställs varje natt\./i });
const toProd = (page: Page) =>
  band(page).getByRole("button", { name: "Byt till riktiga stamboken" });
const toDemo = (page: Page) =>
  page.getByRole("main").getByRole("button", { name: "Byt till testmiljön" });

/** Again until the question shows: the page may not be hydrated yet. */
const ask = async (page: Page, button: ReturnType<typeof toDemo>) => {
  await expect(async () => {
    const dialog = page.getByRole("dialog");
    if (!(await dialog.isVisible())) await button.click({ timeout: 1000 });
    await expect(dialog).toBeVisible({ timeout: 1000 });
  }).toPass();
};
const goToDemo = async (page: Page) => {
  await ask(page, toDemo(page));
  await page.getByRole("button", { name: "Ja, byt till testmiljön" }).click();
  await expect(toProd(page)).toBeVisible();
};

test("there from Min besättning and back from the band, which stays in view", async ({
  page,
}) => {
  await signIn(page, PROMOTED);
  await expect(band(page)).toHaveCount(0);
  await expect(toDemo(page)).toBeInViewport({ ratio: 1 });
  await goToDemo(page);
  await expect(toDemo(page)).toHaveCount(0);

  // The canvas and the top bar are pink, not only the cards.
  for (const part of ["body", "header"])
    await expect(page.locator(part).first()).not.toHaveCSS(
      "background-color",
      /244, 241, 234|0\.95\d+ 0\.94/,
    );

  await page.goto("/stamboken/alla-kaniner");
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect(toProd(page)).toBeInViewport({ ratio: 1 });
  expect((await band(page).boundingBox())!.y).toBe(0);
  // Only the band: the top bar gives its room to the page.
  const topbar = page.locator("header").first();
  await expect(topbar).not.toBeInViewport();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    ),
  ).toBeLessThanOrEqual(0);

  await ask(page, toProd(page));
  await page
    .getByRole("button", { name: "Ja, byt till riktiga stamboken" })
    .click();
  await expect(band(page)).toHaveCount(0);
  await expect(page).toHaveURL(/\/stamboken\/alla-kaniner/);
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect(topbar).toBeInViewport();
});

test("the tabs of Min besättning stick right under the band", async ({
  page,
}) => {
  await signIn(page, PROMOTED);
  await goToDemo(page);
  await expect(async () => {
    await page.evaluate(() => window.scrollTo(0, 600));
    const above = (await band(page).boundingBox())!;
    const tabs = (await page.getByRole("tablist").first().boundingBox())!;
    expect(Math.abs(above.y + above.height - tabs.y)).toBeLessThanOrEqual(1);
  }).toPass();
});

test("asking and saying no leaves the page where it was", async ({ page }) => {
  await signIn(page, PROMOTED);
  await goToDemo(page);
  const scrolled = () => page.evaluate(() => window.scrollY);
  await expect(async () => {
    await page.evaluate(() => window.scrollTo(0, 400));
    expect(await scrolled()).toBe(400);
  }).toPass();
  // The mouse, not click(): that scrolls by itself.
  const box = (await toProd(page).boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.getByRole("dialog")).toBeVisible();
  expect(await scrolled()).toBe(400);
  await page.getByRole("button", { name: "Avbryt" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(toProd(page)).toBeFocused();
  expect(await scrolled()).toBe(400);
});

// A rabbit registered today is not in last night's copy.
test("a page that testmiljön lacks still says where you are", async ({
  page,
}) => {
  await signIn(page, PROMOTED);
  await goToDemo(page);
  await page.goto("/stamboken/individ/G1274-9999");
  await expect(
    page.getByRole("heading", { name: "Sidan kunde inte hittas" }),
  ).toBeVisible();
  await expect(page.getByText(/Den finns inte i testmiljön/)).toBeVisible();
  await expect(toProd(page)).toBeInViewport({ ratio: 1 });
});

for (const [width, height] of [
  [375, 812],
  [1280, 900],
])
  test(`the band, the row about a new version and the save bar leave each other room (${width} px)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await signIn(page, PROMOTED);
    await goToDemo(page);
    await page.route("**/stamboken/version.json", (route) =>
      route.fulfill({ json: { version: "nästa" } }),
    );
    await page.goto("/stamboken/individ/G1274-1911");
    const name = page.getByRole("textbox", { name: "Namn", exact: true });
    await expect(async () => {
      if (!(await name.isVisible()))
        await page
          .getByRole("button", { name: "Ändra uppgifter", exact: true })
          .click({ timeout: 1000 });
      await expect(name).toBeVisible({ timeout: 1000 });
    }).toPass();
    await name.pressSequentially("x");
    const row = page
      .getByRole("alert")
      .filter({ hasText: "Stamboken har uppdaterats" });
    const save = page.getByRole("button", { name: "Spara", exact: true });
    await expect(row).toBeVisible();
    await expect(async () => {
      await page.evaluate(() => window.scrollTo(0, 400));
      const [above, middle, below] = [
        (await band(page).boundingBox())!,
        (await row.boundingBox())!,
        (await save.boundingBox())!,
      ];
      expect(above.y).toBe(0);
      expect(middle.y).toBeGreaterThanOrEqual(above.y + above.height - 1);
      expect(below.y).toBeGreaterThan(middle.y + middle.height);
    }).toPass();
    await expect(save).toBeInViewport({ ratio: 1 });
  });

test("a switch that fails says so and changes nothing", async ({ page }) => {
  await signIn(page, PROMOTED);
  await ask(page, toDemo(page));
  await page.route("**/stamboken/**", (route) =>
    route.request().method() === "POST" ? route.abort() : route.fallback(),
  );
  const yes = page.getByRole("button", { name: "Ja, byt till testmiljön" });
  await yes.click();
  await expect(page.getByRole("dialog")).toContainText(
    "Det gick inte att byta. Du är kvar i riktiga stamboken. Försök igen.",
  );
  await expect(band(page)).toHaveCount(0);

  await page.unroute("**/stamboken/**");
  await yes.click();
  await expect(toProd(page)).toBeVisible();
});

test("a tab that shows the other one says so and reloads into it", async ({
  page,
  context,
}) => {
  await signIn(page, PROMOTED);
  const other = await context.newPage();
  await other.goto("/stamboken/min-besattning");
  await goToDemo(other);

  // Headless tabs are all in front: the event is what coming back to the tab sends.
  const notice = page.getByText(/bytt till testmiljön i en annan flik/);
  await expect(async () => {
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(notice).toBeVisible({ timeout: 1000 });
  }).toPass();
  await page.getByRole("button", { name: "Ladda om sidan" }).click();
  await expect(toProd(page)).toBeVisible();
  await expect(notice).toHaveCount(0);
});

// The page a stale tab opens is read from the environment of the cookie: riktiga stamboken's yearly report must not
// show, and be saved, under the band of testmiljön.
test("a tab that goes to another page after a switch elsewhere is taken along", async ({
  page,
  context,
}) => {
  await signIn(page, PROMOTED);
  await goToDemo(page);
  await context.addCookies([
    { name: "sb_mode", value: "prod", url: new URL(page.url()).origin },
  ]);
  await expect(toProd(page)).toBeVisible(); // it knows nothing yet
  await page.getByRole("button", { name: /^Meny/ }).click();
  await page
    .getByLabel("Mobilmeny")
    .getByRole("link", { name: "Årsrapport" })
    .click();
  await page.waitForURL(/\/stamboken\/arsrapport/);
  await expect(band(page)).toHaveCount(0);
});

test("an account without access sees testmiljön and no switch", async ({
  page,
}) => {
  await signIn(page, OWNER);
  await expect(band(page)).toBeVisible();
  await expect(page.getByRole("button", { name: /^Byt till/ })).toHaveCount(0);
  await page.getByRole("button", { name: /^Meny/ }).click();
  await expect(page.getByLabel("Mobilmeny")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Byt till/ })).toHaveCount(0);
  await page.goto("/stamboken/admin");
  await expect(
    page.getByText(/har inte tillgång till den riktiga/),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: /^Byt till/ })).toHaveCount(0);
});
