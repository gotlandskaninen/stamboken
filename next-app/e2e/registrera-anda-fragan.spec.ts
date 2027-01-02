import { test, expect, type Page } from "../e2e-shared/test";
import { writePaperNumber } from "../e2e-shared/paperNumber";
import { attachCertificatePhoto } from "./fixtures/intygsfoto";

// #548: "Registrera ändå" gäller bara det som frågan visade. Klickar man Registrera innan Stamboken har kontrollerat
// papprets nummer visar frågan papprets nummer; svarar kontrollen med ett annat medan frågan är öppen skickas inget.
// Kontrollens svar hålls kvar tills frågan syns, så ordningen är alltid densamma. Kullen (Visby Vera × Visby Viking,
// 2023-12-01) skapas och tas bort här, och ingen kanin registreras.
test.setTimeout(120000);
// a certificate photo is uploaded only by an account with v2_prod_access (#463): the same herd, promoted
test.use({
  viewport: { width: 375, height: 812 },
  storageState: "e2e/.auth/gk-owner-promoted.json",
});

const MOTHER = { name: "Visby Vera", number: "G1274-2113" };
const FATHER = { name: "Visby Viking", number: "G1274-2111" };
const BIRTH_DATE = "2023-12-01";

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

// also after a timeout, or the retry could not create the litter again
let litter: number | undefined;
test.afterEach(async ({ page }) => {
  if (litter === undefined) return;
  const res = await page.request.delete(
    `/api/v2/breeding/${litter}?roster=3&mating=delete`,
  );
  litter = undefined;
  expect(res.status()).toBe(204);
});

test("Registrera ändå skickar inget när numret ändrats medan frågan var öppen", async ({
  page,
}) => {
  const post = async (path: string, data: object) => {
    const res = await page.request.post(`/api/v2/breeding${path}`, { data });
    expect(res.ok(), await res.text()).toBeTruthy();
    return res.json();
  };
  ({ id: litter } = await post("", {
    breeding_herd: "G1274",
    mother: MOTHER.number,
    father: FATHER.number,
    date: "2023-10-31",
  }));
  await post(`/${litter}/birth`, {
    date: BIRTH_DATE,
    litter_size: 3,
    litter_size6w: 3,
  });
  // the birth gives the litter its rows: the first, whose number the next rabbit gets, is another kit
  const { roster } = await (
    await page.request.get(`/api/v2/breeding/${litter}/roster`)
  ).json();
  const row = await page.request.patch(`/api/v2/bunny/${roster[0].id}`, {
    data: { label: "Prov", observed_sex: "male", observed_color: "Svart" },
  });
  expect(row.ok(), await row.text()).toBeTruthy();

  const dialog = page.getByRole("dialog", {
    name: /Lägg till kanin|Registrera kanin/,
  });
  const question = page.getByRole("dialog", {
    name: "Raden i kullistan har andra uppgifter",
  });
  const register = dialog.getByRole("button", {
    name: "Registrera",
    exact: true,
  });
  await expect(async () => {
    await page.goto("/stamboken/min-besattning?tab=individuals", {
      waitUntil: "domcontentloaded",
    });
    await expect(page.getByText("Laddar…")).toBeHidden({ timeout: 20000 });
  }).toPass({ timeout: 90000 });
  await page
    .getByRole("button", { name: "+ Lägg till kanin" })
    .click({ timeout: 60000 });
  await pickParent(page, /^Mor/, MOTHER);
  await pickParent(page, /^Far/, FATHER);
  const born = page.getByRole("group", { name: /Födelsedatum/ });
  await born.locator('[data-sectionindex="0"]').click();
  await born.pressSequentially(BIRTH_DATE.replace(/-/g, ""));
  await born.press("Tab");
  await dialog.getByLabel(/Antal födda/).fill("3");
  await dialog.getByLabel(/Levande i kullen efter 6 veckor/).fill("3");
  const title = page.locator("#register-rabbit-title");
  await expect(title).toHaveText(/G1274-23\d+/, { timeout: 15000 });
  const stamboken = (await title.textContent())!.match(/G1274-\d+/)![0];
  // the paper names the same place in the litter before
  const paper = `G1274-23${Number(stamboken.slice(8, -1)) - 1}${stamboken.slice(-1)}`;

  await dialog.getByRole("combobox").filter({ hasText: "Hona" }).click();
  await page.getByRole("option", { name: "Hona" }).click();
  await dialog.getByRole("combobox", { name: /^Färg/ }).fill("Viltgrå");
  await page.getByRole("option", { name: /^\d+ Viltgrå(\s|$)/ }).click();
  await dialog.getByRole("combobox").filter({ hasText: "Digitalt" }).click();
  await page.getByRole("option", { name: "Papper" }).click();
  await dialog
    .getByRole("textbox", { name: /^Intygsnummer/ })
    .fill("E2E-FRAGAN");
  await attachCertificatePhoto(page, dialog);

  let answer = () => {};
  const asked = new Promise<void>((resolve) => (answer = resolve));
  let registrations = 0;
  await page.route("**/stamboken/min-besattning**", async (route) => {
    const body = route.request().postData() ?? "";
    if (body.includes("registration_key")) registrations++;
    else if (body.includes(paper)) await asked;
    await route.continue();
  });
  await writePaperNumber(dialog, paper);
  await register.click();
  await expect(question).toContainText(
    `${paper} hör till rad 1, Prov (hane, Svart).`,
  );
  answer();
  await expect(title).toContainText(stamboken);
  await question.getByRole("button", { name: "Registrera ändå" }).click();

  await expect(question).toBeHidden();
  await expect(
    dialog.getByText(
      "Kaninens nummer eller rad i kullistan har ändrats sedan frågan visades. Kontrollera numret och registrera igen.",
    ),
  ).toBeInViewport();
  await register.click();
  await expect(question).toContainText(
    `${stamboken} hör till rad 1, Prov (hane, Svart).`,
  );
  expect(registrations).toBe(0);
});
