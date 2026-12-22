import Link from "next/link";
import {
  formatAuditTime,
  matrikelActionLabel,
  matrikelChangedFields,
  matrikelFieldLabel,
} from "@/app/(app)/stamboken/(dashboard)/admin/_lib/auditLabels";
import { MatrikelChanges } from "@/components/audit/MatrikelChanges";
import ds from "@/styles/ds-admin.module.css";
import type { MatrikelAuditPage } from "../types";

/**
 * De senaste händelserna i matrikelns logg för medlemskapet och dess personer
 * (#244). Hela listan ligger i aktivitetsloggen, som bara admin når — därför
 * länkarna bara för admin. Värdena visas för den som får ändra i matrikeln;
 * en genbanksansvarig ser vad som ändrades, inte de gamla uppgifterna.
 */
export function HistorikCard({
  membershipId,
  memberNumber,
  history,
  isAdmin,
  canEdit = false,
}: {
  membershipId: number;
  /** The list filters on the number the rows show; the id only when there is none. */
  memberNumber: number | null;
  /** null: loggen gick inte att läsa. */
  history: MatrikelAuditPage | null;
  isAdmin: boolean;
  canEdit?: boolean;
}) {
  return (
    <section className="sb-card">
      <div className={ds["ad-card-head"]}>
        <h3 className={`sb-h6 ${ds["ad-card-title"]}`}>Historik</h3>
        {isAdmin && history && history.total > 0 ? (
          <Link
            href={`/stamboken/admin/system/audit?source=matrikel&${
              memberNumber
                ? `member_number=${memberNumber}`
                : `membership_id=${membershipId}`
            }`}
            className="sb-btn sb-btn-ghost sb-btn-sm"
          >
            Visa hela historiken ({history.total})
          </Link>
        ) : null}
      </div>
      <div className={ds["ad-card-body"]}>
        {history === null ? (
          <p className={ds["ad-hint"]}>Historiken kunde inte läsas just nu.</p>
        ) : history.rows.length === 0 ? (
          <p className={ds["ad-hint"]}>Inga ändringar är loggade ännu.</p>
        ) : (
          <dl className={ds["ad-kv"]}>
            {history.rows.map((row) => {
              const fields = matrikelChangedFields(row.payload)
                .map(matrikelFieldLabel)
                .join(", ");
              return (
                <div key={row.id}>
                  <dt>
                    {formatAuditTime(row.created_at)} ·{" "}
                    {row.actor === null ? (
                      "nattlig gallring"
                    ) : isAdmin && row.actor.id ? (
                      <Link href={`/stamboken/admin/anvandare/${row.actor.id}`}>
                        {row.actor.name}
                      </Link>
                    ) : (
                      row.actor.name
                    )}
                  </dt>
                  <dd>
                    {matrikelActionLabel(row.action)}
                    {row.person
                      ? ` · ${row.person.name || `Person #${row.person.id}`}`
                      : ""}
                    {fields ? ` — ${fields}` : ""}
                    {canEdit && Object.keys(row.payload).length > 0 ? (
                      <details>
                        <summary>Visa ändringen</summary>
                        <MatrikelChanges
                          payload={row.payload}
                          refs={history.refs}
                        />
                      </details>
                    ) : null}
                  </dd>
                </div>
              );
            })}
          </dl>
        )}
      </div>
    </section>
  );
}
