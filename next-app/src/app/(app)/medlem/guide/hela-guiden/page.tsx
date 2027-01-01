import { Box } from "@mui/material";
import { ManualArticle } from "@/components/manual/ManualArticle";
import print from "@/components/print/print.module.css";
import { SkrivUt } from "@/components/print/SkrivUt.client";
import { LinkButton } from "@/components/public/LinkButton";
import { Masthead } from "@/components/shell/Masthead";
import { GUIDE_PATH } from "@/lib/constants";
import styles from "../../medlem.module.css";
import { GUIDE_DIR, GUIDE_IMAGE_URL, readGuide } from "../guide";

export const dynamic = "force-dynamic";

export const metadata = { title: "Hela guiden" };

export default async function WholeMatrikelGuidePage() {
  const markdown = await readGuide();

  return (
    <>
      <Masthead
        eyebrow="Guide för matrikeln"
        title="Hela guiden"
        meta="Allt på en sida, att skriva ut eller söka i med Ctrl+F"
      />
      <div className={styles.container}>
        <Box
          className={print.screenOnly}
          sx={{ display: "flex", flexWrap: "wrap", gap: 3, mb: 8 }}
        >
          <LinkButton href={GUIDE_PATH} variant="outlined">
            ← Till guiden
          </LinkButton>
          <SkrivUt label="Skriv ut hela guiden" />
        </Box>
        <ManualArticle
          markdown={markdown}
          imageDir={GUIDE_DIR}
          imageUrl={GUIDE_IMAGE_URL}
          partsLabel="Guidens delar"
        />
      </div>
    </>
  );
}
