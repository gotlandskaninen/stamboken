import { expect, test, type Page } from "../e2e-shared/test";
import { loginInline, TEST_USERS } from "../e2e-shared/auth";
import { answer, opened } from "./inkorg-rows";

// #729 och #730: intygets ögonfärg, klofärg och färg på buken i inkorgens formulär, i telefonens och datorns bredd.
// Administratören lägger in en ny kanin, och sedan ett intyg till på samma kanin: en tom uppgift fylls i och en
// annan ändras på handläggarens val. Hjälparen får inte ändra kaninen, och en uppfödare når inte inkorgen.
// Kullen är inlasningsko.spec.ts (samma föräldrar, datum och antal), så nio kaniner per seed.
test.setTimeout(180000);

const MOTHER = "G1274-2112";
const FATHER = "G1274-2111";
const BIRTH_DATE = "2025-06-10";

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

/** A certificate photo sent in for G1274 and taken by the one logged in: the work view. */
async function openCertificate(page: Page, items: string[]) {
  await page.goto("/stamboken/registrera");
  await page.getByRole("combobox", { name: "Besättning" }).fill("G1274");
  await page
    .getByRole("option", { name: /^G1274\b/ })
    .first()
    .click();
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
  await expect(page.getByLabel("Individnummer på pappret")).toBeVisible();
  items.push(page.url().split("/").pop()!);
}

const colours = async (page: Page, number: string) => {
  const rabbit = await (
    await page.request.get(`/api/v2/individual/${number}`)
  ).json();
  return [rabbit.eye_color, rabbit.claw_color, rabbit.belly_color];
};

const noSideScroll = async (page: Page) =>
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(page.viewportSize()!.width);

const field = (page: Page, label: string) =>
  page.getByLabel(label, { exact: true });

