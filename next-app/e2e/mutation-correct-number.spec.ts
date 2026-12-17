import { expect, test, type Browser, type Page } from "@playwright/test";
import { answerFirstLitter } from "../e2e-shared/firstLitter";

// #484: the genebank manager moves a registered rabbit to a free place in its litter and back. The owner registers
// the rabbit; this pair and the last days of 2025 are used by no other mutation file, so the litter takes the year's
// next number and the spec can run again on the same database.
test.use({ storageState: "e2e/.auth/gk-manager.json" });

const breeding = "/stamboken/min-besattning?tab=breeding";
const birthDate = "2025-12-20";
const register = { name: "Registrera", exact: true };
const MENU = "Rätta nummer, kull eller föräldrar";
const REASON = "Fel plats i kullen på intyget";

/** The owner's registered rabbit in the spec's litter: the litter and one registration on the first run only. */
async function registeredRabbit(browser: Browser): Promise<string> {
  const context = await browser.newContext({
    storageState: "e2e/.auth/gk-owner.json",
  });
  const page = await context.newPage();
  await page.goto(breeding, { waitUntil: "domcontentloaded" });
  const card = page
    .getByTestId("breeding-card")
    .filter({ hasText: "Visby Test-05" })
    .filter({ hasText: `Född ${birthDate}` });
  const add = page.getByRole("button", { name: "+ Ny kull" });
  await expect(add).toBeVisible({ timeout: 60000 });
  if (!(await card.count())) {
    await add.click();
    for (const [label, name, number] of [
      ["Mor", "Visby Test-05", "G1274-2454"],
      ["Far", "Visby Test-10", "G1274-2459"],
    ]) {
      await page
        .getByRole("combobox", { name: new RegExp("^" + label) })
        .fill(name);
      await page.getByRole("option").filter({ hasText: number }).click();
    }
    const date = page.getByRole("group", { name: /Födelsedatum/ });
    await date.locator('[data-sectionindex="0"]').click();
    await date.pressSequentially(birthDate.replace(/-/g, ""));
    await date.press("Tab");
    await page.getByLabel("Antal födda").fill("4");
    await page.getByLabel("Antal vid 6 veckor").fill("4");
    const save = page.getByRole("button", { name: "Registrera kull" });
    await answerFirstLitter(page, save);
    await save.click();
    await expect(page.getByText("Kull registrerad!")).toBeVisible();
  }
  await card.getByRole("button", { name: "Detaljer" }).click();
  const rows = card.getByTestId("kit-row");
  const number = /^G1274-\d+$/;
  const done = rows.filter({ hasNot: page.getByRole("button", register) });
  if (!(await done.count())) {
    const open = rows.filter({ has: page.getByRole("button", register) });
    await open.nth(0).getByRole("button", register).click();
    const dialog = page.getByRole("dialog", { name: /Registrera unge/ });
    await dialog.getByRole("combobox", { name: /^Kön/ }).click();
    await page.getByRole("option", { name: "Hona" }).click();
    await dialog.getByRole("combobox", { name: /^Färg/ }).fill("Viltgrå");
    await page.getByRole("option", { name: /^\d+ Viltgrå(\s|$)/ }).click();
    await dialog.getByRole("button", register).click();
    await expect(dialog.getByText(/^Kanin registrerad som /)).toBeVisible({
      timeout: 30000,
    });
    await page.goto(breeding, { waitUntil: "domcontentloaded" });
    await card.getByRole("button", { name: "Detaljer" }).click();
  }
  const rabbit = await done.nth(0).getByText(number).innerText();
  await context.close();
  return rabbit;
}

/** Opens the correction, picks the tile `tile`, saves with a reason and returns the new number. */
async function correct(page: Page, tile: RegExp): Promise<string> {
  await page.getByRole("button", { name: "Fler åtgärder" }).click();
  await page.getByRole("menuitem", { name: MENU }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: /Fel plats i kullen/ }).click();
  await dialog.getByRole("radio", { name: tile }).first().check();
  const chosen = (await dialog.getByText(/^Nytt nummer: /).innerText()).slice(
    "Nytt nummer: ".length,
  );
  await dialog.getByRole("button", { name: "Fortsätt" }).click();
  await expect(dialog.getByText("Så här blir det")).toBeVisible();
  await dialog.getByLabel(/^Anledning/).fill(REASON);
  await dialog.getByRole("button", { name: "Ändra nummer" }).click();
  await expect(
    dialog.getByRole("heading", {
      name: new RegExp(`har nu nummer ${chosen}$`),
    }),
  ).toBeVisible({ timeout: 30000 });
  await dialog.getByRole("button", { name: "Klar" }).click();
  await expect(page).toHaveURL(`/stamboken/individ/${chosen}`, {
    timeout: 30000,
  });
  return chosen;
}

for (const width of [375, 1280]) {
  test(`Genbanksansvarig rättar en kanins plats i kullen och tillbaka vid ${width} px`, async ({
    browser,
    page,
  }) => {
    test.setTimeout(180000);
    const original = await registeredRabbit(browser);
    await page.setViewportSize({ width, height: 812 });
    await page.goto(`/stamboken/individ/${original}`, {
      waitUntil: "domcontentloaded",
    });

    const moved = await correct(page, /ledig/);
    expect(moved).not.toBe(original);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(
      page.getByRole("heading", { level: 1, name: moved, exact: true }),
    ).toBeVisible();
    await expect(page.getByText("Tidigare nummer:")).toBeVisible();
    await expect(page.getByText(original).first()).toBeVisible();

    // Back again: the place it left is offered as the rabbit's former number
    expect(await correct(page, /kaninens förra nummer/)).toBe(original);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(
      page.getByRole("heading", { level: 1, name: original, exact: true }),
    ).toBeVisible();
  });
}
