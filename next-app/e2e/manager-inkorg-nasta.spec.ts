import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test, expect } from "../e2e-shared/test";
import { TEST_USERS } from "../e2e-shared/auth";

// #742: "Nästa ärende" is the next row of the list one stands in; "Nästa lediga ärende" finds a free one.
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
  for (const role of ["helper", "manager", "admin"] as const)
    test(`${role} goes through "Du arbetar med" row by row, at ${width} px`, async ({
      browser,
      baseURL,
    }) => {
      for (let i = 0; i < 3; i++) heldBy(TEST_USERS[role].username);
      heldBy(""); // one nobody holds
      const context = await browser.newContext({
        baseURL,
        viewport: { width, height: 812 },
        storageState: { cookies: [], origins: [] },
      });
      const login = await context.request.post("/api/login", {
        data: TEST_USERS[role],
      });
      expect(login.ok(), await login.text()).toBeTruthy();
      const rows = async (order: string): Promise<number[]> => {
        const res = await context.request.get(
          `/api/v2/inkorg?grouped=1&show=mina&order=${order}`,
        );
        return (await res.json()).items
          .filter((item: { group: string }) => item.group === "mina")
          .map((item: { id: number }) => item.id);
      };
      const page = await context.newPage();

      // newest first: from the first row, where the old button was disabled
      for (const order of ["newest", "oldest"]) {
        // other specs work in the same inbox: read the rows again if one moved
        await expect(async () => {
          const [first, second] = await rows(order);
          await page.goto(
            `/stamboken/inkorg?order=${order}&arende=${first}&grupp=mina`,
          );
          await page.waitForLoadState("networkidle"); // a click before hydration does nothing
          await page
            .getByRole("link", { name: "Nästa ärende", exact: true })
            .click();
          await expect(page).toHaveURL(
            new RegExp(`arende=${second}&grupp=mina$`),
          );
          await expect(
            page.getByRole("heading", { name: new RegExp(`^#${second} `) }),
          ).toBeVisible();
        }).toPass();
      }

      // the free case is a button of its own (the last row is covered by pytest and vitest)
      await page.getByRole("link", { name: "Nästa lediga ärende" }).click();
      await expect(page).toHaveURL(/grupp=nya$/);
      await context.close();
    });
