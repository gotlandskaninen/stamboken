import { test, expect } from "../e2e-shared/test";

// The placeholder PDFs from `flask seed arsrapport` (cli/seed.py, _blanketter). Auth: storageState gk-owner.
test.describe("Blanketter", () => {
  test("besättningen hämtar blanketterna, utan inloggning går det inte", async ({
    page,
    playwright,
    baseURL,
  }) => {
    await page.goto("/stamboken/blanketter");
    const lankar = page.getByRole("main").getByRole("link", {
      name: /^Ladda ner/,
    });
    await expect(lankar).toHaveCount(3);

    const [arsblankett] = await Promise.all([
      page.waitForEvent("download"),
      lankar.first().click(),
    ]);
    expect(arsblankett.suggestedFilename()).toBe("arsblankett.pdf");

    const [nedladdning] = await Promise.all([
      page.waitForEvent("download"),
      lankar.nth(1).click(),
    ]);
    expect(nedladdning.suggestedFilename()).toBe("genbanksintyg-datormall.pdf");

    const url = "/api/v2/blanketter/forsaljningsbevis.pdf";
    const inloggad = await page.request.get(url);
    expect(inloggad.status()).toBe(200);
    expect(inloggad.headers()["content-type"]).toBe("application/pdf");

    const anonym = await playwright.request.newContext({
      baseURL,
      storageState: { cookies: [], origins: [] },
    });
    for (const sluten of [url, "/api/v2/arsrapport/blankett.pdf"])
      expect((await anonym.get(sluten)).status()).toBe(401);

    // The bevis link on the page is the public address: no session, still the PDF.
    const publik = await lankar.nth(2).getAttribute("href");
    expect(publik).toBe("/api/v2/blanketter/publik/forsaljningsbevis.pdf");
    const oppen = await anonym.get(publik!);
    expect(oppen.status()).toBe(200);
    expect(oppen.headers()["content-type"]).toBe("application/pdf");
    await anonym.dispose();
  });
});
