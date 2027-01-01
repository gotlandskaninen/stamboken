import { expect, test, type Page } from "../e2e-shared/test";
import { loginInline, TEST_USERS } from "../e2e-shared/auth";
import { answer, opened } from "./inkorg-rows";

// #759, #762 och #763: intygsformuläret i inkorgen, i telefonens och datorns bredd. Bokstaven i numren följer
// genbanken, det som läggs till visas före allt är besvarat, och "intyget är fel" sparar utan att ändra kaninen.
// Fotot sparas på en kanin som redan har sitt intyg, så att inget ändras i registret. Ett ärende utan genbank
// kommer bara med e-post: det prövas i CertificateForm.test.tsx och test_inbox_reconcile.py.
test.setTimeout(180000);

const RABBIT = "G1274-2112";

// #778: the dev server may close a kept-alive connection just as a request goes out on it. A reset is retried,
// nothing else; every call here may safely be made twice.
const RESET = { maxRetries: 2 };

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

const field = (page: Page, label: string) =>
  page.getByLabel(label, { exact: true });

const noSideScroll = async (page: Page) =>
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(page.viewportSize()!.width);

for (const width of [375, 1280]) {
  test(`intygsformuläret i ${width} px`, async ({ page, baseURL }) => {
    await page.setViewportSize({ width, height: 900 });
    const prodMode = { name: "sb_mode", value: "prod", url: baseURL! };
    const as = async (who: { username: string; password: string }) => {
      await loginInline(page, page.context(), who);
      await page.context().addCookies([prodMode]);
    };
    const items: string[] = [];

    /** The administrator sends a photo in for the herd; `taker` takes the case. */
    const open = async (herd: string, taker: typeof TEST_USERS.manager) => {
      await as(TEST_USERS.admin);
      await page.goto("/stamboken/registrera");
      await page.getByRole("combobox", { name: "Besättning" }).fill(herd);
      await page.getByRole("option", { name: herd }).first().click();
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
      items.push(item);
      await as(taker);
      const taken = await page.request.post(
        `/api/v2/inkorg/${item}/ta-over`,
        RESET,
      );
      expect(taken.ok()).toBeTruthy();
      await page.goto(`/stamboken/inkorg/${item}`);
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
    };

    for (const [herd, letter, who] of [
      ["M1220", "M", TEST_USERS.mkManager],
      ["G1274", "G", TEST_USERS.manager],
    ] as const) {
      await test.step(`bokstaven ${letter} följer genbanken, på och av (#759)`, async () => {
        await open(herd, who);
        const toggle = page.getByRole("checkbox", {
          name: `Börja numren med ${letter}`,
        });
        await expect(toggle).toBeChecked();
        await expect(field(page, "Mor")).toHaveValue(letter);
        await field(page, "Individnummer på pappret").fill("1274-2112");
        await toggle.click();
        await expect(field(page, "Mor")).toHaveValue("");
        await expect(field(page, "Individnummer på pappret")).toHaveValue(
          `${letter}1274-2112`,
        );
        await toggle.click();
        await expect(field(page, "Mor")).toHaveValue(letter);
        const mode = page.getByRole("button", {
          name: "Pappersintyg på en kanin som finns",
        });
        // pressed and hovered stays dark, so its white text can be read
        const deep = await page.evaluate(() => {
          const probe = document.body.appendChild(document.createElement("i"));
          probe.style.color = "var(--sb-skog-deep)";
          const color = getComputedStyle(probe).color;
          probe.remove();
          return color;
        });
        // hovered again until it takes: the page may still be moving under the pointer
        await expect(async () => {
          await mode.hover();
          await expect(mode).toHaveCSS("background-color", deep, {
            timeout: 1000,
          });
        }).toPass({ timeout: 10000 });
        await noSideScroll(page);
      });
    }

    for (const who of [TEST_USERS.manager, TEST_USERS.helper]) {
      await test.step(`${who.username}: tillägg, födelseår och fel intyg (#762, #763)`, async () => {
        const rabbit = await (
          await page.request.get(`/api/v2/individual/${RABBIT}`, RESET)
        ).json();
        expect(rabbit.certificate).toBeTruthy();
        await open("G1274", who);
        await field(page, "Individnummer i Stamboken").fill(RABBIT);
        await field(page, "Individnummer på pappret").fill(RABBIT);
        await page.getByLabel(/^Intygsnummer/).fill(rabbit.certificate);
        await field(page, "Namn").fill("Fel Namn");
        await field(page, "Födelsedatum").fill("2019-06-10");
        await field(page, "Ögonfärg").fill("Brun");
        await expect(await opened(page, "Födelsedatum")).toContainText(
          "Numret börjar med 21, så kaninen är född 2021.",
        );
        const plan = page.getByRole("region", { name: "När du sparar" });
        await expect(plan).toContainText("Svara först på vad som gäller för");
        // the helper may not change the rabbit: nothing is promised to her
        if (who === TEST_USERS.manager)
          await expect(plan).toContainText("Ögonfärgen läggs till: Brun.");
        else await expect(plan).not.toContainText("läggs till");
        await noSideScroll(page);
        // #809: one answer for each row that differs
        const paperIsWrong = async () => {
          for (const row of ["Namn", "Födelsedatum"])
            await answer(page, row, "Stamboken stämmer: intyget är fel");
        };
        await paperIsWrong();
        // from the second time on its certificate is wrong until a corrected one is checked, also once the case is
        // closed, and its breeder writes that (#870)
        const whom = rabbit.paper_certificate_warning
          ? "uppfödaren"
          : "den som har kaninen";
        const tell = page.getByRole("button", {
          name: `Skriv till ${whom} att pappret behöver rättas`,
        });
        const letter = page.getByRole("textbox", {
          name: /Det här blir ett mejl till innehavaren av G1274/,
        });
        await tell.click();
        await expect(field(page, "Besättningen som ska få frågan")).toHaveValue(
          "G1274",
        );
        await expect(letter).toHaveValue(
          /behöver rättas[\s\S]*Födelsedatum: på intyget 2019-06-10/,
        );
        await noSideScroll(page);
        // the letter follows the answers: the name is out of it, and in it again
        await expect(letter).toHaveValue(/- Namn: på intyget Fel Namn/);
        await answer(page, "Namn", /^Stamboken stämmer: fotot lästes fel/);
        await expect(letter).not.toHaveValue(/- Namn:/);
        await expect(letter).toHaveValue(/Födelsedatum: på intyget 2019-06-10/);
        await paperIsWrong();
        await expect(letter).toHaveValue(/- Namn: på intyget Fel Namn/);
        await page.getByRole("button", { name: "Avbryt" }).click();
        await expect(letter).toHaveCount(0);
        // only the certificate: the eye colour is left out, so that the next run starts the same
        await field(page, "Ögonfärg").fill("");
        const save = page.getByRole("button", { name: "Spara och nästa" });
        await expect(save).toBeEnabled();
        const item = page.url().split("/").pop();
        await save.click();
        await expect(page.getByText(/är sparad\./)).toBeVisible({
          timeout: 30000,
        });
        await page.goto(`/stamboken/inkorg/${item}`);
        await expect(
          page.getByText(
            /Intyget är fel: .*födelsedatum \(där står 2019-06-10\)/,
          ),
        ).toBeAttached();
      });
    }

    await test.step("ärendena stängs och notiserna läses efter testet", async () => {
      await as(TEST_USERS.admin);
      for (const item of items) {
        await page.request.post(`/api/v2/inkorg/${item}/ta-over`, RESET);
        const closed = await page.request.post(`/api/v2/inkorg/${item}/lage`, {
          ...RESET,
          data: { state: "skrap" },
        });
        expect(closed.ok(), await closed.text()).toBeTruthy();
      }
      const read = await page.request.post("/api/v2/inkorg/notiser/las", {
        ...RESET,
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
