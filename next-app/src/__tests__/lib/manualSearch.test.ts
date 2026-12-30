import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { adSections } from "@/lib/adSections";
import type { Films } from "@/lib/films";
import { manualSearchPages } from "@/lib/manualQuestions";
import { manualSearch, searchBlocks } from "@/lib/manualSearch";
import { manualSections } from "@/lib/manualSections";
// What members may type, collected before the search was built, with the anchors that answer.
import PHRASES from "./manualSearchPhrases.json";

const MANUAL = readFileSync("public/stamboken/manual/USER_MANUAL.md", "utf8");
const searchIn = (ads: boolean) =>
  manualSearch({
    pages: manualSearchPages(manualSections(adSections(MANUAL, ads)), {}),
  });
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
    ["säga upp mitt medlemskap", "årsrapport-för-en-besättning"],
    // å, ä and ö are letters of their own, and may be left out
    ["kaninen är slaktad", "rapportera-en-kanin-som-död"],
    ["byta far", "registrera-en-kull"],
    ["dod kanin", "rapportera-en-kanin-som-död"],
    // words that only look alike
    ["min dotter", "lägg-till-en-familjemedlem-eller-skötare"],
    ["fota kaninen", "lägg-till-bilder-på-en-kanin"],
    // two words with a meaning of their own
    ["skriva ut", "blanketter"],
    ["skicka in årsrapport", "årsrapport-för-en-besättning"],
    ["Kommer  inte in?", "logga-in"],
    ["det funkar inte", "felmeddelanden-och-vad-de-betyder"],
    ["hur fungerar årsrapporten", "årsrapport-för-en-besättning"],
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
    // 73 of 82 when it was built; the text may change without a new count
    expect(asked.length - missed.length).toBeGreaterThanOrEqual(66);
  });

  it("says nothing when no word fits", () => {
    expect(search("xyzzy")).toEqual([]);
    expect(search("  ")).toEqual([]);
    expect(search("medlemsavgift")).toEqual([]); // not in the manual
  });

  it("shows the paragraph that answers, with the hits marked", () => {
    const [hit] = search("dödsorsak");
    expect(hit.href).toMatch(/kanin-som-d%C3%B6d|kanin-som-död/);
    expect(hit.href).toContain("#:~:text=");
    expect(hit.excerpt.filter((m) => m.hit).map((m) => m.text)).toContain(
      "Dödsorsak",
    );
  });

  it("leads to the text below a heading, which the list of contents has too", () => {
    const [hit] = search("släktträd");
    expect(hit.excerpt.map((m) => m.text).join("")).toMatch(/^Släktträd: Välj/);
    expect(decodeURIComponent(hit.href)).toMatch(/#:~:text=Välj en av/);
  });

  it("opens a section whose title is what was asked for from the top", () => {
    for (const query of ["kanin död", "Kaninen har dött"]) {
      const [hit] = search(query);
      expect(hit.title).toBe("Rapportera en kanin som död");
      expect(hit.href).not.toContain("#");
      expect(hit.excerpt.length).toBeGreaterThan(0);
    }
  });

  it("tells in from out, and up from down", () => {
    expect(found("logga ut")).not.toEqual(found("logga in"));
    expect(search("ladda ner intyg")).not.toEqual(search("ladda upp intyg"));
  });

  it("leaves out a film that is not in the media library", () => {
    const pages = (films: Films) =>
      JSON.stringify(manualSearchPages(manualSections(MANUAL), films));
    const film = { staende: { url: "/film.mp4" } };
    expect(pages({})).not.toContain("Film: Så gör du");
    expect(pages({ "sa-gor-du-arsrapporten": film })).toContain(
      "Film: Så gör du",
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
