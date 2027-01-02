import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test, expect, type Page } from "../e2e-shared/test";
import { loginInline, TEST_USERS } from "../e2e-shared/auth";

// #931: the kullista has 5 kits alive and the litter had 4 at 6 weeks. The save marks the one too many as dead, and says
// so first; kits that can be told apart are chosen from, and the breeder's undo takes the mark back.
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
  breeding: number;
  logins: string[];
};
const password = "fler-ungar";

function fixture(kits: true | "known", more = {}): Made {
  const output = execFileSync(
    "docker",
    [
      "exec",
      "-i",
      container,
      "python3",
      "-",
      JSON.stringify({
        user: TEST_USERS.manager.username,
        new: true,
        password,
        kits,
        ...more,
      }),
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

async function login(
  page: Page,
  baseURL: string,
  who: { username: string; password: string },
  width: number,
) {
  await page.setViewportSize({ width, height: 900 });
  await loginInline(page, page.context(), who);
  await page
    .context()
    .addCookies([{ name: "sb_mode", value: "prod", url: baseURL }]);
}

async function openItem(page: Page, made: Made) {
  await page.goto(`/stamboken/inkorg/${made.item}`);
  const colour = page.getByLabel("Färg", { exact: true });
  await expect(async () => {
    await colour.selectOption({ index: 1 }); // chosen before the page is hydrated is lost
    await expect(plan(page)).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: 30000 });
}

const noSideScroll = async (page: Page) =>
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(page.viewportSize()!.width);
const fates = async (page: Page, { breeding }: Made) => {
  const answer = await page.request.get(`/api/v2/breeding/${breeding}/roster`);
  return (await answer.json()).roster.map((row: { fate: string }) => row.fate);
};
const plan = (page: Page) =>
  page.getByRole("region", { name: "När du sparar" });
const save = (page: Page) =>
  page.getByRole("button", { name: "Spara och nästa", exact: true });
const which = (page: Page) =>
  page.getByRole("group", { name: "Vilken unge är död?" });
const ONE =
  "1 unge i kullistan markeras som död, så att kullen har 4 levande efter 6 veckor.";

for (const width of [375, 1280]) {
  test(`the last empty row is marked with the certificate, at ${width} px`, async ({
    page,
    baseURL,
  }, info) => {
    const made = fixture(true, { unreachable: true });
    await login(page, baseURL!, TEST_USERS.manager, width);
    await openItem(page, made);
    await expect(plan(page)).toContainText(ONE);
    await expect(which(page)).toHaveCount(0);
    await plan(page).scrollIntoViewIfNeeded();
    await noSideScroll(page);
    await page.screenshot({ path: info.outputPath("tomma-rader.png") });
    await save(page).click();
    await expect(page.getByText(/är sparad\./)).toBeVisible();
    await expect(
      page.getByText(`besättningen ${made.herd} har ingen e-postadress`),
    ).toBeVisible();
    expect(await fates(page, made)).toEqual([
      "registered",
      "undecided",
      "undecided",
      "undecided",
      "died",
    ]);
  });

  test(`kits that can be told apart are chosen from, or asked about, at ${width} px`, async ({
    page,
    baseURL,
  }, info) => {
    const made = fixture("known");
    await login(page, baseURL!, TEST_USERS.manager, width);
    await openItem(page, made);
    await expect(which(page)).toBeVisible();
    await expect(save(page)).toBeDisabled();

    await which(page).getByLabel("Vet inte: fråga uppfödaren").check();
    await expect(plan(page)).toContainText(
      "Du har svarat Vet inte om vilken unge som är död.",
    );
    await expect(save(page)).toBeDisabled();
    await which(page).scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath("vet-inte.png") });
    await which(page)
      .getByRole("button", { name: "Skriv frågan till uppfödaren" })
      .click();
    const letter = page
      .getByRole("textbox")
      .filter({ hasText: "Vilken av de här ungarna är död?" });
    await expect(letter).toHaveValue(
      new RegExp(
        `- Unge 2 \\(${made.herd}-2512\\): hane, gul\n- Unge 3 \\(${made.herd}-2513\\): hona, viltgrå`,
      ),
    );
    await letter.scrollIntoViewIfNeeded();
    await noSideScroll(page);
    await page.screenshot({ path: info.outputPath("brevet.png") });

    await which(page)
      .getByLabel(/^Unge 3 /)
      .check();
    await expect(letter).toHaveCount(0);
    await expect(plan(page)).toContainText(
      "Unge 3 i kullistan markeras som död, så att kullen har 4 levande efter 6 veckor.",
    );
    // another count: the kit is chosen anew, also when the count is put back
    const count = page.getByLabel("Levande efter 6 veckor", { exact: true });
    // another count than Stamboken's is answered first, and the kit is chosen anew
    await count.fill("3");
    await expect(plan(page)).toContainText(
      "Svara först på vad som gäller för levande efter 6 veckor.",
    );
    await expect(which(page)).toHaveCount(0);
    await expect(save(page)).toBeDisabled();
    await page
      .getByRole("button", {
        name: "Samma som Stamboken: Levande efter 6 veckor",
      })
      .click();
    await expect(which(page).getByLabel(/^Unge 3 /)).not.toBeChecked();
    await expect(save(page)).toBeDisabled();
    await which(page)
      .getByLabel(/^Unge 3 /)
      .check();
    await expect(plan(page)).toContainText("Unge 3 i kullistan markeras");
    await save(page).click();
    await expect(page.getByText(/är sparad\./)).toBeVisible();
    expect(await fates(page, made)).toEqual([
      "registered",
      "undecided",
      "died",
      "undecided",
      "undecided",
    ]);
  });

  test(`the breeder is told at the first press, and the undo takes it back, at ${width} px`, async ({
    page,
    baseURL,
  }, info) => {
    test.setTimeout(120000);
    const made = fixture("known");
    await login(page, baseURL!, { username: made.logins[0], password }, width);
    // the link in the mail to the breeder opens the litter
    await page.goto(
      `/stamboken/min-besattning?herd=${made.herd}&tab=breeding&breeding=${made.breeding}`,
    );
    const card = page
      .getByTestId("breeding-card")
      .filter({ hasText: "Född 2025-05-20" });
    await expect(card.getByTestId("kit-row")).toHaveCount(5);
    await expect(card).toContainText(
      "Markera 1 kanin som död här, eller när du registrerar nästa kanin.",
    );
    await page.screenshot({ path: info.outputPath("kullistan.png") });
    const register = { name: "Registrera", exact: true };
    await card
      .getByTestId("kit-row")
      .first()
      .getByRole("button", register)
      .click();
    const dialog = page.getByRole("dialog", { name: /Registrera unge/ });
    await dialog.getByRole("combobox", { name: /^Färg/ }).fill("Viltgrå");
    await page
      .getByRole("option", { name: /Viltgrå(\s|$)/ })
      .first()
      .click();
    await dialog.getByRole("button", register).click();
    await expect(which(page)).toBeVisible();
    await expect(which(page)).toContainText(
      "Inget är sparat än. Välj och tryck på Registrera igen.",
    );
    await expect(which(page)).not.toContainText("Vet inte");
    await expect(dialog.getByRole("button", register)).toBeDisabled();
    // the whole line is the target, not only the button
    const row = which(page).locator("label", { hasText: "Unge 4 " });
    const { width: wide, height } = (await row.boundingBox())!;
    expect(height).toBeGreaterThanOrEqual(44);
    await row.click({ position: { x: wide - 4, y: height / 2 } });
    await expect(which(page).getByLabel(/^Unge 4 /)).toBeChecked();
    await noSideScroll(page);
    await page.screenshot({ path: info.outputPath("registrera.png") });
    expect(await fates(page, made)).not.toContain("died");
    await dialog.getByRole("button", register).click();
    await expect(
      dialog.getByText(`Kanin registrerad som ${made.herd}-2511`),
    ).toBeVisible({ timeout: 30000 });
    expect((await fates(page, made))[3]).toBe("died");

    await dialog.getByRole("button", { name: "Ångra" }).click();
    const undo = page.getByRole("dialog", { name: "Ångra registreringen?" });
    await expect(undo).toContainText(
      "1 unge i kullistan som markerades som död blir levande igen.",
    );
    await page.screenshot({ path: info.outputPath("angra.png") });
    await undo.getByRole("button", { name: "Ångra", exact: true }).click();
    await expect
      .poll(() => fates(page, made))
      .toEqual(Array(5).fill("undecided"));
  });
}
