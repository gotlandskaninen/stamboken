import { open } from "node:fs/promises";
import path from "node:path";
import type { ReactNode } from "react";
import { Box } from "@mui/material";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { filmInHref, type Films } from "@/lib/films";
import { headingSlugger } from "@/lib/headingSlug";
import { FilmPlayer } from "./FilmPlayer.client";

// Renders a Markdown guide (the public manual, the matrikel guide): headings
// with GitHub-style anchors, screenshots with reserved space, and the guide's
// parts in a side menu on wide screens.

type Size = { width: number; height: number } | null;
type HastNode = {
  type: string;
  tagName?: string;
  value?: string;
  properties?: { href?: unknown };
  children?: HastNode[];
};

function textOf(node: HastNode | undefined): string {
  if (!node) return "";
  if (node.type === "text") return node.value ?? "";
  return (node.children ?? []).map(textOf).join("");
}

// Screenshot sizes from the PNG header, so the page reserves their space
// before they load. The files only change with a release; cache per process.
const sizes = new Map<string, Size>();

async function pngSize(file: string): Promise<Size> {
  if (sizes.has(file)) return sizes.get(file)!;
  let size: Size = null;
  try {
    const handle = await open(file);
    try {
      const { buffer } = await handle.read(Buffer.alloc(24), 0, 24, 0);
      size = {
        width: buffer.readUInt32BE(16),
        height: buffer.readUInt32BE(20),
      };
    } finally {
      await handle.close();
    }
  } catch {
    // a missing image renders without reserved space
  }
  sizes.set(file, size);
  return size;
}

