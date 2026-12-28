import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  test,
  expect,
  type Browser,
  type Locator,
  type Page,
  type TestInfo,
} from "@playwright/test";
import { TEST_USERS } from "../e2e-shared/auth";

// #761: a certificate without a sale date. The inbox's handler asks the seller without one, and the seller gives it.
// Genbanksansvarig gives it only when the request has gone to them, as after the seller's no.
// For a local run, name the test API in E2E_API_CONTAINER.
const container = process.env.E2E_API_CONTAINER ?? "test-api";
test.skip(
  process.env.GITHUB_ACTIONS !== "true" && !process.env.E2E_API_CONTAINER,
  "needs the API's container",
);

test.afterEach(async ({ browser }) => {
  await Promise.all(browser.contexts().map((c) => c.close()));
});

type Credentials = { username: string; password: string };
type Made = {
  item: number;
  documents: number[];
  rabbits: string[];
  seller: string;
  buyer: string;
  seller_user: string;
  buyer_user: string;
};

/** A case `user` holds, with a member's photo of a certificate; the seller and the buyer may log in. */
function made(user: string) {
  const password = randomUUID();
  const output = execFileSync(
    "docker",
    [
      "exec",
      "-i",
      container,
      "python3",
      "-",
      JSON.stringify({ user, password }),
    ],
    {
      input: readFileSync(new URL("fixtures/salt_intyg.py", import.meta.url)),
      encoding: "utf8",
    },
  );
  const found: Made = JSON.parse(output.trim().split("\n").at(-1)!); // the app logs to stdout too
  return {
    ...found,
    rabbit: found.rabbits[0],
    asSeller: { username: found.seller_user, password },
    asBuyer: { username: found.buyer_user, password },
  };
}

async function signedIn(
  browser: Browser,
  baseURL: string,
  data: Credentials,
  width: number,
) {
  const context = await browser.newContext({
    baseURL,
    viewport: { width, height: width === 375 ? 812 : 900 },
    storageState: { cookies: [], origins: [] },
  });
  const login = await context.request.post("/api/login", { data });
  expect(login.ok(), await login.text()).toBeTruthy();
  return context.newPage();
}

async function open(page: Page, path: string) {
  await page.goto(path);
  await page.waitForLoadState("networkidle");
}

/** The dialog `button` opens. A click before the page is hydrated does nothing, so it is tried again. */
async function dialogFrom(page: Page, button: Locator) {
  const dialog = page.getByRole("dialog");
  await expect(async () => {
    if (!(await dialog.isVisible())) await button.click({ timeout: 2000 });
    await expect(dialog).toBeVisible({ timeout: 2000 });
  }).toPass();
  return dialog;
}

