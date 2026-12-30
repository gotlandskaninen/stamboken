import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { adSections } from "@/lib/adSections";
import { manualSearchPages } from "@/lib/manualQuestions";
import { manualSearch, searchBlocks } from "@/lib/manualSearch";
import { manualSections } from "@/lib/manualSections";
// What members may type, collected before the search was built, with the anchors that answer.
import PHRASES from "./manualSearchPhrases.json";

const MANUAL = readFileSync("public/stamboken/manual/USER_MANUAL.md", "utf8");
const searchIn = (ads: boolean) =>
  manualSearch(manualSearchPages(manualSections(adSections(MANUAL, ads))));
const search = searchIn(true);
const found = (q: string) =>
  search(q).map((h) => h.href.split("#")[0].split("/").at(-1)!);

describe("the search in the manual (#817)", () => {
  it.each([
    ["kaninen är avliden", "rapportera-en-kanin-som-död"],
    ["ägarbyte", "sälja-eller-flytta-en-kanin"],
    ["byta adres", "uppdatera-din-profil"], // a letter is missing
    ["familjemedelm", "lägg-till-en-familjemedlem-eller-skötare"], // two changed places
    ["års rapport", "årsrapport"], // written apart
    ["glömt lösenord", "logga-in"],
  ])("%s finds %s", (query, section) => {
    expect(found(query).slice(0, 3)).toContain(section);
  });

  it("answers most of what members may type among the first three", () => {
    const sections = manualSections(MANUAL);
    const asked = Object.entries(PHRASES as Record<string, string[]>);
    const missed = asked.filter(([query, anchors]) => {
      const goals = anchors.map(
        (a) => sections.find((s) => s.anchors.includes(a))?.id,
      );
      expect(goals, query).not.toContain(undefined);
      return !found(query)
        .slice(0, 3)
        .some((id) => goals.includes(id));
    });
    // 72 of 82 when it was built; the text may change without a new count
    expect(asked.length - missed.length).toBeGreaterThanOrEqual(66);
  });

  it("says nothing when no word fits", () => {
    expect(search("xyzzy")).toEqual([]);
    expect(search("  ")).toEqual([]);
  });

  it("shows the paragraph that answers, with the hits marked", () => {
    const [hit] = search("dödsorsak");
    expect(hit.href).toMatch(/kanin-som-d%C3%B6d|kanin-som-död/);
    expect(hit.href).toContain("#:~:text=");
    expect(hit.excerpt.filter((m) => m.hit).map((m) => m.text)).toContain(
      "Dödsorsak",
    );
  });

  it("does not search the ads' sections while they are closed", () => {
    const titles = (ads: boolean) =>
      searchIn(ads)("annonsera").map((h) => h.title);
    expect(titles(true)).toContain("Annonsera en kanin");
    expect(titles(false)).not.toContain("Annonsera en kanin");
  });
});

it("cuts a section into paragraphs, steps and table rows", () => {
  const md = [
    "<!-- route: /x -->",
    "Ett stycke med [en länk](#x)",
    "på två rader.",
    "",
    "1. **Klicka** här",
    "   och vänta.",
    "2. Klart.",
    "",
    "## Tabell",
    "| Text | Gör så här |",
    "|---|---|",
    "| Fel | Ladda om |",
    "**Fliken**",
    "![Bild](a.png)",
  ].join("\n");
  expect(searchBlocks(md)).toEqual([
    { text: "Ett stycke med en länk på två rader.", heading: undefined },
    { text: "Klicka här och vänta.", heading: undefined },
    { text: "Klart.", heading: undefined },
    { text: "Tabell", heading: "Tabell" },
    { text: "Fel · Ladda om", heading: "Tabell" },
    { text: "Fliken", heading: "Fliken" },
  ]);
});
