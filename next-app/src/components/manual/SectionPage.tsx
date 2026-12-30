import { Box } from "@mui/material";
import type { ReactNode } from "react";
import print from "@/components/print/print.module.css";
import { SkrivUt } from "@/components/print/SkrivUt.client";
import { LinkButton } from "@/components/public/LinkButton";
import { headingSlugger } from "@/lib/headingSlug";
import type { QuestionGroup } from "@/lib/manualQuestions";
import {
  BOLD_LINE,
  manualHref,
  type ManualSection,
} from "@/lib/manualSections";
import { BELOW_BARS, ManualText, type TextProps } from "./ManualArticle";
import { ManualLinks } from "./ManualLinks";
import { NoAnswer } from "./NoAnswer";

/** One section of the manual, the handbook or the matrikel guide, on a page of its own. */
export function SectionPage({
  path,
  sections,
  section,
  start: { groups, homes },
  fran,
  backTo,
  moreIn,
  ask,
  px,
  ...text
}: Omit<TextProps, "markdown"> & {
  /** The first page's address. */
  path: string;
  sections: ManualSection[];
  section: ManualSection;
  start: { groups: QuestionGroup[]; homes: Map<string, string> };
  /** The group of questions the reader came from. */
  fran?: string;
  /** What the button back to the first page says. */
  backTo: string;
  /** Heading of the links to the group's other sections, before its name. */
  moreIn: string;
  /** Who to ask when the text does not answer. */
  ask?: ReactNode;
  /** The page's side margins. */
  px: object | string;
}) {
  const group =
    groups.find((g) => g.id === fran) ??
    groups.find((g) => g.id === homes.get(section.id));
  const more = group?.questions.filter((q) => q.section !== section.id);
  const back = (
    <LinkButton href={group ? `${path}#${group.id}` : path} variant="outlined">
      ← {backTo}
    </LinkButton>
  );
  const slug = headingSlugger();
  const onPage = section.markdown.split("\n").flatMap((line) => {
    const heading = /^## (.+)$/.exec(line) ?? BOLD_LINE.exec(line);
    if (!heading) return [];
    const text = heading[1].replace(/[*`]/g, "");
    return { text, href: `#${slug(text)}` };
  });

  return (
    <>
      {/* At the very top of the document. Next.js scrolls a new page up only when its first element is out of
          view, and the bar below never is: the title would stay hidden behind it. */}
      <Box aria-hidden sx={{ position: "absolute", top: 0 }} />
      <Box
        component="nav"
        aria-label="Tillbaka"
        className={print.screenOnly}
        sx={{
          position: "sticky",
          top: "var(--shell-top, 73px)", // below the menu
          zIndex: 40,
          px,
          py: 2,
          bgcolor: "skog.soft",
          borderBottom: "1px solid var(--sb-line)",
        }}
      >
        {back}
      </Box>
      <Box sx={{ px, py: { xs: 6, md: 9 } }}>
        <Box
          component="h1"
          id={section.id}
          sx={{
            m: 0,
            mb: 5,
            maxWidth: "44rem",
            scrollMarginTop: BELOW_BARS,
            fontFamily: "var(--sb-display)",
            fontSize: { xs: "30px", md: "40px" },
            fontWeight: 400,
            lineHeight: 1.1,
            letterSpacing: "-0.015em",
            textWrap: "balance",
          }}
        >
          {section.title}
        </Box>
        {onPage.length > 2 && (
          <Box
            component="nav"
            aria-labelledby="pa-sidan"
            className={print.screenOnly}
            sx={{
              maxWidth: "37rem",
              mb: 8,
              px: 5,
              py: 3,
              border: "1px solid var(--sb-line)",
              borderRadius: "6px",
            }}
          >
            <strong id="pa-sidan">På den här sidan</strong>
            <ManualLinks links={onPage} />
          </Box>
        )}
        <ManualText
          section
          markdown={section.markdown}
          {...text}
          linkTo={(href) => {
            const [page, anchor] = href.split("#");
            return anchor && (!page || page === path)
              ? manualHref(sections, decodeURIComponent(anchor), path)
              : href;
          }}
        />
        <Box className={print.screenOnly} sx={{ maxWidth: "44rem", mt: 10 }}>
          <SkrivUt label="Skriv ut avsnittet" />
          {group && !!more?.length && (
            <Box component="nav" aria-labelledby="fler-fragor" sx={{ mt: 10 }}>
              <Box
                component="h2"
                id="fler-fragor"
                sx={{
                  m: 0,
                  fontFamily: "var(--sb-display)",
                  fontSize: "21px",
                  fontWeight: 600,
                }}
              >
                {moreIn}: {group.title}
              </Box>
              <ManualLinks links={more} />
            </Box>
          )}
          <NoAnswer ask={ask}>{back}</NoAnswer>
        </Box>
      </Box>
    </>
  );
}
