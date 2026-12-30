import { Box } from "@mui/material";
import type { Metadata } from "next";
import { ManualArticle } from "@/components/manual/ManualArticle";
import { PageHeader } from "@/components/public/PageHeader";
import { getFilms } from "@/lib/films-server";
import { MANUAL_DIR, MANUAL_IMAGE_URL, readManual } from "@/lib/manual-server";

export const metadata: Metadata = {
  title: "Manual för Stamboken",
  description:
    "Så använder du Stamboken Online: logga in, registrera kullar och kaniner, utfärda intyg, sälja och provpara.",
};

export default async function ManualPage() {
  const [markdown, films] = await Promise.all([readManual(), getFilms()]);

  return (
    <>
      <PageHeader
        section="Manual"
        parent={{ label: "Stamboken Online", href: "/stamboken-online" }}
        title="Manual för Stamboken"
        lede="Så använder du Stamboken: logga in, registrera kullar och kaniner, utfärda intyg, sälja och provpara."
      />
      <Box sx={{ px: { xs: 6, md: 14 }, py: { xs: 8, md: 12 } }}>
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
