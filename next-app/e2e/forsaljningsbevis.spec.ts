import { readFile } from "node:fs/promises";
import { test, expect } from "@playwright/test";

// Auth: storageState gk-owner. G1274-2311 "Visby Junior" stands in the owner's herd; this test only reads it
// (as pedigree.spec does). The PDF is rendered for real: the route's own tests mock the renderer.
test.describe("Försäljningsbevis", () => {
  test("säljaren laddar ner ett förtryckt bevis från kaninens sida", async ({
    page,
  }) => {
    await page.goto("/stamboken/individ/G1274-2311");
    await page.getByRole("button", { name: "Fler åtgärder" }).click();
    await page
      .getByRole("menuitem", { name: "Skriv ut försäljningsbevis" })
      .click();
    const dialog = page.getByRole("dialog", { name: "Försäljningsbevis" });
    await expect(dialog.getByLabel(/^G1274-2311/)).toBeChecked({
      timeout: 15000,
    });

    const [nedladdning] = await Promise.all([
      page.waitForEvent("download"),
      dialog
        .getByRole("button", { name: "Ladda ner försäljningsbevis (PDF)" })
        .click(),
    ]);
    expect(nedladdning.suggestedFilename()).toBe("forsaljningsbevis-G1274.pdf");
    const pdf = await readFile((await nedladdning.path())!);
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
  });
});