// The guide's parts (its h2s) with the anchors the article renders, for the
// side menu on wide screens: same slugger, same heading order.
function parts(markdown: string) {
  const slug = headingSlugger();
  return [...markdown.matchAll(/^(#{1,4}) (.+)$/gm)]
    .map((m) => {
      const text = m[2].replace(/[*`]/g, "");
      return { level: m[1].length, text, id: slug(text) };
    })
    .filter((h) => h.level === 2 && h.id !== "innehåll");
}

function components(
  imageUrl: string,
  imageSizes: Map<string, Size>,
  films: Films,
  linkTo: (href: string) => string,
  section: boolean,
): Components {
  const slug = headingSlugger();
  const heading =
    (Tag: "h2" | "h3" | "h4") =>
    // eslint-disable-next-line react/display-name
    ({ node, children }: { node?: unknown; children?: ReactNode }) => (
      <Tag id={slug(textOf(node as HastNode))}>{children}</Tag>
    );
  return {
    // The page header carries the title; the h1 is still slugged so repeats
    // number the same way as on GitHub.
    h1: ({ node }) => {
      slug(textOf(node as HastNode));
      return null;
    },
    h2: heading("h2"),
    h3: heading("h3"),
    h4: heading("h4"),
    img: ({ src, alt }) => {
      const name = typeof src === "string" ? src : "";
      const size = imageSizes.get(name);
      return (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={name ? imageUrl + name : undefined}
          alt={alt ?? ""}
          width={size?.width}
          height={size?.height}
          loading="lazy"
          decoding="async"
        />
      );
    },
    // A paragraph that is only a link to a film becomes the player. While the
    // film is not in the media library only its anchor is left, for the links.
    p: ({ node, children }) => {
      const [only, ...rest] = (node as HastNode | undefined)?.children ?? [];
      // a line that is only bold text is a heading a question can lead to
      if (section && !rest.length && only?.tagName === "strong")
        return <p id={headingSlugger()(textOf(only))}>{children}</p>;
      const name = rest.length ? null : filmInHref(only?.properties?.href);
      if (!name) return <p>{children}</p>;
      const film = films[name];
      return film ? (
        <FilmPlayer id={`film-${name}`} title={textOf(only)} film={film} />
      ) : (
        <div id={`film-${name}`} />
      );
    },
    // The manual links to the site with its full address so the link also
    // works on GitHub; here it stays on whichever host serves the page.
    a: ({ href, children }) => (
      <a
        href={
          href &&
          linkTo(href.replace(/^https:\/\/gotlandskaninen\.se(?=\/)/, ""))
        }
      >
        {children}
      </a>
    ),
    // Wide tables scroll inside their box, not the page (ADR-0010). The box
    // takes focus so a keyboard can scroll it too.
    table: ({ children }) => (
      <div
        className="table-scroll"
        role="region"
        aria-label="Tabell, går att scrolla i sidled"
        tabIndex={0}
      >
        <table>{children}</table>
      </div>
    ),
  };
}

export const LINK = {
  color: "ink.main",
  textDecorationColor: "var(--sb-line-strong)",
  textUnderlineOffset: "3px",
  "&:hover": { textDecorationColor: "var(--sb-lera)" },
} as const;

// A heading inside a section: h3 in the whole guide, h2 where the section is a page of its own.
const SUBHEADING = {
  mt: { xs: 9, md: 11 },
  mb: 3,
  fontFamily: "var(--sb-display)",
  fontSize: { xs: "23px", md: "26px" },
  fontWeight: 500,
  lineHeight: 1.2,
} as const;

/** Clear of the menu, and of the bar on a section's page. */
export const BELOW_BARS = "calc(var(--shell-top, 73px) + 87px)";

export type TextProps = {
  markdown: string;
  /** Directory on disk the screenshots are read from (for their sizes). */
  imageDir: string;
  /** URL prefix the screenshots are served under. */
  imageUrl: string;
  /** The films the guide can show, from the media library. */
  films?: Films;
  /** On phones a table of three columns becomes blocks without its head: for tables that read well without it. */
  stackTables?: boolean;
};

/** The text of a guide, or of one section of it. */
export async function ManualText({
  markdown,
  imageDir,
  imageUrl,
  films = {},
  section = false,
  stackTables = false,
  linkTo = (href) => href,
}: TextProps & {
  /** The text is one section, under the page's own title. */
  section?: boolean;
  /** Where a link in the text leads, when not to the address it is written with. */
  linkTo?: (href: string) => string;
}) {
  const names = [...markdown.matchAll(/!\[[^\]]*\]\(([^)]+\.png)\)/g)].map(
    (m) => m[1],
  );
  const imageSizes = new Map(
    await Promise.all(
      names.map(
        async (n) =>
          [n, await pngSize(path.join(imageDir, path.basename(n)))] as const,
      ),
    ),
  );

  return (
    <Box
      component="article"
      sx={{
        minWidth: 0,
        maxWidth: "44rem",
        lineHeight: 1.7,
        fontSize: { xs: "1rem", md: "1.0625rem" },
        textWrap: "pretty",
        overflowWrap: "anywhere",
        "& > :first-child": { mt: 0 },
        "& h2, & h3, & h4, & p[id], & [id^='film-']": {
          // clear of the site's menu, and on a section's page of its bar too
          scrollMarginTop: section ? BELOW_BARS : "96px",
        },
        "& h2, & h3, & h4": { textWrap: "balance", breakAfter: "avoid" },
        "& h2": section
          ? SUBHEADING
          : {
              mt: { xs: 12, md: 16 },
              mb: 5,
              pt: { xs: 8, md: 10 },
              borderTop: "1px solid var(--sb-line)",
              fontFamily: "var(--sb-display)",
              fontSize: { xs: "30px", md: "38px" },
              fontWeight: 400,
              lineHeight: 1.1,
              letterSpacing: "-0.015em",
            },
        "& h3": SUBHEADING,
        "& h4": {
          mt: 8,
          mb: 2,
          fontSize: "18px",
          fontWeight: 600,
          lineHeight: 1.3,
        },
        "& p, & ul, & ol": { my: 3 },
        // lines of at most 80 characters; pictures and tables keep the full width
        ...(section && { "& > p, & > ul, & > ol": { maxWidth: "37rem" } }),
        "& li": { my: 1 },
        "& li > ul, & li > ol": { my: 1 },
        "& ul, & ol": { pl: 6 },
        "& strong": { fontWeight: 600 },
        "& a": LINK,
        "& img": {
          display: "block",
          maxWidth: "100%",
          height: "auto",
          my: 6,
          border: "1px solid var(--sb-line)",
          borderRadius: "6px",
          bgcolor: "paper.2",
        },
        "& blockquote": {
          m: 0,
          mb: 6,
          px: 5,
          py: 1,
          bgcolor: "paper.2",
          border: "1px solid var(--sb-line)",
          borderRadius: "6px",
          fontSize: "0.95em",
          color: "ink.2",
        },
        "& .table-scroll": {
          overflowX: "auto",
          my: 5,
          border: "1px solid var(--sb-line)",
          borderRadius: "6px",
        },
        "& table": {
          width: "100%",
          borderCollapse: "collapse",
          fontSize: "0.92em",
          lineHeight: 1.5,
          overflowWrap: "normal",
        },
        "& th": { bgcolor: "paper.2", fontWeight: 600 },
        "& th, & td": {
          textAlign: "left",
          verticalAlign: "top",
          px: 3,
          py: 2.5,
          minWidth: "9rem",
          borderBottom: "1px solid var(--sb-line)",
        },
        "& tr:last-child td": { borderBottom: 0 },
        // Three columns do not fit a phone, and the last one holds the answer:
        // each row becomes a block, with its first cell as the heading.
        // The others keep their head and get as narrow as they need to.
        ...(section &&
          !stackTables && {
            "@media (max-width: 639px)": {
              "& table": { fontSize: "0.85em", hyphens: "auto" },
              "& th, & td": { minWidth: 0, px: 2 },
            },
          }),
        ...(stackTables && {
          "@media (max-width: 639px)": {
            "& table:has(td:nth-of-type(3))": {
              "& thead": { display: "none" },
              "& tr": {
                display: "block",
                py: 3,
                borderBottom: "1px solid var(--sb-line)",
              },
              "& tr:last-child": { borderBottom: 0 },
              "& td": { display: "block", py: 0.5, borderBottom: 0 },
              "& td:first-of-type": { fontWeight: 600 },
            },
          },
        }),
        "& code": {
          fontFamily: "var(--sb-mono)",
          fontSize: "0.88em",
          px: 1,
          bgcolor: "paper.2",
          borderRadius: "3px",
        },
      }}
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={components(imageUrl, imageSizes, films, linkTo, section)}
        // Route markers for the coverage gate are HTML comments.
        skipHtml
      >
        {markdown}
      </ReactMarkdown>
    </Box>
  );
}

export async function ManualArticle({
  partsLabel,
  ...text
}: TextProps & {
  /** Heading of the side menu, e.g. "Manualens delar". */
  partsLabel: string;
}) {
  const toc = parts(text.markdown);

  return (
    <Box
      sx={{
        display: "grid",
        // Wide screens: the parts of the guide stay in reach beside the text.
        gridTemplateColumns: { lg: "minmax(0, 44rem) 15rem" },
        columnGap: 16,
        alignItems: "start",
      }}
    >
      {await ManualText(text)}
      <Box
        component="nav"
        aria-labelledby="manual-parts"
        sx={{
          display: { xs: "none", lg: "block" },
          position: "sticky",
          top: "calc(40px + var(--shell-top, 56px))",
        }}
      >
        <Box
          component="h2"
          id="manual-parts"
          sx={{ m: 0, mb: 3, fontSize: "14px", fontWeight: 600 }}
        >
          {partsLabel}
        </Box>
        <Box
          component="ul"
          sx={{
            listStyle: "none",
            m: 0,
            p: 0,
            borderLeft: "1px solid var(--sb-line)",
          }}
        >
          {toc.map((part) => (
            <li key={part.id}>
              <Box
                component="a"
                href={`#${part.id}`}
                sx={{
                  display: "block",
                  py: 1.5,
                  pl: 4,
                  fontSize: "15px",
                  lineHeight: 1.4,
                  color: "ink.2",
                  textDecoration: "none",
                  "&:hover": {
                    color: "ink.main",
                    textDecoration: "underline",
                    textDecorationColor: "var(--sb-line-strong)",
                    textUnderlineOffset: "3px",
                  },
                }}
              >
                {part.text}
              </Box>
            </li>
          ))}
        </Box>
      </Box>
    </Box>
  );
}
