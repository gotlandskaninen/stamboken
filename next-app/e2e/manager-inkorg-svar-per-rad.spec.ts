import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test, expect, type Page } from "../e2e-shared/test";
import { loginInline, TEST_USERS } from "../e2e-shared/auth";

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
  herd: string;
  sender_herd: string;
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
const WRONG = "Stamboken stämmer: intyget är fel";
const MISREAD =
  "Stamboken stämmer: fotot lästes fel, på intyget står samma sak";
const UNSURE = "Vet inte: fråga uppfödaren";
const row = (page: Page, name: string) =>
  page.getByRole("group", { name, exact: true });
const field = (page: Page, label: string) =>
  page.getByLabel(label, { exact: true });
const save = (page: Page) =>
  page.getByRole("button", { name: "Spara och nästa" });
const plan = (page: Page) =>
  page.getByRole("region", { name: "När du sparar" });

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
  await field(page, "Individnummer i Stamboken").fill(made.rabbit);
  await field(page, "Individnummer på pappret").fill(made.rabbit);
  await expect(row(page, "Namn")).toContainText("Fårö Runa");
  await expect(row(page, "Födelsedatum")).toContainText("2020-01-01");
  return made;
}

for (const width of [375, 1280]) {
  test(`the name is changed and the date marked wrong on the paper, at ${width} px`, async ({
    page,
    baseURL,
  }, info) => {
    const { item, rabbit } = await open(page, baseURL!, "manager", width);
    const date = row(page, "Födelsedatum");
    await expect(date).toContainText("2022-06-01");
    await expect(date).toContainText(
      "Numret börjar med 22, så kaninen är född 2022.",
    );
    await expect(date.getByRole("radio", { name: CHANGE })).toHaveCount(0);
    await expect(save(page)).toBeDisabled();
    await noSideScroll(page);

    await row(page, "Namn").getByRole("radio", { name: CHANGE }).check();
    await expect(plan(page)).toContainText(
      "Svara först på vad som gäller för födelsedatum.",
    );
    await expect(save(page)).toBeDisabled();
    await date.getByRole("radio", { name: WRONG }).check();
    await expect(plan(page)).toContainText(
      "Namnet ändras från Runa till Fårö Runa.",
    );
    await expect(plan(page)).toContainText(
      "Födelsedatum markeras som fel på intyget: där står 2020-01-01.",
    );
    await noSideScroll(page);
    await page.screenshot({ path: info.outputPath("fore.png") });
    await save(page).click();
    await expect(page.getByText(/är sparad\./)).toBeVisible();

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
    const name = row(page, "Namn");
    await expect(name.getByRole("radio", { name: CHANGE })).toHaveCount(0);
    await expect(name).toContainText("Du får inte ändra det här i Stamboken.");

    // the photo says 210101
    const date = row(page, "Födelsedatum");
    await date.getByRole("radio", { name: WRONG }).check();
    await date.getByRole("button", { name: "Rätta i tabellen" }).click();
    await expect(field(page, "Födelsedatum")).toBeFocused();
    await expect(field(page, "Födelsedatum")).toBeInViewport();
    await field(page, "Födelsedatum").fill("2021-01-01");
    await expect(date).toContainText("2021-01-01");
    await expect(date.getByRole("radio", { name: WRONG })).not.toBeChecked();
    await date.getByRole("radio", { name: WRONG }).check();

    // the question is only about the name
    await name.getByRole("radio", { name: UNSURE }).check();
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

    await name
      .getByRole("radio", { name: /^Stamboken stämmer: fotot/ })
      .check();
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

  test(`a new rabbit's farfar is asked about at once, and a wrong paper waits for a corrected one, at ${width} px`, async ({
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
    const farfar = row(page, "Farfar");
    await expect(farfar).toContainText(`${herd}-1911 Stamfar`);
    await expect(farfar).toContainText(`${herd}-2011 Gustav`);
    await expect(field(page, "Far")).toHaveValue(`${herd}-2211`);
    await expect(save(page)).toBeDisabled();
    await noSideScroll(page);

    await farfar.getByRole("radio", { name: UNSURE }).check();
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

    // #832: the paper is wrong, so the rabbit waits for a corrected one
    await field(page, "Färg").selectOption({ index: 1 });
    await farfar.getByRole("radio", { name: WRONG }).check();
    const form = page.locator("form").filter({ has: save(page) });
    const why = form.getByText(/^Intyget är fel för farfar\./);
    await expect(why).toContainText(
      "Nästa steg: fråga uppfödaren om ett rättat intyg och ett nytt foto.",
    );
    await expect(save(page)).toBeDisabled();
    await expect(plan(page)).toHaveCount(0);
    // misread, not wrong: it can be saved
    await farfar.getByRole("radio", { name: MISREAD }).check();
    await expect(save(page)).toBeEnabled();
    await expect(why).toHaveCount(0);
    await farfar.getByRole("radio", { name: WRONG }).check();
    await expect(save(page)).toBeDisabled();
    await save(page).scrollIntoViewIfNeeded();
    await noSideScroll(page);
    await page.screenshot({ path: info.outputPath("fel-intyg.png") });
    await form
      .getByRole("button", {
        name: "Skriv till uppfödaren att pappret behöver rättas",
      })
      .click();
    await expect(
      page.getByRole("textbox", {
        name: `Det här blir ett mejl till innehavaren av ${herd}`,
      }),
    ).toHaveValue(
      `Hej! Pappersintyget för ${rabbit} har fel uppgifter och behöver rättas innan vi kan lägga in kaninen i Stamboken:\n` +
        `- Farfar: på intyget ${herd}-1911, i Stamboken ${herd}-2011 Gustav\n` +
        "Rätta intyget och svara på det här mejlet med ett nytt foto av det rättade intyget.",
    );
    await page.getByRole("button", { name: "Skicka mejlet" }).click();
    await expect(
      page.getByText(`Väntar på svar från ${herd}`).first(),
    ).toBeVisible();
    await expect(save(page)).toBeDisabled();
    await expect(why).not.toContainText("Nästa steg");
    expect(
      (await page.request.get(`/api/v2/individual/${rabbit}`)).status(),
    ).toBe(404);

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
    await expect(farfar).toBeVisible(); // the old photo, still first
    await page.getByRole("button", { name: "Avfärda", exact: true }).click();
    await page.getByRole("button", { name: /^2\b/ }).click();
    await expect(farfar).toHaveCount(0);
    await field(page, "Individnummer på pappret").fill(rabbit);
    await field(page, "Färg").selectOption({ index: 1 });
    await expect(plan(page)).toContainText(`registreras som ${rabbit}`);
    await save(page).click();
    await expect(page.getByText(/är sparad\./)).toBeVisible();
    expect((await rabbitOf(page, rabbit)).number).toBe(rabbit);
  });

  test(`a farfar one digit from Stamboken's is asked about too, and an older tab cannot save past the letter, at ${width} px`, async ({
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
      await expect(row(tab, "Farfar")).toContainText(
        read.replace("-2011", " 20 11"),
      );
      await expect(row(tab, "Farfar")).toContainText(`${herd}-2011 Gustav`);
      await field(tab, "Individnummer på pappret").fill(rabbit);
      await field(tab, "Färg").selectOption({ index: 1 });
    };
    // the same case in another tab, where the photo is said to be misread
    const older = await page.context().newPage();
    await open(older);
    await row(older, "Farfar").getByRole("radio", { name: MISREAD }).check();
    await expect(save(older)).toBeEnabled();

    await open(page);
    await expect(save(page)).toBeDisabled();
    await row(page, "Farfar").getByRole("radio", { name: WRONG }).check();
    await expect(save(page)).toBeDisabled();
    await noSideScroll(page);
    await page
      .getByRole("button", {
        name: "Skriv till uppfödaren att pappret behöver rättas",
      })
      .click();
    await expect(
      page.getByRole("textbox", { name: /^Din fråga|Svaret hamnar/ }),
    ).toHaveValue(
      new RegExp(`Farfar: på intyget ${read}, i Stamboken ${herd}-2011 Gustav`),
    );
    await page.getByRole("button", { name: "Skicka mejlet" }).click();
    await expect(
      page.getByText(`Väntar på svar från ${herd}`).first(),
    ).toBeVisible();
    await page.getByRole("button", { name: "Arbeta vidare" }).first().click();
    await expect(page.getByText(`Väntar på svar från ${herd}`)).toHaveCount(0);

    await save(older).click();
    await expect(
      older.getByText(/Uppfödaren är ombedd att rätta intyget/).first(),
    ).toBeVisible();
    // the refusal has reloaded the case: the old answer is asked for again, and Spara is locked until it is given
    await expect(
      row(older, "Farfar").getByRole("radio", { name: MISREAD }),
    ).not.toBeChecked();
    await expect(save(older)).toBeDisabled();
    expect(
      (await page.request.get(`/api/v2/individual/${rabbit}`)).status(),
    ).toBe(404);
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
    const farfar = row(page, "Farfar");
    await expect(farfar).toContainText(`${herd} 19 11 Stamfar`);
    await farfar.getByRole("radio", { name: UNSURE }).check();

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
    await expect(field(page, "Individnummer på pappret")).toHaveValue(
      `${right}-2511`,
    );
    await expect(farfar.getByRole("radio", { name: UNSURE })).not.toBeChecked(); // the photo's was another rabbit
    await farfar.getByRole("radio", { name: UNSURE }).check();
    await write.click();
    const letter = page.getByRole("textbox", {
      name: `Det här blir ett mejl till innehavaren av ${right}`,
    });
    await expect(letter).toHaveValue(new RegExp(`för ${right}-2511 i `));
    await noSideScroll(page);

    // the handler's own text is not replaced, and not sent, before they say so
    await letter.fill("Min egen text");
    await field(page, "Farfar").fill(`${herd}-1912`);
    await farfar.getByRole("radio", { name: UNSURE }).check();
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
      await field(page, "Individnummer i Stamboken").fill(rabbit);
      await field(page, "Individnummer på pappret").fill(rabbit);
      await expect(row(page, "Namn")).toContainText("Fårö Runa");
      await field(page, "Namn").fill("Runa Ändrad");
      await expect(row(page, "Namn")).toContainText("Runa Ändrad");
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
      await row(page, "Namn").getByRole("radio", { name: CHANGE }).check();
      await row(page, "Födelsedatum")
        .getByRole("radio", { name: WRONG })
        .check();
      await save(page).click();
      await expect(page.getByText(/är sparad\./)).toBeVisible();
      expect((await rabbitOf(page, rabbit)).name).toBe("Runa Ändrad");
    });
