import { test, expect, type Page } from "@playwright/test";

// #660: Spara och Avbryt syns hela redigeringen. Sparar ingenting, så seeden rörs inte.
test("redigeringsraden syns före första ändringen", async ({ page }) => {
  await page.goto("/stamboken/individ/G1274-1911");
  await page.getByRole("button", { name: "Ändra uppgifter" }).click();

  const status = page.getByRole("status").filter({ hasText: /ändringar/i });
  const save = page.getByRole("button", { name: "Spara", exact: true });
  await expect(status).toHaveText("Inga ändringar än");
  await expect(save).toBeDisabled();

  // An empty field typed in and emptied again is no change.
  const note = page.getByRole("textbox", { name: "Färganteckning" });
  await expect(note).toHaveValue("");
  await note.fill("x");
  await expect(status).toHaveText("Ändringar som inte är sparade");
  await expect(save).toBeEnabled();
  await note.fill("");
  await expect(status).toHaveText("Inga ändringar än");

  await page.getByRole("button", { name: "Avbryt" }).click();
  await expect(save).toBeHidden();
});

// Editing opens at the name.
for (const [label, width, height] of [
  ["mobil", 375, 812],
  ["dator", 1280, 900],
] as const) {
  test(`redigeringen öppnas vid Namn och lämnar fokus på Ändra uppgifter (${label})`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/stamboken/individ/G1274-1911");
    const edit = page.getByRole("button", {
      name: "Ändra uppgifter",
      exact: true,
    });
    await edit.click();

    const name = page.getByRole("textbox", { name: "Namn", exact: true });
    await expect(name).toBeFocused();
    await expect(name).toBeInViewport({ ratio: 1 });
    // below the sticky top bar, above the save bar
    await expect
      .poll(async () => (await name.boundingBox())!.y)
      .toBeGreaterThan(56);
    // on a wide screen the field is in view already, so the page stays put
    if (width > 1000) expect(await page.evaluate(() => scrollY)).toBe(0);

    await page.getByRole("button", { name: "Avbryt" }).click();
    await expect(edit).toBeFocused();
  });
}

test("?edit=true öppnar vid Namn", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/stamboken/individ/G1274-1911?edit=true");
  const name = page.getByRole("textbox", { name: "Namn", exact: true });
  await expect(name).toBeFocused();
  await expect(name).toBeInViewport({ ratio: 1 });
});

test.describe("pekskärm", () => {
  test.use({
    viewport: { width: 375, height: 812 },
    hasTouch: true,
    isMobile: true,
  });

  // Focus on a text field would open the keyboard over half the page.
  test("fokus hamnar på Identitet, inte i ett textfält", async ({ page }) => {
    await page.goto("/stamboken/individ/G1274-1911");
    await page
      .getByRole("button", { name: "Ändra uppgifter", exact: true })
      .click();
    await expect(page.locator("#identity")).toBeFocused();
    await expect(
      page.getByRole("textbox", { name: "Namn", exact: true }),
    ).toBeInViewport({ ratio: 1 });
  });
});

const LONG = "Visby Stammors Långörade Silvergrå Solstrålen XXII"; // 50 characters, the longest there is
const overflow = (page: Page) =>
  page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );

// #676: namnet på ett ställe, och det man oftast gör syns utan att man rullar.
for (const [width, height] of [
  [1366, 625],
  [1093, 500],
  [1080, 500],
  [899, 500],
  [600, 500],
  [375, 812],
  [360, 740],
] as const) {
  test(`namnet står en gång och knapparna syns direkt (${width}×${height})`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/stamboken/individ/G1274-1911");
    const heading = page.getByRole("heading", { level: 1 });
    const edit = page.getByRole("button", {
      name: "Ändra uppgifter",
      exact: true,
    });
    const buttons = [
      edit,
      page.getByRole("button", { name: "Sälj eller flytta" }),
      page.getByRole("button", { name: "Rapportera död" }),
      page.getByRole("button", { name: "Mer", exact: true }),
    ];
    const allInView = async () => {
      for (const button of buttons) {
        await expect(button).toBeInViewport({ ratio: 1 });
        // one line each, and room for a finger
        const { height: tall } = (await button.boundingBox())!;
        expect(tall).toBeGreaterThanOrEqual(44);
        expect(tall).toBeLessThan(52);
      }
      expect(await overflow(page)).toBe(0);
    };
    await allInView();
    const name = (await heading.innerText()).trim();
    await expect(page.getByText(name, { exact: true })).toHaveCount(1);
    await expect(page.getByText("G1274-1911", { exact: true })).toHaveCount(1);
    await heading.getByRole("button").evaluate((el, long) => {
      el.textContent = long;
    }, LONG);
    await allInView();

    await edit.click();
    await expect(heading).toHaveText("Ändra uppgifter");
    await expect(
      page.getByRole("textbox", { name: "Namn", exact: true }),
    ).toBeInViewport({ ratio: 1 });
    // The form has nothing but the form.
    for (const button of buttons) await expect(button).toHaveCount(0);
    await expect(page.getByRole("heading", { level: 2 })).toHaveText([
      "Identitet",
      "Anteckningar",
      "Går inte att ändra här",
    ]);
    expect(await overflow(page)).toBe(0);

    await page.getByRole("button", { name: "Avbryt" }).click();
    await expect(edit).toBeFocused();
  });
}

