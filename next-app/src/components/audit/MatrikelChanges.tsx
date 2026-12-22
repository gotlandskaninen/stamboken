import {
  matrikelChangedFields,
  matrikelFieldLabel,
} from "@/app/(app)/stamboken/(dashboard)/admin/_lib/auditLabels";
import {
  auditValue,
  type AuditRefs,
} from "@/app/(app)/stamboken/(dashboard)/admin/_lib/auditValues";
import ds from "@/styles/ds-admin.module.css";
import { AuditDiff } from "./AuditDiff";

const asRecord = (v: unknown): Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};

/** Vad en händelse i matrikelns logg ändrade: Före och Efter, och händelsens övriga uppgifter. */
export function MatrikelChanges({
  payload,
  refs,
}: {
  payload: Record<string, unknown>;
  refs?: AuditRefs;
}) {
  const { before: b, after: a, fields: _fields, ...rest } = payload;
  const [before, after] = [asRecord(b), asRecord(a)];
  // Bara fält med värden: namnen i "fields" står redan i radens rubrik.
  const changed = matrikelChangedFields(payload).filter(
    (f) => f in before || f in after,
  );
  // Matrikelns logg skriver båda sidorna; saknas ett värde är det tomt, inte dolt.
  const filled = (side: Record<string, unknown>) =>
    Object.fromEntries(changed.map((f) => [f, side[f] ?? null]));
  return (
    <>
      {changed.length > 0 && (
        <AuditDiff
          fields={changed.map((f) => ({
            key: f,
            label: matrikelFieldLabel(f),
          }))}
          before={filled(before)}
          after={filled(after)}
          refs={refs}
        />
      )}
      {Object.keys(rest).length > 0 && (
        <dl className={ds["ad-kv"]}>
          {Object.entries(rest).map(([k, v]) => (
            <div key={k}>
              <dt>{matrikelFieldLabel(k)}</dt>
              <dd>{auditValue(k, v, refs)}</dd>
            </div>
          ))}
        </dl>
      )}
    </>
  );
}
