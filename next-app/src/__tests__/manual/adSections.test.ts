import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { ADS_CLOSED, adSections } from "@/lib/adSections";

const md = [
  "## Del",
  "### Annonsera",
  "",
  ADS_CLOSED,
  "",
  "Hemligt steg.",
  "",
  "#### Underrubrik",
  "Mer hemligt.",
  "### Sälja",
  "Har kaninen en annons (när annonserna har öppnat) tas den bort.",
].join("\n");

describe("adSections (#60)", () => {
  it("shows only the heading and the notice while the ads are off", () => {
    expect(adSections(md, false)).toBe(
      [
        "## Del",
        "### Annonsera",
        "",
        ADS_CLOSED,
        "",
        "### Sälja",
        "Har kaninen en annons (när annonserna har öppnat) tas den bort.",
      ].join("\n"),
    );
  });

  it("shows the sections without the notice once on", () => {
    const on = adSections(md, true);
    expect(on).toContain("### Annonsera\n\nHemligt steg.");
    expect(on).toContain("Har kaninen en annons tas den bort.");
    expect(on).not.toContain(ADS_CLOSED);
  });

  it.each([
    "public/stamboken/manual/USER_MANUAL.md",
    "content/handbok/HANDBOK.md",
  ])("leaves no notice behind in %s", (file) => {
    const source = readFileSync(file, "utf8");
    expect(source).toContain(ADS_CLOSED);
    expect(adSections(source, true)).not.toContain("har öppnat)");
    expect(adSections(source, true)).not.toContain("inte öppna än");
    expect(adSections(source, false)).not.toMatch(
      /Klicka \*\*Ladda ner annonserna|Öppna kaninens sida och klicka \*\*Annonsera/,
    );
  });
});
