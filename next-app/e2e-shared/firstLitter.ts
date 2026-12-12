import { expect, type Locator, type Page } from "@playwright/test";

/** Waits for `save`, answering "Är det årets första kull?" with Ja when the litter is the year's first (#513). */
export async function answerFirstLitter(page: Page, save: Locator) {
  const yes = page.getByRole("radio", { name: "Ja, det är kull 1" });
  await expect(async () => {
    if (await yes.isVisible()) await yes.check();
    await expect(save).toBeEnabled({ timeout: 500 });
  }).toPass({ timeout: 15000 });
}
