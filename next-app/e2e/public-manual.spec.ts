import { test, expect } from "@playwright/test";

// The manual and the getting-started page are public: someone who cannot log
// in yet is exactly who needs them.

test("the manual renders with working anchors and screenshots", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/stamboken-online/manual#logga-in");

  await expect(
    page.getByRole("heading", { level: 1, name: "Manual för Stamboken" }),
  ).toBeVisible();
  await expect(page.locator("h3#logga-in")).toBeInViewport();
  // The coverage gate's route markers stay out of the page.
  await expect(page.getByText("route: /")).toHaveCount(0);

  const shot = page.getByRole("img", { name: "Inloggningssidan" });
  await shot.scrollIntoViewIfNeeded();
  await expect
    .poll(() => shot.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);

  // Tables that scroll sideways can be reached with the keyboard.
  const table = page.getByRole("region", { name: /^Tabell/ }).first();
  await expect(table).toHaveAttribute("tabindex", "0");

  // 375-px requirement (ADR-0010): wide tables scroll in their box.
  const scrollWidth = await page.evaluate(
    () => document.documentElement.scrollWidth,
  );
  expect(scrollWidth).toBeLessThanOrEqual(375);
});

// Vitest does not run in Actions, so the manual's links are checked here on
// the rendered page: every in-page link and every link Kom igång makes into
// the manual must land on a heading.
test("every link into the manual lands on a heading", async ({ page }) => {
  await page.goto("/stamboken-online/kom-igang");
  const fromGuide = await page
    .locator('a[href^="/stamboken-online/manual#"]')
    .evaluateAll((links) =>
      links.map((a) => (a as HTMLAnchorElement).hash.slice(1)),
    );
  expect(fromGuide.length).toBeGreaterThan(0);

  await page.goto("/stamboken-online/manual");
  const missing = await page.evaluate((extra) => {
    const inPage = [
      ...document.querySelectorAll<HTMLAnchorElement>('article a[href^="#"]'),
    ].map((a) => a.hash.slice(1));
    return [...inPage, ...extra].filter(
      (hash) => !document.getElementById(decodeURIComponent(hash)),
    );
  }, fromGuide);
  expect(missing).toEqual([]);
});

const SECTION = "/stamboken-online/manual/logga-in";

for (const [width, height] of [
  [375, 812],
  [768, 1024],
  [1280, 900],
]) {
  test(`a section has its own page, ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto(SECTION);
    const title = page.getByRole("heading", { level: 1 });
    await expect(title).toHaveText("Logga in");
    await expect(page).toHaveTitle(/^Logga in – Manual för Stamboken/);
    const shot = page.getByRole("img", { name: "Inloggningssidan" });
    await shot.scrollIntoViewIfNeeded();
    await expect
      .poll(() => shot.evaluate((img: HTMLImageElement) => img.naturalWidth))
      .toBeGreaterThan(0);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);

    // A link to another section leads to that section's page …
    await page
      .getByRole("article")
      .getByRole("link", { name: "Lägg till en familjemedlem eller skötare" })
      .first()
      .click();
    await expect(title).toHaveText("Lägg till en familjemedlem eller skötare");

    // … and the way back is in reach from the bottom of it.
    await page.getByText("Fick du inte svar?").scrollIntoViewIfNeeded();
    const back = page
      .getByRole("navigation", { name: "Tillbaka till manualen" })
      .getByRole("link");
    await expect(back).toBeInViewport();
    await back.click();
    await expect(
      page.locator("h3#lägg-till-en-familjemedlem-eller-skötare"),
    ).toBeInViewport();
  });

  test(`a link into a section shows its heading below the bar, ${width} px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await page.goto(`${SECTION}#logga-in-med-kod`);
    const heading = page.locator("h2#logga-in-med-kod");
    await expect(heading).toBeInViewport();
    const bar = page.getByRole("navigation", {
      name: "Tillbaka till manualen",
    });
    await expect
      .poll(async () => {
        const [h, b] = [await heading.boundingBox(), await bar.boundingBox()];
        return h!.y - (b!.y + b!.height);
      })
      .toBeGreaterThanOrEqual(0);
  });
}

test("a printed section is only the section", async ({ page }) => {
  await page.goto(SECTION);
  await page.evaluate(() => {
    window.print = () => document.body.setAttribute("data-printed", "");
  });
  await page.getByRole("button", { name: "Skriv ut avsnittet" }).click();
  await expect(page.locator("body[data-printed]")).toBeAttached();
  await page.emulateMedia({ media: "print" });
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByRole("article")).toBeVisible();
  for (const role of ["banner", "contentinfo", "navigation", "button"] as const)
    await expect(page.getByRole(role)).toHaveCount(0);
  await expect(page.getByText("Fick du inte svar?")).toBeHidden();
});

test("a section that does not exist is a 404", async ({ page }) => {
  const response = await page.goto("/stamboken-online/manual/finns-inte");
  expect(response?.status()).toBe(404);
});

test("getting started lists the steps and links to the manual", async ({
  page,
}) => {
  await page.goto("/stamboken-online/kom-igang");

  await expect(
    page.getByRole("heading", { level: 1, name: "Kom igång med Stamboken" }),
  ).toBeVisible();
  await expect(page.locator("main ol > li")).toHaveCount(5);

  await expect(
    page.getByRole("link", { name: "projekttavlan för Stamboken" }),
  ).toHaveAttribute(
    "href",
    "https://github.com/orgs/gotlandskaninen/projects/1/views/3",
  );

  await page.getByRole("link", { name: "Logga in steg för steg →" }).click();
  await expect(page).toHaveURL(/\/stamboken-online\/manual#logga-in$/);
  await expect(page.locator("h3#logga-in")).toBeInViewport();
});

test("the sign-in page points new users to getting started", async ({
  page,
}) => {
  await page.goto("/auth/sign-in");
  await page.getByRole("link", { name: "Kom igång →" }).click();
  await expect(page).toHaveURL(/\/stamboken-online\/kom-igang$/);
});
