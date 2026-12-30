import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { adSections } from "@/lib/adSections";
import { groupOf, manualStart, QUESTIONS } from "@/lib/manualQuestions";
import { manualSections } from "@/lib/manualSections";

const MANUAL = readFileSync("public/stamboken/manual/USER_MANUAL.md", "utf8");
const start = (ads: boolean) =>
  manualStart(manualSections(adSections(MANUAL, ads)));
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

  it("finds the group a section belongs to", () => {
    const sections = manualSections(adSections(MANUAL, true));
    const { groups } = manualStart(sections);
    const group = (id: string) =>
      groupOf(groups, sections.find((s) => s.id === id)!)?.id;
    expect(group("logga-in")).toBe("fragor-logga-in");
    expect(group("årsrapport-för-en-besättning")).toBe("fragor-årsrapporten");
    expect(group("om-manualen")).toBeUndefined();
  });
});
