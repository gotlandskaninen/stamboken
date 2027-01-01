import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test, expect, type Browser, type Page } from "../e2e-shared/test";
import { TEST_USERS, type TestRole } from "../e2e-shared/auth";

// #726: a photo turned after its reading says so by the photo, with Tolka igen. #728: Far before Mor.
// For a local run, name a test API with INLASNING_TOLKARE=gemma in E2E_API_CONTAINER.
const container = process.env.E2E_API_CONTAINER ?? "test-api";
test.skip(
  process.env.GITHUB_ACTIONS !== "true" && !process.env.E2E_API_CONTAINER,
  "needs the API's container",
);

const NOTICE = "Fotot är vridet efter tolkningen.";

function fixture(argument: { user: string } | { item: number }) {
  const output = execFileSync(
    "docker",
    ["exec", "-i", container, "python3", "-", JSON.stringify(argument)],
    {
      input: readFileSync(new URL("fixtures/tolkat_intyg.py", import.meta.url)),
      encoding: "utf8",
    },
  );
  return JSON.parse(output.trim().split("\n").at(-1)!); // the app logs to stdout too
}

async function signedIn(
  browser: Browser,
  baseURL: string,
  role: TestRole,
  width: number,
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

const notice = (page: Page) =>
  page.getByRole("status").filter({ hasText: NOTICE });
const reread = (page: Page) => page.getByRole("button", { name: "Tolka igen" });

for (const width of [375, 1280]) {
  test(`turned after the reading, at ${width} px`, async ({
    browser,
    baseURL,
  }) => {
    // "Tolka igen" is there only with a reader named (INLASNING_TOLKARE); none needs to run
    const queue = await (await signedIn(browser, baseURL!, "helper", width))
      .context()
      .request.get("/api/v2/inkorg");
    expect(queue.ok(), await queue.text()).toBeTruthy();
    test.skip(
      (await queue.json()).interpretation.interpreter === "av",
      "the API reads no photos: set INLASNING_TOLKARE=gemma",
    );
    const { item } = fixture({ user: TEST_USERS.helper.username });
    try {
      const helper = await signedIn(browser, baseURL!, "helper", width);
      const errors: string[] = [];
      helper.on("pageerror", (e) => errors.push(e.message));
      await helper.goto(`/stamboken/inkorg/${item}`);
      await helper.waitForLoadState("networkidle");
      await expect(reread(helper)).toBeEnabled();
      await expect(notice(helper)).toHaveCount(0);

      // #728: the rows in the certificate's order, and Tab from Far reaches Mor
      await expect(
        helper.getByRole("heading", { name: "Hela intyget" }),
      ).toBeVisible();
      const rows = await helper
        .locator("[data-row]")
        .evaluateAll((els: HTMLElement[]) => els.map((el) => el.dataset.row));
      expect(rows.slice(-6)).toEqual([
        "Far",
        "Farfar",
        "Farmor",
        "Mor",
        "Morfar",
        "Mormor",
      ]);
      const mother = helper.getByLabel("Mor", { exact: true });
      await helper.getByLabel("Far", { exact: true }).focus();
      let reached = false;
      for (let i = 0; i < 6 && !reached; i++) {
        await helper.keyboard.press("Tab");
        reached = await mother.evaluate((el) => el === document.activeElement);
      }
      expect(reached).toBe(true);

      const name = helper.getByLabel("Namn", { exact: true });
      await name.fill("Testkanin");

      await helper.getByRole("button", { name: "Vrid höger" }).click();
      await expect(notice(helper)).toBeVisible();
      await expect(name).toHaveValue("Testkanin");
      await expect(reread(helper)).toHaveCount(1);
      await expect(
        notice(helper).getByRole("button", { name: "Tolka igen" }),
      ).toBeEnabled();
      await helper.reload();
      // a click before the page is hydrated does nothing
      await helper.waitForLoadState("networkidle");
      await expect(notice(helper)).toBeVisible();

      // back to the angle it was read at
      await helper.getByRole("button", { name: "Vrid vänster" }).click();
      await expect(notice(helper)).toHaveCount(0);
      await expect(reread(helper)).toHaveCount(1);

      // straightened: one notice, not the saved angle's too
      await helper.getByRole("slider", { name: "Räta upp" }).fill("3");
      await helper.getByRole("button", { name: "Spara vinkeln" }).click();
      await expect(notice(helper)).toBeVisible();
      await expect(helper.getByText("Vinkeln är sparad.")).toBeVisible();
      await expect(helper.getByText("Klicka Tolka igen")).toHaveCount(0);
      expect(
        await helper.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);

      // genbanksansvarig: nothing while the helper has the case, the notice once taken over
      const manager = await signedIn(browser, baseURL!, "manager", width);
      await manager.goto(`/stamboken/inkorg/${item}`);
      const takeOver = manager
        .getByLabel("Registrering")
        .getByRole("button", { name: "Ta över" })
        .first(); // above the form, and again beside its locked button (#827)
      await expect(takeOver).toBeVisible();
      await expect(notice(manager)).toHaveCount(0);
      await expect(reread(manager)).toHaveCount(0);

      // an uploader: the queue is not there for them
      const owner = await signedIn(browser, baseURL!, "owner", width);
      await owner.goto(`/stamboken/inkorg/${item}`);
      await expect(owner.getByText(NOTICE)).toHaveCount(0);
      await expect(reread(owner)).toHaveCount(0);

      // nothing is read again by itself; a click does it, and what was typed stays
      await name.fill("Testkanin");
      await reread(helper).click();
      await expect(helper.getByText("Fotot tolkas igen.")).toBeVisible();
      await expect(notice(helper)).toHaveCount(0);
      await expect(name).toHaveValue("Testkanin");

      expect(errors).toEqual([]);
    } finally {
      fixture({ item });
    }
  });
}
