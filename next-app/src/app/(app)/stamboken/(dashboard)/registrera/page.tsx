import { fetchApi } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { requireQueueWorker, searchableHerds } from "@/lib/inkorg-server";
import { isOutsideGenebankHerd } from "@/utils/saleRules";
import { Masthead } from "@/components/shell/Masthead";
import { RegisterChoice } from "./RegisterChoice";
import styles from "../inskick/inskick.module.css";

export const dynamic = "force-dynamic";

export const metadata = { title: "Registrera kanin" };

/** Registrera kanin for those who work in the queue: admins, genebank managers and helpers (#334). */
export default async function RegistreraPage() {
  const user = await requireUser();
  await requireQueueWorker();
  // The genebanks the user works items in (inbox.can_handle); the queue list answers with them.
  const mine = user.is_admin
    ? null
    : await fetchApi<{ my_genebanks?: number[] }>("/v2/inkorg?limit=1")
        .then((r) => r.my_genebanks ?? [])
        .catch(() => []);
  const herds = (
    await searchableHerds((id) => mine === null || mine.includes(id))
  ).filter((h) => !isOutsideGenebankHerd(h.herd));
  // Without a photo the API registers for admins and managers, and owners in their own herd, not helpers
  // (_can_register_in_herd); an owner has "+ Lägg till kanin" on Min besättning for that.
  const withoutPhotoIn = user.is_admin
    ? herds.map((h) => h.genebank_id)
    : (user.is_manager ?? []);

  return (
    <>
      <Masthead eyebrow="Administrera" title="Registrera kanin" />
      <div className={styles.container}>
        {herds.length ? (
          <RegisterChoice herds={herds} withoutPhotoIn={withoutPhotoIn} />
        ) : (
          // A worker's genebank always has herds: an empty list is a failed fetch.
          <p className={styles.note} role="alert">
            Det gick inte att hämta besättningarna. Ladda om sidan om en stund.
          </p>
        )}
      </div>
    </>
  );
}