test("ett tryck på namnet öppnar formuläret vid Namn", async ({ page }) => {
  await page.goto("/stamboken/individ/G1274-1911");
  await page.getByRole("heading", { level: 1 }).getByRole("button").click();
  await expect(
    page.getByRole("textbox", { name: "Namn", exact: true }),
  ).toBeFocused();
});

test("Ändra uppgifter på kortet i besättningen öppnar formuläret (375 px)", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(
    "/stamboken/min-besattning?tab=individuals&q=G1274-1911&filter=all",
  );
  // the search finds its kits too
  const card = page.getByRole("article").filter({
    has: page.getByRole("link", { name: "Visby Stamfar", exact: true }),
  });
  await expect(card).toHaveCount(1);
  await card.getByRole("link", { name: /^Ändra uppgifter/ }).click();
  await expect(
    page.getByRole("textbox", { name: "Namn", exact: true }),
  ).toBeInViewport({ ratio: 1 });

  // The card itself opens the page, and its menu the dialog.
  await page.goto(
    "/stamboken/min-besattning?tab=individuals&q=G1274-1911&filter=all",
  );
  await card.click({ position: { x: 40, y: 40 } });
  await expect(page).toHaveURL(/\/individ\/G1274-1911$/);
  await page.goBack();
  await card.getByRole("button", { name: /^Mer/ }).click();
  await page.getByRole("menuitem", { name: "Rapportera död" }).click();
  const dialog = page.getByRole("dialog", { name: "Rapportera död" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Avbryt" }).click();
  await expect(page).toHaveURL(/\/individ\/G1274-1911$/);
});

test("länken om det som saknas öppnar formuläret vid den rutan", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/stamboken/individ/G1274-1911");
  await page.getByRole("button", { name: /^Fyll i \d uppgift/ }).click();
  const field = page.getByRole("textbox", { name: "Ögonfärg" });
  await expect(field).toBeFocused();
  await expect(field).toBeInViewport({ ratio: 1 });
});

// #676: what the owner cannot change goes to the genebank's queue, as a message about the rabbit.
test("Skriv till genbanksansvarig blir ett ärende i inkorgen", async ({
  page,
  browser,
}) => {
  const text = `Fel födelsedatum, ska vara 1 maj (${Date.now()})`;
  await page.goto("/stamboken/individ/G1274-1911?edit=true");
  const dialog = page.getByRole("dialog");
  await expect(async () => {
    await page
      .getByRole("button", { name: "Skriv till genbanksansvarig" })
      .first()
      .click();
    await expect(dialog).toBeVisible({ timeout: 2000 });
  }).toPass();
  await dialog.getByRole("textbox", { name: "Din fråga" }).fill(text);
  await dialog.getByRole("button", { name: "Skicka" }).click();
  const answer = dialog.getByText(/Vi har fått din fråga \(ärende \d+\)/);
  await expect(answer).toBeVisible();
  const item = (await answer.innerText()).match(/ärende (\d+)/)![1];

  const manager = await browser.newContext({
    storageState: "e2e/.auth/gk-manager.json",
  });
  const inbox = await manager.newPage();
  await inbox.goto(`/stamboken/inkorg/${item}`);
  await expect(
    inbox.getByText(`Fråga om G1274-1911: ${text}`).first(),
  ).toBeVisible();
  await expect(
    inbox.getByRole("link", { name: "G1274-1911" }).first(),
  ).toHaveAttribute("href", "/stamboken/individ/G1274-1911");
  await manager.close();
});

