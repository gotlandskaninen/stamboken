import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { loginInline, TEST_USERS } from "../e2e-shared/auth";

// Inläsningskön från uppladdning till kaninens sida (docs/inkorg.md), med syntetiska data:
// uppfödaren med produktionsåtkomst fotograferar ett intyg för G1274 på en telefon, en genbanks-
// hjälpare (test-gk-helper, seedas av cli/create_test_users) tar ärendet och lägger in en
// ny kanin med Visby Vilda × Visby Viking som föräldrar, och uppfödaren ser pappersintyget.
// Filnamnet matchar inget mutation-/public-mönster, så specen körs i projektet owner-tests.
// Kullen (samma föräldrar och födelsedatum) återanvänds av en ny körning mot samma seed, som
// lägger nästa kanin i den: nio körningar, sedan färsk seed.
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });
test.setTimeout(180000);

const MOTHER = "G1274-2112";
const FATHER = "G1274-2111";
const BIRTH_DATE = "2025-06-10";

/** En vit sida med mörka textrader, ritad i webbläsaren (ingen riktig blankett). */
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

/** A 40 x 40 px smooth gradient: too small and too soft, so the API warns about it. */
async function tinyBlurryImage(page: Page): Promise<Buffer> {
  const base64 = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 40;
    canvas.height = 40;
    const ctx = canvas.getContext("2d")!;
    const g = ctx.createLinearGradient(0, 0, 40, 40);
    g.addColorStop(0, "#808080");
    g.addColorStop(1, "#909090");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 40, 40);
    return canvas.toDataURL("image/png").split(",")[1];
  });
  return Buffer.from(base64, "base64");
}

const myItems = async (page: Page): Promise<number> =>
  (await (await page.request.get("/api/v2/inkorg/mina-inskick")).json()).items
    .length;

