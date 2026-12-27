import Link from "next/link";
import styles from "@/components/marknad/marknad.module.css";
import { listingsEnabled } from "@/lib/marknad-server";

export default async function ListingNotFound() {
  // with the feature off there are no ads to speak of, or to link to
  const enabled = await listingsEnabled();
  return (
    <div className={`${styles.page} ${styles.narrow} ${styles.stack}`}>
      <h1 className={styles.title}>
        {enabled ? "Annonsen finns inte längre" : "Sidan kunde inte hittas"}
      </h1>
      {enabled && (
        <p>
          Den kan ha tagits bort eller gått ut, eller så är det som såldes redan
          sålt.
        </p>
      )}
      <p>
        <Link href={enabled ? "/annonser" : "/"} className="sb-btn">
          {enabled ? "Se alla annonser" : "Till startsidan"}
        </Link>
      </p>
    </div>
  );
}
