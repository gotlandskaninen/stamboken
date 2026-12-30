import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { adSections } from "@/lib/adSections";
import { headingSlugger } from "@/lib/headingSlug";
import { manualHref, manualSections } from "@/lib/manualSections";

const MANUAL = readFileSync("public/stamboken/manual/USER_MANUAL.md", "utf8");
const FILM =
  "[Film: Så](https://gotlandskaninen.se/stamboken-online/manual#film-sa)";
const md = [
  "# Manual",
  "## Innehåll",
  "- [Kull](#kull)",
  "## Del 1",
  "### Kull",
  "Steg.",
  "#### Första `kullen`",
  "Mer.",
  "",
  "---",
  "",
  "### Skärmarna – uppfödare",
  "#### Årsrapport",
  FILM,
  "#### Min profil",
  "Fält.",
].join("\n");

describe("manualSections (#817)", () => {
  it("makes a page of every h3, and of every h4 under Skärmarna", () => {
    expect(manualSections(md)).toEqual([
      {
        id: "kull",
        title: "Kull",
        markdown: "Steg.\n## Första `kullen`\nMer.\n\n\n",
        anchors: ["kull", "första-kullen"],
        screen: false,
        part: "Del 1",
      },
      {
        id: "årsrapport",
        title: "Årsrapport",
        markdown: `${FILM}\n`,
        anchors: ["årsrapport", "film-sa"],
        screen: true,
        part: "Del 1",
      },
      {
        id: "min-profil",
        title: "Min profil",
        markdown: "Fält.\n",
        anchors: ["min-profil"],
        screen: true,
        part: "Del 1",
      },
    ]);
  });

  it.each([
    ["kull", "/stamboken-online/manual/kull"],
    ["första-kullen", "/stamboken-online/manual/kull#första-kullen"],
    ["film-sa", "/stamboken-online/manual/årsrapport#film-sa"],
    ["del-1", "/stamboken-online/manual"],
  ])("leads #%s to %s", (anchor, href) => {
    expect(manualHref(manualSections(md), anchor)).toBe(href);
  });

  // A page numbers its headings from the start, so a repeated heading would
  // get another anchor there than on GitHub: give it a name of its own.
  it("the manual has no heading twice", () => {
    const slug = headingSlugger();
    const numbered = [...MANUAL.matchAll(/^#{1,4} (.+)$/gm)]
      .map((m) => [m[1], slug(m[1].replace(/[*`]/g, ""))])
      .filter(
        ([text, id]) => id !== headingSlugger()(text.replace(/[*`]/g, "")),
      );
    expect(numbered).toEqual([]);
  });

  it("no anchor leads to two places", () => {
    const anchors = manualSections(MANUAL).flatMap((s) => s.anchors);
    expect(anchors.filter((a, i) => anchors.indexOf(a) !== i)).toEqual([]);
    expect(anchors).toContain("kullar-och-parningar");
  });

  it("the ads' text follows their switch into the sections", () => {
    const text = (open: boolean) =>
      manualSections(adSections(MANUAL, open)).find(
        (s) => s.id === "annonsera-en-kanin",
      )!.markdown;
    expect(text(false).trim()).toMatch(/^Annonserna är inte öppna än\.[^\n]*$/);
    expect(text(true).length).toBeGreaterThan(1000);
  });

  it("every step of the manual is on a page", () => {
    const lines = (s: string) => s.split("\n").filter((l) => /^\d+\. /.test(l));
    expect(manualSections(MANUAL).flatMap((s) => lines(s.markdown))).toEqual(
      lines(MANUAL),
    );
  });
});