test("Ett intyg går från uppladdning till pappersintyg på kaninen", async ({
  page,
  browser,
  baseURL,
}) => {
  await loginInline(page, page.context(), {
    username: "test-gk-owner-promoted",
    password: "test-gk-owner-promoted-pass",
  });
  const prodMode = { name: "sb_mode", value: "prod", url: baseURL! };
  await page.context().addCookies([prodMode]);
  let itemId = "";
  let rabbit = "";

  await test.step("0. Ett suddigt foto lagras inte förrän uppfödaren väljer Skicka ändå", async () => {
    const before = await myItems(page);
    await page.goto("/stamboken/inskick/ny");
    await page.getByTestId("inskick-files").setInputFiles({
      name: "suddigt.png",
      mimeType: "image/png",
      buffer: await tinyBlurryImage(page),
    });
    await page.getByRole("button", { name: "Skicka", exact: true }).click();
    await expect(
      page.getByText(/Bilden (har låg upplösning|ser suddig)/).first(),
    ).toBeVisible({
      timeout: 60000,
    });
    expect(await myItems(page)).toBe(before);
    await page.getByRole("button", { name: "Skicka ändå" }).click();
    await page.waitForURL(/\/stamboken\/inskick#arende-\d+/, {
      timeout: 60000,
    });
    expect(await myItems(page)).toBe(before + 1);
  });

  await test.step("1. Uppfödaren laddar upp ett intyg på telefonen", async () => {
    await page.goto("/stamboken/inskick");
    await page.getByRole("link", { name: "Ladda upp intyg" }).click();
    await expect(
      page.getByRole("heading", { name: "Ladda upp intyg" }),
    ).toBeVisible();
    await page.getByTestId("inskick-files").setInputFiles({
      name: "intyg.png",
      mimeType: "image/png",
      buffer: await syntheticCertificate(page),
    });
    await expect(page.getByLabel("Valda filer")).toContainText("Bild 1");
    // #756: the certificate written off, closed until asked for
    await expect(page.getByLabel("Ögonfärg")).toBeHidden();
    await page.getByRole("button", { name: "Skriv av intyget" }).click();
    await page.getByLabel("Ögonfärg").fill("Brun");
    await page.getByLabel("Klofärg").fill("Mörk");
    await page.getByLabel("Färg på buken").fill("Vit");
    // #786: sex, date and colour are chosen; a date ahead is refused at its field
    await page.getByLabel("Kön", { exact: true }).selectOption("Hona");
    const born = page.getByRole("group", { name: "Födelsedatum" });
    await born.getByRole("spinbutton").first().click();
    await page.keyboard.type("20991231");
    await expect(
      page.getByText("Datumet kan inte vara senare än i dag."),
    ).toBeVisible();
    await born.getByRole("spinbutton").first().click();
    await page.keyboard.type(BIRTH_DATE.replaceAll("-", ""));
    await page
      .getByRole("combobox", { name: "Färg", exact: true })
      .fill("svart");
    await page
      .getByRole("option", { name: /^11 Svart/ })
      .first()
      .click();
    await page.getByLabel("Så står det på intyget").fill("Kolsvart");
    // #786: a parent's number is looked up when its box is left
    const far = page.locator('input[name="far-genbanksnr"]');
    await far.fill("G1274-99999");
    await far.blur();
    await expect(
      page.getByText("Hittades inte. Kontrollera numret."),
    ).toBeVisible();
    await expect(page.getByText(/Stämmer det inte: läs intyget/)).toBeVisible();
    await far.fill(""); // made up: the handler's part below fills in the form from what was written
    // on a desk the sex, date and colour stand in one row, whatever text a field has under it
    const phone = page.viewportSize()!;
    await page.setViewportSize({ width: 1280, height: 900 });
    const tops = await Promise.all(
      [
        page.getByLabel("Kön", { exact: true }),
        born.locator(
          "xpath=ancestor-or-self::*[contains(@class,'InputBase-root')]",
        ),
        page
          .getByRole("combobox", { name: "Färg", exact: true })
          .locator("xpath=ancestor::*[contains(@class,'InputBase-root')]"),
      ].map(async (field) => Math.round((await field.boundingBox())!.y)),
    );
    expect(Math.max(...tops) - Math.min(...tops), `${tops}`).toBeLessThan(2);
    await page.setViewportSize(phone);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(390);
    await page.getByRole("button", { name: "Skicka", exact: true }).click();
    // One upload: the API either stores the photo or answers 409 with warnings
    // and stores nothing, and then "Skicka ändå" sends the same photo again.
    const sendAnyway = page.getByRole("button", { name: "Skicka ändå" });
    await Promise.race([
      page.waitForURL(/\/stamboken\/inskick#arende-\d+/, { timeout: 60000 }),
      sendAnyway.waitFor({ timeout: 60000 }),
    ]);
    if (await sendAnyway.isVisible()) await sendAnyway.click();
  });

  await test.step("2. Ärendet syns under Mina inskick med ärendenummer", async () => {
    await page.waitForURL(/\/stamboken\/inskick#arende-\d+/, {
      timeout: 60000,
    });
    itemId = page.url().match(/#arende-(\d+)/)![1];
    const card = page.locator(`#arende-${itemId}`);
    await expect(card).toContainText(`ärende ${itemId}`);
    await expect(card).toContainText("Mottaget");
  });

  const worker = await browser.newContext({
    baseURL,
    viewport: { width: 1280, height: 900 },
  });
  const desk = await worker.newPage();
  let documentId = "";
  try {
    await test.step("3. Hjälparen tar ärendet i Inkorg", async () => {
      await loginInline(desk, worker, TEST_USERS.helper);
      await worker.addCookies([prodMode]);
      const canvasSize = () =>
        desk
          .locator("canvas")
          .first()
          .evaluate((c: HTMLCanvasElement) => [c.width, c.height]);
      // Read the photo first and turn it for reading: nothing is saved before the case is taken.
      await desk.setViewportSize({ width: 375, height: 812 });
      await desk.goto("/stamboken/inkorg?herd=G1274&order=newest");
      const row = desk.locator(`#case-row-${itemId}`);
      await expect(row).toBeVisible();
      expect(
        await desk.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(375);
      await row.click();
      await expect(desk).toHaveURL(
        (url) => url.searchParams.get("arende") === itemId,
      );
      await desk.reload();
      const back = desk.getByRole("link", { name: "Tillbaka till listan" });
      await expect(back).toBeVisible();
      expect(
        await desk.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(375);
      await back.click();
      await expect(row).toBeVisible();
      await desk.setViewportSize({ width: 1280, height: 900 });
      await row.click();
      await expect(row).toHaveAttribute("aria-current", "true");
      await expect(back).toBeHidden();
      await expect(
        desk.getByRole("heading", { name: "Foton", exact: true }),
      ).toBeVisible();
      const background = () =>
        row.evaluate((link) => getComputedStyle(link).backgroundColor);
      await desk.emulateMedia({ colorScheme: "light" });
      const lightBackground = await background();
      for (const colorScheme of ["dark", "light"] as const) {
        await desk.emulateMedia({ colorScheme });
        expect(await background()).toBe(lightBackground);
        const contrast = await new AxeBuilder({ page: desk })
          .include('section[aria-label="Ärendelista"]')
          .include('section[aria-label="Valt ärende"]')
          .withRules(["color-contrast"])
          .analyze();
        expect(contrast.violations, colorScheme).toEqual([]);
      }
      await desk
        .getByRole("link", { name: "Visa registrering och historik" })
        .click();
      await expect(desk).toHaveURL(`/stamboken/inkorg/${itemId}`);
      await expect
        .poll(async () => (await canvasSize())[0])
        .toBeGreaterThan(300);
      // Two fingers spread on the photo zoom it (#388): Chromium's own touch handling, which jsdom has not.
      const photo = desk.getByRole("region", { name: /^Fotot\./ });
      await photo.scrollIntoViewIfNeeded();
      const box = (await photo.boundingBox())!;
      const fingers = (spread: number) =>
        [-1, 1].map((side) => ({
          x: box.x + box.width / 2 + (side * spread) / 2,
          y: box.y + box.height / 2,
        }));
      const cdp = await desk.context().newCDPSession(desk);
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: fingers(80),
      });
      for (const spread of [120, 160, 200, 240])
        await cdp.send("Input.dispatchTouchEvent", {
          type: "touchMove",
          touchPoints: fingers(spread),
        });
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchEnd",
        touchPoints: [],
      });
      await expect(desk.getByText("300 %", { exact: true })).toBeVisible();
      for (let i = 0; i < 3; i++)
        await desk.getByRole("button", { name: "Zooma ut" }).click();
      await expect(desk.getByText("100 %", { exact: true })).toBeVisible();
      await desk.getByRole("button", { name: /Vrid höger/ }).click();
      await expect
        .poll(async () => {
          const [w, h] = await canvasSize();
          return w > h;
        })
        .toBe(true);
      await desk
        .getByLabel("Ärendet")
        .getByRole("button", { name: "Jag tar den" })
        .click();
      // The unsaved turn is dropped once the item is taken: the view starts from the stored 0.
      await expect
        .poll(async () => {
          const [w, h] = await canvasSize();
          return w < h;
        })
        .toBe(true);
      // Now a turn is saved with the document.
      await desk.getByRole("button", { name: /Vrid höger/ }).click();
      await expect
        .poll(async () => {
          const [w, h] = await canvasSize();
          return w > h;
        })
        .toBe(true);
      // The photo is drawn on a canvas once the queue-only original endpoint has answered.
      await expect
        .poll(() =>
          desk
            .locator("canvas")
            .first()
            .evaluate((canvas: HTMLCanvasElement) => canvas.width),
        )
        .toBeGreaterThan(300);
      const readDoc = async () =>
        (await (await desk.request.get(`/api/v2/inkorg/${itemId}`)).json())
          .documents[0];
      documentId = String((await readDoc()).id);
      await expect.poll(async () => (await readDoc()).rotation).toBe(90);
    });

    await test.step("3b. Köpt kanin på telefonen: hela numrets form syns i sökfältet (#444)", async () => {
      await desk.setViewportSize({ width: 375, height: 812 });
      await desk.getByRole("button", { name: "Köpt kanin" }).click();
      const search = desk.getByLabel("Individnummer eller intygsnummer");
      await expect(search).toHaveAttribute(
        "placeholder",
        "GXXXX-XXXX eller XXXXXX",
      );
      // the widest form, G/MXXXX-XXXX, has to fit too; a cut placeholder shows in no other property
      const spare = await search.evaluate((input: HTMLInputElement) => {
        const style = getComputedStyle(input);
        const ctx = document.createElement("canvas").getContext("2d")!;
        ctx.font = style.font;
        return (
          input.clientWidth -
          parseFloat(style.paddingLeft) -
          parseFloat(style.paddingRight) -
          ctx.measureText(input.placeholder.replace("G", "G/M")).width
        );
      });
      expect(spare).toBeGreaterThanOrEqual(0);
      await desk.getByRole("button", { name: "Ny kanin" }).click();
      await desk.setViewportSize({ width: 1280, height: 900 });
    });

    await test.step("3c. Avskriften fyller formuläret med de tre färgerna (#756)", async () => {
      await desk
        .getByRole("button", { name: "Använd insändarens uppgifter" })
        .click();
      await expect(desk.getByLabel("Ögonfärg")).toHaveValue("Brun");
      await expect(desk.getByLabel("Klofärg")).toHaveValue("Mörk");
      await expect(desk.getByLabel("Färg på buken")).toHaveValue("Vit");
      await expect(desk.getByLabel("Kön", { exact: true })).toHaveValue(
        "female",
      );
      await expect(desk.getByLabel("Födelsedatum")).toHaveValue(BIRTH_DATE);
      // the paper says another colour than the list's: none is chosen, both are shown
      await expect(desk.getByLabel("Färg", { exact: true })).toHaveValue("");
      await expect(
        desk.getByText("Svart (på intyget står: Kolsvart)"),
      ).toBeVisible();
    });

    await test.step("4. Hjälparen lägger in en ny kanin från intyget", async () => {
      // Stamboken's own number for the litter, as the owner's form would suggest it.
      const suggestion = await page.request.get(
        `/api/v2/individual/suggest-number?mother=${MOTHER}&father=${FATHER}&birth_date=${BIRTH_DATE}`,
      );
      expect(suggestion.ok()).toBeTruthy();
      const paperNumber: string = (await suggestion.json()).suggested;

      await desk.getByLabel("Individnummer på pappret").fill(paperNumber);
      // A paper certificate's number is digits (#600); 9xxxxxx is above the seed's digital numbers.
      await desk
        .getByLabel(/^Intygsnummer/)
        .fill(`9${String(Date.now() % 1e6).padStart(6, "0")}`);
      await desk.getByLabel(/^Namn/).fill("Testa Intyg");
      // The reconciliation table: Kön and Färg are lists, Mor and Far have their parents under them.
      await desk.getByLabel("Kön", { exact: true }).selectOption("female");
      await desk.getByLabel("Födelsedatum").fill(BIRTH_DATE);
      await desk.getByLabel("Färg", { exact: true }).selectOption("Svart");
      await desk.getByLabel("Mor", { exact: true }).fill(MOTHER);
      await desk.getByLabel("Far", { exact: true }).fill(FATHER);
      await desk.getByLabel("Antal födda").fill("9");
      await desk.getByLabel("Levande efter 6 veckor").fill("9");
      await desk.getByRole("button", { name: "Spara och nästa" }).click();

      await expect(desk.getByText("Dölj säljare och köpare")).toBeVisible({
        timeout: 30000,
      });
      rabbit = (await desk.getByText(/är sparad\./).textContent())!.match(
        /G1274-\d+/,
      )![0];
    });

    await test.step("5. Hjälparen bekräftar maskeringen", async () => {
      // The masking starts from the stored turn: the photo is still lying on its side.
      expect(
        await desk
          .locator("canvas")
          .first()
          .evaluate((c: HTMLCanvasElement) => c.width > c.height),
      ).toBe(true);
      // The box on the whole photo: the frame the step starts with would crop the copy (pytest covers the frame).
      await desk.getByRole("button", { name: "Ta bort ramen" }).click();
      await desk.getByRole("button", { name: "Lägg till ruta" }).click();
      await desk
        .getByRole("button", { name: "Bekräfta maskningen och nästa" })
        .click();
      await expect(desk.getByText("Alla dokument är klara.")).toBeVisible({
        timeout: 30000,
      });
      // #599: the masking no longer closes the item; the handler does.
      const finish = desk.getByRole("button", { name: "Gör ärendet klart" });
      await finish.click();
      await expect(finish).toHaveCount(0);
    });

    await test.step("6. Uppfödaren ser pappersintyget på kaninen och ärendet som klart", async () => {
      await page.goto(`/stamboken/individ/${rabbit}`);
      await page
        .getByRole("button", { name: "Visa intyget" })
        .click({ timeout: 30000 });
      const sheet = page
        .getByRole("dialog")
        .getByRole("img", { name: `Intyget för ${rabbit}` });
      await expect(sheet).toBeVisible();
      await expect
        .poll(() => sheet.evaluate((img: HTMLImageElement) => img.naturalWidth))
        .toBeGreaterThan(0);
      // Back closes the picture, and the page is where it was (#676)
      await page.goBack();
      await expect(sheet).toBeHidden();
      await expect(page).toHaveURL(
        (url) => url.pathname === `/stamboken/individ/${rabbit}`,
      );
      await page.goto("/stamboken/inskick");
      const card = page.locator(`#arende-${itemId}`);
      await expect(card).toContainText("Klart");
      await expect(card).toContainText(rabbit);
    });

    await test.step("7. Originalet är stängt för uppfödaren och ligger inte bland de öppna filerna", async () => {
      const original = `/api/v2/inkorg/${itemId}/dokument/${documentId}/original`;
      expect((await desk.request.get(original)).status()).toBe(200);
      expect((await page.request.get(original)).status()).toBe(403);
      // Nobody logged in, in a context of its own.
      const anonymous = await browser.newContext({ baseURL });
      try {
        expect([401, 403]).toContain(
          (await anonymous.request.get(original)).status(),
        );
        // Originals live outside the folder nginx serves (/uppladdningar/); their names are random, so
        // this only shows that nothing of the queue is served from there. The folder rule is a pytest.
        for (const path of [
          "/uppladdningar/inkorg/original/",
          `/uppladdningar/inkorg/original/${documentId}.jpg`,
        ])
          expect((await page.request.get(path)).status()).toBe(404);
      } finally {
        await anonymous.close();
      }
      // The masked copy, by contrast, is the one thing the owner may fetch.
      const copy = await page.request.get(
        `/api/v2/individual/${rabbit}/paper-certificate`,
      );
      expect(copy.status()).toBe(200);
      expect(copy.headers()["cache-control"]).toContain("no-store");
    });

    await test.step("8. Kopian är vriden åt samma håll som i maskningen och rutan är svart", async () => {
      // Read the copy the way the owner's browser shows it, pixel by pixel.
      const copy = await page.evaluate(async (number) => {
        const res = await fetch(
          `/api/v2/individual/${number}/paper-certificate`,
        );
        const bitmap = await createImageBitmap(await res.blob());
        const canvas = document.createElement("canvas");
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        const ctx = canvas.getContext("2d")!;
        ctx.drawImage(bitmap, 0, 0);
        // Fractions of the copy: the default box (x .35-.65, y .45-.55) and a corner of paper.
        const at = (fx: number, fy: number) =>
          Array.from(
            ctx
              .getImageData(
                Math.floor(fx * canvas.width),
                Math.floor(fy * canvas.height),
                1,
                1,
              )
              .data.slice(0, 3),
          );
        return {
          width: canvas.width,
          height: canvas.height,
          inside: [
            [0.36, 0.46],
            [0.64, 0.46],
            [0.36, 0.54],
            [0.64, 0.54],
            [0.5, 0.5],
          ].map(([x, y]) => at(x, y)),
          paper: at(0.02, 0.02),
        };
      }, rabbit);
      // Turned 90 degrees: landscape, and a box wider than tall, not the other way round.
      expect(copy.width).toBeGreaterThan(copy.height);
      for (const px of copy.inside) expect(Math.max(...px)).toBeLessThan(20);
      expect(Math.min(...copy.paper)).toBeGreaterThan(150);
    });

    await test.step("9. Uppfödaren hör inte hemma i Inkorg", async () => {
      const res = await page.goto("/stamboken/inkorg");
      expect(res?.status()).toBe(404);
      await expect(
        page.getByRole("heading", { name: "Sidan kunde inte hittas" }),
      ).toBeVisible();
    });
  } finally {
    await worker.close();
  }
});
