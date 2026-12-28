import AxeBuilder from "@axe-core/playwright";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test, expect } from "../e2e-shared/test";
import { TEST_USERS } from "../e2e-shared/auth";

// #743: genbanksansvarig finds what is stuck with a colleague, and gives away what one who is away has.
// For a local run, name the test API in E2E_API_CONTAINER.
const container = process.env.E2E_API_CONTAINER ?? "test-api";
test.skip(
  process.env.GITHUB_ACTIONS !== "true" && !process.env.E2E_API_CONTAINER,
  "needs the API's container",
);

/** An answer ends the case's wait while the page is open. */
const setState = (id: number, state: "tagen" | "vantar_uppfodare") =>
  execFileSync("docker", ["exec", "-i", container, "python3", "-"], {
    input: `
import datetime, utils.database as db
db.DATABASE.connect(reuse_if_open=True)
since = datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(days=${state === "tagen" ? 0 : 15})
db.InboxItem.update(state="${state}", state_changed_at=since).where(db.InboxItem.id == ${id}).execute()
`,
  });

const away = (): {
  id: number;
  name: string;
  items: number[];
  colleague: string;
} =>
  JSON.parse(
    execFileSync("docker", ["exec", "-i", container, "python3", "-"], {
      input: readFileSync(new URL("fixtures/liggande.py", import.meta.url)),
      encoding: "utf8",
    })
      .trim()
      .split("\n")
      .at(-1)!, // the app logs to stdout too
  );

for (const width of [375, 1280]) {
  test(`genbanksansvarig gives away a stuck case and all of an absent colleague's, at ${width} px`, async ({
    browser,
    baseURL,
  }) => {
    const { id, name, items, colleague } = away();
    const context = await browser.newContext({
      baseURL,
      viewport: { width, height: 812 },
      storageState: { cookies: [], origins: [] },
    });
    const login = await context.request.post("/api/login", {
      data: TEST_USERS.manager,
    });
    expect(login.ok(), await login.text()).toBeTruthy();
    const page = await context.newPage();
    const holders = async () => {
      const res = await context.request.get(
        `/api/v2/inkorg?grouped=1&scope=alla&assigned_to=${id}`,
      );
      return (await res.json()).total;
    };

    /** The menu says as many as the top of the page, without a reload; returns how many. */
    const needsMe = async () => {
      const menu = page
        .getByRole("banner")
        .getByRole(width < 1100 ? "button" : "link", {
          name: width < 1100 ? /^Meny/ : /^Inkorg/,
        });
      let count = 0;
      await expect(async () => {
        const top = await page
          .getByText(/(ärenden? behöver dig|Inget behöver dig just nu)\.$/)
          .textContent();
        count = Number(top!.match(/\d+/)?.[0] ?? 0);
        const says = `${count} ${count === 1 ? "ärende" : "ärenden"} behöver dig`;
        const name = (await menu.getAttribute("aria-label")) ?? "";
        const badge = menu.getByLabel(says, { exact: true });
        if (!count) await expect(menu).not.toHaveAccessibleName(/behöver dig/);
        else if (width < 1100) expect(name).toBe(`Meny, ${says}`);
        else await expect(badge).toBeVisible({ timeout: 500 });
      }).toPass();
      return count;
    };

    await page.goto("/stamboken/inkorg");
    await page.waitForLoadState("networkidle"); // a click before the page is hydrated does nothing
    const before = await needsMe();
    const person = page.getByRole("combobox", { name: "Är någon borta?" });
    await person.selectOption({ label: name });
    await expect(
      page.getByRole("heading", { name: `${name} har 3 öppna ärenden` }),
    ).toBeVisible();
    const stuck = page.getByRole("region", {
      name: "Har blivit liggande hos andra",
    });
    await expect(stuck.locator("a[id^=case-row-]")).toHaveCount(2);
    // what they took today is in the list too
    await expect(
      page
        .getByRole("region", { name: "Ärendelista" })
        .getByText("Färsk fråga"),
    ).toBeVisible();
    await expect(page.getByText("behöver dig hör till")).toHaveCount(0);
    const axe = await new AxeBuilder({ page })
      .include('section[aria-label="Ärendelista"]')
      .withTags(["wcag2a", "wcag2aa"])
      .analyze();
    expect(axe.violations).toEqual([]);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);

    // one case, from its row
    const to = stuck.getByRole("combobox", {
      name: `Tilldela ärende ${items[0]} till`,
    });
    const other = await to.locator("option").nth(1).textContent();
    // an answer has come: refused, and it says so although the row has left the group
    setState(items[0], "tagen");
    await to.selectOption({ index: 1 });
    await stuck.getByRole("button", { name: "Tilldela" }).first().click();
    await expect(
      page.getByText(`Ärende ${items[0]} är inte tilldelat.`),
    ).toBeVisible();
    await expect(stuck.locator("a[id^=case-row-]")).toHaveCount(1);
    await expect(
      page.getByText(`Ärende ${items[0]} är inte tilldelat.`),
    ).toBeVisible();
    expect(await holders()).toBe(3);
    setState(items[0], "vantar_uppfodare");
    await page.reload();
    await page.waitForLoadState("networkidle");
    await to.selectOption({ index: 1 });
    await stuck.getByRole("button", { name: "Tilldela" }).first().click();
    const status = page.getByRole("status").filter({ hasText: "Ångra" });
    await expect(status).toContainText(
      `Ärende ${items[0]} tilldelades ${other}`,
    );
    expect(await holders()).toBe(2);
    await status.getByRole("button", { name: "Ångra" }).click();
    await expect(stuck.locator("a[id^=case-row-]")).toHaveCount(2);

    // all of them
    await page
      .getByRole("combobox", { name: "Ge alla till" })
      .selectOption({ label: colleague });
    await page.getByRole("button", { name: "Tilldela 3 ärenden" }).click();
    await expect(
      page.getByRole("heading", { name: `${name} har inga öppna ärenden` }),
    ).toBeVisible();
    expect(await holders()).toBe(0);
    expect(await needsMe()).toBeLessThan(before);
    await status.getByRole("button", { name: "Ångra" }).click();
    await expect(
      page.getByRole("heading", { name: `${name} har 3 öppna ärenden` }),
    ).toBeVisible();
    expect(await holders()).toBe(3);

    // something changes elsewhere: the page one goes to tells the menu
    const now = await needsMe();
    setState(items[0], "tagen");
    await page
      .getByRole("link", { name: "Tillbaka till hela inkorgen" })
      .click();
    await expect(
      page.getByRole("link", { name: "Tillbaka till hela inkorgen" }),
    ).toHaveCount(0);
    expect(await needsMe()).toBeLessThan(now);
    await context.close();
  });

  test(`a helper is not asked who is away, at ${width} px`, async ({
    browser,
    baseURL,
  }) => {
    const { id } = away();
    const context = await browser.newContext({
      baseURL,
      viewport: { width, height: 812 },
      storageState: { cookies: [], origins: [] },
    });
    const login = await context.request.post("/api/login", {
      data: TEST_USERS.helper,
    });
    expect(login.ok(), await login.text()).toBeTruthy();
    const page = await context.newPage();
    await page.goto(`/stamboken/inkorg?ansvarig=${id}`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Inkorg");
    await expect(page.getByText("Är någon borta?")).toHaveCount(0);
    await expect(page.getByText("Har blivit liggande hos andra")).toHaveCount(
      0,
    );
    const refused = await context.request.get(
      `/api/v2/inkorg/tilldela?from_user=${id}`,
    );
    expect(refused.status()).toBe(403);
    await context.close();
  });
}
