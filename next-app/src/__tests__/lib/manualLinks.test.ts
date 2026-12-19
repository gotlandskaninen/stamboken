import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";
import { headingSlugger } from "@/lib/headingSlug";

// The manual is public and the handbook is not, so a link from one into the
// other must go the right way: the public manual never links into the handbook
// (a visitor who is not signed in would get a 404), and the handbook reaches
// the manual with its full address.
const read = (file: string) =>
  readFileSync(path.join(process.cwd(), file), "utf8");
const MANUAL = read("public/stamboken/manual/USER_MANUAL.md");
const HANDBOK = read("content/handbok/HANDBOK.md");
const GUIDE = read("content/matrikel-guide/GUIDE.md");
const MANUAL_URL = "https://gotlandskaninen.se/stamboken-online/manual#";

function anchors(markdown: string): Set<string> {
  const slug = headingSlugger();
  return new Set(
    [...markdown.matchAll(/^#{1,4} (.+)$/gm)].map((m) =>
      slug(m[1].replace(/[*`]/g, "")),
    ),
  );
}
const inPageLinks = (markdown: string) =>
  [...markdown.matchAll(/\]\(#([^)\s]+)\)/g)].map((m) => m[1]);

describe("manual and handbook links", () => {
  it("every in-page link in the manual lands on a manual heading", () => {
    const have = anchors(MANUAL);
    expect(inPageLinks(MANUAL).filter((a) => !have.has(a))).toEqual([]);
  });

  it("every in-page link in the handbook lands on a handbook heading", () => {
    const have = anchors(HANDBOK);
    expect(inPageLinks(HANDBOK).filter((a) => !have.has(a))).toEqual([]);
  });

  it("every link from the handbook into the manual lands on a manual heading", () => {
    const have = anchors(MANUAL);
    const links = [
      ...HANDBOK.matchAll(
        /\]\(https:\/\/gotlandskaninen\.se\/stamboken-online\/manual#([^)\s]+)\)/g,
      ),
    ].map((m) => m[1]);
    expect(links.length).toBeGreaterThan(0);
    expect(links.filter((a) => !have.has(decodeURIComponent(a)))).toEqual([]);
  });

  it("every link from the matrikel guide into the manual lands on a manual heading", () => {
    const have = anchors(MANUAL);
    const links = [
      ...GUIDE.matchAll(
        /\]\(https:\/\/gotlandskaninen\.se\/stamboken-online\/manual#([^)\s]+)\)/g,
      ),
    ].map((m) => m[1]);
    expect(links.filter((a) => !have.has(decodeURIComponent(a)))).toEqual([]);
    expect(GUIDE).not.toContain("/stamboken/handbok");
  });

  it("the manual does not link into the handbook", () => {
    expect(MANUAL).not.toContain("/stamboken/handbok");
    expect(MANUAL_URL).toContain("manual#");
  });
});
