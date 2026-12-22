import {
  auditDiff,
  auditValue,
  type AuditRefs,
  type DiffPart,
} from "@/app/(app)/stamboken/(dashboard)/admin/_lib/auditValues";
import styles from "./AuditDiff.module.css";

function Parts({ parts, side }: { parts: DiffPart[]; side: "del" | "ins" }) {
  const Mark = side;
  return parts.map((part, i) =>
    part.changed ? (
      // Skärmläsare säger sällan att något är <del> eller <ins>, så orden står i texten.
      <Mark key={i} className={styles[side]}>
        <span className={styles.srOnly}>
          {side === "del" ? "Borttaget: " : "Tillagt: "}
        </span>
        {part.text}
      </Mark>
    ) : (
      <span key={i}>{part.text}</span>
    ),
  );
}

/**
 * Fält / Före / Efter för en rad i en logg, med det som skiljer markerat.
 * Utan `before` (skapad) eller `after` (borttagen) visas bara den andra sidan.
 * Rollerna står utskrivna för att tabellen staplas när den är smal, och
 * `display` annars tar bort dem för skärmläsare.
 */
export function AuditDiff({
  fields,
  before,
  after,
  refs,
}: {
  fields: { key: string; label: string }[];
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  refs?: AuditRefs;
}) {
  return (
    <div className={styles.wrap}>
      <table role="table" className={styles.table}>
        <thead role="rowgroup">
          <tr role="row">
            <th role="columnheader">Fält</th>
            {before && <th role="columnheader">Före</th>}
            {after && <th role="columnheader">Efter</th>}
          </tr>
        </thead>
        <tbody role="rowgroup">
          {fields.map(({ key, label }) => {
            const [old, now] =
              before && after
                ? auditDiff(key, before[key], after[key], refs)
                : [before, after].map((side) => [
                    {
                      text: auditValue(key, side?.[key], refs),
                      changed: false,
                    },
                  ]);
            return (
              <tr role="row" key={key}>
                <th role="rowheader" scope="row" className={styles.field}>
                  {label}
                </th>
                {before && (
                  <td role="cell" data-side="Före">
                    <Parts parts={old} side="del" />
                  </td>
                )}
                {after && (
                  <td role="cell" data-side="Efter">
                    <Parts parts={now} side="ins" />
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
