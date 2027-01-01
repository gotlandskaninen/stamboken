import { Box } from "@mui/material";
import { ManualArticle } from "@/components/manual/ManualArticle";
import print from "@/components/print/print.module.css";
import { SkrivUt } from "@/components/print/SkrivUt.client";
import { LinkButton } from "@/components/public/LinkButton";
import { Masthead } from "@/components/shell/Masthead";
import { HANDBOK_PATH } from "@/lib/constants";
import styles from "../handbok.module.css";
import { HANDBOK_DIR, HANDBOK_IMAGE_URL, readHandbok } from "../handbok";

export const dynamic = "force-dynamic";

export const metadata = { title: "Hela handboken" };

export default async function WholeHandbokPage() {
  const markdown = await readHandbok();

  return (
    <>
      <Masthead
        eyebrow="Handbok"
        title="Hela handboken"
        meta="Allt på en sida, att skriva ut eller söka i med Ctrl+F"
      />
      <div className={styles.container}>
        <Box
          className={print.screenOnly}
          sx={{ display: "flex", flexWrap: "wrap", gap: 3, mb: 8 }}
        >
          <LinkButton href={HANDBOK_PATH} variant="outlined">
            ← Till handboken
          </LinkButton>
          <SkrivUt label="Skriv ut hela handboken" />
        </Box>
        <ManualArticle
          markdown={markdown}
          imageDir={HANDBOK_DIR}
          imageUrl={HANDBOK_IMAGE_URL}
          partsLabel="Handbokens delar"
        />
      </div>
    </>
  );
}
