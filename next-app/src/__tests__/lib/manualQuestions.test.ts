import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { adSections } from "@/lib/adSections";
import { FILM_NAMES } from "@/lib/films";
import { manualStart, QUESTIONS } from "@/lib/manualQuestions";
import { manualSections } from "@/lib/manualSections";

const MANUAL = readFileSync("public/stamboken/manual/USER_MANUAL.md", "utf8");
const FILMS = Object.fromEntries(FILM_NAMES.map((name) => [name, {}]));
const start = (ads: boolean, films = FILMS) =>
  manualStart(manualSections(adSections(MANUAL, ads)), films);
const texts = (s: ReturnType<typeof manualStart>) => [
  ...s.groups.flatMap((g) => g.questions.map((q) => q.text)),
  ...s.rest.map((r) => r.text),
];

describe("the manual's first page (#817)", () => {
  it("every question leads to a section of the manual", () => {
    const shown = start(true).groups.flatMap((g) =>
      g.questions.map((q) => q.text),
    );
    const asked = QUESTIONS.flatMap(([, qs]) => qs.map(([text]) => text));
    expect(asked.filter((q) => !shown.includes(q))).toEqual([]);
  });

  it("every section is reached from the first page", () => {
    const { groups, rest } = start(true);
    const hrefs = [...groups.flatMap((g) => g.questions), ...rest].map(
      (l) => l.href.split("#")[0].split("/").at(-1)!,
    );
    const ids = manualSections(adSections(MANUAL, true)).map((s) => s.id);
    expect(ids.filter((id) => !hrefs.includes(id))).toEqual([]);
  });

  it("shows no link about the ads while they are closed", () => {
    const about = (ads: boolean) =>
      texts(start(ads)).filter((t) => /annons|Söka en kanin att köpa/i.test(t));
    expect(about(true).length).toBeGreaterThan(4);
    expect(about(false)).toEqual([]);
  });

  it("asks about the films only when there are any", () => {
    const film = "Se filmerna om årsrapporten";
    expect(texts(start(true))).toContain(film);
    expect(texts(start(true, {}))).not.toContain(film);
  });

  it("a section asked for in two groups leads back to the one it was opened from", () => {
    const { groups, homes } = start(true);
    const href = (id: string) =>
      groups
        .find((g) => g.id === id)!
        .questions.find((q) => q.section === "ladda-upp-intyg")!.href;
    const page = "/stamboken-online/manual/ladda-upp-intyg";
    expect(homes.get("ladda-upp-intyg")).toBe("fragor-köpa-och-sälja");
    expect(href("fragor-köpa-och-sälja")).toBe(page);
    expect(href("fragor-intyg")).toBe(`${page}?fran=fragor-intyg`);
    expect(homes.has("om-manualen")).toBe(false);
  });
});
