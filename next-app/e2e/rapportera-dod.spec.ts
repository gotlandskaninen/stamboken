import { expect, test } from "@playwright/test";

// Auth: storageState gk-owner. G1274-2311 "Visby Junior" is only read: every save here is refused.
for (const width of [375, 1280]) {
  test(`Rapportera död visar i dialogen varför ett datum nekas vid ${width} px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 812 });
    await page.goto("/stamboken/individ/G1274-2311");
    const open = async () => {
      await page.getByRole("button", { name: "Fler åtgärder" }).click();
      await page.getByRole("menuitem", { name: "Rapportera död" }).click();
    };
    await open();
    const dialog = page.getByRole("dialog", { name: "Rapportera död" });
    const date = dialog.getByRole("group", { name: /Dödsdatum/ });
    await date.locator('[data-sectionindex="0"]').click();
    await date.pressSequentially("20000101"); // long before the birth
    await date.press("Tab");
    await dialog
      .getByRole("button", { name: "Bekräfta dödsrapportering" })
      .click();

    const error = dialog.getByTestId("death-error");
    await expect(error).toHaveText(
      "Dödsdatumet kan inte vara före födelsen eller senare än i dag. Är uppgifterna i Stamboken fel, kontakta genbanksansvarig.",
      { timeout: 15000 },
    );
    await error.scrollIntoViewIfNeeded();
    await expect(error).toBeInViewport({ ratio: 1 });
    expect(
      await error.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);

    // Cancelled and opened again: the old error is gone, and after a reload the rabbit still lives.
    await dialog.getByRole("button", { name: "Avbryt" }).click();
    await expect(dialog).toBeHidden();
    await open();
    await expect(dialog).toBeVisible();
    await expect(error).toHaveCount(0);
    await page.reload();
    await page.getByRole("button", { name: "Fler åtgärder" }).click();
    await expect(
      page.getByRole("menuitem", { name: "Rapportera död" }),
    ).toBeVisible();
  });
}
