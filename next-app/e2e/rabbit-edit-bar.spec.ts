import { test, expect } from "@playwright/test";

// #660: Spara och Avbryt syns hela redigeringen. Sparar ingenting, så seeden rörs inte.
test("redigeringsraden syns före första ändringen", async ({ page }) => {
  await page.goto("/stamboken/individ/G1274-1911");
  await page.getByRole("button", { name: "Redigera" }).click();

  const status = page.getByRole("status").filter({ hasText: /ändringar/ });
  const save = page.getByRole("button", { name: "Spara", exact: true });
  await expect(status).toHaveText("Inga ändringar än");
  await expect(save).toBeDisabled();

  // An empty field typed in and emptied again is no change.
  const note = page.getByRole("textbox", { name: "Färganteckning" });
  await expect(note).toHaveValue("");
  await note.fill("x");
  await expect(status).toHaveText("Osparade ändringar");
  await expect(save).toBeEnabled();
  await note.fill("");
  await expect(status).toHaveText("Inga ändringar än");

  await page.getByRole("button", { name: "Avbryt" }).click();
  await expect(save).toBeHidden();
});
