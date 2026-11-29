import { test, expect, type Page } from "@playwright/test";

// Tyck till (docs/tyck-till.md). The API runs with TYCK_TILL_GITHUB=logg, a
// fake GitHub that always succeeds. Runs as the owner from the project's
// storageState; the logged-out tests clear it.
test.use({ viewport: { width: 375, height: 740 } });

const TITLE = "Tyck till om Stamboken";
const APP = "/stamboken/min-besattning";
const LOGGED_OUT = { cookies: [], origins: [] };

// The dialog takes the receipt's heading as its name once it is sent.
const dialog = (page: Page) =>
  page.getByRole("dialog", {
    name: new RegExp(`^(${TITLE}|Tack! Vi har fått din synpunkt\\.)$`),
  });

// The Next.js dev indicator sits over the footer at 375 px and takes the
// clicks (as in e2e/manual/screenshots.spec.ts); it never ships.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      const style = document.createElement("style");
      style.textContent = "nextjs-portal { display: none !important; }";
      document.head.append(style);
    });
  });
});

async function noHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  );
  expect(overflow).toBe(false);
}

async function fillIn(
  page: Page,
  typ: "Något fungerar inte" | "Jag önskar något",
) {
  // The radio covers its label (a large tap target), so it takes the click.
  await dialog(page).getByRole("radio", { name: typ }).check();
  await dialog(page)
    .getByLabel("Beskriv med egna ord")
    .fill("Knappen gör inget när jag trycker på den.");
}

