import { readFile } from "node:fs/promises";
import path from "node:path";
import { requireQueueWorker } from "@/lib/inkorg-server";
import { Masthead } from "@/components/shell/Masthead";
import { ManualArticle } from "@/components/manual/ManualArticle";
import styles from "../inskick/inskick.module.css";
import { HANDBOK_DIR, HANDBOK_IMAGE_URL } from "./handbok";

export const dynamic = "force-dynamic";

export const metadata = { title: "Handbok" };

/** The handbook for genbanksansvarig, genbankshjälpare and administratör; 404 for everyone else. */
export default async function HandbokPage() {
  await requireQueueWorker();
  const markdown = await readFile(path.join(HANDBOK_DIR, "HANDBOK.md"), "utf8");

  return (
    <>
      <Masthead
        eyebrow="Administrera"
        title="Handbok"
        meta="Inkorgen, rättelser, genetiken och adminpanelen"
      />
      <div className={styles.container}>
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
