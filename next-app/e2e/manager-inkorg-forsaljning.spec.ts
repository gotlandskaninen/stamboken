import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test, expect } from "../e2e-shared/test";
import { TEST_USERS } from "../e2e-shared/auth";

// #896: a sale reported in the annual report is approved in its case, in the preview and in the open case,
// and the status view has a tab for the herds with a sale to approve.
// For a local run, name the test API in E2E_API_CONTAINER.
const container = process.env.E2E_API_CONTAINER ?? "test-api";
test.skip(
  process.env.GITHUB_ACTIONS !== "true" && !process.env.E2E_API_CONTAINER,
  "needs the API's container",
);

function fixture(): {
  herd: string;
  buyer: string;
  numbers: string[];
  genebank: number;
} {
  const result = execFileSync(
    "docker",
    ["exec", "-i", "-e", "PYTHONPATH=/app", container, "python3", "-"],
    {
      input: readFileSync(
        new URL("fixtures/forsaljningsforslag.py", import.meta.url),
      ),
      encoding: "utf8",
    },
  );
  return JSON.parse(result.trim().split("\n").at(-1)!); // the app logs to stdout too
}

for (const width of [375, 1280]) {
  test(`a sale is decided in its case at ${width} px`, async ({
    page,
    browser,
    baseURL,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const { herd, buyer, numbers, genebank } = fixture();
    const [first, second] = numbers;
    const status = `/stamboken/arsrapport/status/2019?genebank_id=${genebank}`;

    // the tab lists only herds with a sale to approve, with the number of sales
    await page.goto(status);
    const tab = page.getByRole("link", { name: /Försäljningar att godkänna/ });
    await tab.click();
    await expect(page.getByRole("row").filter({ hasText: herd })).toBeVisible();
    await expect(page.getByRole("row").filter({ hasText: buyer })).toHaveCount(
      0,
    );

    // preview: approve the first, which says that the herd has one more
    await page.goto(`/stamboken/inkorg?herd=${herd}`);
    const title = (number: string) => `Försäljning i årsrapporten: ${number}`;
    await page.getByRole("link", { name: new RegExp(title(first)) }).click();
    const sale = page.getByRole("region", { name: first });
    await expect(sale).toContainText(`till ${buyer}`);
    await expect(
      page.getByText("en försäljning till som väntar"),
    ).toBeVisible();
    await page.waitForLoadState("networkidle");
    await sale.getByRole("button", { name: "Godkänn" }).click();
    await expect(page.getByText("Försäljningen är godkänd.")).toBeVisible();
    await expect(sale).toHaveCount(0);
    await page.reload();
    await expect(
      page.getByRole("button", { name: "Godkänn", exact: true }),
    ).toHaveCount(0);

    // open case: a helper sees no buttons, the manager rejects the second
    await page.goto(`/stamboken/inkorg?herd=${herd}`);
    await page.getByRole("link", { name: new RegExp(title(second)) }).click();
    await page
      .getByRole("link", { name: "Visa registrering och historik" })
      .click();
    await expect(
      page.getByRole("heading", { level: 1, name: title(second) }),
    ).toBeVisible({ timeout: 30_000 });
    const url = page.url();

    const helper = await browser.newContext({
      baseURL,
      viewport: { width, height: 900 },
      storageState: { cookies: [], origins: [] },
    });
    const login = await helper.request.post("/api/login", {
      data: TEST_USERS.helper,
    });
    expect(login.ok(), await login.text()).toBeTruthy();
    const theirs = await helper.newPage();
    await theirs.goto(url);
    await expect(
      theirs.getByText("Genbanksansvarig godkänner eller avvisar den."),
    ).toBeVisible();
    await expect(
      theirs.getByRole("button", { name: "Godkänn", exact: true }),
    ).toHaveCount(0);
    await helper.close();

    const other = page.getByRole("region", { name: second });
    await page.waitForLoadState("networkidle");
    await other.getByRole("button", { name: "Avvisa …" }).click();
    await other.getByLabel(/Orsak/).fill("Fel datum");
    await other.getByLabel(/^Finns kvar 31 december 2019$/).check();
    await other.getByRole("button", { name: "Avvisa", exact: true }).click();
    await expect(page.getByText("Försäljningen är avvisad.")).toBeVisible();

    await page.goto(status);
    await expect(page.getByRole("row").filter({ hasText: herd })).toBeVisible();
    await page.goto(`${status}&filter=forsaljningar`);
    await expect(page.getByRole("row").filter({ hasText: herd })).toHaveCount(
      0,
    );
  });
}
