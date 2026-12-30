import { readFile } from "node:fs/promises";
import path from "node:path";
import { adSections } from "@/lib/adSections";
import { requireQueueWorker } from "@/lib/inkorg-server";
import { siteListingsEnabled } from "@/lib/marknad-server";
import { Masthead } from "@/components/shell/Masthead";
import { ManualArticle } from "@/components/manual/ManualArticle";
import styles from "./handbok.module.css";
import { HANDBOK_DIR, HANDBOK_IMAGE_URL } from "./handbok";

export const dynamic = "force-dynamic";

export const metadata = { title: "Handbok" };

/** The handbook for genbanksansvarig, genbankshjälpare and administratör; 404 for everyone else. */
export default async function HandbokPage() {
  await requireQueueWorker();
  const markdown = await readFile(path.join(HANDBOK_DIR, "HANDBOK.md"), "utf8");
  const ads = await siteListingsEnabled();

  return (
    <>
      <Masthead
        eyebrow="Administrera"
        title="Handbok"
        meta="Inkorgen, rättelser, genetiken och adminpanelen"
      />
      <div className={styles.container}>
        <ManualArticle
          markdown={adSections(markdown, ads)}
          imageDir={HANDBOK_DIR}
          imageUrl={HANDBOK_IMAGE_URL}
          partsLabel="Handbokens delar"
        />
      </div>
    </>
  );
}
