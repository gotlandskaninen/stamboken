import { test, expect, type Locator } from "@playwright/test";

// #660: Spara och Avbryt syns hela redigeringen. Sparar ingenting, så seeden rörs inte.
test("redigeringsraden syns före första ändringen", async ({ page }) => {
  await page.goto("/stamboken/individ/G1274-1911");
  await page.getByRole("button", { name: "Redigera" }).click();

  const status = page.getByRole("status").filter({ hasText: /ändringar/ });
  const save = page.getByRole("button", { name: "Spara", exact: true });
  await expect(status).toHaveText("Inga ändringar än");
  await expect(save).toBeDisabled();

  // An empty field typed in and emptied again is no change.
  const note = page.getByRole("textbox", { name: "Färganteckning" });
  await expect(note).toHaveValue("");
  await note.fill("x");
  await expect(status).toHaveText("Osparade ändringar");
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
  test(`redigeringen öppnas vid Namn och lämnar fokus på Redigera (${label})`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/stamboken/individ/G1274-1911");
    const edit = page.getByRole("button", { name: "Redigera", exact: true });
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
    await page.getByRole("button", { name: "Redigera", exact: true }).click();
    await expect(page.locator("#identity")).toBeFocused();
    await expect(
      page.getByRole("textbox", { name: "Namn", exact: true }),
    ).toBeInViewport({ ratio: 1 });
  });
});

// #672: "Ändra namn" under the photo leads to Namn, also in a low window.
/** True when nothing lies over the field's top or bottom edge: not the sticky menu, not the save bar. */
const uncovered = (field: Locator) =>
  field.evaluate((input) => {
    const box = input.closest(".MuiInputBase-root")!;
    const { left, top, width, bottom } = box.getBoundingClientRect();
    return [top + 1, bottom - 1].every((y) =>
      box.contains(document.elementFromPoint(left + width / 2, y)),
    );
  });

for (const [width, height] of [
  [1366, 650],
  [1093, 520],
  [911, 433],
  [375, 812],
] as const) {
  test(`Ändra namn leder till rutan Namn (${width}x${height})`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/stamboken/individ/G1274-1911");
    const rename = page.getByRole("button", { name: "Ändra namn" });
    const name = page.getByRole("textbox", { name: "Namn", exact: true });
    const atName = async () => {
      await expect(name).toBeFocused();
      await expect(name).toBeInViewport({ ratio: 1 });
      await expect.poll(() => uncovered(name)).toBe(true);
    };
    // the button at the window's top, middle and bottom edge
    for (const block of ["top of the page", "center", "end"] as const) {
      if (block !== "top of the page")
        await rename.evaluate(
          (el, at) => el.scrollIntoView({ block: at, behavior: "instant" }),
          block,
        );
      await rename.click();
      await atName();
      await page.getByRole("button", { name: "Avbryt" }).click();
      await expect(name).toBeHidden();
      await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
    }

    // Open already: from the foot of the page back to Namn, by button and by the name.
    await rename.click();
    await atName();
    const heading = page.locator("div.sb-display").first();
    for (const target of [rename, heading]) {
      await page.evaluate(() =>
        scrollTo({ top: document.body.scrollHeight, behavior: "instant" }),
      );
      await name.blur();
      await target.click();
      await atName();
    }
  });
}

test.describe("Ändra namn på pekskärm", () => {
  test.use({
    viewport: { width: 375, height: 812 },
    hasTouch: true,
    isMobile: true,
  });

  // Unlike Redigera: whoever taps it has come to type.
  test("ett tryck ger markören i Namn, och tangentbordet når knappen", async ({
    page,
  }) => {
    await page.goto("/stamboken/individ/G1274-1911");
    const rename = page.getByRole("button", { name: "Ändra namn" });
    const name = page.getByRole("textbox", { name: "Namn", exact: true });
    await rename.tap();
    await expect(name).toBeFocused();
    await expect(name).toBeInViewport({ ratio: 1 });
    await page.getByRole("button", { name: "Avbryt" }).click();
    await rename.focus();
    await page.keyboard.press("Enter");
    await expect(name).toBeFocused();
  });
});
