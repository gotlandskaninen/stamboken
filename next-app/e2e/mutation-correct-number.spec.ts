import { expect, test, type Browser, type Page } from "@playwright/test";
import { answerFirstLitter } from "../e2e-shared/firstLitter";

// #484: the genebank manager moves a registered rabbit to a free place in its litter and back, and to the right
// litter and back. The owner adds every litter and registers the rabbits; these pairs are used by no other mutation
// file, and the spec can run again on the same database. Other specs add G1274 litters on any day of 2025
// (mutation-litter-registration), so the year may be out of birth order; the correction creates no litter in such a
// year (#484 §4 punkt 5), so it is only asked to find litters that exist.
test.use({ storageState: "e2e/.auth/gk-manager.json" });

const breeding = "/stamboken/min-besattning?tab=breeding";
const register = { name: "Registrera", exact: true };
const MENU = "Rätta nummer, kull eller föräldrar";
const REASON = "Fel plats i kullen på intyget";

type Parent = readonly [name: string, number: string];
interface Litter {
  mother: Parent;
  father: Parent;
  birthDate: string;
}
const PLACE_LITTER: Litter = {
  mother: ["Visby Test-05", "G1274-2454"],
  father: ["Visby Test-10", "G1274-2459"],
  birthDate: "2025-12-20",
};
// Fel kull: the rabbit is registered in this litter, and moved to the one of the same father and date by
// Visby Test-07, then back
const WRONG_LITTER: Litter = {
  mother: ["Visby Test-11", "G1274-2060"],
  father: ["Visby Test-06", "G1274-2055"],
  birthDate: "2025-12-28",
};
const RIGHT_MOTHER: Parent = ["Visby Test-07", "G1274-2156"];
const RIGHT_LITTER: Litter = { ...WRONG_LITTER, mother: RIGHT_MOTHER };

/** The owner's litter card for `litter`, added with 4 born and 4 at 6 weeks on the first run only. */
async function addedLitter(page: Page, litter: Litter) {
  const { birthDate } = litter;
  await page.goto(breeding, { waitUntil: "domcontentloaded" });
  const card = page
    .getByTestId("breeding-card")
    .filter({ hasText: litter.mother[0] })
    .filter({ hasText: `Född ${birthDate}` });
  const add = page.getByRole("button", { name: "+ Ny kull" });
  await expect(add).toBeVisible({ timeout: 60000 });
  if (!(await card.count())) {
    await add.click();
    for (const [label, [name, number]] of [
      [/^Mor/, litter.mother],
      [/^Far/, litter.father],
    ] as const) {
      await page.getByRole("combobox", { name: label }).fill(name);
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
  return card;
}

/** The owner's registered rabbit in `litter`, and the litters in `also`: added and registered on the first run only. */
async function registeredRabbit(
  browser: Browser,
  litter: Litter,
  also: Litter[] = [],
): Promise<string> {
  const context = await browser.newContext({
    storageState: "e2e/.auth/gk-owner.json",
  });
  const page = await context.newPage();
  for (const other of also) await addedLitter(page, other);
  const card = await addedLitter(page, litter);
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

/** Opens the correction from the rabbit menu; a click before React has hydrated the button is lost. */
async function openCorrection(page: Page): Promise<void> {
  const item = page.getByRole("menuitem", { name: MENU });
  await expect(async () => {
    await page.getByRole("button", { name: "Mer", exact: true }).click();
    await expect(item).toBeVisible({ timeout: 2000 });
  }).toPass();
  await item.click();
}

/**
 * Picks the tile `tile` in the correction, opened from the menu unless it is `open`, saves with a reason and returns
 * the new number. The receipt closes with Klar, or with the browser's Back.
 */
async function correct(
  page: Page,
  tile: RegExp,
  { open = false, back = false } = {},
): Promise<string> {
  if (!open) await openCorrection(page);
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
    dialog.getByRole("heading").filter({ hasText: `har nu nummer ${chosen}` }),
  ).toBeVisible({ timeout: 30000 });
  if (back) await page.goBack();
  else await dialog.getByRole("button", { name: "Klar" }).click();
  await expect(page).toHaveURL(`/stamboken/individ/${chosen}`, {
    timeout: 30000,
  });
  return chosen;
}

/** #676: the correction from the form with something unsaved, and the phone's Back at each step. */
async function correctFromForm(page: Page, from: string, to: string) {
  const eyes = page.getByRole("textbox", { name: "Ögonfärg" });
  const dialog = page.getByRole("dialog");
  const ear = dialog.getByRole("textbox");
  const open = page.getByRole("button", { name: MENU });
  await page.goto(`/stamboken/individ/${from}?edit=true`);
  await expect(async () => {
    await eyes.fill("Osparad");
    await expect(page.getByRole("button", { name: "Spara" })).toBeEnabled({
      timeout: 1000,
    });
  }).toPass();

  await open.click();
  await dialog.getByRole("button", { name: /feltatuerad/ }).click();
  await ear.fill("G1274-9999");
  await page.goBack();
  await expect(
    dialog.getByText("Det du har fyllt i sparas inte."),
  ).toBeVisible();
  await page.goBack();
  await expect(ear).toHaveValue("G1274-9999");
  await page.keyboard.press("Escape");
  await dialog.getByRole("button", { name: "Stäng utan att spara" }).click();

  await open.click();
  const back = { open: true, back: true };
  expect(await correct(page, /kaninens förra nummer/, back)).toBe(to);
  await expect(eyes).toHaveValue("Osparad");
  await page.getByRole("button", { name: "Avbryt" }).click();
  await dialog.getByRole("button", { name: "Kasta bort" }).click();
  await expect(dialog).toBeHidden();
}

for (const width of [375, 1280]) {
  test(`Genbanksansvarig rättar en kanins plats i kullen och tillbaka vid ${width} px`, async ({
    browser,
    page,
  }) => {
    test.setTimeout(180000);
    const original = await registeredRabbit(browser, PLACE_LITTER);
    await page.setViewportSize({ width, height: 812 });
    await page.goto(`/stamboken/individ/${original}`, {
      waitUntil: "domcontentloaded",
    });

    const moved = await correct(page, /ledig/);
    expect(moved).not.toBe(original);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.locator(".sb-eyebrow").first()).toHaveText(moved);
    await expect(
      page.getByText("Tidigare nummer", { exact: true }),
    ).toBeVisible();
    await expect(page.getByText(original).first()).toBeVisible();

    // Back again: the place it left is offered as the rabbit's former number
    if (width === 1280)
      expect(await correct(page, /kaninens förra nummer/)).toBe(original);
    else await correctFromForm(page, moved, original);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.locator(".sb-eyebrow").first()).toHaveText(original);
  });
}

