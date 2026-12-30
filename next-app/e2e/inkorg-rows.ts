import { expect, type Page } from "@playwright/test";

// #787: the certificate form shows one row of those that differ at a time.

/** The row, in either part of the form. */
export const rowOf = (page: Page, label: string) =>
  page.locator(`[data-row="${label}"]`);

/** A row of the first part, opened if it is closed or settled. */
export async function opened(page: Page, label: string) {
  const section = page.getByRole("region", {
    name: `Att avgöra: ${label}`,
    exact: true,
  });
  const change = page.getByRole("button", {
    name: `Ändra ${label}`,
    exact: true,
  });
  const closed = page.locator(`button[data-row="${label}"]`);
  await expect(async () => {
    if (!(await section.isVisible()))
      await change.or(closed).click({ timeout: 1000 });
    await expect(section).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 15000 });
  return section;
}

/** Answers the question about a row; the row then closes. */
export async function answer(page: Page, label: string, name: string | RegExp) {
  await (await opened(page, label)).getByRole("button", { name }).click();
}

export async function expectAnswer(
  page: Page,
  label: string,
  name: string | RegExp,
  chosen: boolean,
) {
  await expect(
    (await opened(page, label)).getByRole("button", { name }),
  ).toHaveAttribute("aria-pressed", String(chosen));
}

/** The field of a raised row, which a row with a question has to be asked for. */
export async function writable(page: Page, label: string) {
  const field = page.getByLabel(label, { exact: true });
  const section = await opened(page, label);
  if (!(await field.isVisible()))
    await section
      .getByRole("button", { name: /(skriv|Skriv|välj) själv$/ })
      .click();
  return field;
}