// #676: the phone's Back closes what is open, and the page stays where it was.
test.describe("Bakåt på telefonen", () => {
  test.use({ viewport: { width: 375, height: 812 } });
  const url = /\/individ\/G1274-1911$/;

  test.beforeEach(async ({ page }) => {
    await page.goto("/stamboken/min-besattning?tab=individuals");
    await page.goto("/stamboken/individ/G1274-1911");
    // the photo list arrives after the page and grows it: not between the scroll measurements (#703)
    await expect(page.getByText("Hämtar bilderna…")).toHaveCount(0);
    await expect(page.getByRole("region", { name: /^Bilder/ })).toBeVisible();
  });

  for (const name of [
    "Sälj eller flytta",
    "Rapportera död",
    "Skriv till genbanksansvarig",
  ])
    test(`stänger ${name}, och nästa Bakåt lämnar sidan`, async ({ page }) => {
      const button = page.getByRole("button", { name });
      const dialog = page.getByRole("dialog");
      await button.scrollIntoViewIfNeeded();
      await expect(async () => {
        await button.click();
        await expect(dialog).toBeVisible({ timeout: 2000 });
      }).toPass();
      const at = await page.evaluate(() => scrollY);
      await page.goBack();
      await expect(dialog).toBeHidden();
      await expect(page).toHaveURL(url);
      expect(await page.evaluate(() => scrollY)).toBe(at);

      // Closed by its own button it leaves no extra step either.
      await button.click();
      await dialog.getByRole("button", { name: "Avbryt" }).click();
      await expect(dialog).toBeHidden();
      await page.goBack();
      await expect(page).toHaveURL(/min-besattning/);
    });

  test("från formuläret till sidan, och frågar först om något är skrivet", async ({
    page,
  }) => {
    const edit = page.getByRole("button", { name: "Ändra uppgifter" });
    const note = page.getByRole("textbox", { name: "Färganteckning" });
    await edit.click();
    await expect(note).toBeVisible();
    await page.goBack();
    await expect(note).toBeHidden();
    await expect(page).toHaveURL(url);

    await edit.click();
    await note.fill("x");
    await page.goBack();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("Kasta bort ändringar?");
    await page.goBack();
    await expect(dialog).toBeHidden();
    await expect(note).toHaveValue("x");
    await page.goBack();
    await dialog.getByRole("button", { name: "Kasta bort" }).click();
    await expect(edit).toBeFocused();
    await page.goBack();
    await expect(page).toHaveURL(/min-besattning/);
  });
});

// The save's answer closes the form, which took its history entry back: that stopped the page on its way.
for (const how of ["en länk i menyn", "en ny adress"]) {
  test(`${how} medan formuläret sparas leder dit, och det skrivna är sparat`, async ({
    page,
  }) => {
    const away = "/stamboken/alla-kaniner";
    const coat = page.getByRole("textbox", { name: "Hårlag" });
    await page.goto("/stamboken/individ/G1274-1911?edit=true");
    const before = await coat.inputValue();
    const written = before === "Tät" ? "Mycket tät" : "Tät";
    await expect(async () => {
      await coat.fill(written);
      await expect(
        page.getByRole("button", { name: "Spara", exact: true }),
      ).toBeEnabled({ timeout: 1000 });
    }).toPass();

    // the save is answered once the new page is on its way, and the new page once the form has closed
    const gate = () => {
      let open = () => {};
      return { passed: new Promise<void>((done) => (open = done)), open };
    };
    const asked = gate();
    const closed = gate();
    await page.route("**/*", async (route) => {
      const request = route.request();
      if (request.method() === "POST") await asked.passed;
      else if (
        new URL(request.url()).pathname === away &&
        !request.headers()["next-router-prefetch"]
      ) {
        asked.open();
        await closed.passed;
      }
      await route.continue();
    });
    // seen from inside the page: Playwright reads nothing while a new address loads
    await page.exposeFunction("formClosed", closed.open);
    await coat.evaluate((field) => {
      const { pathname } = window.location;
      new MutationObserver((_, observer) => {
        if (field.isConnected || window.location.pathname !== pathname) return;
        observer.disconnect();
        // a back() comes just after the form has closed
        setTimeout(
          () => (window as unknown as { formClosed(): void }).formClosed(),
          200,
        );
      }).observe(document.body, { childList: true, subtree: true });
    });
    await page.getByRole("button", { name: "Spara", exact: true }).click();
    if (how === "en ny adress")
      await page.goto(away, { waitUntil: "domcontentloaded" });
    else
      await page
        .getByRole("navigation", { name: "Huvudmeny" })
        .getByRole("link", { name: "Alla kaniner" })
        .click();
    await closed.passed;
    await expect(page).toHaveURL(away);

    await page.unrouteAll({ behavior: "ignoreErrors" });
    await page.goto("/stamboken/individ/G1274-1911");
    // a draft that was never saved would open the form
    await expect(
      page.getByRole("button", { name: "Ändra uppgifter" }),
    ).toBeVisible();
    await expect(page.getByText(written, { exact: true })).toBeVisible();
  });
}

test("ett utkast som kommer tillbaka säger att det inte är sparat", async ({
  page,
}) => {
  await page.goto("/stamboken/individ/G1274-1911");
  await page.getByRole("button", { name: "Ändra uppgifter" }).click();
  await page.getByRole("textbox", { name: "Färganteckning" }).fill("x");
  await page.reload();
  await expect(
    page.getByText(
      "Du har ändringar som inte är sparade. Tryck på Spara eller Avbryt.",
    ),
  ).toBeVisible();

  await page.getByRole("button", { name: "Avbryt" }).click();
  const dialog = page.getByRole("dialog");
  const keep = dialog.getByRole("button", { name: "Fortsätt redigera" });
  // Enter must never throw away what the member wrote.
  await expect(keep).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  await page.getByRole("button", { name: "Avbryt" }).click();
  const discard = dialog.getByRole("button", { name: "Kasta bort" });
  // Red, not the theme's dark text colour (docs/design/knappar.md).
  await expect(discard).not.toHaveCSS("color", "rgb(31, 27, 22)");
  await discard.click();
  await expect(page.getByText("Du har ändringar")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Ändra uppgifter", exact: true }),
  ).toBeFocused();
});
