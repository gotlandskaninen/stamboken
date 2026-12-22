import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { loginInline } from "../e2e-shared/auth";
import { answerFirstLitter } from "../e2e-shared/firstLitter";

// #355: a doe sold pregnant. For a local run, name the container of a CI-style test API in E2E_API_CONTAINER.
const container = process.env.E2E_API_CONTAINER ?? "test-api";
test.skip(
  process.env.GITHUB_ACTIONS !== "true" && !process.env.E2E_API_CONTAINER,
  "Requires the CI test API",
);
test.use({ storageState: { cookies: [], origins: [] } });

const BREEDING = "/stamboken/min-besattning?tab=breeding";

const daysAgo = (days: number) =>
  new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);

type Account = { herd: string; username: string; password: string };

function fixture(): {
  seller: Account;
  buyer: Account;
  doe: string;
  buck: string;
} {
  const result = execFileSync(
    "docker",
    ["exec", "-i", container, "python3", "-"],
    {
      input: readFileSync(new URL("fixtures/draktig_hona.py", import.meta.url)),
      encoding: "utf8",
    },
  );
  return JSON.parse(result.trim().split("\n").at(-1)!); // the app logs to stdout too
}

async function pickParent(page: Page, label: RegExp, number: string) {
  await page.getByRole("combobox", { name: label }).fill(number);
  await page.getByRole("option").filter({ hasText: number }).click();
}

async function typeDate(page: Page, label: RegExp, isoDate: string) {
  const group = page.getByRole("group", { name: label });
  await group.locator('[data-sectionindex="0"]').click();
  await group.pressSequentially(isoDate.replace(/-/g, ""));
  await group.press("Tab");
}

test("köparens kull läggs på säljarens parning", async ({ page, context }) => {
  test.setTimeout(180_000);
  const { seller, buyer, doe, buck } = fixture();
  const [mated, sold, born] = [daysAgo(41), daysAgo(20), daysAgo(10)];
  const cards = page.getByTestId("breeding-card").filter({ hasText: doe });

  await test.step("Säljaren registrerar parningen", async () => {
    await loginInline(page, context, seller);
    await page.goto(BREEDING, { waitUntil: "domcontentloaded" });
    await page
      .getByRole("button", { name: /ny parning/i })
      .click({ timeout: 60_000 });
    await pickParent(page, /^Mor/, doe);
    await pickParent(page, /^Far/, buck);
    await typeDate(page, /Parningsdatum/, mated);
    await page.getByRole("button", { name: "Registrera parning" }).click();
    await expect(page.getByText("Parning registrerad!")).toBeVisible();
    await expect(cards).toHaveCount(1);
  });

  await test.step("Säljaren säljer honan", async () => {
    await page.goto(`/stamboken/individ/${doe}`);
    const sell = page.getByRole("menuitem", { name: "Sälj individ" });
    await expect(async () => {
      await page.getByRole("button", { name: "Fler åtgärder" }).click();
      await expect(sell).toBeVisible({ timeout: 2000 });
    }).toPass();
    await sell.click();
    await page
      .getByRole("combobox", { name: "Ny besättning" })
      .fill(buyer.herd);
    await page.getByRole("option", { name: buyer.herd }).click();
    await typeDate(page, /Säljdatum/, sold);
    await page.getByRole("checkbox", { name: /^Jag har tagit del/ }).check();
    await page.getByRole("button", { name: "Bekräfta försäljning" }).click();
    await expect(
      page.getByRole("button", { name: "Bekräfta försäljning" }),
    ).toBeHidden({ timeout: 30_000 });
  });

  await test.step("Köparen registrerar kullen", async () => {
    await loginInline(page, context, buyer);
    await page.goto(BREEDING, { waitUntil: "domcontentloaded" });
    await page
      .getByRole("button", { name: "+ Ny kull" })
      .click({ timeout: 60_000 });
    await expect(cards).toHaveCount(0);
    await pickParent(page, /^Mor/, doe);
    await pickParent(page, /^Far/, buck);
    await typeDate(page, /Födelsedatum/, born);
    await page.getByLabel("Antal födda").fill("5");
    const save = page.getByRole("button", { name: "Registrera kull" });
    await answerFirstLitter(page, save);
    await save.click();
    await expect(page.getByText("Kull registrerad!")).toBeVisible({
      timeout: 30_000,
    });
  });

  await test.step("Kullen ligger hos köparen, på säljarens parning", async () => {
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(cards).toHaveCount(1, { timeout: 60_000 });
    await expect(cards).toContainText(`Född ${born}`);
    await cards.getByRole("button", { name: "Detaljer" }).click();
    await expect(cards).toContainText(mated);
    await expect(cards).toContainText(
      `Parad i besättning ${seller.herd} före flytten.`,
    );
  });

  await test.step("Säljaren har ingen parning kvar", async () => {
    await loginInline(page, context, seller);
    await page.goto(BREEDING, { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("button", { name: "+ Ny kull" })).toBeVisible({
      timeout: 60_000,
    });
    await expect(page.getByText("Laddar…")).toBeHidden();
    await expect(cards).toHaveCount(0);
  });
});
