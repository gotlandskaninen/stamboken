import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { test, expect } from "../e2e-shared/test";
import { TEST_USERS } from "../e2e-shared/auth";

// #743: the open cases in groups. The texts per group are in InkorgPage.test.tsx, the rule in test_inbox_queue.py.
// A case someone else holds, which stays: other specs' cases come and go meanwhile, and with the last of them its group.
const container = process.env.E2E_API_CONTAINER ?? "test-api";
const heldBy = (user: string) => {
  if (process.env.GITHUB_ACTIONS === "true" || process.env.E2E_API_CONTAINER)
    execFileSync(
      "docker",
      ["exec", "-i", container, "python3", "-", JSON.stringify({ user })],
      {
        input: readFileSync(new URL("fixtures/salt_intyg.py", import.meta.url)),
      },
    );
};

for (const width of [375, 1280])
  for (const role of ["helper", "manager", "admin"] as const)
    test(`${role} unfolds a group, searches and leaves the search, at ${width} px`, async ({
      browser,
      baseURL,
    }) => {
      heldBy(TEST_USERS[role === "helper" ? "manager" : "helper"].username);
      const context = await browser.newContext({
        baseURL,
        viewport: { width, height: 812 },
        storageState: { cookies: [], origins: [] },
      });
      const login = await context.request.post("/api/login", {
        data: TEST_USERS[role],
      });
      expect(login.ok(), await login.text()).toBeTruthy();
      const list = async (query: string) =>
        (await context.request.get(`/api/v2/inkorg?grouped=1&${query}`)).json();
      // whichever group hides some of its cases in the test data
      const { groups } = await list("scope=alla");
      const hiding = groups.filter(
        (g: { count: number; shown: number }) => g.shown < g.count,
      );
      const hides =
        hiding.find((g: { group: string }) => g.group === "andra") ?? hiding[0];
      const page = await context.newPage();
      const problems: string[] = [];
      page.on("pageerror", (error) => problems.push(error.message));
      await page.goto("/stamboken/inkorg?scope=alla");
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(
        "Inkorg",
      );
      await page.waitForLoadState("networkidle"); // a click before hydration does nothing
      if (hides) {
        const group = page.locator(`#grupp-${hides.group}`);
        const rows = group.locator("a[id^=case-row-]");
        const before = await rows.count();
        await group.locator("a[aria-expanded=false]").click();
        await expect(page).toHaveURL(new RegExp(`visa=${hides.group}`));
        await expect.poll(() => rows.count()).toBeGreaterThan(before);
        await page.reload();
        await expect(group.locator("a[aria-expanded=true]")).toBeVisible();
        expect(await rows.count()).toBeGreaterThan(before);
      }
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

      await page.waitForLoadState("networkidle");
      await page.getByRole("searchbox").fill("finns inte");
      await expect(page.getByText("Inga ärenden här.")).toBeVisible();
      await page.getByRole("link", { name: "Visa alla öppna" }).click();
      await expect(page).not.toHaveURL(/herd=/);
      await expect(page.getByText("Inga ärenden här.")).toBeHidden();

      // back from a case: the list stands where it stood (on a wide screen it never left)
      if (width === 375) {
        await page.goto("/stamboken/inkorg?scope=alla");
        await page.waitForLoadState("networkidle");
        await page.locator("a[id^=case-row-]").first().click();
        await page.getByRole("link", { name: "Tillbaka till listan" }).click();
        await expect(page).not.toHaveURL(/arende=/);
        await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
      }

      await page.getByRole("link", { name: /^Klara \(\d+\)$/ }).click();
      await expect(
        page.getByRole("heading", { name: "Klara", exact: true }),
      ).toBeVisible();
      await page
        .getByRole("link", { name: "Tillbaka till öppna ärenden" })
        .click();
      await expect(page).not.toHaveURL(/mode=/);
      expect(problems).toEqual([]);
      await context.close();
    });
