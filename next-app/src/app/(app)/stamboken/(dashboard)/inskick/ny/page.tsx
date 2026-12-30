import { requireUser } from "@/lib/auth";
import { getInboxCount, searchableHerds } from "@/lib/inkorg-server";
import { Masthead } from "@/components/shell/Masthead";
import { getColors } from "../../min-besattning/actions";
import { UploadForm } from "./UploadForm";
import styles from "../inskick.module.css";

export const dynamic = "force-dynamic";

export const metadata = { title: "Ladda upp intyg" };

export default async function NyttInskickPage({
  searchParams,
}: {
  searchParams: Promise<{ herd?: string }>;
}) {
  const { herd } = await searchParams;
  // is_owner is every herd the upload takes from a member (effective_herd_ids):
  // her own, her membership's as huvudmedlem, and those of her active grants.
  const user = await requireUser();
  const owned = [...(user.is_owner ?? [])].sort();
  // Inactive herds are not offered; with only inactive ones the list stays as it is.
  const active = owned.filter((h) => !user.inactive_herds?.includes(h));
  const herds = active.length > 0 ? active : owned;

  const worksInQueue = await getInboxCount()
    .then((c) => c.works_in_queue)
    .catch(() => false);
  const herdOptions = worksInQueue ? await searchableHerds() : undefined;

  return (
    <>
      <Masthead eyebrow="Mina inskick" title="Ladda upp intyg" />
      <div className={styles.container}>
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
          <UploadForm
            herds={herds}
            herdOptions={herdOptions}
            intro={!herdOptions}
            initialHerd={herd}
            colors={await getColors()}
          />
        )}
      </div>
    </>
  );
}
