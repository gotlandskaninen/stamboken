import { test, expect } from "../e2e-shared/test";

// A breeder who types a matrikel address is told so, not shown the error page (#474).
for (const path of [
  "/medlem/matrikel",
  "/medlem/matrikel/1",
  "/medlem/ansokningar",
  "/medlem/ansokningar/1",
  "/medlem/statistik",
]) {
  test(`a breeder is refused with a message on ${path}`, async ({ page }) => {
    await page.goto(path);
    await expect(
      page.getByText("Du har ingen behörighet till matrikeln."),
    ).toBeVisible();
  });
}
