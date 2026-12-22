import { test, expect } from "@playwright/test";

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

// The fields sit below the photo on a phone: editing opens at them.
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

// #676: namnet på ett ställe, och Ändra uppgifter syns utan att man rullar.
for (const [width, height] of [
  [1366, 625],
  [1093, 500],
  [1080, 500],
  [375, 812],
  [360, 740],
] as const) {
  test(`namnet står en gång och Ändra uppgifter syns direkt (${width}×${height})`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/stamboken/individ/G1274-1911");
    const edit = page.getByRole("button", {
      name: "Ändra uppgifter",
      exact: true,
    });
    await expect(edit).toBeInViewport({ ratio: 1 });
    // one line, and nothing to scroll sideways
    expect((await edit.boundingBox())!.height).toBeLessThan(48);
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      ),
    ).toBe(0);
    const heading = page.getByRole("heading", { level: 1 });
    const name = (await heading.innerText()).trim();
    const card = page.locator('[data-tour="rabbit-card"]');
    await expect(card).not.toContainText(name);
    await expect(card).not.toContainText("G1274-1911");

    await edit.click();
    await expect(heading).toHaveText("Ändra uppgifter");
    await expect(page.getByText("G1274-1911", { exact: true })).toBeVisible();
    await expect(
      page.getByRole("textbox", { name: "Namn", exact: true }),
    ).toBeInViewport({ ratio: 1 });
    await expect(edit).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Avsluta" })).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Fler åtgärder" }),
    ).toHaveCount(0);
    if (width < 900) await expect(card).toBeHidden();
    else await expect(card).toBeVisible();
    // Anteckningar comes right after Identitet while editing.
    await expect(page.getByRole("heading", { level: 2 }).nth(1)).toHaveText(
      "Anteckningar",
    );

    await page.getByRole("button", { name: "Avbryt" }).click();
    await expect(edit).toBeFocused();
  });
}

// #676: the photo must leave room for what follows it, in one column and in two.
for (const width of [1366, 1093, 1080, 979, 899, 768, 600]) {
  test(`hela bilden och början av uppgifterna syns i ett lågt fönster (${width}×500)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 500 });
    await page.goto("/stamboken/individ/G1274-1911");
    const card = page.locator('[data-tour="rabbit-card"]');
    const photo = card.getByRole("img").first();
    await expect(photo).toBeInViewport({ ratio: 1 });
    await expect(card.getByText("Hane", { exact: true })).toBeInViewport({
      ratio: 1,
    });
    // The placeholder is square: cover would cut its ears off.
    await expect(photo).toHaveAttribute("src", /placeholder-rabbit/);
    await expect(photo).toHaveCSS("object-fit", "contain");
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

// A name of 50 characters, the longest there is, must not wrap the button.
test("Ändra uppgifter står på en rad bredvid ett långt namn", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1080, height: 500 });
  await page.goto("/stamboken/individ/G1274-1911");
  const edit = page.getByRole("button", { name: "Ändra uppgifter" });
  await expect(edit).toBeVisible();
  await page.getByRole("heading", { level: 1 }).evaluate((h) => {
    h.textContent = "Visby Stammors Långörade Silvergrå Solstrålen XXII";
  });
  expect((await edit.boundingBox())!.height).toBeLessThan(48);
});
