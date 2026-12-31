import { test, expect } from "../e2e-shared/test";

// #594: an ordinary member (G1274) in another member's herd (G1398).

test("a rabbit's page leads to its herd, which is read only", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/stamboken/individ/G1398-2011");

  // The herd it lives in is a link in its history (#676)
  await page
    .getByRole("link", { name: /^G1398/ })
    .first()
    .click();
  await expect(page).toHaveURL("/stamboken/min-besattning?herd=G1398");

  await expect(
    page.getByRole("heading", { name: "Besättningen" }),
  ).toBeVisible();
  await expect(page.getByText("Inga aktiva kaniner just nu.")).toBeVisible();
  await expect(page.getByRole("tab", { name: "Kaniner" })).toBeVisible();
  await expect(page.getByRole("tab", { name: /Kullar/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Redigera" })).toHaveCount(0);

  await page.goto("/stamboken/min-besattning?herd=G1398&tab=breeding");
  await expect(
    page.getByRole("heading", { name: "Besättningen" }),
  ).toBeVisible();
});
