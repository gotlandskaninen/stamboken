import { test, expect } from "@playwright/test";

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
