import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test, expect, type Browser } from "../e2e-shared/test";
import { TEST_USERS, type TestRole } from "../e2e-shared/auth";

// #859: a rabbit with copies from two cases shows one of them, and the inbox says which.
// For a local run, name the test API in E2E_API_CONTAINER.
const container = process.env.E2E_API_CONTAINER ?? "test-api";
test.skip(
  process.env.GITHUB_ACTIONS !== "true" && !process.env.E2E_API_CONTAINER,
  "needs the API's container",
);

function fixture(argument: object) {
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

/** Two cases with a copy on one rabbit, the second made after the first. A rabbit of its own: the other inbox
 * specs save theirs on the first one. */
function twoCases(role: TestRole, skip: number) {
  const made = {
    user: TEST_USERS[role].username,
    seller: true,
    rects: [{ x: 0, y: 0.6, w: 1, h: 0.3 }],
    skip,
  };
  return [fixture(made), fixture(made)] as {
    item: number;
    number: string;
  }[];
}

// each test on its own rabbit, so that they can run side by side
const roles = [
  ["helper", 375],
  ["helper", 1280],
  ["manager", 375],
  ["manager", 1280],
  ["admin", 1280],
] as const;

roles.forEach(([role, width], i) =>
  test(`the older case names the copy shown, before and after a redo, as ${role} at ${width}px (#859)`, async ({
    browser,
    baseURL,
  }) => {
    const [older, newer] = twoCases(role, 8 + i);
    try {
      const page = await signedIn(browser, baseURL!, role, width);
      // a helper may not fetch the certificate, so what the rabbit's page serves is read as the manager
      const viewer = await signedIn(browser, baseURL!, "manager", width);
      const shown = async () => {
        const answer = await viewer.request.get(
          `/api/v2/individual/${older.number}/paper-certificate`,
        );
        expect(answer.ok()).toBeTruthy();
        return answer.body();
      };
      const notice = page.getByText(/har en nyare kopia/);
      const link = page.getByRole("link", {
        name: `Öppna ärende ${newer.item}`,
      });
      await page.goto(`/stamboken/inkorg/${older.item}`);
      await page.waitForLoadState("networkidle");
      await expect(notice).toBeVisible();
      await expect(link).toBeVisible();
      await expect(page.getByText(/pappersintyget ligger på/)).toHaveCount(0);
      await expect(page.getByText(/Bilden ligger på kaninens/)).toHaveCount(0);
      // the photo is drawn once the page has hydrated: a click before that is lost
      await expect(page.getByRole("img", { name: "Originalet" })).toBeVisible();
      const before = await shown();

      await page.getByRole("button", { name: "Gör om maskningen" }).click();
      await expect(notice).toBeVisible();
      await expect(page.getByText(/Kopian på kaninen ersätts/)).toHaveCount(0);
      const confirm = page.getByRole("button", {
        name: "Bekräfta maskningen",
        exact: true,
      });
      await confirm.click();
      await expect(
        page.getByRole("button", { name: "Gör om maskningen" }),
      ).toBeVisible();
      await expect(notice).toBeVisible();
      expect((await shown()).equals(before)).toBeTruthy();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        ),
      ).toBeLessThanOrEqual(0);

      // the link leads to the case whose copy is shown, which keeps the old text
      const href = await link.getAttribute("href");
      expect(href).toBe(`/stamboken/inkorg/${newer.item}`);
      await page.goto(href!);
      await expect(page.getByText(/pappersintyget ligger på/)).toBeVisible();
      await expect(notice).toHaveCount(0);
    } finally {
      fixture({ item: older.item });
      fixture({ item: newer.item });
    }
  }),
);

test("a breeder gets no inbox case (#859)", async ({ browser, baseURL }) => {
  const [older, newer] = twoCases("manager", 14);
  try {
    const page = await signedIn(browser, baseURL!, "owner", 1280);
    await page.goto(`/stamboken/inkorg/${older.item}`);
    await expect(page.getByText("404").first()).toBeVisible();
    await expect(page.getByText(/har en nyare kopia/)).toHaveCount(0);
  } finally {
    fixture({ item: older.item });
    fixture({ item: newer.item });
  }
});
