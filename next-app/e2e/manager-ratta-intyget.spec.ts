import { test, expect, request } from "../e2e-shared/test";
import { TEST_USERS } from "../e2e-shared/auth";

// #593: genbanksansvarig rättar ett digitalt intyg och ångrar rättelsen, i 1280 och 375 px.
// Kör i manager-tests mot den seedade e2e-stacken. G1274-2257 (test-gk-owners) används inte av
// någon annan spec. Den får ett digitalt intyg första gången; varje körning byter namn, rättar
// och ångrar, så specen går att köra om mot samma seed.

const API = process.env.E2E_API_URL ?? "http://localhost:9090";
const RABBIT = process.env.E2E_RATTA_RABBIT ?? "G1274-2257";

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  // Without the project's storageState: with the manager's cookie the login answers as the manager.
  const owner = await request.newContext({
    baseURL: API,
    storageState: { cookies: [], origins: [] },
  });
  const login = await owner.post("/api/login", { data: TEST_USERS.owner });
  expect(login.ok()).toBeTruthy();
  expect((await login.json()).username).toBe(TEST_USERS.owner.username);
  const rabbit = await (await owner.get(`/api/v2/individual/${RABBIT}`)).json();
  if (!rabbit.digital_certificate) {
    // the breeder makes the paper certificate digital
    const res = await owner.patch(`/api/v2/certificates/update/${RABBIT}`, {
      data: { individual_id: rabbit.id },
    });
    expect(res.ok(), await res.text()).toBeTruthy();
  }
  await owner.dispose();
});

for (const { width, height } of [
  { width: 1280, height: 900 },
  { width: 375, height: 812 },
]) {
  test(`rättar intyget och ångrar rättelsen, ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto(`/stamboken/individ/${RABBIT}`);
    const correct = page.getByRole("button", { name: "Rätta intyget" });
    const undo = page.getByRole("button", { name: "Ångra rättelsen" });

    // A run that stopped after its correction left it open: undo it first.
    if (await undo.isVisible()) {
      await undo.click();
      await undo.click();
      await expect(correct).toBeVisible();
    }

    const name = `Visby Test-08 ${width}-${Date.now() % 100000}`;
    await page.getByRole("button", { name: "Ändra uppgifter" }).click();
    await page.getByRole("textbox", { name: "Namn", exact: true }).fill(name);
    await page.getByRole("button", { name: "Spara", exact: true }).click();
    await expect(
      page.getByText("Registret har ändrats sedan intyget utfärdades."),
    ).toBeVisible();

    await correct.click();
    await expect(page.getByText("Det här ändras på intyget")).toBeVisible();
    const change = page
      .locator("form")
      .getByRole("listitem")
      .filter({ hasText: name });
    await expect(change).toContainText("Namn");
    await page.getByRole("button", { name: "Spara rättat intyg" }).click();
    await expect(
      page.getByText("Intyget är rättat. Blev rättelsen fel kan du ångra den."),
    ).toBeVisible();

    // The certificate now prints the register: no button, but the undo.
    await page.reload();
    await expect(undo).toBeVisible();
    await expect(correct).toHaveCount(0);

    await undo.click();
    await expect(
      page.getByText(
        "Det tidigare intyget blir gällande igen, och raden Rättat av försvinner.",
      ),
    ).toBeVisible();
    await expect(page.getByLabel("Anledning")).toHaveCount(0); // her own correction, today
    await undo.click();
    await expect(correct).toBeVisible();

    // The replaced certificate is current again, so the difference is back.
    await page.reload();
    await expect(correct).toBeVisible();
    await expect(undo).toHaveCount(0);
  });
}
