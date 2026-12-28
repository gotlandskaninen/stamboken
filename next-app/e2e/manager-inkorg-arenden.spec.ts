import { test, expect, request } from "../e2e-shared/test";
import { TEST_USERS } from "../e2e-shared/auth";

// #697: a case the queue makes names itself and its rabbit, and says what to do, also at 375 px. The case is a
// sale request that goes straight to genbanksansvarig (the seller has no e-mail); it is taken back afterwards.
test.use({ viewport: { width: 375, height: 812 } });

// WCAG contrast of two "rgb(r, g, b)" colours.
const contrast = (a: string, b: string) => {
  const [x, y] = [a, b].map((color) => {
    const [r, g, bl] = color
      .match(/\d+/g)!
      .slice(0, 3)
      .map((v) => +v / 255)
      .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl + 0.05;
  });
  return Math.max(x, y) / Math.min(x, y);
};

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
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  try {
    const title = `Försäljningsbegäran: ${RABBIT}`;
    await page.goto("/stamboken/inkorg");
    await page.getByRole("link", { name: new RegExp(title) }).click();
    await expect(page.getByRole("heading", { name: title })).toBeVisible();
    await expect(
      page.getByText("En köpare vill att försäljningen registreras."),
    ).toBeVisible();
    const step = page.getByRole("link", { name: "Öppna ärendet" });
    // the pane's link colour once made the button's text unreadable
    const [text, fill] = await step.evaluate((a) => [
      getComputedStyle(a).color,
      getComputedStyle(a).backgroundColor,
    ]);
    expect(contrast(text, fill)).toBeGreaterThan(4.5);

    // #403: a note written from the preview, whose step stays the only filled button
    await page.getByRole("button", { name: "Skriv anteckning" }).click();
    for (const name of ["Spara anteckningen", "Avbryt"]) {
      const background = await page
        .getByRole("button", { name })
        .evaluate((b) => getComputedStyle(b).backgroundColor);
      expect(background, name).not.toBe(fill);
    }
    const note = `Ringde köparen ${Date.now()}`;
    await page.getByRole("textbox", { name: "Anteckning" }).fill(note);
    await page.getByRole("radio", { name: "Ingen särskild person" }).check();
    await page.getByRole("button", { name: "Spara anteckningen" }).click();
    await expect(page.getByText(note)).toBeVisible();
    await page.reload();
    await expect(page.getByText(note)).toBeVisible();
    expect(errors.filter((e) => e.includes("same key"))).toEqual([]);
    // probably needed: in CI a click right after the reload did not navigate (hydration, not verified)
    await page.waitForLoadState("networkidle");
    await step.click();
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
