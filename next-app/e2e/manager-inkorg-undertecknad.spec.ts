import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test, expect, type Browser, type Page } from "../e2e-shared/test";
import { TEST_USERS, type TestRole } from "../e2e-shared/auth";
import { answer } from "./inkorg-rows";

// #734: the seller signed the sale on the paper certificate, so any handler registers it at once in the inbox.
// For a local run, name the test API in E2E_API_CONTAINER.
const container = process.env.E2E_API_CONTAINER ?? "test-api";
test.skip(
  process.env.GITHUB_ACTIONS !== "true" && !process.env.E2E_API_CONTAINER,
  "needs the API's container",
);

test.afterEach(async ({ browser }) => {
  await Promise.all(browser.contexts().map((c) => c.close()));
});

const QUESTION = /^Har säljaren, G\d+, undertecknat försäljningen till G\d+/;
const YES = "Ja, registrera försäljningen nu";
const NO = "Nej eller osäkert, fråga säljaren först";

type Case = {
  user: string;
  format?: string;
  outside?: boolean;
  saved?: boolean;
  documents?: number;
};
type Made = {
  item: number;
  documents: number[];
  rabbits: string[];
  certificates: string[];
  seller: string;
  buyer: string;
};

function fixture(argument: Case): Made {
  const output = execFileSync(
    "docker",
    ["exec", "-i", container, "python3", "-", JSON.stringify(argument)],
    {
      input: readFileSync(new URL("fixtures/salt_intyg.py", import.meta.url)),
      encoding: "utf8",
    },
  );
  return JSON.parse(output.trim().split("\n").at(-1)!); // the app logs to stdout too
}

async function signedIn(
  browser: Browser,
  baseURL: string,
  role: TestRole,
  width = 1280,
) {
  const context = await browser.newContext({
    baseURL,
    viewport: { width, height: 900 },
    storageState: { cookies: [], origins: [] },
  });
  const login = await context.request.post("/api/login", {
    data: TEST_USERS[role],
  });
  expect(login.ok(), await login.text()).toBeTruthy();
  return context.newPage();
}

const box = (page: Page) =>
  page.getByRole("form", { name: "Försäljningsbegäran" });
const register = (page: Page) =>
  box(page).getByRole("button", { name: "Registrera försäljningen" });
const ask = (page: Page) =>
  box(page).getByRole("button", { name: "Skicka försäljningsbegäran" });
const question = (page: Page) =>
  box(page).getByRole("group", { name: QUESTION });

async function open(page: Page, item: number) {
  await page.goto(`/stamboken/inkorg/${item}`);
  await page.waitForLoadState("networkidle"); // a click before the page is hydrated does nothing
}

/** The date field's sections: typed as a member would. */
async function saleDate(page: Page, value: string) {
  await box(page).getByRole("spinbutton").first().click();
  await page.keyboard.type(value.replaceAll("-", ""));
}

const yesterday = () =>
  new Date(Date.now() - 86_400_000).toLocaleDateString("sv-SE");

for (const width of [375, 1280])
  for (const role of ["helper", "manager"] as const)
    test(`${role} registers a sale the seller signed, at ${width} px`, async ({
      browser,
      baseURL,
    }, info) => {
      const made = fixture({ user: TEST_USERS[role].username });
      const page = await signedIn(browser, baseURL!, role, width);
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await open(page, made.item);

      for (const name of [YES, NO])
        await expect(page.getByRole("radio", { name })).not.toBeChecked();
      await saleDate(page, yesterday());
      await expect(ask(page)).toBeDisabled();
      await page.getByRole("radio", { name: NO }).check();
      await expect(ask(page)).toBeEnabled();
      await page.getByRole("radio", { name: YES }).check();
      await expect(ask(page)).toHaveCount(0);
      await expect(register(page)).toBeEnabled();
      await box(page).scrollIntoViewIfNeeded();
      await page.screenshot({ path: info.outputPath("fore.png") });
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
      await register(page).click();
      await expect(
        page.getByText("Inlagt, maskning kvar").first(),
      ).toBeVisible();

      await page.reload();
      await expect(box(page)).toHaveCount(0);
      const history = page.getByText(
        /Handläggaren angav att säljaren har undertecknat försäljningen på intyget/,
      );
      await expect(history).toBeAttached();
      await expect(
        page.getByText("Försäljningen är registrerad.", { exact: true }),
      ).toBeVisible();
      await page.screenshot({
        path: info.outputPath("efter.png"),
        fullPage: true,
      });
      const rabbit = await page.request.get(
        `/api/individual/${made.rabbits[0]}`,
      );
      expect((await rabbit.json()).herd.herd).toBe(made.buyer);
      expect(errors).toEqual([]);
    });

test("a saved certificate with its masking confirmed registers the sale and closes the case", async ({
  browser,
  baseURL,
}) => {
  const made = fixture({ user: TEST_USERS.helper.username, saved: true });
  const page = await signedIn(browser, baseURL!, "helper");
  await open(page, made.item);
  await saleDate(page, yesterday());
  await page.getByRole("radio", { name: YES }).check();
  await register(page).click();
  await expect(async () => {
    const item = await (
      await page.request.get(`/api/v2/inkorg/${made.item}`)
    ).json();
    expect(item.state).toBe("klar");
    expect(item.documents[0].status).toBe("klar");
    expect(item.documents[0].has_copy).toBe(true);
  }).toPass();
});

