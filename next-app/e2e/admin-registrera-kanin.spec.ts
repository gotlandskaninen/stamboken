import { expect, test, type Page } from "../e2e-shared/test";
import { loginInline, TEST_USERS } from "../e2e-shared/auth";

// Registrera kanin (#334) as the seeded admin (storageState admin.json): choose a herd, photograph
// the certificate, and land in the work view as the item's handler. Synthetic data only: the
// photo is drawn in the browser. The item stays in the queue, as inlasningsko.spec.ts leaves its.
test.setTimeout(120000);

const HERD = "G1274";

/** A light page with dark text lines, drawn in the browser (no real form). */
async function syntheticCertificate(page: Page): Promise<Buffer> {
  const base64 = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 1200;
    canvas.height = 1600;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#e8ecdf";
    ctx.fillRect(0, 0, 1200, 1600);
    ctx.fillStyle = "#14141e";
    for (let line = 0; line < 40; line++) {
      let x = 80;
      while (x < 1000) {
        const w = 20 + Math.floor(Math.random() * 90);
        ctx.fillRect(x, 120 + line * 34, w, 12);
        x += w + 14;
      }
    }
    return canvas.toDataURL("image/png").split(",")[1];
  });
  return Buffer.from(base64, "base64");
}

async function chooseHerd(page: Page) {
  await page.goto("/stamboken/registrera");
  await expect(
    page.getByRole("heading", { name: "Registrera kanin" }),
  ).toBeVisible();
  const herd = page.getByRole("combobox", { name: "Besättning" });
  await herd.fill(HERD);
  await page
    .getByRole("option", { name: new RegExp(`^${HERD}\\b`) })
    .first()
    .click();
}

test("Registrera kanin: fotot blir mitt ärende och arbetsvyn öppnas", async ({
  page,
  baseURL,
}) => {
  await page
    .context()
    .addCookies([{ name: "sb_mode", value: "prod", url: baseURL! }]);
  await chooseHerd(page);

  await expect(page.getByLabel("Meddelande (valfritt)")).toHaveCount(0);
  await page.getByTestId("inskick-files").setInputFiles({
    name: "intyg.png",
    mimeType: "image/png",
    buffer: await syntheticCertificate(page),
  });
  await page.getByRole("button", { name: "Skicka", exact: true }).click();
  // The API stores the photo, or answers 409 with warnings and stores nothing until "Skicka ändå".
  const sendAnyway = page.getByRole("button", { name: "Skicka ändå" });
  await Promise.race([
    page.waitForURL(/\/stamboken\/inkorg\/\d+$/, { timeout: 60000 }),
    sendAnyway.waitFor({ timeout: 60000 }),
  ]);
  if (await sendAnyway.isVisible()) await sendAnyway.click();
  await page.waitForURL(/\/stamboken\/inkorg\/\d+$/, { timeout: 60000 });

  const facts = page.locator("dl").filter({ hasText: "Handläggare" });
  await expect(facts).toContainText("Pågår (du)");
  await expect(facts).toContainText("Test Admin");
});

test("Registrera utan foto frågar varför och öppnar Lägg till kanin", async ({
  page,
}) => {
  await chooseHerd(page);
  await page.getByRole("button", { name: "Registrera utan foto" }).click();
  const go = page.getByRole("button", { name: "Fortsätt till registreringen" });
  await expect(go).toBeDisabled();
  await page
    .getByLabel("Varför finns inget foto av intyget?")
    .fill("Kaninen får digitalt intyg");
  await go.click();
  await expect(page.getByRole("dialog")).toBeVisible();
});

test("Hjälparen får fotovägen men inte Registrera utan foto", async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  try {
    await loginInline(page, context, TEST_USERS.helper);
    await context.addCookies([
      { name: "sb_mode", value: "prod", url: baseURL! },
    ]);
    await chooseHerd(page);
    await expect(
      page.getByRole("button", { name: "Ta foto eller välj filer" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Registrera utan foto" }),
    ).toHaveCount(0);
  } finally {
    await context.close();
  }
});
