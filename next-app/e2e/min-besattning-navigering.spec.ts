import { test, expect, type Page } from "../e2e-shared/test";

// #350 and #169 against the seeded e2e stack, in the owner-tests project (test-gk-owner, owns G1274).
// Read only: the add dialog is opened and closed, nothing is saved. Visby Vera (G1274-2113) is a
// seeded doe that mutation-add-rabbit-shortcut also reads.
test.setTimeout(120000);

const RABBIT = "G1274-2113";

/** Dev-servern kan fastna i "Laddar…" vid första anropet; ladda om i så fall. */
async function open(page: Page, url: string) {
  await expect(async () => {
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await expect(page.getByText("Laddar…")).toBeHidden({ timeout: 20000 });
  }).toPass({ timeout: 90000 });
}

const quickActions = (page: Page) =>
  page.getByRole("heading", { name: "Snabbåtgärder" });

test("Min besättning: Bakåt, + Lägg till kanin på Översikt och sökningen", async ({
  page,
}) => {
  await test.step("1. Öppna Min besättning utan flik i adressen", async () => {
    await open(page, "/stamboken/min-besattning");
    await expect(quickActions(page)).toBeVisible({ timeout: 60000 });
  });

  await test.step('2. "+ Lägg till kanin" under Snabbåtgärder öppnar formuläret', async () => {
    await page.getByRole("button", { name: "+ Lägg till kanin" }).click();
    const dialog = page.getByRole("dialog", {
      name: /Lägg till kanin|Registrera kanin/,
    });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Avbryt" }).click();
    await expect(dialog).toBeHidden();
  });

  await test.step("3. Bakåt från fliken Kaniner visar Översikt igen", async () => {
    await page.getByRole("tab", { name: "Kaniner" }).click();
    await expect(page.getByRole("searchbox")).toBeVisible();
    await page.goBack();
    await expect(quickActions(page)).toBeVisible();
  });

  await test.step("4. Sökningen finns kvar när man går tillbaka från en kanin", async () => {
    // via "Alla kaniner →" on Översikt: the address names the tab before the first keystroke
    await page.getByRole("button", { name: "Alla kaniner →" }).click();
    await page.getByRole("button", { name: /^Alla \(/ }).click();
    await page.getByRole("searchbox").fill("1274 2113");
    await expect(page).toHaveURL(/tab=individuals/);
    await expect(page).toHaveURL(/q=1274\+2113/);
    // the card's link covers it, so the click lands on the card wherever it is
    await page
      .getByRole("article")
      .filter({ hasText: RABBIT })
      .first()
      .click({ position: { x: 40, y: 40 } });
    await expect(page).toHaveURL(/\/stamboken\/individ\//);
    await page.goBack();
    await expect(page.getByRole("searchbox")).toHaveValue("1274 2113", {
      timeout: 30000,
    });
    await expect(
      page.getByRole("button", { name: /^Alla \(/ }),
    ).toHaveAttribute("aria-pressed", "true");
  });
});
