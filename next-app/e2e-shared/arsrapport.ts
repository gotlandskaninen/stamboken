import { expect, type Page } from "@playwright/test";

export const inboxItemsForHerd = (page: Page, herd: string) =>
  page
    .getByRole("region", { name: "Ärendelista", exact: true })
    .getByRole("link")
    .filter({ hasText: new RegExp(`\\b${herd}\\b`) }); // also in "1 foto från M9006"

export async function takePaperForm(page: Page, herd: string) {
  await page.goto(`/stamboken/inkorg?herd=${herd}`);
  // M9006 has two forms. Open the first one still waiting in the queue.
  await inboxItemsForHerd(page, herd).first().click();
  await page
    .getByRole("region", { name: "Valt ärende" })
    .getByText("Börja registrera", { exact: true })
    .click();
  await expect(page).toHaveURL(/\/stamboken\/inkorg\/\d+$/);
  const itemId = new URL(page.url()).pathname.split("/").pop();
  await page.getByRole("link", { name: "Mata in årsrapporten" }).click();
  await expect(page).toHaveURL(
    `/stamboken/arsrapport/${herd}/2025?post=${itemId}`,
  );
}

// Opens the report's form from the receipt. A click before React has hydrated the button is lost.
export async function changeReport(page: Page) {
  const button = page.getByRole("button", {
    name: /^(Ändra|Fortsätt ändra)$/,
  });
  await expect
    .poll(
      () =>
        button.evaluate((el) =>
          Object.keys(el).some((k) => k.startsWith("__reactFiber")),
        ),
      { timeout: 60_000 },
    )
    .toBe(true);
  await button.click();
}
