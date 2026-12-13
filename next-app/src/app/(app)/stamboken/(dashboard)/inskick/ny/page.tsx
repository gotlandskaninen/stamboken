import { requireUser } from "@/lib/auth";
import { getInboxCount, searchableHerds } from "@/lib/inkorg-server";
import { Masthead } from "@/components/shell/Masthead";
import { UploadForm } from "./UploadForm";
import styles from "../inskick.module.css";

export const dynamic = "force-dynamic";

export const metadata = { title: "Ladda upp intyg" };

export default async function NyttInskickPage() {
  // is_owner is every herd the upload takes from a member (effective_herd_ids):
  // her own, her membership's as huvudmedlem, and those of her active grants.
  const user = await requireUser();
  const herds = [...(user.is_owner ?? [])].sort();

  const worksInQueue = await getInboxCount()
    .then((c) => c.works_in_queue)
    .catch(() => false);
  const herdOptions = worksInQueue ? await searchableHerds() : undefined;

  return (
    <>
      <Masthead eyebrow="Mina inskick" title="Ladda upp intyg" />
      <div className={styles.container}>
        <p className={styles.note}>
          Fotografera pappersintyg som ska in i Stamboken, till exempel för
          köpta kaniner eller kaniner som inte är registrerade. De som arbetar
          med inläsningen lägger in dem åt dig.
        </p>
        {herds.length === 0 && !herdOptions ? (
          <section className="sb-card">
            <div className={styles.cardBody}>
              <p className={styles.note} style={{ margin: 0 }}>
                Du har ingen besättning att ladda upp för. Kontakta
                matrikelansvarig om det borde finnas en.
              </p>
            </div>
          </section>
        ) : (
          <UploadForm herds={herds} herdOptions={herdOptions} />
        )}
      </div>
    </>
  );
}
