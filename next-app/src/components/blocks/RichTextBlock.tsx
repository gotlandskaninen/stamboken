import { Box, Typography } from "@mui/material";
import { RichText } from "@payloadcms/richtext-lexical/react";
import { richTextConverters } from "./richTextConverters";
import { TEXT_ROW } from "./textColumn";

interface Props {
  content: any;
  /** The first block on the page starts without a rule above it. */
  first?: boolean;
  /** Section ids unique on the whole page, from sectionIds() in RenderBlocks. */
  ids?: Array<string | undefined>;
}

export interface TextSection {
  title: string | null;
  children: any[];
}

// The text of a node with its nested inline nodes, such as a link.
function textOf(node: any): string {
  return node.text ?? (node.children ?? []).map(textOf).join("");
}

// One section per h2. What stands before the first h2 is a section without
// a heading.
export function splitSections(content: any): TextSection[] {
  const sections: TextSection[] = [];
  for (const node of content?.root?.children ?? []) {
    if (node.type === "heading" && node.tag === "h2") {
      sections.push({
        title: textOf(node),
        children: [],
      });
    } else {
      if (sections.length === 0) sections.push({ title: null, children: [] });
      sections[sections.length - 1].children.push(node);
    }
  }
  return sections;
}

// An id from the heading, so that a link can jump to the section:
// "När du köper en kanin" gives "nar-du-koper-en-kanin".
export function sectionId(title: string): string {
  return title
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

// Ids for the h2s of a page in order. A repeated heading gets "-2", "-3",
// and a heading of only "?" or an emoji gets none rather than id="".
export function sectionIds(
  titles: Array<string | null>,
  used: Set<string>,
): Array<string | undefined> {
  return titles.map((title) => {
    const base = title ? sectionId(title) : "";
    if (!base) return undefined;
    let id = base;
    for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
    used.add(id);
    return id;
  });
}

// Each section is a ruled row: on desktop the heading stands in the margin
// column and the text beside it, on phones the heading sits above the text.
export function RichTextBlockComponent({ content, first = false, ids }: Props) {
  if (!content) return null;
  const sections = splitSections(content);
  const sectionIdList =
    ids ??
    sectionIds(
      sections.map((s) => s.title),
      new Set(),
    );

  return (
    <>
      {sections.map((section, i) => (
        <Box
          key={i}
          component="section"
          id={sectionIdList[i]}
          sx={{
            ...TEXT_ROW,
            // Clears the sticky site header when a link jumps here.
            scrollMarginTop: "72px",
            rowGap: 3,
            py: { xs: 7, md: 9 },
            ...(first && i === 0
              ? { pt: 0 }
              : { borderTop: "1px solid var(--sb-line)" }),
          }}
        >
          {section.title ? (
            <Typography
              variant="h4"
              component="h2"
              // 26px: a margin column of about 200px holds two or three words.
              sx={{
                m: 0,
                fontWeight: 400,
                fontSize: { xs: "24px", md: "26px" },
              }}
            >
              {section.title}
            </Typography>
          ) : (
            <span />
          )}
          <Box
            sx={{
              minWidth: 0,
              "& h3": {
                mt: 3,
                mb: 1,
                fontWeight: 600,
                fontSize: { xs: "1.1rem", md: "1.2rem" },
                color: "text.secondary",
              },
              "& p, & li": {
                mb: 2,
                lineHeight: 1.7,
                fontSize: { xs: "1rem", md: "1.05rem" },
              },
              "& ul, & ol": { mt: 0, mb: 2, pl: 5 },
              "& li": { mb: 1 },
              "& > :last-child": { mb: 0 },
              // A long e-mail address breaks instead of widening a phone screen.
              "& a": { color: "primary.main", overflowWrap: "anywhere" },
            }}
          >
            <RichText
              data={{ root: { ...content.root, children: section.children } }}
              converters={richTextConverters}
            />
          </Box>
        </Box>
      ))}
    </>
  );
}
