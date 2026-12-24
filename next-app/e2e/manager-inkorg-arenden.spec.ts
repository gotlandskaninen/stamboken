import { test, expect, request } from "@playwright/test";
import { TEST_USERS } from "../e2e-shared/auth";

// #697: a case the queue makes names itself and its rabbit, and says what to do, also at 375 px. The case is a
// sale request that goes straight to genbanksansvarig (the seller has no e-mail); it is taken back afterwards.
test.use({ viewport: { width: 375, height: 812 } });

const RABBIT = "G1398-2211";

test("a sale request's title and task", async ({ page, baseURL }) => {
  // without the project's manager session, which the runner would otherwise hand on
  const owner = await request.newContext({
    baseURL,
    storageState: { cookies: [], origins: [] },
  });
  const login = await owner.post("/api/login", { data: TEST_USERS.owner });
  expect(login.ok(), await login.text()).toBeTruthy();
  const asked = await owner.post("/api/v2/forsaljningsbegaran", {
    data: {
      herd: "G1274",
      number: RABBIT,
      seller: "G1398",
      sale_date: new Date().toISOString().slice(0, 10),
    },
  });
  expect(asked.status(), await asked.text()).toBe(201);
  const { id } = await asked.json();
  try {
    const title = `Försäljningsbegäran: ${RABBIT}`;
    await page.goto("/stamboken/inkorg");
    await page.getByRole("link", { name: new RegExp(title) }).click();
    await expect(page.getByRole("heading", { name: title })).toBeVisible();
    await expect(
      page.getByText("En köpare vill att försäljningen registreras."),
    ).toBeVisible();
    await page.getByRole("link", { name: "Öppna ärendet" }).click();
    await expect(
      page.getByRole("heading", { level: 1, name: title }),
    ).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(375);
  } finally {
    await owner.post(`/api/v2/forsaljningsbegaran/${id}/dra-tillbaka`);
    await owner.dispose();
  }
});
