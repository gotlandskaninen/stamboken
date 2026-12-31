import { expect, test, type Locator, type Page } from "../e2e-shared/test";
import { answerFirstLitter } from "../e2e-shared/firstLitter";

const breeding = "/stamboken/min-besattning?tab=breeding";
const birthDate = "2026-03-01";
const register = { name: "Registrera", exact: true };

// The mutation project signs in as G1274's owner. Reuse this pair's litter
// on reruns. Spare rows also let a retry start after an interrupted registration.
async function prepareLitter(page: Page, card: Locator) {
  const add = page.getByRole("button", { name: "+ Ny kull" });
  await expect(add).toBeVisible({ timeout: 60000 });
  if (await card.count()) return;

  await add.click();
  for (const [label, name, number] of [
    ["Mor", "Visby Test-01", "G1274-2050"],
    ["Far", "Visby Test-04", "G1274-2353"],
  ]) {
    const parent = page.getByRole("combobox", {
      name: new RegExp("^" + label),
    });
    await parent.fill(name);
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

// A second tab opens the correction before the first saves: its save is refused
// with the server's text, which must wrap at 375 px with both buttons in view.
async function openStaleCorrection(page: Page, number: string) {
  const stale = await page.context().newPage();
  await stale.setViewportSize({ width: 375, height: 812 });
  await stale.goto(`/stamboken/individ/${number}`, {
    waitUntil: "domcontentloaded",
  });
  const correct = stale
    .locator("section")
    .filter({
      has: stale.getByRole("heading", { name: "Registreringen", exact: true }),
    })
    .getByRole("button", { name: "Rätta" });
  const dialog = stale.getByRole("dialog", { name: "Rätta registreringen" });
  // a click before React has hydrated the button is lost
  await expect(async () => {
    if (!(await dialog.isVisible())) await correct.click({ timeout: 2000 });
    await expect(
      dialog.getByRole("button", { name: "Byt rad eller kull" }),
    ).toBeVisible({ timeout: 5000 });
  }).toPass({ timeout: 30_000 });
  return dialog;
}

async function checkMobileError(dialog: Locator) {
  const save = dialog.getByRole("button", { name: "Spara rättelsen" });
  await save.click();
  const alert = dialog.getByRole("alert");
  await expect(alert).not.toBeEmpty({ timeout: 30000 });
  await expect(alert).toBeInViewport({ ratio: 1 });
  const overflow = await alert.evaluate(
    (element) => element.scrollWidth - element.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
  await expect(dialog.getByRole("button", { name: "Avbryt" })).toBeInViewport({
    ratio: 1,
  });
  await expect(save).toBeInViewport({ ratio: 1 });
  await dialog.page().close();
}

for (const width of [375, 1280]) {
  test(`Rätta till en annan rad och ångra från kaninens sida vid ${width} px`, async ({
    page,
  }) => {
    test.setTimeout(120000);
    await page.setViewportSize({ width, height: 812 });
    await page.goto(breeding, { waitUntil: "domcontentloaded" });
    const card = page
      .getByTestId("breeding-card")
      .filter({ hasText: "Visby Test-01" })
      .filter({ hasText: `Född ${birthDate}` });
    await prepareLitter(page, card);
    const details = card.getByRole("button", { name: "Detaljer" });
    await details.click();
    const rows = card.getByTestId("kit-row");
    const open = rows.filter({ has: page.getByRole("button", register) });
    const number = /^G1274-\d+$/;
    const original = await open.nth(0).getByText(number).innerText();
    const corrected = await open.nth(1).getByText(number).innerText();
    expect(corrected).not.toBe(original);
    await open.nth(0).getByRole("button", register).click();

    const receipt = page.getByRole("dialog", { name: /Registrera unge/ });
    await receipt.getByRole("combobox", { name: /^Kön/ }).click();
    await page.getByRole("option", { name: "Hona" }).click();
    await receipt.getByRole("combobox", { name: /^Färg/ }).fill("Viltgrå");
    await page.getByRole("option", { name: /^\d+ Viltgrå(\s|$)/ }).click();
    await receipt.getByRole("button", register).click();
    await expect(
      receipt.getByText(`Kanin registrerad som ${original}`),
    ).toBeVisible({ timeout: 30000 });
    await receipt.getByRole("button", { name: "Rätta" }).click();

    const dialog = page.getByRole("dialog", { name: "Rätta registreringen" });
    // #689: Back closes the correction, and the receipt stays
    await expect(dialog).toBeVisible();
    await page.goBack();
    await expect(dialog).toBeHidden();
    await receipt.getByRole("button", { name: "Rätta" }).click();
    await dialog.getByRole("button", { name: "Byt rad eller kull" }).click();
    await dialog
      .getByLabel("Rad i kullistan")
      .selectOption({ label: corrected });
    const stale =
      width === 375 ? await openStaleCorrection(page, original) : null;
    await dialog.getByRole("button", { name: "Spara rättelsen" }).click();
    await expect(page).toHaveURL(`/stamboken/individ/${corrected}`, {
      timeout: 30000,
    });
    if (stale) await checkMobileError(stale);
    // #689: saved from the receipt, the herd's page is still under the rabbit's
    await page.goBack();
    await expect(page).toHaveURL(/\/stamboken\/min-besattning\?tab=breeding/);
    await page.goForward();
    await expect(page).toHaveURL(`/stamboken/individ/${corrected}`);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.locator(".sb-eyebrow").first()).toHaveText(corrected);

    // The number belongs to this particular row, even when the rabbit leaves it.
    const rowFor = (number: string) => rows.nth(Number(number.slice(-1)) - 1);
    await page.goto(breeding, { waitUntil: "domcontentloaded" });
    await details.click();
    await expect(rowFor(original).getByRole("button", register)).toBeEnabled();
    await rowFor(corrected)
      .getByRole("link", { name: corrected, exact: true })
      .click();
    const registration = page.locator("section").filter({
      has: page.getByRole("heading", { name: "Registreringen", exact: true }),
    });
    await registration
      .getByRole("button", { name: "Ångra", exact: true })
      .click();
    const undo = page.getByRole("dialog", { name: "Ångra registreringen?" });
    await undo.getByRole("button", { name: "Ångra", exact: true }).click();
    await expect(
      page.getByText(`Registreringen av ${corrected} är ångrad.`),
    ).toBeVisible();
    await expect(page).toHaveURL(
      "/stamboken/min-besattning?tab=breeding&herd=G1274",
    );
    await details.click();
    for (const expected of [original, corrected]) {
      const row = rowFor(expected);
      await expect(row.getByText(expected, { exact: true })).toBeVisible();
      await expect(row.getByRole("button", register)).toBeEnabled();
    }
  });
}