for (const width of [375, 1280]) {
  test(`intygets färger från inkorgen i ${width} px`, async ({
    page,
    baseURL,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const prodMode = { name: "sb_mode", value: "prod", url: baseURL! };
    const as = async (who: { username: string; password: string }) => {
      await loginInline(page, page.context(), who);
      await page.context().addCookies([prodMode]);
    };
    // 9xxxxxx is above the seed's digital numbers
    const certificate = `9${String((Date.now() + width) % 1e6).padStart(6, "0")}`;
    let rabbit = "";
    const items: string[] = [];

    await test.step("ny kanin: två fält ifyllda, det tredje tomt", async () => {
      await as(TEST_USERS.admin);
      const suggestion = await page.request.get(
        `/api/v2/individual/suggest-number?mother=${MOTHER}&father=${FATHER}&birth_date=${BIRTH_DATE}`,
      );
      rabbit = (await suggestion.json()).suggested;
      await openCertificate(page, items);
      await field(page, "Individnummer på pappret").fill(rabbit);
      await page.getByLabel(/^Intygsnummer/).fill(certificate);
      await field(page, "Kön").selectOption("female");
      await field(page, "Födelsedatum").fill(BIRTH_DATE);
      await field(page, "Färg").selectOption("Svart");
      await field(page, "Mor").fill(MOTHER);
      await field(page, "Far").fill(FATHER);
      await field(page, "Antal födda").fill("9");
      await field(page, "Levande efter 6 veckor").fill("9");
      const save = page.getByRole("button", { name: "Spara och nästa" });
      // optional: nothing is left to fill in without them
      await expect(save).toBeEnabled();
      await field(page, "Ögonfärg").fill("Blå");
      await field(page, "Färg på buken").fill("Vit");
      await noSideScroll(page);
      await save.click();
      await expect(page.getByText(/är sparad\./)).toBeVisible({
        timeout: 30000,
      });
      expect(await colours(page, rabbit)).toEqual(["Blå", null, "Vit"]);
    });

    await test.step("kaninens sida: ingen påminnelse för en uppgift som var tom (#730)", async () => {
      await page.goto(`/stamboken/individ/${rabbit}`);
      const edit = page.getByRole("button", { name: "Ändra uppgifter" });
      const saveRabbit = async (label: string, value: string) => {
        await edit.click();
        await page.getByRole("textbox", { name: label }).fill(value);
        await page.getByRole("button", { name: "Spara", exact: true }).click();
        await expect(edit).toBeVisible();
      };
      const reminder = page.getByText("Ändra på pappersintyget också");
      await saveRabbit("Färganteckning", "Vit fläck");
      await expect(reminder).toHaveCount(0);
      // filled in and then corrected is still a value that was missing
      await saveRabbit("Färganteckning", "Vit bläs");
      await expect(reminder).toHaveCount(0);
      await saveRabbit("Namn", "Testa Färg");
      await expect(reminder).toBeVisible();
      await expect(page.getByText(/Du har ändrat namnet i/)).toBeVisible();
      await noSideScroll(page);
    });

    // the administrator sends the photo in; `taker` takes the case over (the helper may not upload here)
    const secondCertificate = async (taker?: typeof TEST_USERS.helper) => {
      await as(TEST_USERS.admin);
      await openCertificate(page, items);
      if (taker) {
        const item = page.url().split("/").pop();
        await as(taker);
        const taken = await page.request.post(`/api/v2/inkorg/${item}/ta-over`);
        expect(taken.ok()).toBeTruthy();
        await page.goto(`/stamboken/inkorg/${item}`);
      }
      // retried: a click before the page has hydrated does nothing
      const existing = page.getByRole("button", {
        name: "Pappersintyg på en kanin som finns",
      });
      await expect(async () => {
        await existing.click();
        await expect(existing).toHaveAttribute("aria-pressed", "true", {
          timeout: 1000,
        });
      }).toPass();
      await field(page, "Individnummer i Stamboken").fill(rabbit);
      await field(page, "Individnummer på pappret").fill(rabbit);
      await page.getByLabel(/^Intygsnummer/).fill(certificate);
      await field(page, "Ögonfärg").fill("Brun");
      await field(page, "Klofärg").fill("Ljus");
    };
    const save = page.getByRole("button", { name: "Spara och nästa" });

    await test.step("hjälparen får inte ändra kaninen", async () => {
      await secondCertificate(TEST_USERS.helper);
      const eye = await opened(page, "Ögonfärg");
      await expect(
        eye.getByRole("button", { name: /^Fotot lästes fel: på intyget står/ }),
      ).toBeVisible();
      await expect(
        page.getByText("Du får inte ändra det här i Stamboken."),
      ).toBeVisible();
      await expect(
        page.getByText("tomt i Stamboken, och du får inte ändra"),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: /^Intyget stämmer/ }),
      ).toHaveCount(0);
      await expect(save).toBeDisabled();
      await noSideScroll(page);
      // nothing differs: the certificate can be saved, and the plan says what is left out
      await eye.getByRole("button", { name: /Skriv själv$/ }).click();
      await field(page, "Ögonfärg").fill("Blå");
      await expect(
        page.getByRole("region", { name: "När du sparar" }),
      ).toContainText("Klofärgen sparas inte: du får inte ändra kaninen.");
      await expect(save).toBeEnabled();
      await noSideScroll(page);
    });

    await test.step("administratören: tomt fylls i, annat värde väljs", async () => {
      await secondCertificate();
      await expect(save).toBeDisabled();
      await answer(page, "Ögonfärg", "Intyget stämmer: ändra i Stamboken");
      const plan = page.getByRole("region", { name: "När du sparar" });
      await expect(plan).toContainText("Ögonfärgen ändras från Blå till Brun.");
      await expect(plan).toContainText("Klofärgen läggs till: Ljus.");
      await noSideScroll(page);
      await save.click();
      await expect(page.getByText(/är sparad\./)).toBeVisible({
        timeout: 30000,
      });
      // the empty field took nothing away
      expect(await colours(page, rabbit)).toEqual(["Brun", "Ljus", "Vit"]);
    });

    // the helper's take-over leaves the admin an unread notice, whose badge narrows the top bar that
    // mobilmeny.spec.ts measures
    await test.step("ärendena stängs och notiserna läses efter testet", async () => {
      await as(TEST_USERS.admin);
      for (const item of items) {
        await page.request.post(`/api/v2/inkorg/${item}/ta-over`);
        const closed = await page.request.post(`/api/v2/inkorg/${item}/lage`, {
          data: { state: "skrap" },
        });
        expect(closed.ok(), await closed.text()).toBeTruthy();
      }
      const read = await page.request.post("/api/v2/inkorg/notiser/las", {
        data: { all: true },
      });
      expect((await read.json()).unread).toBe(0);
    });

    await test.step("uppfödaren når inte inkorgen", async () => {
      await as(TEST_USERS.owner);
      await page.goto("/stamboken/inkorg");
      await expect(page.getByText("404").first()).toBeVisible();
    });
  });
}
