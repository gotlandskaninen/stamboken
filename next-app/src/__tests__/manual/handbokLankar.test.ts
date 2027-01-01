// #916: the Inkorg's links into the handbook lead to pages and parts that exist
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ROUTINES } from "@/app/(app)/stamboken/(dashboard)/inkorg/HandbookLink";
import { headingSlugger } from "@/lib/headingSlug";
import { HANDBOK_PATH } from "@/lib/constants";
import { guideStart } from "@/lib/manualQuestions";
import { manualSections } from "@/lib/manualSections";

const sections = manualSections(
  readFileSync(path.resolve("content/handbok/HANDBOK.md"), "utf8"),
  { parts: true },
);

describe("the queue's links to the handbook", () => {
  it.each(Object.values(ROUTINES))("has a page for %s", (title) => {
    expect(sections.map((s) => s.id)).toContain(headingSlugger()(title));
  });

  it("has the part Ny i inkorgen on the start page", () => {
    expect(
      guideStart(sections, HANDBOK_PATH).groups.map((g) => g.id),
    ).toContain(`fragor-${headingSlugger()("Ny i inkorgen")}`);
  });
});
