import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test, expect, type Browser } from "../e2e-shared/test";
import { TEST_USERS } from "../e2e-shared/auth";

// #740: a case taken over goes on waiting until the new handler's Arbeta vidare.
// #741: Tilldela on a page that shows an older assignment is refused.
// For a local run, name the test API in E2E_API_CONTAINER.
const container = process.env.E2E_API_CONTAINER ?? "test-api";
test.skip(
  process.env.GITHUB_ACTIONS !== "true" && !process.env.E2E_API_CONTAINER,
  "needs the API's container",
);

/** A member's certificate photo in a case that `user` holds. */
const heldBy = (user: string): number =>
  JSON.parse(
    execFileSync(
      "docker",
      ["exec", "-i", container, "python3", "-", JSON.stringify({ user })],
      {
        input: readFileSync(new URL("fixtures/salt_intyg.py", import.meta.url)),
        encoding: "utf8",
      },
    )
      .trim()
      .split("\n")
      .at(-1)!, // the app logs to stdout too
  ).item;

type Role = "admin" | "manager" | "helper" | "owner";

async function as(
  browser: Browser,
  baseURL: string | undefined,
  role: Role,
  width: number,
) {
  const context = await browser.newContext({
    baseURL,
    viewport: { width, height: 812 },
    storageState: { cookies: [], origins: [] },
  });
  const login = await context.request.post("/api/login", {
    data: TEST_USERS[role],
  });
  expect(login.ok(), await login.text()).toBeTruthy();
  return context;
}

for (const width of [375, 1280])
  for (const [role, holder] of [
    ["manager", "helper"],
    ["helper", "manager"],
    ["admin", "helper"],
  ] as const)
    test(`${role} takes over a waiting case from ${holder}, at ${width} px`, async ({
      browser,
      baseURL,
    }) => {
      const item = heldBy(TEST_USERS[holder].username);
      const before = await as(browser, baseURL, holder, width);
      const asked = await before.request.post(`/api/v2/inkorg/${item}/lage`, {
        data: { state: "ofullstandig", note: "Skicka baksidan av intyget." },
      });
      expect(asked.ok(), await asked.text()).toBeTruthy();
      await before.close();

      const context = await as(browser, baseURL, role, width);
      const shown = async () =>
        (await context.request.get(`/api/v2/inkorg/${item}`)).json();
      const waited = (await shown()).state_changed_at;
      const page = await context.newPage();
      await page.goto(`/stamboken/inkorg?arende=${item}`);
      await page.waitForLoadState("networkidle"); // a click before hydration does nothing
      // a click before hydration is lost: click until it takes
      const takeOver = page.getByRole("button", { name: /^Ta över från / });
      await expect(async () => {
        if (await takeOver.count()) await takeOver.click();
        await expect(
          page.getByRole("button", { name: "Ångra", exact: true }),
        ).toBeVisible({ timeout: 3000 });
      }).toPass();
      const taken = await shown();
      expect([taken.state, taken.state_changed_at]).toEqual([
        "ofullstandig",
        waited,
      ]);

      await page.goto(`/stamboken/inkorg/${item}`);
      await page.waitForLoadState("networkidle");
      const resume = page
        .getByRole("complementary", { name: "Ärendet" })
        .getByRole("button", { name: "Arbeta vidare" });
      await expect(async () => {
        if (await resume.count()) await resume.click();
        await expect
          .poll(async () => (await shown()).state, { timeout: 3000 })
          .toBe("tagen");
      }).toPass();
      await context.close();
    });

for (const width of [375, 1280])
  test(`an assignment made meanwhile is not overwritten, at ${width} px`, async ({
    browser,
    baseURL,
  }) => {
    const item = heldBy(TEST_USERS.helper.username);
    const context = await as(browser, baseURL, "manager", width);
    const admin = await as(browser, baseURL, "admin", width);
    const { people }: { people: { id: number }[] } = await (
      await context.request.get("/api/v2/inkorg/handlaggare")
    ).json();
    const me = async (c: typeof context) =>
      (await (await c.request.get("/api/user")).json()).id as number;
    const [managerId, adminId] = [await me(context), await me(admin)];
    expect(people.map((p) => p.id)).toContain(adminId);

    const page = await context.newPage();
    await page.goto(`/stamboken/inkorg/${item}`);
    await page.waitForLoadState("networkidle");
    const moved = await admin.request.post(`/api/v2/inkorg/${item}/tilldela`, {
      data: { user_id: adminId },
    });
    expect(moved.ok(), await moved.text()).toBeTruthy();

    const select = page.getByRole("combobox", { name: /^Tilldela ärende/ });
    await select.selectOption(String(managerId));
    await page.getByRole("button", { name: "Tilldela", exact: true }).click();
    await expect(
      page.getByRole("alert").filter({ hasText: "har ärendet nu" }),
    ).toBeVisible();
    await expect(select).toHaveValue("");
    const handler = async () =>
      (await (await context.request.get(`/api/v2/inkorg/${item}`)).json())
        .assigned_to.id;
    expect(await handler()).toBe(adminId);

    // the page is fresh now: choosing again goes through
    await select.selectOption(String(managerId));
    await page.getByRole("button", { name: "Tilldela", exact: true }).click();
    await expect.poll(handler).toBe(managerId);
    // the admin's unread notice would narrow the top bar that mobilmeny.spec.ts measures
    await admin.request.post("/api/v2/inkorg/notiser/las", {
      data: { all: true },
    });
    await context.close();
    await admin.close();
  });

test("a helper cannot assign, and a member without the inbox moves nothing", async ({
  browser,
  baseURL,
}) => {
  const item = heldBy(TEST_USERS.manager.username);
  const helper = await as(browser, baseURL, "helper", 1280);
  const page = await helper.newPage();
  await page.goto(`/stamboken/inkorg/${item}`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Tilldela", exact: true }),
  ).toHaveCount(0);
  const owner = await as(browser, baseURL, "owner", 1280);
  for (const context of [helper, owner]) {
    const refused = await context.request.post(
      `/api/v2/inkorg/${item}/tilldela`,
      { data: { user_id: 1 } },
    );
    expect(refused.status()).toBe(403);
  }
  await helper.close();
  await owner.close();
});