/**
 * Kaninen ligger i fel kull: names `mother` as the litter's, finds the litter (or creates it, asking for the count
 * born), takes the place `tile` or the one suggested, saves with a reason and returns the new number. The spec's
 * litters exist, so a created one is only a fallback.
 */
async function moveToLitter(
  page: Page,
  mother: Parent,
  tile?: RegExp,
): Promise<string> {
  await openCorrection(page);
  const dialog = page.getByRole("dialog");
  await dialog
    .getByRole("button", { name: /Kaninen ligger i fel kull/ })
    .click();
  const field = dialog.getByRole("combobox", { name: "Mor" });
  await field.fill(mother[0]);
  await page.getByRole("option").filter({ hasText: mother[1] }).click();
  const find = dialog.getByRole("button", { name: "Hitta kullen" });
  await find.click();
  const legend = dialog.getByText("Plats i kullen");
  const born = dialog.getByLabel("Antal födda");
  await expect(legend.or(born)).toBeVisible({ timeout: 30000 });
  if (await born.isVisible()) {
    // the litter is created: Stamboken asks how many were born
    await born.fill("3");
    await find.click();
    await expect(legend).toBeVisible({ timeout: 30000 });
  }
  if (tile) await dialog.getByRole("radio", { name: tile }).first().check();
  const chosen = (await dialog.getByText(/^Nytt nummer: /).innerText()).slice(
    "Nytt nummer: ".length,
  );
  await dialog.getByRole("button", { name: "Fortsätt" }).click();
  await expect(dialog.getByText("Så här blir det")).toBeVisible();
  await dialog.getByLabel(/^Anledning/).fill("Fel mor på intyget");
  await dialog.getByRole("button", { name: /^Flytta till kull / }).click();
  await expect(
    dialog.getByRole("heading").filter({ hasText: "ligger nu i kull" }),
  ).toBeVisible({ timeout: 30000 });
  await dialog.getByRole("button", { name: "Klar" }).click();
  await expect(page).toHaveURL(`/stamboken/individ/${chosen}`, {
    timeout: 30000,
  });
  return chosen;
}

for (const width of [375, 1280]) {
  test(`Genbanksansvarig flyttar en kanin till rätt kull och tillbaka vid ${width} px`, async ({
    browser,
    page,
  }) => {
    test.setTimeout(180000);
    const original = await registeredRabbit(browser, WRONG_LITTER, [
      RIGHT_LITTER,
    ]);
    await page.setViewportSize({ width, height: 812 });
    await page.goto(`/stamboken/individ/${original}`, {
      waitUntil: "domcontentloaded",
    });

    // the litter's first open row in the kullista: the row the rabbit leaves stays open with its number (#556)
    const moved = await moveToLitter(page, RIGHT_MOTHER);
    expect(moved).not.toBe(original);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.locator(".sb-eyebrow").first()).toHaveText(moved);
    await expect(page.getByText(RIGHT_MOTHER[1]).first()).toBeVisible();
    // the history names the litters and never shows the renumber's number moved aside ("~…")
    await expect(
      page.getByText("Ändringshistorik", { exact: true }),
    ).toBeVisible();
    await expect(page.getByText("breeding_id", { exact: true })).toHaveCount(0);
    await expect(page.locator("del, ins").filter({ hasText: "~" })).toHaveCount(
      0,
    );
    await expect(
      page
        .locator("ins")
        .filter({ hasText: /^Tillagt: kull \d+ född / })
        .first(),
    ).toBeAttached();

    // Back to the litter it came from: the open row it left, with its number, is the one suggested
    expect(await moveToLitter(page, WRONG_LITTER.mother)).toBe(original);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.locator(".sb-eyebrow").first()).toHaveText(original);
  });
}
