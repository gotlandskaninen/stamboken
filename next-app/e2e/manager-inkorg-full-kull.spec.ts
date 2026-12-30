import { expect, test, type Page } from "../e2e-shared/test";
import { loginInline, TEST_USERS } from "../e2e-shared/auth";

// #825, #826: en kull med fylld intygskvot får inget nummerförslag, och en annan stavning av en kanin som
// finns ger inget annat nummer.
test.setTimeout(180000);

/** A light page with dark text lines, drawn in the browser (no real form). */
async function syntheticCertificate(page: Page, width: number) {
  const base64 = await page.evaluate((seed) => {
    const canvas = document.createElement("canvas");
    canvas.width = 1200;
    canvas.height = 1600;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#e8ecdf";
    ctx.fillRect(0, 0, 1200, 1600);
    ctx.fillStyle = "#14141e";
    for (let line = 0; line < 40; line++)
      ctx.fillRect(80, 120 + line * 34, 200 + ((line * seed) % 800), 12);
    return canvas.toDataURL("image/png").split(",")[1];
  }, width);
  return Buffer.from(base64, "base64");
}

for (const width of [375, 1280]) {
  test(`fylld kvot och annan stavning, ${width} px`, async ({
    page,
    baseURL,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const as = async (who: { username: string; password: string }) => {
      await loginInline(page, page.context(), who);
      await page
        .context()
        .addCookies([{ name: "sb_mode", value: "prod", url: baseURL! }]);
    };
    const post = async (path: string, data: object) => {
      const response = await page.request.post(path, { data, maxRetries: 2 });
      expect(response.ok(), await response.text()).toBeTruthy();
      return response.json();
    };
    await as(TEST_USERS.admin);
    await page.goto("/stamboken/registrera");
    await page.getByRole("combobox", { name: "Besättning" }).fill("G1398");
    await page.getByRole("option", { name: "G1398" }).first().click();
    await page.getByTestId("inskick-files").setInputFiles({
      name: "intyg.png",
      mimeType: "image/png",
      buffer: await syntheticCertificate(page, width),
    });
    await page.getByRole("button", { name: "Skicka", exact: true }).click();
    const sendAnyway = page.getByRole("button", { name: "Skicka ändå" });
    await Promise.race([
      page.waitForURL(/\/stamboken\/inkorg\/\d+$/, { timeout: 60000 }),
      sendAnyway.waitFor({ timeout: 60000 }),
    ]);
    if (await sendAnyway.isVisible()) await sendAnyway.click();
    await page.waitForURL(/\/stamboken\/inkorg\/\d+$/, { timeout: 60000 });
    const item = page.url().split("/").pop()!;

    await as(TEST_USERS.helper);
    await post(`/api/v2/inkorg/${item}/ta-over`, {});
    const [{ id: doc }] = (
      await (await page.request.get(`/api/v2/inkorg/${item}`)).json()
    ).documents;
    const base = `/api/v2/inkorg/${item}/dokument/${doc}`;
    // one of two kits alive at six weeks: the first certificate fills the litter's quota
    const paper = {
      action: "ny_kanin",
      mother: "G1398-2012",
      father: "G1398-2011",
      // a pair in G1398, where no other spec saves a litter: specs run side by side
      birth_date: width === 375 ? "2025-06-02" : "2025-09-15",
      litter_size: 2,
      litter_size6w: 1,
      sex: "female",
      color: "Viltgrå",
      paper_certificate: `682${width}`,
      paper_number: "G1398-2511",
    };
    // the litter's number depends on what the herd has that year: Stamboken names it when the paper's differs
    const first = await page.request.post(`${base}/spara`, { data: paper });
    const given = /Stamboken ger (G1398-\d+)/.exec(await first.text())?.[1];
    const saved = first.ok()
      ? await first.json()
      : await post(`${base}/spara`, { ...paper, paper_number: given });
    const number = saved.individual.number as string;
    const next = number.slice(0, -1) + (number.endsWith("1") ? "2" : "1");
    // the same number with a nought before the litter number, as registration reads it
    const spelled = number.replace(/-(\d\d)/, "-$10");

    await as(TEST_USERS.admin);
    await page.goto("/stamboken/registrera");
    await page.getByRole("combobox", { name: "Besättning" }).fill("G1398");
    await page.getByRole("option", { name: "G1398" }).first().click();
    await page.getByTestId("inskick-files").setInputFiles({
      name: "intyg2.png",
      mimeType: "image/png",
      buffer: await syntheticCertificate(page, width + 7),
    });
    await page.getByRole("button", { name: "Skicka", exact: true }).click();
    await Promise.race([
      page.waitForURL(/\/stamboken\/inkorg\/\d+$/, { timeout: 60000 }),
      sendAnyway.waitFor({ timeout: 60000 }),
    ]);
    if (await sendAnyway.isVisible()) await sendAnyway.click();
    await page.waitForURL(/\/stamboken\/inkorg\/\d+$/, { timeout: 60000 });
    const second = page.url().split("/").pop()!;

    await as(TEST_USERS.helper);
    await post(`/api/v2/inkorg/${second}/ta-over`, {});
    await page.goto(`/stamboken/inkorg/${second}`);
    const type = async (
      role: "textbox" | "combobox" | "spinbutton",
      name: string,
      value: string,
    ) => {
      const box = page.getByRole(role, { name, exact: true });
      await box.fill(value);
      await box.press("Tab");
    };
    const onPaper = (value: string) =>
      type("textbox", "Individnummer på pappret", value);
    await onPaper(next);
    await type("combobox", "Mor", paper.mother);
    await type("combobox", "Far", paper.father);
    await type("textbox", "Födelsedatum", paper.birth_date);
    await expect(page.getByText("kvoten är fylld").first()).toBeVisible();
    await expect(
      page.getByText(/Kullens intygskvot är fylld: lika många/).first(),
    ).toBeVisible();
    await expect(page.getByText(/Stamboken ger/)).toHaveCount(0);
    await page.screenshot({
      path: `test-results/full-kull-${width}.png`,
      fullPage: true,
    });

    // the first rabbit's number with a nought more
    await onPaper(spelled);
    await expect(
      page.getByText("finns redan i registret").first(),
    ).toBeVisible();
    await expect(page.getByText(/Stamboken ger/)).toHaveCount(0);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    await page.screenshot({
      path: `test-results/stavning-${width}.png`,
      fullPage: true,
    });

    // saving it is refused, and no other number is offered
    await type("textbox", "Intygsnummer", `683${width}`);
    await page
      .getByRole("combobox", { name: "Kön", exact: true })
      .selectOption("female");
    await page
      .getByRole("combobox", { name: "Färg", exact: true })
      .selectOption("Viltgrå");
    await type("spinbutton", "Antal födda", "2");
    await type("spinbutton", "Levande efter 6 veckor", "1");
    await page.getByRole("button", { name: "Spara och nästa" }).click();
    await expect(
      page.getByText(/finns redan i Stamboken, men pappret skriver/).first(),
    ).toBeVisible();
    await expect(page.getByText(/Stamboken ger/)).toHaveCount(0);
    await page.screenshot({
      path: `test-results/nekad-${width}.png`,
      fullPage: true,
    });

    // another herd's owner has no part in the queue
    await as(TEST_USERS.empty);
    expect(
      (await page.request.get(`/api/v2/inkorg/${second}`)).status(),
    ).toBeGreaterThanOrEqual(403);

    // the litter is left empty, so that the spec runs again on the same database
    await as(TEST_USERS.manager);
    await post(`/api/v2/individual/${saved.individual.id}/undo-registration`, {
      number,
      reason: "Testdata",
    });
    await as(TEST_USERS.admin);
    for (const id of [item, second]) {
      await post(`/api/v2/inkorg/${id}/ta-over`, {});
      await post(`/api/v2/inkorg/${id}/lage`, { state: "skrap" });
    }
  });
}
