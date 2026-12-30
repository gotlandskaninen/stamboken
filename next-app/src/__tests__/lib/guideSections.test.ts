import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ADS_CLOSED, adSections } from "@/lib/adSections";
import { anchorPages, guideStart, searchPages } from "@/lib/manualQuestions";
import { manualSearch } from "@/lib/manualSearch";
import { manualSections } from "@/lib/manualSections";
import { GUIDE_WORDS } from "@/app/(app)/medlem/guide/guide";
import { HANDBOK_WORDS } from "@/app/(app)/stamboken/(dashboard)/handbok/handbok";

const read = (file: string) => readFileSync(`content/${file}`, "utf8");

const tour = readFileSync("src/components/tour/tour.ts", "utf8");
const publicSearch = readFileSync("src/lib/manualSearch.ts", "utf8");

describe.each([
  {
    name: "the handbook",
    path: "/stamboken/handbok",
    constant: "HANDBOK_PATH",
    markdown: adSections(read("handbok/HANDBOK.md"), true),
    words: HANDBOK_WORDS,
    asked: [
      ["byta kullnummer", "numrera-om-kullar-med-registrerade-kaniner"],
      ["ge behörighet", "ge-eller-ta-bort-en-roll"],
      ["spärra konto", "inaktivera-eller-aktivera-ett-konto"],
      ["ärenden", "arbeta-i-inkorgen"],
      ["glömt lösenord", "återställa-ett-lösenord"],
    ],
  },
  {
    name: "the matrikel guide",
    path: "/medlem/guide",
    constant: "GUIDE_PATH",
    markdown: read("matrikel-guide/GUIDE.md"),
    words: GUIDE_WORDS,
    asked: [
      ["betalat medlemsavgiften", "notera-betald-avgift"],
      ["medlem har flyttat", "ändra-adress"],
      ["neka ansökan", "avslå-en-ansökan"],
      ["excel", "exportera"],
      ["säga upp medlemskap", "avsluta-ett-medlemskap"],
      ["gå ur föreningen", "avsluta-ett-medlemskap"],
    ],
  },
])("$name in pages (#817)", ({ path, constant, markdown, words, asked }) => {
  const sections = manualSections(markdown, { parts: true });
  const { groups, homes, rest } = guideStart(sections, path);

  it("leaves no text out", () => {
    const text = (md: string) =>
      md
        .split("\n")
        .filter((l) => l.trim() && l !== "---" && !/^#+ /.test(l))
        .join("\n");
    const [, ...parts] = markdown.split(/^(?=## )/m);
    const body = parts.filter((p) => !p.startsWith("## Innehåll")).join("");
    expect(text(sections.map((s) => s.markdown).join(""))).toBe(text(body));
  });

  it("reaches every section once from the first page", () => {
    const ids = [...groups.flatMap((g) => g.questions), ...rest].map(
      (l) => l.section,
    );
    expect(ids.toSorted()).toEqual(sections.map((s) => s.id).toSorted());
    expect(
      [...homes.values()].every((h) => groups.some((g) => g.id === h)),
    ).toBe(true);
  });

  it("leads on from a part's own page to the part's sections", () => {
    const parts = sections.filter((s) => s.title === s.part);
    expect(parts.length).toBeGreaterThan(0);
    const withTasks = parts.filter((p) =>
      groups.some((g) => g.title === p.title),
    );
    expect(withTasks.filter((p) => !homes.has(p.id))).toEqual([]);
  });

  it("has a page for every link within it", () => {
    const pages = anchorPages(sections, path);
    const lost = sections
      .flatMap((s) => [...s.markdown.matchAll(/\]\(#([^)]+)\)/g)])
      .map((m) => decodeURIComponent(m[1]))
      .filter((anchor) => !pages[anchor]?.startsWith(`${path}/`));
    expect(lost).toEqual([]);
  });

  it("has a page for every link from the guided tour", () => {
    const anchors = [
      ...tour.matchAll(new RegExp(`\\{${constant}\\}#([^\`]+)\``, "g")),
    ].map((m) => m[1]);
    expect(anchors.length).toBeGreaterThan(0);
    const pages = anchorPages(sections, path);
    expect(anchors.filter((a) => !pages[a]?.startsWith(`${path}/`))).toEqual(
      [],
    );
  });

  it("keeps its words out of the search everyone downloads", () => {
    expect(words.filter((row) => publicSearch.includes(row))).toEqual([]);
  });

  it.each(asked)("the search for %s finds %s", (query, section) => {
    const pages = searchPages(sections, groups, path);
    const found = manualSearch({ pages, words })(query)
      .slice(0, 3)
      .map((h) => h.href.split("#")[0]);
    expect(found).toContain(`${path}/${section}`);
  });
});

it("the handbook's search has nothing about the ads while they are closed", () => {
  const sections = manualSections(
    adSections(read("handbok/HANDBOK.md"), false),
    { parts: true },
  );
  expect(sections.some((s) => s.markdown.trim() === ADS_CLOSED)).toBe(true);
  const path = "/stamboken/handbok";
  const { groups, rest } = guideStart(sections, path);
  const pages = searchPages(sections, groups, path);
  const titles = [
    ...pages.map((p) => p.title),
    ...[...groups.flatMap((g) => g.questions), ...rest].map((l) => l.text),
  ];
  expect(titles).not.toContain("Ta hand om en anmäld annons");
});