test("without a signature the seller is asked, and the case waits", async ({
  browser,
  baseURL,
}) => {
  const made = fixture({ user: TEST_USERS.helper.username });
  const page = await signedIn(browser, baseURL!, "helper");
  await open(page, made.item);
  await saleDate(page, yesterday());
  await page.getByRole("radio", { name: NO }).check();
  await ask(page).click();
  await expect(
    page.getByText(
      `En försäljningsbegäran till ${made.seller} väntar på svar.`,
    ),
  ).toBeVisible();
  // sent by mistake: the same box tells the way to register it
  await expect(
    page.getByText(/dra tillbaka begäran och registrera försäljningen direkt/),
  ).toBeVisible();
});

for (const [name, given] of [
  ["a digital certificate", { format: "digitalt_v2" }],
  ["the new paper certificate", { format: "intyg_b" }],
  ["a rabbit outside the genebank", { outside: true }],
] as const)
  test(`${name} gets no question about the signature`, async ({
    browser,
    baseURL,
  }) => {
    const made = fixture({ user: TEST_USERS.helper.username, ...given });
    const page = await signedIn(browser, baseURL!, "helper");
    await open(page, made.item);
    await expect(ask(page)).toBeVisible();
    await expect(question(page)).toHaveCount(0);
  });

test("a row that differs is decided before the sale is registered", async ({
  browser,
  baseURL,
}) => {
  const made = fixture({ user: TEST_USERS.helper.username });
  const page = await signedIn(browser, baseURL!, "helper");
  await open(page, made.item);
  await saleDate(page, yesterday());
  await page.getByRole("radio", { name: YES }).check();
  await expect(register(page)).toBeEnabled();
  await page.getByLabel("Antal födda", { exact: true }).fill("7");
  await expect(register(page)).toBeDisabled();
  // the row is raised once the field is left
  await page.getByLabel("Antal födda", { exact: true }).blur();
  await answer(page, "Antal födda", /^Stamboken stämmer: fotot lästes fel/);
  await expect(register(page)).toBeEnabled();
  // #870: or the paper is wrong, and it is saved as such before the sale
  await answer(page, "Antal födda", "Stamboken stämmer: intyget är fel");
  await expect(register(page)).toHaveCount(0);
  await page
    .getByRole("button", { name: "Spara intyget på kaninen först" })
    .click();
  await expect(page.getByText("Intyget är fel: där står 7.")).toBeVisible(); // the answer comes along
  await page
    .getByLabel("Intygsnummer", { exact: true })
    .fill(made.certificates[0]);
  await page
    .getByLabel("Individnummer på pappret", { exact: true })
    .fill(made.rabbits[0]);
  await page.getByRole("button", { name: "Spara och nästa" }).click();
  await expect(page.getByText(/är sparad/).first()).toBeVisible({
    timeout: 15_000,
  });
  await open(page, made.item);
  await expect(
    page.getByRole("heading", { name: "Väntar på ett rättat intyg" }),
  ).toBeVisible();
  await saleDate(page, yesterday());
  await page.getByRole("radio", { name: YES }).check();
  await register(page).click();
  await expect(box(page)).toHaveCount(0, { timeout: 15_000 });
  // nothing to register while it waits, so what is known of the case is not folded
  await page.getByText(/^Historik/).click();
  await expect(
    page.getByText(/Intyget är fel: antal födda \(där står 7\)/),
  ).toBeVisible();
  await expect(page.getByText(/Försäljning registrerad direkt/)).toBeVisible();
});

test("a sale date before the rabbit was born is refused with the reason", async ({
  browser,
  baseURL,
}) => {
  const made = fixture({ user: TEST_USERS.helper.username });
  const page = await signedIn(browser, baseURL!, "helper");
  await open(page, made.item);
  await saleDate(page, `${new Date().getFullYear() - 1}-04-01`);
  await page.getByRole("radio", { name: YES }).check();
  await register(page).click();
  await expect(box(page).getByRole("alert")).toContainText("43 dagar");
});

test("the second certificate is registered while the case waits for the first", async ({
  browser,
  baseURL,
}) => {
  const made = fixture({ user: TEST_USERS.helper.username, documents: 2 });
  const page = await signedIn(browser, baseURL!, "helper");
  const send = (i: number, signed: boolean) =>
    page.request.post(`/api/v2/inkorg/${made.item}/forsaljningsbegaran`, {
      data: {
        document: made.documents[i],
        number: made.rabbits[i],
        seller: made.seller,
        buyer: made.buyer,
        sale_date: yesterday(),
        signed,
      },
    });
  expect((await send(0, false)).status()).toBe(201);
  const second = await send(1, true);
  expect(second.status(), await second.text()).toBe(201);
  expect((await second.json()).state).toBe("godkand");
});

test("a member without the inbox reaches neither the page nor the API", async ({
  browser,
  baseURL,
}) => {
  const made = fixture({ user: TEST_USERS.helper.username });
  const page = await signedIn(browser, baseURL!, "owner");
  await page.goto(`/stamboken/inkorg/${made.item}`);
  await expect(box(page)).toHaveCount(0);
  const refused = await page.request.post(
    `/api/v2/inkorg/${made.item}/forsaljningsbegaran`,
    {
      data: {
        document: made.documents[0],
        number: made.rabbits[0],
        seller: made.seller,
        buyer: made.buyer,
        sale_date: yesterday(),
        signed: true,
      },
    },
  );
  expect(refused.status()).toBe(403);
});
