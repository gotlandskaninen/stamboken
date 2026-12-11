import { expect, type Locator, type Page } from "@playwright/test";

/**
 * Papper i registreringsdialogen (#463): fotot av intyget och bocken. `dialog` är rutan som
 * innehåller fältet; bilden ritas i sidan som i arsrapport-lank.spec.ts.
 */
export async function attachCertificatePhoto(page: Page, dialog: Locator) {
  const drawn = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 800;
    canvas.height = 600;
    const g = canvas.getContext("2d")!;
    g.fillStyle = "#f4f1e6";
    g.fillRect(0, 0, 800, 600);
    g.fillStyle = "#1b1b24";
    g.font = "32px sans-serif";
    g.fillText("Härstamningsbevis (prov)", 40, 80);
    return canvas.toDataURL("image/png").split(",")[1];
  });
  await dialog.getByLabel("Ta foto av intyget").setInputFiles({
    name: "intyg.png",
    mimeType: "image/png",
    buffer: Buffer.from(drawn, "base64"),
  });
  await expect(dialog.getByText("Fotot är uppladdat.")).toBeVisible({
    timeout: 30_000,
  });
  await dialog
    .getByRole("checkbox", { name: /stämmer med pappersintyget/ })
    .check();
}