test.describe("Tyck till, inloggad", () => {
  test("opens from the account menu", async ({ page }) => {
    // The account button shows from 1280 px; below that the drawer holds it.
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(APP);
    await page.getByRole("button", { name: /^Konto/ }).click();
    await page.getByRole("menuitem", { name: "Tyck till" }).click();
    await expect(dialog(page)).toBeVisible();
    await noHorizontalScroll(page);
  });

  test("opens from the mobile menu", async ({ page }) => {
    await page.goto(APP);
    // A click before React has hydrated the menu button is lost.
    await page.waitForFunction(() =>
      Object.keys(document.querySelector('[data-tour="menu"]') ?? {}).some(
        (k) => k.startsWith("__reactFiber"),
      ),
    );
    await page.getByRole("button", { name: /^Meny/ }).click();
    await page
      .getByRole("navigation", { name: "Mobilmeny" })
      .getByRole("button", { name: "Tyck till" })
      .click();
    await expect(dialog(page)).toBeVisible();
  });

  test("the tab at the edge opens it, and hides while pointing", async ({
    page,
  }) => {
    await page.goto(APP);
    const tab = page.getByRole("button", { name: "Tyck till om sidan" });
    await tab.click();
    await expect(
      dialog(page).getByText("Vem får läsa det du skriver?"),
    ).toBeVisible();
    await dialog(page).getByRole("button", { name: "Peka på sidan" }).click();
    await expect(tab).toBeHidden();
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toBeVisible();
  });

  test("opens from the footer", async ({ page }) => {
    await page.goto(APP);
    await page
      .getByRole("contentinfo")
      .getByRole("button", { name: "Tyck till" })
      .click();
    await expect(dialog(page)).toBeVisible();
  });

  test("an empty form gives two field errors and focus on the first", async ({
    page,
  }) => {
    await page.goto(APP);
    await page
      .getByRole("contentinfo")
      .getByRole("button", { name: "Tyck till" })
      .click();
    await dialog(page).getByRole("button", { name: "Skicka" }).click();
    await expect(
      dialog(page).getByText(
        "Välj om något inte fungerar eller om du önskar något.",
      ),
    ).toBeVisible();
    await expect(
      dialog(page).getByText("Skriv några ord om vad det gäller."),
    ).toBeVisible();
    await expect(dialog(page).getByLabel("Något fungerar inte")).toBeFocused();
  });

  test("points at the page, previews the picture and points again", async ({
    page,
  }) => {
    await page.goto(APP);
    await page
      .getByRole("contentinfo")
      .getByRole("button", { name: "Tyck till" })
      .click();
    await dialog(page).getByRole("button", { name: "Peka på sidan" }).click();
    await expect(
      page.getByText("Tryck på det som är fel på sidan."),
    ).toBeVisible();
    await expect(dialog(page)).toBeHidden();

    // Opening from the footer scrolled the page down: bring the heading back into view.
    const target = page.locator("main h1, main h2").first();
    await target.scrollIntoViewIfNeeded();
    const box = await target.boundingBox();
    await page.mouse.click(box!.x + 8, box!.y + box!.height / 2);
    await expect(page.getByText(/Du har valt/)).toBeVisible();
    await page.getByRole("button", { name: "Använd" }).click();

    await expect(dialog(page)).toBeVisible();
    await expect(
      dialog(page).getByRole("img", { name: /Bild av sidan/ }),
    ).toBeVisible();
    await dialog(page).getByRole("button", { name: "Peka om" }).first().click();
    await expect(
      page.getByText("Tryck på det som är fel på sidan."),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toBeVisible();
    await expect(
      dialog(page).getByRole("img", { name: /Bild av sidan/ }),
    ).toBeVisible();
  });

  test("a private submission says that only the association reads it", async ({
    page,
  }) => {
    await page.goto(APP);
    await page
      .getByRole("contentinfo")
      .getByRole("button", { name: "Tyck till" })
      .click();
    await fillIn(page, "Något fungerar inte");
    await dialog(page).getByRole("button", { name: "Skicka" }).click();
    await expect(
      dialog(page).getByText("Tack! Vi har fått din synpunkt."),
    ).toBeVisible();
    await expect(
      dialog(page).getByText("Bara föreningen kan läsa den."),
    ).toBeVisible();
  });

  test("a public submission links to the issue", async ({ page }) => {
    await page.goto(APP);
    await page
      .getByRole("contentinfo")
      .getByRole("button", { name: "Tyck till" })
      .click();
    await fillIn(page, "Jag önskar något");
    await dialog(page).getByRole("radio", { name: /^Alla/ }).check();
    await dialog(page).getByRole("button", { name: "Skicka" }).click();
    await expect(
      dialog(page).getByRole("link", { name: "Se ärendet" }),
    ).toHaveAttribute(
      "href",
      /^https:\/\/github\.com\/gotlandskaninen\/stamboken\/issues\/\d+$/,
    );
  });
});

test.describe("Tyck till, utloggad", () => {
  test.use({ storageState: LOGGED_OUT });

  test("opens from the sign-in page", async ({ page }) => {
    await page.goto("/stamboken-online");
    await page
      .locator("p", { hasText: "Kommer du inte in?" })
      .getByRole("button", { name: "Tyck till" })
      .click();
    await expect(dialog(page)).toBeVisible();
    await noHorizontalScroll(page);
  });

  test("opens from the verification page without a login", async ({ page }) => {
    await page.goto(
      "/stamboken/verifiera/00000000-0000-0000-0000-000000000000",
    );
    await page.getByRole("button", { name: "Tyck till", exact: true }).click();
    await expect(dialog(page)).toBeVisible();
    await expect(
      dialog(page).getByText("Vem får läsa det du skriver?"),
    ).toBeHidden();
  });

  test("the tab at the edge opens it on the public site", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Tyck till om sidan" }).click();
    await expect(dialog(page)).toBeVisible();
    await expect(dialog(page).getByLabel("Din e-postadress")).toBeVisible();
    await noHorizontalScroll(page);
  });

  test("asks for an address and answers to it", async ({ page }) => {
    await page.goto("/stamboken-online");
    await page
      .locator("p", { hasText: "Kommer du inte in?" })
      .getByRole("button", { name: "Tyck till" })
      .click();
    await fillIn(page, "Något fungerar inte");
    await dialog(page).getByRole("button", { name: "Skicka" }).click();
    await expect(dialog(page).getByText(/Skriv en e-postadress/)).toBeVisible();
    await expect(dialog(page).getByLabel("Din e-postadress")).toBeFocused();
    await dialog(page).getByLabel("Din e-postadress").fill("anna@exempel.se");
    await dialog(page).getByRole("button", { name: "Skicka" }).click();
    await expect(
      dialog(page).getByText("Vi svarar till anna@exempel.se."),
    ).toBeVisible();
    await expect(
      dialog(page).getByText("Bara föreningen kan läsa den."),
    ).toBeVisible();
  });
});
