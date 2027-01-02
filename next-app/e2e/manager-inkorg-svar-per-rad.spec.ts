import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test, expect, type Page } from "../e2e-shared/test";
import { loginInline, TEST_USERS } from "../e2e-shared/auth";
import { answer, expectAnswer, opened, rowOf, writable } from "./inkorg-rows";

// #809: the paper has the rabbit's name right and its birth date wrong, so each row gets its own answer.
// For a local run, name the test API in E2E_API_CONTAINER.
const container = process.env.E2E_API_CONTAINER ?? "test-api";
test.skip(
  process.env.GITHUB_ACTIONS !== "true" && !process.env.E2E_API_CONTAINER,
  "needs the API's container",
);

type Made = {
  item: number;
  rabbit: string;
  certificate: string;
  herd: string;
  fits: string;
  sender_herd: string;
  buyer: string;
  logins: string[];
  reading: Record<string, unknown>;
  read: string;
};

function fixture(user: string, variant = {}): Made {
  const output = execFileSync(
    "docker",
    [
      "exec",
      "-i",
      container,
      "python3",
      "-",
      JSON.stringify({ user, ...variant }),
    ],
    {
      input: readFileSync(
        new URL("fixtures/skiljer_intyg.py", import.meta.url),
      ),
      encoding: "utf8",
    },
  );
  return JSON.parse(output.trim().split("\n").at(-1)!); // the app logs to stdout too
}

const CHANGE = "Intyget stämmer: ändra i Stamboken";
// each ends with what Stamboken has: "Intyget är fel: rätt är 5"
const WRONG = /^Intyget är fel: rätt är/;
const MISREAD = /^(Fotot lästes|Insändaren skrev) fel: på intyget står/;
const UNSURE = "Vet inte: fråga uppfödaren";
const REGISTERED = /Kaninen registreras\. Intyget läggs in när det är rättat\./;
const field = (page: Page, label: string) =>
  page.getByLabel(label, { exact: true });
const save = (page: Page) =>
  page.getByRole("button", { name: "Spara och nästa" });
const plan = (page: Page) =>
  page.getByRole("region", { name: "När du sparar" });

/** A picture drawn in the page, as a file to choose. */
const drawnPhoto = async (page: Page) => ({
  name: "intyg.png",
  mimeType: "image/png",
  buffer: Buffer.from(
    await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 800;
      canvas.height = 600;
      const g = canvas.getContext("2d")!;
      g.fillStyle = "#f4f1e6";
      g.fillRect(0, 0, 800, 600);
      g.fillStyle = "#1b1b24";
      g.font = "32px sans-serif";
      g.fillText("Rättat intyg (prov)", 40, 80);
      return canvas.toDataURL("image/png").split(",")[1];
    }),
    "base64",
  ),
});

const noSideScroll = async (page: Page) =>
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(page.viewportSize()!.width);

const rabbitOf = async (page: Page, number: string) =>
  (await page.request.get(`/api/v2/individual/${number}`)).json();

/** The case opened as `role`, with the rabbit's number typed: the rows are compared. */
async function open(
  page: Page,
  baseURL: string,
  role: "manager" | "helper",
  width: number,
) {
  const made = fixture(TEST_USERS[role].username);
  await page.setViewportSize({ width, height: 900 });
  await loginInline(page, page.context(), TEST_USERS[role]);
  await page
    .context()
    .addCookies([{ name: "sb_mode", value: "prod", url: baseURL }]);
  await page.goto(`/stamboken/inkorg/${made.item}`);
  await page.waitForLoadState("networkidle"); // typed before the page is hydrated is lost
  await (await writable(page, "Individnummer i Stamboken")).fill(made.rabbit);
  await (await writable(page, "Individnummer på pappret")).fill(made.rabbit);
  await expect(await opened(page, "Namn")).toContainText("Fårö Runa");
  await expect(await opened(page, "Födelsedatum")).toContainText("2020-01-01");
  return made;
}

