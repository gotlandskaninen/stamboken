import { expect, type Locator, type Page } from "@playwright/test";

/** Writes the paper's number as the member does (#927): litter and kit in their boxes, another herd or year whole. */
export async function writePaperNumber(scope: Locator | Page, number: string) {
  const litter = scope.getByRole("textbox", { name: /^Kull/ });
  await expect(litter).toBeEnabled({ timeout: 30000 }); // the birth date gives the year
  const prefix = (
    await litter.locator("xpath=ancestor::fieldset[1]//strong").innerText()
  ).replace(/\s/g, "");
  const [, litterNumber, kit] = number.match(/^[A-Z]+\d+-\d{2}(\d+)(\d)$/)!;
  if (number.startsWith(prefix)) {
    await litter.fill(litterNumber);
    await scope.getByRole("textbox", { name: /^Unge/ }).fill(kit);
  } else {
    await scope
      .getByRole("button", { name: "Det står något annat på intyget" })
      .click();
    await scope
      .getByRole("textbox", { name: /^Individnummer på pappret/ })
      .fill(number);
  }
}
