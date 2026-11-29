import { searchableHerds } from "@/lib/inkorg-server";
import { isOutsideGenebankHerd } from "@/utils/saleRules";
import { Masthead } from "@/components/shell/Masthead";
import { requireHerdAdmin } from "../admin/_lib/requireAdmin";
import { RegisterChoice } from "./RegisterChoice";
import styles from "../inskick/inskick.module.css";

export const dynamic = "force-dynamic";

export const metadata = { title: "Registrera kanin" };

/** Registrera kanin for admins and genebank managers, as in the old app (#334). */
export default async function RegistreraPage() {
  const user = await requireHerdAdmin();
  // Only the genebanks the user may register and work items in (_can_register_in_herd, inbox.can_handle).
  const herds = (
    await searchableHerds(
      (id) => user.is_admin || Boolean(user.is_manager?.includes(id)),
    )
  ).filter((h) => !isOutsideGenebankHerd(h.herd));

  return (
    <>
      <Masthead eyebrow="Administrera" title="Registrera kanin" />
      <div className={styles.container}>
        <RegisterChoice herds={herds} />
      </div>
    </>
  );
}
