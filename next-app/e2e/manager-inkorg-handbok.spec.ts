import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test, expect } from "../e2e-shared/test";
import { loginInline, TEST_USERS } from "../e2e-shared/auth";
import { writable } from "./inkorg-rows";

// #916: from the queue and from a case to the right page of the handbook.
// For a local run, name the test API in E2E_API_CONTAINER.
const container = process.env.E2E_API_CONTAINER ?? "test-api";
test.skip(
  process.env.GITHUB_ACTIONS !== "true" && !process.env.E2E_API_CONTAINER,
  "needs the API's container",
);

function fixture(user: string): { item: number; rabbit: string } {
  const output = execFileSync(
    "docker",
    ["exec", "-i", container, "python3", "-", JSON.stringify({ user })],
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
    await page.getByRole("link", { name: "Rutiner och hjälp" }).click();
    await expect(
      page.getByRole("heading", { name: "Ny i inkorgen" }),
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
