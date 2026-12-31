import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test, expect } from "../e2e-shared/test";
import { TEST_USERS } from "../e2e-shared/auth";

// #738: "Ta över från …" in the inbox's list opens the case, and Ångra there gives it back.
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

for (const width of [375, 1280])
  for (const [role, holder] of [
    ["manager", "helper"],
    ["helper", "manager"],
  ] as const)
    test(`${role} takes over from ${holder} and undoes it, at ${width} px`, async ({
      browser,
      baseURL,
    }) => {
      const item = heldBy(TEST_USERS[holder].username);
      const context = await browser.newContext({
        baseURL,
        viewport: { width, height: 812 },
        storageState: { cookies: [], origins: [] },
      });
      const login = await context.request.post("/api/login", {
        data: TEST_USERS[role],
      });
      expect(login.ok(), await login.text()).toBeTruthy();
      const page = await context.newPage();
      const assigned = async () => {
        const res = await context.request.get(`/api/v2/inkorg/${item}`);
        return (await res.json()).assigned_to.id;
      };
      const before = await assigned();

      // A click before the page is hydrated does nothing. On a slow machine the network is idle before that too, so
      // wait for what the page itself asks for: the number in the menu.
      const hydrated = page.waitForResponse(/\/inkorg\/behover-dig/);
      await page.goto(`/stamboken/inkorg?arende=${item}`);
      await hydrated;
      await page.getByRole("button", { name: /^Ta över från / }).click();
      await expect(page).toHaveURL(new RegExp(`/stamboken/inkorg/${item}$`));
      const undo = page.getByRole("button", { name: "Ångra", exact: true });
      await expect(undo).toBeVisible();
      await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
      expect(await assigned()).not.toBe(before);

      await undo.click();
      await expect(page.getByText("Ändringen har ångrats.")).toBeVisible();
      expect(await assigned()).toBe(before);
      await expect(
        page
          .getByRole("region", { name: "Registrering" })
          .getByRole("button", { name: "Ta över", exact: true }),
      ).toHaveCount(2); // above the form and beside its locked button (#827)
      await context.close();
    });

test("a member without the inbox can't take a case over", async ({
  browser,
  baseURL,
}) => {
  const item = heldBy(TEST_USERS.helper.username);
  const context = await browser.newContext({
    baseURL,
    storageState: { cookies: [], origins: [] },
  });
  const login = await context.request.post("/api/login", {
    data: TEST_USERS.owner,
  });
  expect(login.ok(), await login.text()).toBeTruthy();
  const page = await context.newPage();
  await page.goto(`/stamboken/inkorg?arende=${item}`);
  await expect(
    page.getByRole("heading", { name: "Sidan kunde inte hittas" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: /^Ta över/ })).toHaveCount(0);
  const refused = await context.request.post(`/api/v2/inkorg/${item}/ta-over`);
  expect(refused.status()).toBe(403);
  await context.close();
});
