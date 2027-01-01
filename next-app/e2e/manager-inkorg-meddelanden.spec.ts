import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test, expect } from "../e2e-shared/test";
import { TEST_USERS } from "../e2e-shared/auth";

// #758: the handler reads who wrote what to whom, and writes again from the same place while the case waits.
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
  for (const role of ["helper", "manager"] as const)
    test(`${role} asks twice and writes a note from the messages, at ${width} px`, async ({
      browser,
      baseURL,
    }) => {
      const item = heldBy(TEST_USERS[role].username);
      const signedIn = async (who: keyof typeof TEST_USERS) => {
        const context = await browser.newContext({
          baseURL,
          viewport: { width, height: 812 },
          storageState: { cookies: [], origins: [] },
        });
        const login = await context.request.post("/api/login", {
          data: TEST_USERS[who],
        });
        expect(login.ok(), await login.text()).toBeTruthy();
        return context.newPage();
      };
      const page = await signedIn(role);
      const box = page.getByRole("region", { name: "Meddelanden" });
      await page.goto(`/stamboken/inkorg?arende=${item}`);
      await page.waitForLoadState("networkidle"); // a click before the page is hydrated does nothing

      const ask = async (text: string) => {
        const field = box.getByRole("textbox", {
          name: /^Det här blir ett mejl till/,
        });
        // the page may still move while it loads, and a click then lands beside the button
        await expect(async () => {
          if (!(await field.isVisible()))
            await box
              .getByRole("button", { name: /^Svara / })
              .click({ timeout: 2000 });
          await expect(field).toBeVisible({ timeout: 2000 });
        }).toPass();
        await field.fill(text);
        await box.getByRole("button", { name: "Skicka mejlet" }).click();
        await expect(
          box.getByRole("article").filter({ hasText: text }),
        ).toBeVisible();
      };
      // what is typed stays, with whom it is to, while one looks at another case (#773)
      const herd = box.getByRole("textbox", { name: /^Besättningen/ });
      const question = box.getByRole("textbox", { name: /Svaret hamnar här/ });
      await expect(async () => {
        if (!(await herd.isVisible()))
          await box
            .getByRole("button", { name: "Fråga någon annan", exact: true })
            .click({ timeout: 2000 });
        await expect(herd).toBeVisible({ timeout: 2000 });
      }).toPass();
      await herd.fill("G1");
      await question.fill("Vilken färg?");
      await page.goto("/stamboken/inkorg");
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await page.goto(`/stamboken/inkorg?arende=${item}`);
      await expect(question).toHaveValue("Vilken färg?");
      await expect(herd).toHaveValue("G1");
      // a draft is recalled in the browser, so the page is ready to be clicked
      await box.getByRole("button", { name: "Avbryt" }).click();
      await expect(question).toHaveCount(0);
      await page.reload();
      await page.waitForLoadState("networkidle");
      await expect(question).toHaveCount(0);

      await ask("Vem köpte du kaninen av?");
      const wait = box.getByText(/, sedan \d+ [a-z]+$/);
      await expect(wait).toBeVisible();
      const waited = await wait.innerText();
      await ask("Och när?"); // without ending the wait first
      expect(await wait.innerText()).toBe(waited);

      await box.getByRole("button", { name: "Skriv anteckning" }).click();
      await box.getByRole("textbox", { name: "Anteckning" }).fill("Ringde.");
      await box.getByRole("radio", { name: "Ingen särskild person" }).check();
      await box.getByRole("button", { name: "Spara anteckningen" }).click();
      await expect(box.getByText("Ringde.")).toBeVisible();

      await page.reload();
      await expect(
        box.getByRole("heading", { name: /^Du skrev till / }),
      ).toHaveCount(2);
      await expect(
        box.getByRole("heading", { name: "Du skrev en anteckning" }),
      ).toBeVisible();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      ).toBe(true);

      // the whole case says at the form what the line at the top says, above it and beside its locked button (#827)
      await page.goto(`/stamboken/inkorg/${item}`);
      await expect(
        page.getByText(/^Ärendet väntar på svar från .+ sedan \d+ [a-z]+\./),
      ).toHaveCount(2);

      // a colleague who does not have the case writes a note, not a mail
      const other = await signedIn(role === "helper" ? "manager" : "helper");
      await other.goto(`/stamboken/inkorg?arende=${item}`);
      const theirs = other.getByRole("region", { name: "Meddelanden" });
      await expect(
        theirs.getByRole("button", { name: "Skriv anteckning" }),
      ).toBeVisible();
      await expect(
        theirs.getByRole("button", { name: /^(Svara|Fråga)/ }),
      ).toHaveCount(0);

      await page.context().close();
      await other.context().close();
    });