for (const width of [375, 1280]) {
  test(`the name is changed and the date marked wrong on the paper, at ${width} px`, async ({
    page,
    baseURL,
  }, info) => {
    const { item, rabbit } = await open(page, baseURL!, "manager", width);
    const date = await opened(page, "Födelsedatum");
    await expect(date).toContainText("2022-06-01");
    await expect(date).toContainText(
      "Numret börjar med 22, så kaninen är född 2022.",
    );
    await expect(date.getByRole("button", { name: WRONG })).toBeVisible();
    await expect(date.getByRole("button", { name: CHANGE })).toHaveCount(0);
    await expect(save(page)).toBeDisabled();
    await noSideScroll(page);

    await answer(page, "Namn", CHANGE);
    await expect(plan(page)).toContainText(
      "Svara först på vad som gäller för födelsedatum.",
    );
    await expect(save(page)).toBeDisabled();
    await answer(page, "Födelsedatum", WRONG);
    await expect(plan(page)).toContainText(
      "Namnet ändras från Runa till Fårö Runa.",
    );
    await expect(plan(page)).toContainText(
      "Födelsedatum markeras som fel på intyget: där står 2020-01-01.",
    );
    await noSideScroll(page);
    await page.screenshot({ path: info.outputPath("fore.png") });
    if (width === 1280) await page.setViewportSize({ width, height: 700 });
    await save(page).click();
    // the next step starts at its top, not where Spara was: below the top bar
    const told = page.getByText(/är sparad\./);
    await expect(told).toBeInViewport();
    expect((await told.boundingBox())!.y).toBeGreaterThan(56);

    const saved = await rabbitOf(page, rabbit);
    expect(saved.name).toBe("Fårö Runa");
    expect(saved.birth_date).toContain("2022-06-01");
    await page.goto(`/stamboken/inkorg/${item}`);
    await expect(
      page.getByText(/Intyget är fel: födelsedatum \(där står 2020-01-01\)/),
    ).toBeAttached();
  });

  test(`a misread date is corrected, and the letters say what the paper says, at ${width} px`, async ({
    page,
    baseURL,
  }) => {
    const { item, rabbit, herd } = await open(page, baseURL!, "helper", width);
    // the helper may not change the rabbit
    const name = await opened(page, "Namn");
    await expect(name.getByRole("button", { name: WRONG })).toBeVisible();
    await expect(name.getByRole("button", { name: CHANGE })).toHaveCount(0);
    await expect(name).toContainText("Du får inte ändra det här i Stamboken.");

    // the photo says 210101
    await answer(page, "Födelsedatum", WRONG);
    const date = await opened(page, "Födelsedatum");
    await date
      .getByRole("button", { name: /Står det något annat.*Skriv själv/ })
      .click();
    await expect(field(page, "Födelsedatum")).toBeFocused();
    await expect(field(page, "Födelsedatum")).toBeInViewport();
    await field(page, "Födelsedatum").fill("2021-01-01");
    await expect(date).toContainText("2021-01-01");
    await expectAnswer(page, "Födelsedatum", WRONG, false);
    await answer(page, "Födelsedatum", WRONG);

    // the question is only about the name
    await answer(page, "Namn", UNSURE);
    await page
      .getByRole("button", { name: "Skriv frågan till uppfödaren" })
      .click();
    const letter = page.getByRole("textbox", {
      name: `Det här blir ett mejl till innehavaren av ${herd}`,
    });
    await expect(letter).toHaveValue(/- Namn: på intyget Fårö Runa/);
    await expect(letter).not.toHaveValue(/Födelsedatum/);
    await expect(save(page)).toBeDisabled();
    await noSideScroll(page);

    // the other letter is only about the date
    await page
      .getByRole("button", {
        name: "Skriv till den som har kaninen att pappret behöver rättas",
      })
      .click();
    await expect(letter).toHaveValue(
      /- Födelsedatum: på intyget 2021-01-01, rätt är 2022-06-01\. Numret börjar med 22/,
    );
    await expect(letter).not.toHaveValue(/Namn/);

    await answer(page, "Namn", MISREAD);
    await expect(plan(page)).toContainText("där står 2021-01-01");
    await save(page).click();
    await expect(page.getByText(/är sparad\./)).toBeVisible();
    expect((await rabbitOf(page, rabbit)).name).toBe("Runa");
    await page.goto(`/stamboken/inkorg/${item}`);
    await expect(
      page.getByText(
        /Stamboken gäller för namn\. Intyget är fel: födelsedatum \(där står 2021-01-01\)/,
      ),
    ).toBeAttached();
  });

  for (const role of ["manager", "helper"] as const)
    test(`${role}: a new rabbit whose paper has the wrong number is answered on its row, and its paper waits, at ${width} px`, async ({
      page,
      baseURL,
    }, info) => {
      const { item, rabbit, herd } = fixture(TEST_USERS[role].username, {
        new: true,
        second: true,
      });
      const papers = `${herd}-2521`; // another litter's
      await page.setViewportSize({ width, height: 900 });
      await loginInline(page, page.context(), TEST_USERS[role]);
      await page
        .context()
        .addCookies([{ name: "sb_mode", value: "prod", url: baseURL }]);
      await page.goto(`/stamboken/inkorg/${item}`);
      const number = await opened(page, "Individnummer på pappret");
      await expect(number).toContainText(papers);
      await field(page, "Färg").selectOption({ index: 1 });
      await expect(save(page)).toBeDisabled();
      await number.scrollIntoViewIfNeeded();
      await noSideScroll(page);
      await page.screenshot({ path: info.outputPath("nummer.png") });

      // the paper is right: what to change in Stamboken is shown, and nothing is saved
      await answer(page, "Individnummer på pappret", /^Intyget stämmer: visa/);
      const dialog = page.getByRole("dialog");
      await expect(dialog).toContainText(papers);
      await expect(
        dialog.getByRole("button", { name: "Pappret rättas" }),
      ).toHaveCount(0);
      await noSideScroll(page);
      await page.screenshot({
        path: info.outputPath("nummer-stammer.png"),
        animations: "disabled",
      });
      await dialog.getByRole("button", { name: "Stäng" }).click();

      await answer(
        page,
        "Individnummer på pappret",
        `Intyget är fel: rätt är ${rabbit}`,
      );
      await expect(page.getByText(REGISTERED)).toBeVisible();
      await expect(plan(page)).toContainText(
        `Individnummer markeras som fel på intyget: där står ${papers}.`,
      );
      await expect(save(page)).toBeEnabled();
      await noSideScroll(page);
      await page.screenshot({
        path: info.outputPath("nummer-svarat.png"),
        fullPage: true,
      });
      await save(page).click();
      await expect(
        page.getByRole("heading", { name: "Väntar på ett rättat intyg" }),
      ).toBeVisible();
      await expect(
        page.getByText(
          `Individnummer: på intyget ${papers}, i Stamboken ${rabbit}.`,
        ),
      ).toBeVisible();
      await noSideScroll(page);
      await page.screenshot({ path: info.outputPath("fel-nummer-vantar.png") });
      // saved, and the same after a reload
      expect(await rabbitOf(page, rabbit)).toMatchObject({
        number: rabbit,
        certificate: null,
        paper_certificate_warning: "vantar",
      });
      await page.reload();
      await expect(
        page.getByText(
          new RegExp(
            `Intyget är fel: individnummer .*\\(där står ${papers}\\)`,
          ),
        ),
      ).toBeAttached();
    });

  test(`a new rabbit's misread number and wrong count are answered on their rows, at ${width} px`, async ({
    page,
    baseURL,
  }, info) => {
    const { item, rabbit, certificate } = fixture(TEST_USERS.manager.username, {
      new: true,
      second: true,
      counts: true,
    });
    await page.setViewportSize({ width, height: 900 });
    await loginInline(page, page.context(), TEST_USERS.manager);
    await page
      .context()
      .addCookies([{ name: "sb_mode", value: "prod", url: baseURL }]);
    await page.goto(`/stamboken/inkorg/${item}`);
    // unsure while the farfar differs: taken with a click, and then asked about
    await answer(page, "Individnummer på pappret", /^Ta inläst/);
    await answer(
      page,
      "Individnummer på pappret",
      `Fotot lästes fel: på intyget står ${rabbit}`,
    );
    await expect(rowOf(page, "Individnummer på pappret")).toContainText(
      "Numret som Stamboken ger.",
    );
    await field(page, "Färg").selectOption({ index: 1 });
    await answer(page, "Farfar", MISREAD);
    const born = await opened(page, "Antal födda");
    await expect(born).toContainText("Är det Stamboken som är fel?");
    await expect(born.getByRole("button", { name: CHANGE })).toHaveCount(0);
    await born.scrollIntoViewIfNeeded();
    await noSideScroll(page);
    await page.screenshot({ path: info.outputPath("antal.png") });
    await answer(page, "Antal födda", MISREAD);
    await expect(save(page)).toBeDisabled();
    await answer(page, "Levande efter 6 veckor", MISREAD);
    await expect(save(page)).toBeEnabled();
    // misread both of them: the certificate is saved as usual
    await save(page).click();
    await expect
      .poll(async () => (await rabbitOf(page, rabbit)).certificate)
      .toBe(certificate);
  });

  test(`a new rabbit's farfar is asked about at once, and it is registered while a wrong paper is corrected, at ${width} px`, async ({
    page,
    baseURL,
  }, info) => {
    const { item, rabbit, herd, reading } = fixture(
      TEST_USERS.manager.username,
      { new: true },
    );
    await page.setViewportSize({ width, height: 900 });
    await loginInline(page, page.context(), TEST_USERS.manager);
    await page
      .context()
      .addCookies([{ name: "sb_mode", value: "prod", url: baseURL }]);
    await page.goto(`/stamboken/inkorg/${item}`);
    const farfar = await opened(page, "Farfar");
    await expect(farfar).toContainText(`${herd}-1911 Stamfar`);
    await expect(farfar).toContainText(`${herd}-2011 Gustav`);
    await expect(field(page, "Far")).toHaveValue(`${herd}-2211`);
    await expect(save(page)).toBeDisabled();
    await noSideScroll(page);

    await answer(page, "Farfar", UNSURE);
    // the number is looked at first, then the letter goes to its herd
    await page.getByRole("button", { name: `${rabbit} (fotot)` }).click();
    await expect(field(page, "Individnummer på pappret")).toHaveValue(rabbit);
    await page
      .getByRole("button", { name: "Skriv frågan till uppfödaren" })
      .click();
    // to the breeder: the herd in the rabbit's number
    await expect(
      page.getByRole("textbox", {
        name: `Det här blir ett mejl till innehavaren av ${herd}`,
      }),
    ).toHaveValue(
      new RegExp(
        `^Hej! Vi lägger in pappersintyget för ${rabbit} i .*på intyget ${herd}-1911 Stamfar, i Stamboken ${herd}-2011 Gustav.*svara på det här mejlet med ett nytt foto`,
        "s",
      ),
    );

    // #870: the paper is wrong, so the rabbit is registered without it
    await field(page, "Färg").selectOption({ index: 1 });
    await answer(page, "Farfar", WRONG);
    const why = page.getByText(REGISTERED);
    await expect(why).toBeVisible();
    await expect(plan(page)).toContainText(
      `Kaninen registreras som ${rabbit}. Intyget läggs in när det är rättat.`,
    );
    // misread, not wrong: with its certificate
    await answer(page, "Farfar", MISREAD);
    await expect(why).toHaveCount(0);
    await answer(page, "Farfar", WRONG);
    await expect(why).toBeVisible();
    await expect(save(page)).toBeEnabled();
    await save(page).scrollIntoViewIfNeeded();
    await noSideScroll(page);
    await page.screenshot({ path: info.outputPath("fel-intyg.png") });
    await save(page).click();
    await expect(
      page.getByRole("heading", { name: "Väntar på ett rättat intyg" }),
    ).toBeVisible();
    expect(await rabbitOf(page, rabbit)).toMatchObject({
      number: rabbit,
      certificate: null,
    });
    await expect(
      page.getByRole("button", { name: "Lägg bilden på kaninens sida" }),
    ).toHaveCount(0);
    await noSideScroll(page);
    await page.screenshot({ path: info.outputPath("vantar.png") });
    await page
      .getByRole("button", {
        name: "Skriv till uppfödaren om ett rättat intyg",
      })
      .click();
    await expect(
      page.getByRole("textbox", {
        name: `Det här blir ett mejl till innehavaren av ${herd}`,
      }),
    ).toHaveValue(
      `Hej! Pappersintyget för ${rabbit} har fel uppgifter och behöver rättas:\n` +
        `- Farfar: på intyget ${herd}-1911, i Stamboken ${herd}-2011 Gustav\n` +
        "Kontrollera hela intyget. Rätta sedan samma papper: stryk eller måla över det som är fel och skriv det rätta. Svara på det här mejlet med ett nytt foto.",
    );
    await page.getByRole("button", { name: "Skicka mejlet" }).click();
    await expect(
      page.getByText(`Väntar på svar från ${herd}`).first(),
    ).toBeVisible();
    await expect(
      page.getByText(/Uppfödaren är ombedd att rätta intyget/),
    ).toBeVisible();

    // the corrected certificate comes in on the same case
    fixture(TEST_USERS.manager.username, {
      answer: item,
      reading: {
        ...reading,
        farfar: { genbanksnr: herd, ar_kull_individ: "2011", namn: "Gustav" },
      },
    });
    await page.goto(`/stamboken/inkorg/${item}`);
    await page.waitForLoadState("networkidle");
    await expect(
      page.getByRole("heading", { name: "Väntar på ett rättat intyg" }),
    ).toBeVisible(); // the old photo, still first
    await expect(async () => {
      await page.getByRole("button", { name: /^2\b/ }).click();
      await expect(
        page.getByRole("heading", { name: "Väntar på ett rättat intyg" }),
      ).toHaveCount(0, { timeout: 1000 });
    }).toPass(); // a click before the page is ready does nothing
    // the same rabbit, found by its number, and nothing differs
    await expect(
      page.getByRole("button", { name: "Pappersintyg på en kanin som finns" }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.locator('[data-row="Farfar"][data-question]'),
    ).toHaveCount(0);
    await field(page, "Individnummer på pappret").fill(rabbit);
    // the same paper is corrected, so its number is the same (Jonas 2026-12-31)
    const number = page.getByLabel(/^Intygsnummer/);
    const held = await number.inputValue();
    await number.fill("620802");
    await number.blur();
    await expect(plan(page)).toContainText(
      `Spara avvisas: Det här är ett annat papper: det felaktiga intyget hade nummer ${held}.`,
    );
    await save(page).click();
    await expect(
      page
        .getByRole("alert")
        .filter({ hasText: "Det här är ett annat papper" }),
    ).toBeVisible();
    expect((await rabbitOf(page, rabbit)).certificate).toBeNull();
    await noSideScroll(page);
    await page.screenshot({ path: info.outputPath("annat-papper.png") });
    await number.fill(held);
    await save(page).click();
    await expect(page.getByText(/är sparad\./)).toBeVisible();
    expect(await rabbitOf(page, rabbit)).toMatchObject({
      certificate: held,
      paper_certificate_warning: "kontrolleras",
    });
    // the wrong photo is done by itself
    await expect(page.getByText("Väntar på rättat intyg")).toHaveCount(0);
  });

  test(`a bought rabbit's wrong number is asked about in both letters, at ${width} px`, async ({
    page,
    baseURL,
  }, info) => {
    const { item, rabbit, herd, buyer } = fixture(TEST_USERS.manager.username, {
      new: true,
      second: true,
      bought: true,
    });
    await page.setViewportSize({ width, height: 900 });
    await loginInline(page, page.context(), TEST_USERS.manager);
    await page
      .context()
      .addCookies([{ name: "sb_mode", value: "prod", url: baseURL }]);
    await page.goto(`/stamboken/inkorg/${item}`);
    await answer(
      page,
      "Individnummer på pappret",
      `Intyget är fel: rätt är ${rabbit}`,
    );
    await field(page, "Färg").selectOption({ index: 1 });
    const sold = page.getByRole("group", { name: "Säljdatum" }).last();
    await sold.getByRole("spinbutton").first().click();
    await page.keyboard.type("20250801");
    await page
      .getByRole("button", { name: "Spara kaninen och försäljningen" })
      .click();
    await expect(
      page.getByRole("heading", { name: "Väntar på ett rättat intyg" }),
    ).toBeVisible();
    const letterTo = (code: string) =>
      page.getByRole("textbox", {
        name: `Det här blir ett mejl till innehavaren av ${code}`,
      });
    const wrong = `- Individnummer: på intyget står ${herd}-2521. I Stamboken står ${rabbit}.`;
    await page
      .getByRole("button", { name: "Fråga uppfödaren vad som är rätt" })
      .click();
    await expect(letterTo(herd)).toHaveValue(
      new RegExp(`${wrong}\\n\\nVad är rätt\\?`),
    );
    await noSideScroll(page);
    await page.screenshot({
      path: info.outputPath("nummer-brev.png"),
      fullPage: true,
    });
    await page.getByRole("button", { name: "Skicka mejlet" }).click();
    await page
      .getByRole("button", { name: "Skriv att intyget är fel" })
      .click();
    await expect(letterTo(buyer)).toHaveValue(
      new RegExp(`${wrong}\\n\\nVi frågar uppfödaren vad som är rätt`),
    );
  });

  test(`a bought rabbit is saved with its sale from a wrong paper, and its page warns, at ${width} px`, async ({
    page,
    baseURL,
  }, info) => {
    const password = `pw-${Date.now()}`;
    const { item, rabbit, herd, buyer, logins, reading } = fixture(
      TEST_USERS.manager.username,
      { new: true, bought: true, password },
    );
    await page.setViewportSize({ width, height: 900 });
    await loginInline(page, page.context(), TEST_USERS.manager);
    await page
      .context()
      .addCookies([{ name: "sb_mode", value: "prod", url: baseURL }]);
    await page.goto(`/stamboken/inkorg/${item}`);
    await answer(page, "Farfar", WRONG);
    await field(page, "Individnummer på pappret").fill(rabbit);
    await field(page, "Färg").selectOption({ index: 1 });
    const sold = page.getByRole("group", { name: "Säljdatum" }).last();
    await sold.getByRole("spinbutton").first().click();
    await page.keyboard.type("20250801");
    await expect(page.getByText(REGISTERED)).toContainText(
      "Försäljningen registreras också.",
    );
    await expect(plan(page)).toContainText(
      `Försäljningen till ${buyer} registreras med datum 2025-08-01.`,
    );
    await expect(plan(page)).toContainText(
      "Kaninens sida får en varning tills intyget är rättat.",
    );
    await noSideScroll(page);
    await page.screenshot({ path: info.outputPath("kopt.png") });
    await page
      .getByRole("button", { name: "Spara kaninen och försäljningen" })
      .click();
    await expect(
      page.getByRole("heading", { name: "Väntar på ett rättat intyg" }),
    ).toBeVisible();
    expect(await rabbitOf(page, rabbit)).toMatchObject({
      certificate: null,
      paper_certificate_warning: "vantar",
      herd: { herd: buyer },
    });
    // #879: the breeder is asked what is right, and the one who has the original is told to wait
    const letterTo = (code: string) =>
      page.getByRole("textbox", {
        name: `Det här blir ett mejl till innehavaren av ${code}`,
      });
    const send = page.getByRole("button", { name: "Skicka mejlet" });
    const button = (name: string) => page.getByRole("button", { name });
    await expect(
      page.getByText(/Kaninen är såld, så köparen har originalet\./),
    ).toBeVisible();
    await noSideScroll(page);
    await page.screenshot({
      path: info.outputPath("tva-brev.png"),
      fullPage: true,
    });
    await button("Fråga uppfödaren vad som är rätt").click();
    await expect(letterTo(herd)).toHaveValue(
      `Hej! Pappersintyget för ${rabbit} och Stamboken säger olika:\n` +
        `- Farfar: på intyget står ${herd}-1911. I Stamboken är farfar ${herd}-2011 Gustav.\n\n` +
        "Vad är rätt? Titta gärna på ditt eget blad av intyget och svara på det här mejlet.\n" +
        "Kaninen är såld, så köparen har originalet. Du behöver inte rätta något själv. Vi ber köparen rätta originalet när vi vet vad som är rätt.",
    );
    await expect(page.getByLabel(/del av fotot/)).toHaveCount(0);
    await page.screenshot({
      path: info.outputPath("brev-uppfodaren.png"),
      fullPage: true,
    });
    await send.click();
    await expect(
      page.getByText(`Väntar på svar från ${herd}`).first(),
    ).toBeVisible();
    await button("Skriv att intyget är fel").click();
    await expect(letterTo(buyer)).toHaveValue(
      `Hej! Du har kaninen ${rabbit}. Något på pappersintyget stämmer inte med Stamboken:\n` +
        `- Farfar: på intyget står ${herd}-1911. I Stamboken är farfar ${herd}-2011 Gustav.\n\n` +
        "Vi frågar uppfödaren vad som är rätt. Vänta med att rätta intyget. Vi mejlar dig när vi vet.\n" +
        "Spara originalet så länge. Du behöver bara svara om du inte har det.",
    );
    await send.click();
    await expect(page.getByText(/att intyget är fel\.$/)).toBeVisible();
    await expect(
      page.getByText(`Väntar på svar från ${herd}`).first(),
    ).toBeVisible(); // still for the breeder
    await page.reload();
    await expect(page.getByText(/att intyget är fel\.$/)).toBeVisible();
    await noSideScroll(page);

    // everyone who sees the rabbit is warned, and its breeder and its holder are told what is theirs to do
    const upload = page.getByRole("main").getByRole("button", {
      name: "Ladda upp intyg",
    });
    const as = async (username: string) => {
      await loginInline(page, page.context(), { username, password });
      await page
        .context()
        .addCookies([{ name: "sb_mode", value: "prod", url: baseURL }]);
    };
    const says = async (who: string, text: string, links: number) => {
      await page.goto(`/stamboken/individ/${rabbit}`);
      await expect(page.getByText("Intyget behöver rättas")).toBeVisible();
      await expect(
        page.getByText(
          `${text} Försäljningen är registrerad, men inte verifierad förrän intyget är rättat.`,
        ),
      ).toBeVisible();
      await expect(upload).toHaveCount(links);
      await noSideScroll(page);
      await page.screenshot({
        path: info.outputPath(`varning-${who}.png`),
        fullPage: true,
      });
    };
    await says(
      "handlaggare",
      "Pappersintyget är fel. Vi väntar på ett rättat intyg.",
      0,
    );
    await as(logins[1]);
    await says(
      "kopare",
      "Något på pappersintyget är fel. Vi frågar uppfödaren vad som är rätt. Vänta med att rätta tills vi hör av oss.",
      0,
    );
    await as(logins[0]);
    await says(
      "uppfodare",
      "Något på pappersintyget är fel. Köparen har originalet. Svara när vi frågar dig vad som är rätt.",
      0,
    );

    // the breeder answers, and the one who has it is told what to correct
    fixture(TEST_USERS.manager.username, {
      answer: item,
      says: "Farfar är Gustav.",
    });
    await loginInline(page, page.context(), TEST_USERS.manager);
    await page
      .context()
      .addCookies([{ name: "sb_mode", value: "prod", url: baseURL }]);
    await page.goto(`/stamboken/inkorg/${item}`);
    await expect(
      page.getByText(/^Svarade .* Läs svaret ovanför\.$/),
    ).toBeVisible();
    await expect(async () => {
      await button("Skriv vad som ska rättas").click();
      await expect(letterTo(buyer)).toBeVisible({ timeout: 1000 });
    }).toPass(); // a click before the page is ready does nothing
    await expect(letterTo(buyer)).toHaveValue(
      `Hej! Nu vet vi vad som ska stå på pappersintyget för ${rabbit}:\n` +
        `- Farfar: ändra ${herd}-1911 till ${herd}-2011 Gustav.\n\n` +
        "Rätta originalet: stryk eller måla över det som är fel och skriv det rätta på samma papper. Svara på det här mejlet med ett foto av hela intyget.",
    );
    await noSideScroll(page);
    await page.screenshot({
      path: info.outputPath("brev-koparen.png"),
      fullPage: true,
    });
    await send.click();
    await expect(
      page.getByText(`Väntar på svar från ${buyer}`).first(),
    ).toBeVisible();
    await as(logins[1]);
    await says(
      "kopare-ratta",
      "Rätta originalet så som vi har skrivit till dig. Ladda sedan upp ett foto av det.",
      1,
    );
    // #878: the corrected copy, sent from the rabbit's page, lands in the case that waits
    await upload.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText(rabbit);
    await dialog
      .getByLabel("Välj en fil")
      .setInputFiles(await drawnPhoto(page));
    await dialog
      .getByRole("checkbox", { name: /stämmer med pappersintyget/ })
      .check();
    await noSideScroll(page);
    await page.screenshot({ path: info.outputPath("kopare-skickar.png") });
    await dialog.getByRole("button", { name: "Skicka" }).click();
    await expect(dialog).toHaveCount(0);
    await page.reload();
    await expect(
      page.getByText("Ett rättat intyg har kommit in. Vi kontrollerar det."),
    ).toBeVisible();
    await expect(upload).toHaveCount(0);
    await page.screenshot({
      path: info.outputPath("kopare-skickat.png"),
      fullPage: true,
    });
    await page.goto("/stamboken/inskick");
    // the first photo and the corrected one, which is not "Avslutat" though its own case is closed
    await expect(page.getByText("Under arbete")).toHaveCount(2);
    await noSideScroll(page);
    await page.screenshot({
      path: info.outputPath("kopare-inskick.png"),
      fullPage: true,
    });
    fixture(TEST_USERS.manager.username, {
      answer: item,
      uploaded: true,
      reading: {
        ...reading,
        farfar: { genbanksnr: herd, ar_kull_individ: "2011", namn: "Gustav" },
      },
    });
    await loginInline(page, page.context(), TEST_USERS.manager);
    await page
      .context()
      .addCookies([{ name: "sb_mode", value: "prod", url: baseURL }]);
    await page.goto(`/stamboken/inkorg/${item}`);
    const gone = page.getByLabel(/^Originalet är borta/);
    await expect(async () => {
      await page.getByRole("button", { name: /^2\b/ }).click();
      await expect(gone).toBeVisible({ timeout: 2000 });
    }).toPass();
    await field(page, "Individnummer på pappret").fill(rabbit);
    await gone.check();
    await noSideScroll(page);
    await page.screenshot({
      path: info.outputPath("rattad-kopia.png"),
      fullPage: true,
    });
    await save(page).click();
    await expect(page.getByText(/är sparad\./)).toBeVisible();
    await expect(page.getByText("Väntar på rättat intyg")).toHaveCount(0);
    expect((await rabbitOf(page, rabbit)).paper_certificate_warning).toBe(
      "kontrolleras",
    );
  });

  // #919
  test(`a rabbit whose paper certificate is wrong gets no digital one, at ${width} px`, async ({
    page,
    baseURL,
  }, info) => {
    const password = crypto.randomUUID();
    const { item, rabbit, logins } = fixture(TEST_USERS.manager.username, {
      new: true,
      password,
    });
    await page.setViewportSize({ width, height: 900 });
    const as = async (user: { username: string; password: string }) => {
      await loginInline(page, page.context(), user);
      await page
        .context()
        .addCookies([{ name: "sb_mode", value: "prod", url: baseURL }]);
    };
    await as(TEST_USERS.manager);
    await page.goto(`/stamboken/inkorg/${item}`);
    await opened(page, "Farfar");
    await answer(page, "Farfar", WRONG);
    await field(page, "Individnummer på pappret").fill(rabbit);
    await field(page, "Färg").selectOption({ index: 1 });
    await save(page).click();
    await expect(
      page.getByRole("heading", { name: "Väntar på ett rättat intyg" }),
    ).toBeVisible();

    const issue = page.getByRole("button", { name: "Utfärda digitalt intyg" });
    await as({ username: logins[0], password });
    await page.goto(`/stamboken/individ/${rabbit}`);
    await expect(page.getByText("Intyget behöver rättas")).toBeVisible();
    await expect(
      page.getByRole("main").getByRole("button", { name: "Ladda upp intyg" }),
    ).toBeVisible();
    await expect(issue).toHaveCount(0);
    await noSideScroll(page);
    await page.screenshot({
      path: info.outputPath("uppfodaren.png"),
      fullPage: true,
    });
  });

  // #851: the corrected certificate came by post, as a case of its own
  test(`a photo is put in the case that waits for it, and back, at ${width} px`, async ({
    page,
    baseURL,
  }, info) => {
    const { item, rabbit, reading } = fixture(TEST_USERS.manager.username, {
      new: true,
    });
    await page.setViewportSize({ width, height: 900 });
    await loginInline(page, page.context(), TEST_USERS.manager);
    await page
      .context()
      .addCookies([{ name: "sb_mode", value: "prod", url: baseURL }]);
    await page.goto(`/stamboken/inkorg/${item}`);
    await answer(page, "Farfar", WRONG);
    await field(page, "Individnummer på pappret").fill(rabbit);
    await field(page, "Färg").selectOption({ index: 1 });
    await expect(page.getByText(REGISTERED)).toBeVisible();
    await save(page).click();
    await expect(
      page.getByRole("heading", { name: "Väntar på ett rättat intyg" }),
    ).toBeVisible();
    const other = fixture(TEST_USERS.manager.username, {
      answer: item,
      post: true,
      reading,
    }).item;
    await page.goto(`/stamboken/inkorg/${other}`);
    await expect(
      page.getByText(
        `Ärende ${item} väntar på ett rättat intyg för ${rabbit}.`,
      ),
    ).toBeVisible();
    await noSideScroll(page);
    await page.screenshot({
      path: info.outputPath("annat-arende-vantar.png"),
      fullPage: true,
    });
    await expect(async () => {
      await page
        .getByRole("button", { name: `Lägg fotot i ärende ${item}` })
        .click({ timeout: 1000 });
      await expect(page).toHaveURL(new RegExp(`/inkorg/${item}$`), {
        timeout: 10_000,
      });
    }).toPass();
    const undo = page.getByRole("button", { name: "Ångra flytten" });
    await expect(undo).toBeVisible();
    await expect(page.getByText("Okänd adress")).toHaveCount(0); // uploaded by an account, so its sender is known
    await expect(page.getByRole("button", { name: /^2\b/ })).toBeVisible();
    await noSideScroll(page);
    await page.screenshot({
      path: info.outputPath("flyttat-foto.png"),
      fullPage: true,
    });
    await undo.click();
    await expect(page).toHaveURL(new RegExp(`/inkorg/${other}$`));
    await expect(
      page.getByRole("button", { name: `Lägg fotot i ärende ${item}` }),
    ).toBeVisible();
  });

  // #850: nobody can mail the breeder, so the handler prints the letter and notes that it is sent
  test(`a letter for a breeder without an address is printed and noted, at ${width} px`, async ({
    page,
    baseURL,
  }, info) => {
    const { item, rabbit, herd } = fixture(TEST_USERS.manager.username, {
      new: true,
      unreachable: true,
    });
    await page.setViewportSize({ width, height: 900 });
    await loginInline(page, page.context(), TEST_USERS.manager);
    await page
      .context()
      .addCookies([{ name: "sb_mode", value: "prod", url: baseURL }]);
    await page.goto(`/stamboken/inkorg/${item}`);
    await answer(page, "Farfar", WRONG);
    await field(page, "Individnummer på pappret").fill(rabbit);
    await field(page, "Färg").selectOption({ index: 1 });
    await expect(page.getByText(REGISTERED)).toBeVisible();
    await save(page).click();
    await expect(
      page.getByText(
        "Har ingen e-post i matrikeln. Ring, eller skriv ut brevet och posta det.",
      ),
    ).toBeVisible();
    await page.getByRole("button", { name: "Skriv ut brevet" }).click();
    await expect(page.getByLabel("Brevet")).toHaveValue(
      /Skicka sedan ett nytt foto till mig\.\n\nMed vänlig hälsning\n.+$/,
    );
    const print = page.getByRole("button", { name: "Skriv ut", exact: true });
    await print.click();
    await expect(
      page.getByText("Skriv ditt telefonnummer eller din adress, så att"),
    ).toBeVisible();
    await noSideScroll(page);
    await page.screenshot({
      path: info.outputPath("utan-mejl.png"),
      fullPage: true,
    });
    await page
      .getByLabel("Ditt telefonnummer eller din adress")
      .fill("070-000 00 00");
    const [paper] = await Promise.all([
      page.waitForEvent("popup"),
      print.click(),
    ]);
    await expect(paper.locator("body")).toContainText(
      `Hej! Pappersintyget för ${rabbit} har fel uppgifter`,
    );
    await expect(paper.locator("body")).toContainText("070-000 00 00");
    await paper.pdf({ path: info.outputPath("brev.pdf") });
    await paper.close();
    await page
      .getByRole("button", { name: "Anteckna att du har hört av dig" })
      .click();
    await expect(
      page.getByRole("heading", {
        name: `Du ringde eller skickade brev till innehavaren av ${herd}`,
      }),
    ).toBeVisible();
    await expect(
      page.getByText(`Väntar på svar från innehavaren av ${herd}`).first(),
    ).toBeVisible();
    await page.reload();
    await expect(
      page.getByText(/^Du ringde eller skickade brev/),
    ).toBeVisible();
    await noSideScroll(page);
    await page.screenshot({
      path: info.outputPath("antecknat.png"),
      fullPage: true,
    });
  });

  // #869: what is likeliest is said on the row, and the letter follows it
  for (const { why, variant, says, warns, button, line, asks } of [
    {
      why: "a number from another box is a slip",
      variant: { copied: true },
      says: () =>
        "Samma kanin står som farfar och morfar. Farfar är troligen avskriven från fel ruta.",
      warns: false,
      button: "Skriv till uppfödaren om ett rättat intyg",
      line: ({ herd }: Made) =>
        `på intyget står ${herd}-1911, samma kanin som morfar. I Stamboken är farfar ${herd}-2011 Gustav. Numret är troligen avskrivet från fel ruta.`,
      asks: "Kontrollera hela intyget. Rätta sedan samma papper: stryk eller måla över det som är fel och skriv det rätta. Svara på det här mejlet med ett nytt foto.",
    },
    {
      why: "another buck has the parents on the paper",
      variant: { another: true },
      says: (made: Made) =>
        `Kan vara fel far. ${made.fits} Nils (uppfödarens besättning) har föräldrarna som står på intyget.`,
      warns: true,
      button: "Fråga uppfödaren vem som är far",
      line: ({ herd }: Made) =>
        `på intyget ${herd}-1911, i Stamboken ${herd}-2011 Gustav`,
      asks: "Vem är far till kaninen? Svara på det här mejlet med hans nummer. Kontrollera hela intyget. Är något fel: rätta samma papper och skicka med ett nytt foto.",
    },
  ])
    test(`${why}, at ${width} px`, async ({ page, baseURL }, info) => {
      const made = fixture(TEST_USERS.manager.username, {
        new: true,
        ...variant,
      });
      await page.setViewportSize({ width, height: 900 });
      await loginInline(page, page.context(), TEST_USERS.manager);
      await page
        .context()
        .addCookies([{ name: "sb_mode", value: "prod", url: baseURL }]);
      await page.goto(`/stamboken/inkorg/${made.item}`);
      // the breeder's herd is the one in the rabbit's number
      await (
        await writable(page, "Individnummer på pappret")
      ).fill(made.rabbit);
      const farfar = await opened(page, "Farfar");
      await expect(farfar).toContainText(says(made));
      await expect(farfar.locator('[aria-pressed="true"]')).toHaveCount(0); // advice only
      await expect(save(page)).toBeDisabled();
      await farfar.scrollIntoViewIfNeeded();
      await noSideScroll(page);
      await page.screenshot({ path: info.outputPath("rad.png") });

      await answer(page, "Farfar", WRONG);
      await field(page, "Färg").selectOption({ index: 1 });
      const note = page.getByText(REGISTERED);
      await expect(note).toBeVisible();
      await expect(
        page.getByText("Kontrollera vem som är far: det kan vara en annan"),
      ).toHaveCount(warns ? 1 : 0);
      await note.scrollIntoViewIfNeeded();
      await page.screenshot({ path: info.outputPath("spara.png") });
      await save(page).click();
      await page.getByRole("button", { name: button }).click();
      const letter = page.getByRole("textbox", {
        name: `Det här blir ett mejl till innehavaren av ${made.herd}`,
      });
      await expect(letter).toHaveValue(
        new RegExp(`- Farfar: ${line(made)}\n${asks.replace("?", "\\?")}$`),
      );
      await expect(letter).not.toHaveValue(new RegExp(made.fits)); // nobody is suggested
      await noSideScroll(page);
      await page.screenshot({ path: info.outputPath("mejl.png") });
    });

  test(`a farfar one digit from Stamboken's is asked about too, and an older tab cannot put the wrong paper on the rabbit, at ${width} px`, async ({
    page,
    baseURL,
  }) => {
    const { item, rabbit, herd, read } = fixture(TEST_USERS.manager.username, {
      new: true,
      near: true,
    });
    await page.setViewportSize({ width, height: 900 });
    await loginInline(page, page.context(), TEST_USERS.manager);
    await page
      .context()
      .addCookies([{ name: "sb_mode", value: "prod", url: baseURL }]);
    const open = async (tab: Page) => {
      await tab.goto(`/stamboken/inkorg/${item}`);
      const farfar = await opened(tab, "Farfar");
      await expect(farfar).toContainText(read.replace("-2011", " 20 11"));
      await expect(farfar).toContainText(`${herd}-2011 Gustav`);
      await field(tab, "Individnummer på pappret").fill(rabbit);
      await field(tab, "Färg").selectOption({ index: 1 });
    };
    // the same case in another tab, where the photo is said to be misread
    const older = await page.context().newPage();
    await open(older);
    await answer(older, "Farfar", MISREAD);
    await expect(save(older)).toBeEnabled();

    await open(page);
    await expect(save(page)).toBeDisabled();
    await answer(page, "Farfar", WRONG);
    await noSideScroll(page);
    await save(page).click();
    await page
      .getByRole("button", {
        name: "Skriv till uppfödaren om ett rättat intyg",
      })
      .click();
    await expect(
      page.getByRole("textbox", { name: /^Din fråga|Svaret hamnar/ }),
    ).toHaveValue(
      new RegExp(`Farfar: på intyget ${read}, i Stamboken ${herd}-2011 Gustav`),
    );

    await save(older).click();
    await expect(older.getByRole("alert").first()).toBeVisible();
    expect((await rabbitOf(page, rabbit)).certificate).toBeNull();
  });

  test(`no letter goes to a herd on a guess, and it follows what is shown, at ${width} px`, async ({
    page,
    baseURL,
  }) => {
    const {
      item,
      herd,
      sender_herd: right,
    } = fixture(TEST_USERS.manager.username, { new: true, sender: true });
    await page.setViewportSize({ width, height: 900 });
    await loginInline(page, page.context(), TEST_USERS.manager);
    await page
      .context()
      .addCookies([{ name: "sb_mode", value: "prod", url: baseURL }]);
    await page.goto(`/stamboken/inkorg/${item}`);
    // read as "19 11", compared as the number it is
    await expect(await opened(page, "Farfar")).toContainText(
      `${herd} 19 11 Stamfar`,
    );
    await answer(page, "Farfar", UNSURE);

    const write = page.getByRole("button", {
      name: "Skriv frågan till uppfödaren",
    });
    await expect(write).toBeHidden();
    await expect(
      page.getByRole("button", { name: `${herd}-2511 (fotot)` }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: `${right}-2511 (insändaren)` })
      .click();
    // the number's row is raised, sender against reading: the chosen side is pressed
    await expect(
      (await opened(page, "Individnummer på pappret")).getByRole("button", {
        name: `Insändaren ${right}-2511`,
      }),
    ).toHaveAttribute("aria-pressed", "true");
    await expectAnswer(page, "Farfar", UNSURE, false); // the photo's was another rabbit
    await answer(page, "Farfar", UNSURE);
    await write.click();
    const letter = page.getByRole("textbox", {
      name: `Det här blir ett mejl till innehavaren av ${right}`,
    });
    await expect(letter).toHaveValue(new RegExp(`för ${right}-2511 i `));
    await noSideScroll(page);

    // the handler's own text is not replaced, and not sent, before they say so
    await letter.fill("Min egen text");
    await (await writable(page, "Farfar")).fill(`${herd}-1912`);
    await answer(page, "Farfar", UNSURE);
    const send = page.getByRole("button", { name: "Skicka mejlet" });
    await expect(page.getByText(/har ändrats sedan du började/)).toBeVisible();
    await expect(send).toBeDisabled();
    await expect(letter).toHaveValue("Min egen text");
    await noSideScroll(page);
    await page.getByRole("button", { name: "Gör om mejlet" }).click();
    await expect(letter).toHaveValue(new RegExp(`på intyget ${herd}-1912,`));
    await send.click();
    await expect(
      page.getByText(`Väntar på svar från ${right}`).first(),
    ).toBeVisible();
  });
}

// #827: Spara is locked for a case that waits, is another's or is not taken, and says so beside it.
for (const width of [375, 1280])
  for (const [state, why, take] of [
    [
      "waits",
      /Klicka på Arbeta vidare om du vill fortsätta ändå/,
      "Arbeta vidare",
    ],
    ["another's", /har ärendet\. Ta över det för att spara/, "Ta över"],
    ["not taken", /Ta ärendet för att spara/, "Jag tar den"],
  ] as const)
    test(`Spara says why it is locked, and the name typed is still there: ${state}, at ${width} px`, async ({
      page,
      baseURL,
    }, info) => {
      const { item, rabbit } = fixture(
        TEST_USERS[state === "another's" ? "helper" : "manager"].username,
      );
      await page.setViewportSize({ width, height: 900 });
      await loginInline(page, page.context(), TEST_USERS.manager);
      await page
        .context()
        .addCookies([{ name: "sb_mode", value: "prod", url: baseURL! }]);
      if (state !== "another's") {
        const moved = await page.request.post(
          `/api/v2/inkorg/${item}/${state === "waits" ? "lage" : "slapp"}`,
          { data: { state: "ofullstandig", note: "Skicka baksidan." } },
        );
        expect(moved.ok(), await moved.text()).toBeTruthy();
      }
      await page.goto(`/stamboken/inkorg/${item}`);
      await page.waitForLoadState("networkidle");
      await (await writable(page, "Individnummer i Stamboken")).fill(rabbit);
      await (await writable(page, "Individnummer på pappret")).fill(rabbit);
      await expect(await opened(page, "Namn")).toContainText("Fårö Runa");
      await (await writable(page, "Namn")).fill("Runa Ändrad");
      await expect(rowOf(page, "Namn")).toContainText("Runa Ändrad");
      const form = page.locator("form").filter({ has: save(page) });
      await expect(save(page)).toBeDisabled();
      await expect(form.getByText(why)).toBeVisible();
      await noSideScroll(page);
      await save(page).scrollIntoViewIfNeeded();
      await page.screenshot({ path: info.outputPath("last.png") });
      await form.getByRole("button", { name: take, exact: true }).click();
      await expect(form.getByText(why)).toHaveCount(0);
      await expect(plan(page)).toBeInViewport(); // just above Spara: what is left to answer
      await expect(field(page, "Namn")).toHaveValue("Runa Ändrad");
      await answer(page, "Namn", CHANGE);
      await answer(page, "Födelsedatum", WRONG);
      await save(page).click();
      await expect(page.getByText(/är sparad\./)).toBeVisible();
      expect((await rabbitOf(page, rabbit)).name).toBe("Runa Ändrad");
    });

// #787: the photo and the row to settle are in view together, with one scroll: the page's own
for (const [width, height] of [
  [1366, 768],
  [1920, 1080],
])
  test(`the photo and the open row are in view together, at ${width} × ${height} px`, async ({
    page,
    baseURL,
  }) => {
    test.slow(); // many clicks
    await open(page, baseURL!, "helper", width);
    await page.setViewportSize({ width, height });
    const row = await opened(page, "Födelsedatum");
    const photo = page.getByRole("region", { name: /^Fotot\./ });
    // 0.99: a part of a pixel may be outside
    const together = () =>
      expect(async () => {
        await row.scrollIntoViewIfNeeded();
        await expect(row).toBeInViewport({ ratio: 0.99, timeout: 500 });
        await expect(photo).toBeInViewport({ ratio: 0.99, timeout: 500 });
        const [left, middle] = await Promise.all(
          [photo, row].map(async (el) => (await el.boundingBox())!),
        );
        expect(middle.x).toBeGreaterThan(left.x + left.width);
      }).toPass({ timeout: 10_000 });
    await together();
    await noSideScroll(page);
    expect(
      await page.evaluate(
        () =>
          [...document.querySelectorAll("main *")].filter(
            (el) =>
              el.scrollHeight > el.clientHeight + 1 &&
              /auto|scroll/.test(getComputedStyle(el).overflowY),
          ).length,
      ),
    ).toBe(0);
    const [middle, right] = await Promise.all(
      [row, save(page)].map(async (el) => (await el.boundingBox())!),
    );
    if (width === 1920)
      expect(right.x).toBeGreaterThan(middle.x + middle.width);
    else expect(right.y).toBeGreaterThan(middle.y + middle.height);

    // the messages and the case's details are a click away, and what is being written stays when they are folded
    const messages = page.getByRole("region", { name: "Meddelanden" });
    await page.getByRole("button", { name: "Visa meddelandena" }).click();
    await messages.getByRole("button", { name: "Skriv anteckning" }).click();
    const note = messages.getByRole("textbox", { name: "Anteckning" });
    await note.fill("Ringde.");
    await together();
    await page.getByRole("button", { name: "Dölj meddelandena" }).click();
    await expect(note).toHaveValue("Ringde.");
    await together();
    await page.getByRole("button", { name: "Visa meddelandena" }).click();
    await expect(messages.getByRole("article")).not.toHaveCount(0);
    const facts = page.getByText(/^Historik/);
    await expect(facts).toBeHidden();
    await page
      .getByRole("button", { name: "Visa uppgifter och åtgärder" })
      .click();
    await expect(facts).toBeVisible();
    await expect(note).toHaveValue("Ringde.");
    await noSideScroll(page);
  });
