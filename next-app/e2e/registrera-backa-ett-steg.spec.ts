import { test, expect, type Page } from "../e2e-shared/test";
import { writePaperNumber } from "../e2e-shared/paperNumber";
import { attachCertificatePhoto } from "./fixtures/intygsfoto";

// drift #165: on a phone, Back while registering a rabbit lost everything typed. Back now steps back inside the
// dialog: from the number conflict to the form as it was, from the form out, and never past Min besättning.
// Nothing is saved: the conflict refuses the registration. The parents and date are those of
// mutation-add-rabbit-shortcut; a litter it may have added changes nothing here, since the paper's year is wrong.
test.setTimeout(120000);
// a certificate photo is uploaded only by an account with v2_prod_access (#463): the same herd, promoted
test.use({
  viewport: { width: 375, height: 812 },
  storageState: "e2e/.auth/gk-owner-promoted.json",
});

const KANINER = "/stamboken/min-besattning?tab=individuals";
const MOTHER = { name: "Visby Vera", number: "G1274-2113" };
const FATHER = { name: "Visby Test-04", number: "G1274-2353" };

/** Dev-servern kan fastna i "Laddar…" vid första anropet; ladda om i så fall. */
async function gotoKaniner(page: Page) {
  await expect(async () => {
    await page.goto(KANINER, { waitUntil: "domcontentloaded" });
    await expect(page.getByText("Laddar…")).toBeHidden({ timeout: 20000 });
  }).toPass({ timeout: 90000 });
}

async function pickParent(
  page: Page,
  label: RegExp,
  parent: { name: string; number: string },
) {
  const input = page.getByRole("combobox", { name: label });
  await input.click();
  await input.fill(parent.name);
  await page
    .getByRole("option")
    .filter({ hasText: parent.name })
    .filter({ hasText: parent.number })
    .click();
}

test("Tillbaka backar ett steg när numret på pappret är fel", async ({
  page,
}) => {
  const dialog = page.getByRole("dialog", {
    name: /Lägg till kanin|Registrera kanin/,
  });
  const conflict = page.getByRole("dialog", {
    name: "Individnumret på pappret stämmer inte med Stamboken",
  });
  const add = page.getByRole("button", { name: "+ Lägg till kanin" });
  const paperNumber = dialog.getByLabel(/Individnummer på pappret/);
  const certificate = dialog.getByRole("textbox", { name: /^Intygsnummer/ });

  await page.goto("/stamboken/blanketter", { waitUntil: "domcontentloaded" });
  await gotoKaniner(page);

  await test.step("Fyll i kaninen med ett pappersintyg vars år är fel", async () => {
    await add.click({ timeout: 60000 });
    await pickParent(page, /^Mor/, MOTHER);
    await pickParent(page, /^Far/, FATHER);
    const born = page.getByRole("group", { name: /Födelsedatum/ });
    await born.locator('[data-sectionindex="0"]').click();
    await born.pressSequentially("20241201");
    await born.press("Tab");
    await dialog.getByLabel(/Antal födda/).fill("9");
    await dialog.getByLabel(/Levande i kullen efter 6 veckor/).fill("9");
    await expect(
      page.getByRole("dialog", { name: /Registrera kanin — G1274-24/ }),
    ).toBeVisible({ timeout: 15000 });
    await dialog.getByRole("combobox").filter({ hasText: "Hona" }).click();
    await page.getByRole("option", { name: "Hona" }).click();
    const color = dialog.getByRole("combobox", { name: /^Färg/ });
    await color.fill("Viltgrå");
    await page.getByRole("option", { name: /^\d+ Viltgrå(\s|$)/ }).click();
    await dialog.getByRole("combobox").filter({ hasText: "Digitalt" }).click();
    await page.getByRole("option", { name: "Papper" }).click();
    await certificate.fill("E2E-BACKA");
    await writePaperNumber(dialog, "G1274-2311"); // born 2024: the paper's 23 is the typo
    await attachCertificatePhoto(page, dialog);
    await dialog
      .getByRole("button", { name: "Registrera", exact: true })
      .click();
    await expect(conflict).toBeVisible({ timeout: 30000 });
  });

  await test.step("Tillbaka visar formuläret som det var", async () => {
    await page.goBack({ waitUntil: "commit" });
    await expect(conflict).toBeHidden();
    await expect(dialog).toBeVisible();
    await expect(paperNumber).toHaveValue("G1274-2311");
    await expect(certificate).toHaveValue("E2E-BACKA");
  });

  await test.step("Tillbaka igen stänger dialogen, kvar på Min besättning", async () => {
    await page.goBack({ waitUntil: "commit" });
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(
      /\/stamboken\/min-besattning\?tab=individuals/,
    );
    await expect(add).toBeVisible();
  });

  await test.step("Avbryt tar dialogens steg: nästa Tillbaka lämnar sidan", async () => {
    await add.click();
    await expect(dialog).toBeVisible();
    // On a phone the cross is named Avbryt too: the last one is the button at the bottom
    await dialog.getByRole("button", { name: "Avbryt" }).last().click();
    await expect(dialog).toBeHidden();
    await page.goBack({ waitUntil: "commit" });
    await expect(page).toHaveURL(/\/stamboken\/blanketter/);
  });
});