/** A picture of the state for the PR's checklist; nothing on it may be wider than the screen. */
async function shot(page: Page, info: TestInfo, name: string) {
  await page.screenshot({
    path: info.outputPath(`${name}.png`),
    fullPage: true,
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
    name,
  ).toBe(true);
}

/** The date field's sections, typed as a member would. */
async function saleDate(page: Page, within: Locator, value: string) {
  await within.getByRole("spinbutton").first().click();
  await page.keyboard.type(value.replaceAll("-", ""));
}

const yesterday = () =>
  new Date(Date.now() - 86_400_000).toLocaleDateString("sv-SE");

const UNKNOWN = "Datumet är okänt";
const holder = async (page: Page, rabbit: string) =>
  (await (await page.request.get(`/api/individual/${rabbit}`)).json()).herd
    .herd;

/** The handler sends the request without a date; the id of the request. */
async function send(page: Page, item: number, info: TestInfo) {
  await open(page, `/stamboken/inkorg/${item}`);
  const box = page.getByRole("form", { name: "Försäljningsbegäran" });
  await expect(box.getByRole("checkbox", { name: UNKNOWN })).toHaveCount(0);
  await expect(async () => {
    await box
      .getByRole("radio", { name: "Ja, registrera försäljningen nu" })
      .check({ timeout: 2000 }); // undone when the page is hydrated after it
  }).toPass();
  await expect(box.getByRole("checkbox", { name: UNKNOWN })).toHaveCount(0); // registered at once: always dated
  await box
    .getByRole("radio", { name: "Nej eller osäkert, fråga säljaren först" })
    .check();
  const ask = box.getByRole("button", { name: "Skicka försäljningsbegäran" });
  await expect(ask).toBeDisabled();
  await box.getByRole("checkbox", { name: UNKNOWN }).check();
  await expect(box.getByRole("spinbutton")).toHaveCount(0);
  await shot(page, info, "1-handlaggaren-skickar");
  const sent = page.waitForResponse(
    (r) => r.request().method() === "POST" && r.url().includes("/inkorg/"),
  );
  await ask.click();
  await sent;
  await expect(
    page.getByText(/väntar på svar\. Säljdatumet är okänt\./),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByText(/väntar på svar\. Säljdatumet är okänt\./),
  ).toBeVisible();
  await shot(page, info, "2-arendet-vantar");
}

/** The seller's row under Att göra, opened. */
async function answer(page: Page, rabbit: string, info: TestInfo) {
  await open(page, "/stamboken/min-besattning");
  const row = page.getByRole("button", {
    name: `ber dig godkänna försäljningen av ${rabbit} Kanel 1. Säljdatumet är okänt.`,
  });
  const dialog = await dialogFrom(page, row);
  await expect(
    dialog.getByRole("button", { name: "Godkänn försäljningen" }),
  ).toBeDisabled();
  await shot(page, info, "3-saljaren-fragas");
  return dialog;
}

for (const width of [375, 1280]) {
  test(`the seller gives the date the certificate lacks, at ${width} px`, async ({
    browser,
    baseURL,
  }, info) => {
    const sale = made(TEST_USERS.helper.username);
    const helper = await signedIn(browser, baseURL!, TEST_USERS.helper, width);
    await send(helper, sale.item, info);

    const buyer = await signedIn(browser, baseURL!, sale.asBuyer, width);
    await open(buyer, "/stamboken/min-besattning");
    await expect(
      buyer.getByText(
        `${sale.rabbit} Kanel 1 från ${sale.seller}: väntar på svar från säljaren. Säljdatumet är okänt.`,
      ),
    ).toBeVisible();
    await shot(buyer, info, "2-koparen-vantar");

    const seller = await signedIn(browser, baseURL!, sale.asSeller, width);
    const errors: string[] = [];
    seller.on("pageerror", (e) => errors.push(e.message));
    await open(seller, "/stamboken/notiser");
    await expect(
      seller.getByText(
        /En köpare ber dig godkänna en försäljning\. Säljdatumet är okänt/,
      ),
    ).toBeVisible();
    const dialog = await answer(seller, sale.rabbit, info);
    const approve = dialog.getByRole("button", {
      name: "Godkänn försäljningen",
    });
    // the date's rules answer the seller, who may then correct it
    await saleDate(seller, dialog, `${new Date().getFullYear() - 1}-05-02`);
    await approve.click();
    await expect(dialog.getByText(/43 dagar efter födseln/)).toBeVisible();
    await shot(seller, info, "4-datumet-for-tidigt");
    await saleDate(seller, dialog, yesterday());
    await approve.click();
    await expect(dialog).toHaveCount(0);
    await seller.reload();
    await expect(seller.getByText(/ber dig godkänna/)).toHaveCount(0);

    await buyer.reload();
    await expect(
      buyer.getByText(/registrerad, kaninen står i din besättning\./),
    ).toBeVisible();
    await shot(buyer, info, "5-koparen-har-kaninen");
    expect(await holder(helper, sale.rabbit)).toBe(sale.buyer);
    expect(errors).toEqual([]);
  });

  test(`genbanksansvarig gives the date after the seller's no, at ${width} px`, async ({
    browser,
    baseURL,
  }, info) => {
    const sale = made(TEST_USERS.manager.username);
    const manager = await signedIn(
      browser,
      baseURL!,
      TEST_USERS.manager,
      width,
    );
    await send(manager, sale.item, info);

    const seller = await signedIn(browser, baseURL!, sale.asSeller, width);
    const dialog = await answer(seller, sale.rabbit, info);
    await expect(
      dialog.getByRole("button", { name: "Godkänn försäljningen" }),
    ).toBeDisabled();
    await expect(dialog.getByRole("button")).toHaveText([
      /^$/, // the date field's calendar
      "Avbryt",
      "Avvisa",
      "Godkänn försäljningen",
    ]); // no way to pass the date on
    await dialog.getByRole("button", { name: "Avvisa", exact: true }).click();
    await dialog.getByRole("textbox", { name: /Skäl/ }).fill("Inte såld än.");
    await dialog.getByRole("button", { name: "Avvisa begäran" }).click();
    await expect(dialog).toHaveCount(0);

    const title = `Försäljningsbegäran: ${sale.rabbit}`;
    await open(manager, "/stamboken/inkorg");
    await manager.getByRole("link", { name: title }).click();
    await manager.waitForLoadState("networkidle");
    await manager.getByRole("link", { name: "Öppna ärendet" }).click();
    await expect(
      manager.getByText(/Säljaren har avvisat begäran\./),
    ).toBeVisible();
    await expect(manager.getByText(/None|Invalid|null/)).toHaveCount(0);
    await shot(manager, info, "5-hos-genbanksansvarig");
    await manager.waitForLoadState("networkidle");
    const reply = await dialogFrom(
      manager,
      manager.getByRole("button", { name: "Svara i säljarens ställe" }),
    );
    const approve = reply.getByRole("button", {
      name: "Godkänn försäljningen",
    });
    await expect(approve).toBeDisabled();
    await saleDate(manager, reply, yesterday());
    await shot(manager, info, "6-genbanksansvarig-svarar");
    await approve.click();
    await expect(manager.getByText("Begäran är avgjord.")).toBeVisible();
    expect(await holder(manager, sale.rabbit)).toBe(sale.buyer);
  });

  test(`an undated sale is refused, at ${width} px`, async ({
    browser,
    baseURL,
  }, info) => {
    const sale = made(TEST_USERS.manager.username);
    const manager = await signedIn(
      browser,
      baseURL!,
      TEST_USERS.manager,
      width,
    );
    await send(manager, sale.item, info);
    const seller = await signedIn(browser, baseURL!, sale.asSeller, width);
    const reject = async (dialog: Locator, reason: string) => {
      await dialog.getByRole("button", { name: "Avvisa", exact: true }).click();
      await dialog.getByRole("textbox", { name: /Skäl/ }).fill(reason);
      await dialog.getByRole("button", { name: "Avvisa begäran" }).click();
      await expect(dialog).toHaveCount(0);
    };
    await reject(await answer(seller, sale.rabbit, info), "Inte såld.");

    // the case the request was sent from answers it too
    await open(manager, `/stamboken/inkorg/${sale.item}`);
    await expect(
      manager.getByText(/Säljarens skäl: Inte såld\./),
    ).toBeVisible();
    await shot(manager, info, "4-genbanksansvarig-ser-skalet");
    await reject(
      await dialogFrom(
        manager,
        manager.getByRole("button", { name: "Svara i säljarens ställe" }),
      ),
      "Kaninen är inte såld.",
    );

    const buyer = await signedIn(browser, baseURL!, sale.asBuyer, width);
    await open(buyer, "/stamboken/min-besattning");
    await expect(
      buyer.getByText(/avvisad\. Skäl: Kaninen är inte såld\./),
    ).toBeVisible();
    await shot(buyer, info, "5-koparen-laser-skalet");
    expect(await holder(manager, sale.rabbit)).toBe(sale.seller);
  });
}

test("nobody but the seller answers for the date", async ({
  browser,
  baseURL,
}, info) => {
  const sale = made(TEST_USERS.helper.username);
  const helper = await signedIn(browser, baseURL!, TEST_USERS.helper, 1280);
  await send(helper, sale.item, info);
  const buyer = await signedIn(browser, baseURL!, sale.asBuyer, 1280);
  const { sent } = await (
    await buyer.request.get(`/api/v2/forsaljningsbegaran?herd=${sale.buyer}`)
  ).json();
  const url = `/api/v2/forsaljningsbegaran/${sent[0].id}`;
  const outsider = await signedIn(browser, baseURL!, TEST_USERS.empty, 1280);
  for (const [page, status] of [
    [buyer, 403],
    [helper, 404],
    [outsider, 404],
  ] as const) {
    const refused = await page.request.post(`${url}/godkann`, {
      data: { sale_date: yesterday() },
    });
    expect(refused.status(), await refused.text()).toBe(status);
  }
  // the case itself is the inbox's: a member without it sees none of it
  await outsider.goto(`/stamboken/inkorg/${sale.item}`);
  await expect(outsider.getByText(sale.rabbit)).toHaveCount(0);
  expect(await holder(helper, sale.rabbit)).toBe(sale.seller);
});
