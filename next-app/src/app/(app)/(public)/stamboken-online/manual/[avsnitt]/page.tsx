import { Box } from "@mui/material";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ManualLinks } from "@/components/manual/ManualLinks";
import { ManualText } from "@/components/manual/ManualArticle";
import { NoAnswer } from "@/components/manual/NoAnswer";
import print from "@/components/print/print.module.css";
import { SkrivUt } from "@/components/print/SkrivUt.client";
import { LinkButton } from "@/components/public/LinkButton";
import { MANUAL_PATH } from "@/lib/constants";
import { getFilms } from "@/lib/films-server";
import { headingSlugger } from "@/lib/headingSlug";
import { MANUAL_DIR, MANUAL_IMAGE_URL, readManual } from "@/lib/manual-server";
import { groupOf, manualStart } from "@/lib/manualQuestions";
import { manualHref, manualSections } from "@/lib/manualSections";

type Props = { params: Promise<{ avsnitt: string }> };

async function readSection({ params }: Props) {
  const id = decodeURIComponent((await params).avsnitt);
  const sections = manualSections(await readManual());
  return { sections, section: sections.find((s) => s.id === id) };
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { section } = await readSection(props);
  return section ? { title: `${section.title} – Manual för Stamboken` } : {};
}

export default async function ManualSectionPage(props: Props) {
  const [{ sections, section }, films] = await Promise.all([
    readSection(props),
    getFilms(),
  ]);
  if (!section) notFound();

  const group = groupOf(manualStart(sections).groups, section);
  const here = manualHref(sections, section.id);
  const more = group?.questions.filter((q) => q.href.split("#")[0] !== here);
  const back = (
    <LinkButton
      href={group ? `${MANUAL_PATH}#${group.id}` : MANUAL_PATH}
      variant="outlined"
    >
      ← Alla frågor
    </LinkButton>
  );
  const slug = headingSlugger();
  const onPage = [...section.markdown.matchAll(/^## (.+)$/gm)].map((m) => {
    const text = m[1].replace(/[*`]/g, "");
    return { text, href: `#${slug(text)}` };
  });

  return (
    <>
      <Box
        component="nav"
        aria-label="Tillbaka till manualen"
        className={print.screenOnly}
        sx={{
          position: "sticky",
          top: "73px", // below the site's menu
          zIndex: 40,
          px: { xs: 6, md: 14 },
          py: 2,
          bgcolor: "skog.soft",
          borderBottom: "1px solid var(--sb-line)",
        }}
      >
        {back}
      </Box>
      <Box sx={{ px: { xs: 6, md: 14 }, py: { xs: 6, md: 9 } }}>
        <Box
          component="h1"
          id={section.id}
          sx={{
            m: 0,
            mb: 5,
            maxWidth: "44rem",
            scrollMarginTop: "160px",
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
          imageDir={MANUAL_DIR}
          imageUrl={MANUAL_IMAGE_URL}
          films={films}
          linkTo={(href) => {
            const anchor = /^(?:\/stamboken-online\/manual)?#(.+)$/.exec(href);
            return anchor
              ? manualHref(sections, decodeURIComponent(anchor[1]))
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
                Fler frågor: {group.title}
              </Box>
              <ManualLinks links={more} />
            </Box>
          )}
          <NoAnswer>{back}</NoAnswer>
        </Box>
      </Box>
    </>
  );
}
