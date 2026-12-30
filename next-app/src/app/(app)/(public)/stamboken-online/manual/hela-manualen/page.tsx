import { Box } from "@mui/material";
import type { Metadata } from "next";
import { ManualArticle } from "@/components/manual/ManualArticle";
import { ManualPdf } from "@/components/manual/ManualPdf";
import print from "@/components/print/print.module.css";
import { SkrivUt } from "@/components/print/SkrivUt.client";
import { LinkButton } from "@/components/public/LinkButton";
import { PageHeader } from "@/components/public/PageHeader";
import { MANUAL_PATH } from "@/lib/constants";
import { getFilms } from "@/lib/films-server";
import { MANUAL_DIR, MANUAL_IMAGE_URL, readManual } from "@/lib/manual-server";

export const metadata: Metadata = {
  title: "Hela manualen för Stamboken",
};

export default async function WholeManualPage() {
  const [markdown, films] = await Promise.all([readManual(), getFilms()]);

  return (
    <>
      <PageHeader
        section="Hela manualen"
        parent={{ label: "Manual", href: MANUAL_PATH }}
        title="Hela manualen"
        lede="Allt på en sida, att skriva ut eller söka i med Ctrl+F."
      />
      <Box sx={{ px: { xs: 6, md: 14 }, py: { xs: 8, md: 12 } }}>
        <Box
          className={print.screenOnly}
          sx={{ display: "flex", flexWrap: "wrap", gap: 3, mb: 8 }}
        >
          <LinkButton href={MANUAL_PATH} variant="outlined">
            ← Alla frågor
          </LinkButton>
          <SkrivUt label="Skriv ut hela manualen" />
          <ManualPdf />
        </Box>
        <ManualArticle
          markdown={markdown}
          imageDir={MANUAL_DIR}
          imageUrl={MANUAL_IMAGE_URL}
          partsLabel="Manualens delar"
          films={films}
        />
      </Box>
    </>
  );
}
