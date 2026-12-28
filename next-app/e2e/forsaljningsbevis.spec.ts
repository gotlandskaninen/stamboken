import { readFile } from "node:fs/promises";
import { test, expect } from "../e2e-shared/test";

// Auth: storageState gk-owner. G1274-2311 "Visby Junior" stands in the owner's herd; this test only reads it
// (as pedigree.spec does). The PDF is rendered for real: the route's own tests mock the renderer.
test.describe("Försäljningsbevis", () => {
  test("säljaren laddar ner ett förtryckt bevis från kaninens sida", async ({
    page,
  }) => {
    // The seller's choice in Min profil, so that the dialog does not stop to ask (its own tests cover the question)
    const val = await page.request.put("/api/v2/forsaljningsbevis/kontakt", {
      data: { show: true },
    });
    expect(val.status()).toBe(200);
    await page.goto("/stamboken/individ/G1274-2311");
    await page.getByRole("button", { name: "Mer", exact: true }).click();
    await page
      .getByRole("menuitem", { name: "Skriv ut försäljningsbevis" })
      .click();
    const dialog = page.getByRole("dialog", { name: "Försäljningsbevis" });
    await expect(dialog.getByLabel(/^G1274-2311/)).toBeChecked({
      timeout: 15000,
    });

    for (const fraga of [/köparens namn och adress/, /säljdagen/]) {
      await dialog
        .getByRole("group", { name: fraga })
        .getByLabel("Nej")
        .check();
    }
    const [nedladdning] = await Promise.all([
      page.waitForEvent("download"),
      dialog
        .getByRole("button", { name: "Ladda ner försäljningsbevis (PDF)" })
        .click(),
    ]);
    expect(nedladdning.suggestedFilename()).toBe(
      "G1274-2311_forsaljningsbevis.pdf",
    );
    const pdf = await readFile((await nedladdning.path())!);
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
  });
});
