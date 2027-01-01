import { expect, test, type Page } from "../e2e-shared/test";
import { loginInline, TEST_USERS } from "../e2e-shared/auth";

// #803: en registrering från inkorgen ångras på kaninens sida. Ärendet öppnas igen, säger att den är ångrad,
// visar varken det interna numret eller en död länk, och kaninen går att spara om från fotot.
test.setTimeout(180000);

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
    for (let line = 0; line < 40; line++)
      ctx.fillRect(80, 120 + line * 34, 200 + ((line * 137) % 800), 12);
    return canvas.toDataURL("image/png").split(",")[1];
  });
  return Buffer.from(base64, "base64");
}

for (const width of [375, 1280]) {
  test(`ångrad registrering i ärendet, ${width} px`, async ({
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
    await as(TEST_USERS.admin);
    await page.goto("/stamboken/registrera");
    await page.getByRole("combobox", { name: "Besättning" }).fill("G1274");
    await page.getByRole("option", { name: "G1274" }).first().click();
    await page.getByTestId("inskick-files").setInputFiles({
      name: "intyg.png",
      mimeType: "image/png",
      buffer: await syntheticCertificate(page),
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
    const post = async (path: string, data: object) => {
      const response = await page.request.post(path, { data, maxRetries: 2 });
      expect(response.ok(), await response.text()).toBeTruthy();
      return response.json();
    };
    await post(`/api/v2/inkorg/${item}/ta-over`, {});
    const detail = async () =>
      (await page.request.get(`/api/v2/inkorg/${item}`)).json();
    const [{ id: doc }] = (await detail()).documents;
    const base = `/api/v2/inkorg/${item}/dokument/${doc}`;
    const paper = {
      action: "ny_kanin",
      mother: "G1274-2050",
      father: "G1274-2055",
      // a year no other spec has litters in: a later one that year (mutation-correct-number) leaves no number
      birth_date: "2023-12-30",
      litter_size: 4,
      litter_size6w: 4,
      sex: "female",
      color: "Viltgrå",
      paper_certificate: `68030${width % 100}`,
      paper_number: "G1274-2311",
    };
    // the litter's number depends on what the herd has that year: Stamboken names it when the paper's differs
    const first = await page.request.post(`${base}/spara`, { data: paper });
    const refused = await first.text();
    const given = (/"stamboken_number": ?"(G1274-\d+)"/.exec(refused) ??
      /Stamboken ger (G1274-\d+)/.exec(refused))?.[1];
    const saved = first.ok()
      ? await first.json()
      : await post(`${base}/spara`, { ...paper, paper_number: given });
    const rabbit = saved.individual as { id: number; number: string };
    await post(`${base}/maskning`, {
      rotation: 0,
      mask_rects: [],
      no_personal_data: true,
      matches_registry: true,
    });
    await post(`/api/v2/inkorg/${item}/lage`, { state: "klar" });

    await as(TEST_USERS.manager);
    await post(`/api/v2/individual/${rabbit.id}/undo-registration`, {
      number: rabbit.number,
      reason: "Fel kanin",
    });

    await as(TEST_USERS.helper);
    await page.goto(`/stamboken/inkorg/${item}`);
    await expect(
      page.getByText(/^Registreringen ångrades .* av /),
    ).toContainText("Spara kaninen igen från originalet.");
    await expect(page.getByText(/VOID-/)).toHaveCount(0);
    await expect(page.locator('a[href*="VOID"]')).toHaveCount(0);
    await expect(page.getByText("Allt är gjort")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Spara och nästa" }),
    ).toBeVisible();
    // in the closed history: attached is what counts
    await expect(page.getByText(/· Registreringen ångrad/)).toBeAttached();
    await expect(
      page.getByText(/registrering_angrad|kanin_rattad/),
    ).toHaveCount(0);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    expect((await detail()).state).toBe("tagen");

    // another herd's owner has no part in the queue
    await as(TEST_USERS.empty);
    expect(
      (await page.request.get(`/api/v2/inkorg/${item}`)).status(),
    ).toBeGreaterThanOrEqual(403);

    await as(TEST_USERS.admin);
    await post(`/api/v2/inkorg/${item}/ta-over`, {});
    await post(`/api/v2/inkorg/${item}/lage`, { state: "skrap" });
  });
}
