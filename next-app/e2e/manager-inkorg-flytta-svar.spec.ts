import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test, expect } from "../e2e-shared/test";
import { TEST_USERS } from "../e2e-shared/auth";

// #412: an answer that came in as a case of its own moves into the case that waits for it, and back.
// For a local run, name the test API in E2E_API_CONTAINER.
const container = process.env.E2E_API_CONTAINER ?? "test-api";
test.skip(
  process.env.GITHUB_ACTIONS !== "true" && !process.env.E2E_API_CONTAINER,
  "needs the API's container",
);

const cases = (user: string): { waiting: number; answer: number } =>
  JSON.parse(
    execFileSync(
      "docker",
      ["exec", "-i", container, "python3", "-", JSON.stringify({ user })],
      {
        input: readFileSync(
          new URL("fixtures/flytta_svar.py", import.meta.url),
        ),
        encoding: "utf8",
      },
    )
      .trim()
      .split("\n")
      .at(-1)!, // the app logs to stdout too
  );

for (const width of [375, 1280])
  for (const role of ["helper", "manager"] as const)
    test(`${role} moves an answer into the case that waits for it, and back, at ${width} px`, async ({
      browser,
      baseURL,
    }) => {
      const { waiting, answer } = cases(TEST_USERS[role].username);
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
      const box = page.getByRole("region", { name: "Meddelanden" });

      await page.goto(`/stamboken/inkorg/${waiting}`);
      await expect(
        box.getByRole("link", { name: `ärende ${answer}` }),
      ).toBeVisible();
      await page.goto(`/stamboken/inkorg?arende=${answer}`);
      const offer = box.getByRole("region", {
        name: "Kanske ett svar i ett annat ärende",
      });
      await expect(offer.getByText("Okänd adress")).toBeVisible();
      await expect(offer.getByText(/^Väntar på svar/)).toBeVisible();
      await expect(offer.getByText("Vilken färg har kaninen?")).toBeVisible();
      const top = async (part: typeof offer) => (await part.boundingBox())!.y;
      expect(await top(offer)).toBeLessThan(
        await top(page.getByRole("heading", { name: "Foton" })),
      );
      await page.waitForLoadState("networkidle"); // a click before the page is hydrated does nothing
      await offer
        .getByRole("button", { name: `Flytta svaret till ärende ${waiting}` })
        .click();

      await expect(page).toHaveURL(new RegExp(`/inkorg/${waiting}$`));
      const moved = box.getByRole("article").filter({
        hasText: `Flyttat från ärende ${answer}`,
      });
      await expect(moved).toContainText("Den är svart.");
      await expect(moved).toContainText("Okänd adress");
      await expect(box.getByText("Besvarat")).toBeVisible();
      await expect(box.getByText("Väntar på svar")).toHaveCount(0);
      await page.reload();
      await expect(moved).toBeVisible();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      ).toBe(true);

      await page.waitForLoadState("networkidle");
      await moved.getByRole("button", { name: "Ångra flytten" }).click();
      await expect(page).toHaveURL(new RegExp(`/inkorg/${answer}$`));
      await expect(box.getByText("Den är svart.")).toBeVisible();
      await page.goto(`/stamboken/inkorg/${waiting}`);
      await expect(box.getByText("Väntar på svar")).toBeVisible();
      await context.close();
    });
