import { MANUAL_PATH } from "./constants";
import { filmInHref } from "./films";
import { headingSlugger } from "./headingSlug";

/** A line that is only bold text stands as a heading: the tabs of Min besättning. */
export const BOLD_LINE = /^\*\*([^*]+)\*\*$/;

/** One page of the manual, the handbook or the matrikel guide: a section with its sub-headings, which stand as h2 under the page's title. */
export type ManualSection = {
  /** The section's heading anchor, which is also its address. */
  id: string;
  title: string;
  markdown: string;
  /** Every anchor that leads into the section: its headings, bold lines and films. */
  anchors: string[];
  /** Describes a page in Stamboken, not how to do something. */
  screen: boolean;
  /** The h2 it stands under. */
  part: string;
};

/**
 * The manual cut into pages: every h3 with its h4s, except under "Skärmarna",
 * where every h4 describes a page of its own in Stamboken. The anchors are
 * counted over the whole file, so they are the ones GitHub has.
 *
 * With `parts` the text between an h2 and its first h3 is a page too: in the
 * matrikel guide it describes a page in Stamboken.
 */
export function manualSections(
  markdown: string,
  { parts = false } = {},
): ManualSection[] {
  const slug = headingSlugger();
  const sections: ManualSection[] = [];
  let section: ManualSection | null = null;
  let screens = false;
  let part = "";
  for (const line of markdown.split("\n")) {
    const heading = /^(#{1,4}) (.+)$/.exec(line);
    if (!heading) {
      // the rule between two parts of the manual belongs to neither
      if (!section || line === "---") continue;
      section.markdown += `${line}\n`;
      const film = filmInHref(/^\[.+\]\((.+)\)$/.exec(line)?.[1]);
      if (film) section.anchors.push(`film-${film}`);
      const bold = BOLD_LINE.exec(line)?.[1];
      if (bold) section.anchors.push(headingSlugger()(bold));
      continue;
    }
    const level = heading[1].length;
    const title = heading[2].replace(/[*`]/g, "");
    const id = slug(title);
    if (level < 4) {
      screens = level === 3 && title.startsWith("Skärmarna");
      section = null;
    }
    if (level === 2) part = title;
    const page = { id, title, markdown: "", anchors: [id], part };
    if (level === 2 && parts && title !== "Innehåll") {
      section = { ...page, screen: true };
      sections.push(section);
    } else if (level === 3 ? !screens : level === 4 && (screens || !section)) {
      section = { ...page, screen: screens };
      sections.push(section);
    } else if (section) {
      section.markdown += `## ${heading[2]}\n`;
      section.anchors.push(id);
    }
  }
  return sections.filter((s) => s.markdown.trim());
}

/** Where a link to an anchor leads: the page with the section, or, for a part or the contents, the first page. */
export function manualHref(
  sections: ManualSection[],
  anchor: string,
  path = MANUAL_PATH,
): string {
  const home = sections.find((s) => s.anchors.includes(anchor));
  if (!home) return path;
  return `${path}/${home.id}${anchor === home.id ? "" : `#${anchor}`}`;
}
