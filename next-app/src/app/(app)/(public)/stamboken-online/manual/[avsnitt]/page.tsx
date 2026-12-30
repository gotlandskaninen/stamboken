import { Box } from "@mui/material";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LINK, ManualText } from "@/components/manual/ManualArticle";
import print from "@/components/print/print.module.css";
import { SkrivUt } from "@/components/print/SkrivUt.client";
import { LinkButton } from "@/components/public/LinkButton";
import { MANUAL_PATH } from "@/lib/constants";
import { getFilms } from "@/lib/films-server";
import { MANUAL_DIR, MANUAL_IMAGE_URL, readManual } from "@/lib/manual-server";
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

  const back = (
    <LinkButton href={`${MANUAL_PATH}#${section.id}`} variant="outlined">
      ← Hela manualen
    </LinkButton>
  );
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
        <Box
          className={print.screenOnly}
          sx={{
            maxWidth: "44rem",
            mt: 10,
            "& p": { mt: 0, mb: 4 },
            "& p a": LINK,
          }}
        >
          <SkrivUt label="Skriv ut avsnittet" />
          <Box sx={{ mt: 8, p: 5, bgcolor: "paper.2", borderRadius: "6px" }}>
            <p>
              <strong>Fick du inte svar?</strong> Fråga din genbanksansvarig,
              eller mejla{" "}
              <a href="mailto:stamboken@gotlandskaninen.se">
                stamboken@gotlandskaninen.se
              </a>
              .
            </p>
            {back}
          </Box>
        </Box>
      </Box>
    </>
  );
}
