import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test, expect } from "../e2e-shared/test";
import { loginInline, TEST_USERS } from "../e2e-shared/auth";
import { answer, writable } from "./inkorg-rows";

// #916: from the queue and from a case to the right page of the handbook.
// For a local run, name the test API in E2E_API_CONTAINER.
const container = process.env.E2E_API_CONTAINER ?? "test-api";
test.skip(
  process.env.GITHUB_ACTIONS !== "true" && !process.env.E2E_API_CONTAINER,
  "needs the API's container",
);

function fixture(user: string, variant = {}): { item: number; rabbit: string } {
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

for (const [role, width] of [
  ["helper", 375],
  ["manager", 1280],
] as const) {
  test(`${role} at ${width} px opens the handbook and keeps the form`, async ({
    page,
    baseURL,
  }) => {
    const made = fixture(TEST_USERS[role].username);
    await page.setViewportSize({ width, height: 900 });
    await loginInline(page, page.context(), TEST_USERS[role]);
    await page
      .context()
      .addCookies([{ name: "sb_mode", value: "prod", url: baseURL! }]);

    await page.goto("/stamboken/inkorg");
    const [start] = await Promise.all([
      page.waitForEvent("popup"),
      page.getByRole("link", { name: "Rutiner och hjälp" }).click(),
    ]);
    await expect(start).toHaveURL(/#fragor-ny-i-inkorgen$/);
    await expect(
      start.getByRole("heading", { name: "Ny i inkorgen" }),
    ).toBeVisible();

    // the case as the list shows it
    await page.goto(`/stamboken/inkorg?arende=${made.item}`);
    await expect(
      page.getByRole("link", { name: "Så här gör du" }),
    ).toHaveAttribute("href", /ta-ett-%C3%A4rende|ta-ett-ärende/);

    await page.goto(`/stamboken/inkorg/${made.item}`);
    await page.waitForLoadState("networkidle"); // typed before the page is hydrated is lost
    const link = page.getByRole("link", { name: "Så här gör du" });
    await page
      .getByRole("button", { name: "Pappersintyg på en kanin som finns" })
      .click();
    const field = await writable(page, "Individnummer i Stamboken");
    await field.fill(made.rabbit);

    const [handbook] = await Promise.all([
      page.waitForEvent("popup"),
      link.click(),
    ]);
    await expect(
      handbook.getByRole("heading", {
        name: "Lägga ett pappersintyg på en kanin som finns",
        level: 1,
      }),
    ).toBeVisible();
    await expect(field).toHaveValue(made.rabbit);

    await page.getByRole("button", { name: "Ny kanin" }).click();
    await expect(link).toHaveAttribute("href", /registrera-en-ny-kanin/);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
  });
}

const MISREAD =
  "Stamboken stämmer: fotot lästes fel, på intyget står samma sak";

// one save each: a right paper goes on to the masking, a wrong one waits
for (const [end, date, slug] of [
  ["the masking", MISREAD, "maskera-och"],
  [
    "a corrected paper",
    "Stamboken stämmer: intyget är fel",
    "intyget-(%C3%A4|ä)r-fel",
  ],
] as const) {
  test(`the link follows the case to ${end}`, async ({ page, baseURL }) => {
    const made = fixture(TEST_USERS.helper.username);
    await loginInline(page, page.context(), TEST_USERS.helper);
    await page
      .context()
      .addCookies([{ name: "sb_mode", value: "prod", url: baseURL! }]);
    await page.goto(`/stamboken/inkorg/${made.item}`);
    await page.waitForLoadState("networkidle");
    await (await writable(page, "Individnummer i Stamboken")).fill(made.rabbit);
    await (await writable(page, "Individnummer på pappret")).fill(made.rabbit);
    await answer(page, "Namn", MISREAD);
    await answer(page, "Födelsedatum", date);
    await page.getByRole("button", { name: "Spara och nästa" }).click();
    await expect(
      page.getByRole("link", { name: "Så här gör du" }),
    ).toHaveAttribute("href", new RegExp(`/handbok/${slug}`));
  });
}

test("the link follows Köpt kanin", async ({ page, baseURL }) => {
  const made = fixture(TEST_USERS.helper.username, { new: true, bought: true });
  await loginInline(page, page.context(), TEST_USERS.helper);
  await page
    .context()
    .addCookies([{ name: "sb_mode", value: "prod", url: baseURL! }]);
  await page.goto(`/stamboken/inkorg/${made.item}`);
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Köpt kanin", exact: true }).click();
  await expect(
    page.getByRole("link", { name: "Så här gör du" }),
  ).toHaveAttribute("href", /\/handbok\/k%C3%B6pt-|\/handbok\/köpt-/);
});

test("one who does not work in the queue gets no handbook", async ({
  page,
}) => {
  await loginInline(page, page.context(), TEST_USERS.owner);
  await page.goto("/stamboken/handbok/intyget-%C3%A4r-fel");
  await expect(
    page.getByRole("heading", { name: "Intyget är fel", level: 1 }),
  ).toHaveCount(0);
  await expect(page.getByText(/404|finns inte/).first()).toBeVisible();
});
