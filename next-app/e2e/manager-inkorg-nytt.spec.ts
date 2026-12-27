import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test, expect } from "@playwright/test";
import { TEST_USERS } from "../e2e-shared/auth";

// #743: a row says how long its state has lasted, and that a colleague has written since one last opened the case.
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
  for (const [holder, colleague] of [
    ["helper", "manager"],
    ["manager", "helper"],
  ] as const)
    test(`${holder} sees ${colleague}'s note in the list until the case is opened, at ${width} px`, async ({
      browser,
      baseURL,
    }) => {
      const item = heldBy(TEST_USERS[holder].username);
      const signedIn = async (role: keyof typeof TEST_USERS) => {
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
      };
      const mine = await signedIn(holder);
      const theirs = await signedIn(colleague);
      const page = await mine.newPage();
      const row = page.getByRole("link", { name: new RegExp(`^#${item} `) });
      const list = "/stamboken/inkorg?mode=mina&order=newest";

      await page.goto(list);
      await expect(row).toContainText(/Pågår \(du\)\s*sedan \d+ (min|tim)/);
      await expect(row).not.toContainText("Ny anteckning");

      const note = await theirs.request.post(
        `/api/v2/inkorg/${item}/anteckning`,
        { data: { text: "Ringde. Nytt foto kommer.", about: "ingen" } },
      );
      expect(note.ok(), await note.text()).toBeTruthy();
      await page.goto(list);
      await expect(row).toContainText(/Ny anteckning för \d+ min sedan/);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      ).toBe(true);

      const others = await theirs.newPage(); // it is news to the handler only
      await others.goto("/stamboken/inkorg?order=newest");
      const seen = others.getByRole("link", {
        name: new RegExp(`^#${item} `),
      });
      await expect(seen).toBeVisible();
      await expect(seen).not.toContainText("Ny anteckning");

      await page.waitForLoadState("networkidle"); // a click before the page is hydrated does nothing
      await row.click();
      await expect(page.getByText("Ringde. Nytt foto kommer.")).toBeVisible();
      if (width === 1280)
        await expect(row).not.toContainText("Ny anteckning"); // beside the open case
      else await page.waitForLoadState("networkidle");
      await page.goBack();
      await expect(row).toBeVisible();
      await expect(row).not.toContainText("Ny anteckning");
      await page.goto(list);
      await expect(row).toBeVisible();
      await expect(row).not.toContainText("Ny anteckning");
      await mine.close();
      await theirs.close();
    });
