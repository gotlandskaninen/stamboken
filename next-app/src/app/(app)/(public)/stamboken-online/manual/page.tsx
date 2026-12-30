import { Box } from "@mui/material";
import type { Metadata } from "next";
import Link from "next/link";
import { LINK } from "@/components/manual/ManualArticle";
import { ManualLinks } from "@/components/manual/ManualLinks";
import { ManualSearch } from "@/components/manual/ManualSearch.client";
import { ManualStart } from "@/components/manual/ManualStart.client";
import styles from "@/components/manual/ManualStart.module.css";
import { NoAnswer } from "@/components/manual/NoAnswer";
import { LinkButton } from "@/components/public/LinkButton";
import { PageHeader } from "@/components/public/PageHeader";
import { MANUAL_PATH, MANUAL_WHOLE_PATH } from "@/lib/constants";
import { getFilms } from "@/lib/films-server";
import { readManual } from "@/lib/manual-server";
import { manualStart } from "@/lib/manualQuestions";
import { manualHref, manualSections } from "@/lib/manualSections";

export const metadata: Metadata = {
  title: "Manual för Stamboken",
  description:
    "Så använder du Stamboken Online: logga in, registrera kullar och kaniner, utfärda intyg, sälja och provpara.",
};

export default async function ManualPage() {
  const [markdown, films] = await Promise.all([readManual(), getFilms()]);
  const sections = manualSections(markdown);
  const { groups, rest } = manualStart(sections, films);
  const pages = Object.fromEntries(
    sections.flatMap((s) => s.anchors.map((a) => [a, manualHref(sections, a)])),
  );

  return (
    <>
      <PageHeader
        section="Manual"
        parent={{ label: "Stamboken Online", href: "/stamboken-online" }}
        title="Manual för Stamboken"
        lede="Vad vill du göra?"
      />
      <Box sx={{ px: { xs: 6, md: 14 }, py: { xs: 6, sm: 9 } }}>
        <ManualSearch source={`${MANUAL_PATH}/sokindex`}>
          <ManualStart groups={groups} pages={pages} />
          <Box
            component="section"
            sx={{
              mt: { xs: 9, md: 12 },
              "& h2": {
                m: 0,
                mb: 2,
                fontFamily: "var(--sb-display)",
                fontSize: "21px",
                fontWeight: 600,
              },
            }}
          >
            <h2>Allt annat i manualen</h2>
            <ManualLinks links={rest} className={styles.columns} />
          </Box>
        </ManualSearch>
        <Box sx={{ mt: { xs: 9, md: 12 }, maxWidth: "44rem", "& p a": LINK }}>
          <p>
            Är du ny i Stamboken? Börja med{" "}
            <Link href="/stamboken-online/kom-igang">Kom igång</Link>.
          </p>
          <LinkButton href={MANUAL_WHOLE_PATH} variant="outlined">
            Hela manualen på en sida
          </LinkButton>
          <NoAnswer />
        </Box>
      </Box>
    </>
  );
}
