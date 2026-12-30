import { Box } from "@mui/material";
import type { Metadata } from "next";
import Link from "next/link";
import { LINK } from "@/components/manual/ManualArticle";
import { ManualPdf } from "@/components/manual/ManualPdf";
import { StartLists } from "@/components/manual/StartLists";
import { NoAnswer } from "@/components/manual/NoAnswer";
import { LinkButton } from "@/components/public/LinkButton";
import { PageHeader } from "@/components/public/PageHeader";
import { MANUAL_PATH, MANUAL_WHOLE_PATH } from "@/lib/constants";
import { getFilms } from "@/lib/films-server";
import { readManual } from "@/lib/manual-server";
import { manualStart } from "@/lib/manualQuestions";
import { manualSections } from "@/lib/manualSections";

export const metadata: Metadata = {
  title: "Manual för Stamboken",
  description:
    "Så använder du Stamboken Online: logga in, registrera kullar och kaniner, utfärda intyg, sälja och provpara.",
};

export default async function ManualPage() {
  const [markdown, films] = await Promise.all([readManual(), getFilms()]);
  const sections = manualSections(markdown);

  return (
    <>
      <PageHeader
        section="Manual"
        parent={{ label: "Stamboken Online", href: "/stamboken-online" }}
        title="Manual för Stamboken"
        lede="Vad vill du göra?"
      />
      <Box sx={{ px: { xs: 6, md: 14 }, py: { xs: 6, sm: 9 } }}>
        <StartLists
          path={MANUAL_PATH}
          sections={sections}
          start={manualStart(sections, films)}
          restTitle="Allt annat i manualen"
          label="Sök i manualen"
          example="sålt en kanin"
          words={["sålt", "kull", "lösenord"]}
        />
        <Box sx={{ mt: { xs: 9, md: 12 }, maxWidth: "44rem", "& p a": LINK }}>
          <p>
            Är du ny i Stamboken? Börja med{" "}
            <Link href="/stamboken-online/kom-igang">Kom igång</Link>.
          </p>
          <Box sx={{ display: "flex", flexWrap: "wrap", gap: 3 }}>
            <LinkButton href={MANUAL_WHOLE_PATH} variant="outlined">
              Hela manualen på en sida
            </LinkButton>
            <ManualPdf />
          </Box>
          <NoAnswer />
        </Box>
      </Box>
    </>
  );
}
