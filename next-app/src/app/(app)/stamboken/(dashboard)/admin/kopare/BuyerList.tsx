"use client";

import { useState, useTransition } from "react";
import { ConfirmDialog } from "../_components/ConfirmDialog";
import ds from "@/styles/ds-admin.module.css";
import { eraseBuyer } from "./actions";

export type Buyer = {
  id: number;
  name: string;
  town: string;
  postal_address: string | null;
  email: string | null;
  phone: string | null;
  contact_consent: boolean;
  membership_optin: boolean;
  email_notice_only: boolean;
  purge_on: string;
  sales: {
    id: number;
    withdrawn: boolean;
    number: string;
    name: string | null;
    date: string;
    seller_herd: string | null;
  }[];
};

const ERASE_BODY =
  "Köparens namn, ort, postadress, e-post och telefon tas bort för just den " +
  "här försäljningen. Allt original i samma inlämning tas också bort: " +
  "bevis och fritext för kaninen, och alla sidor i en kopplad pappersrapport. " +
  "Försäljningen och kaninens historik står kvar, men utan köparens namn. " +
  "Har samma person köpt fler kaniner finns de uppgifterna kvar och " +
  "tas bort var för sig. Det går inte att ångra.";

export function BuyerList({
  buyers,
  truncated,
}: {
  buyers: Buyer[];
  truncated: boolean;
}) {
  const [target, setTarget] = useState<Buyer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (buyers.length === 0)
    return <p className={ds["ad-hint"]}>Inga köpare hittades.</p>;

  const confirm = () =>
    start(async () => {
      const res = await eraseBuyer(target!.id);
      if (res?.error) setError(res.error);
      else setError(null);
      setTarget(null);
    });

  return (
    <>
      {error && <p role="alert">{error}</p>}
      {truncated && (
        <p className={ds["ad-hint"]}>
          Bara de första {buyers.length} köparna visas. Avgränsa sökningen.
        </p>
      )}
      <ul>
        {buyers.map((b) => (
          <li key={b.id} data-testid="buyer">
            <h3 data-tyck-till="dolj">
              {b.name}
              {/* the address line ends with the postort (#840): not twice */}
              {b.postal_address?.toLowerCase().endsWith(b.town.toLowerCase())
                ? ""
                : `, ${b.town}`}
            </h3>
            <p>
              {b.contact_consent
                ? "Har samtyckt till kontakt."
                : "Har inte samtyckt till kontakt."}{" "}
              {b.membership_optin
                ? "Får kontaktas om medlemskap."
                : "Får inte kontaktas om medlemskap."}{" "}
              {b.email_notice_only &&
                "Fick bara informationsmejlet: ingen e-post eller telefon visas, kontakta via säljaren."}
            </p>
            <p data-tyck-till="dolj">
              {[b.postal_address, b.email, b.phone]
                .filter(Boolean)
                .join(" · ") || "Inga kontaktuppgifter sparade."}
            </p>
            <table>
              <thead>
                <tr>
                  <th>Kanin</th>
                  <th>Såld</th>
                  <th>Säljare</th>
                </tr>
              </thead>
              <tbody>
                {b.sales.map((s) => (
                  <tr key={s.id}>
                    <td>
                      {s.number}
                      {s.name ? ` ${s.name}` : ""}
                    </td>
                    <td>
                      {s.date}
                      {s.withdrawn ? " (återtagen rapport)" : ""}
                    </td>
                    <td>{s.seller_herd ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className={ds["ad-hint"]}>Gallras {b.purge_on}.</p>
            <button
              type="button"
              className="sb-btn sb-btn-sm"
              onClick={() => setTarget(b)}
            >
              Ta bort köparens uppgifter
            </button>
          </li>
        ))}
      </ul>
      <ConfirmDialog
        open={target !== null}
        title={
          target && (
            <>
              Ta bort uppgifterna om{" "}
              <span data-tyck-till="dolj">{target.name}</span>
              {`, ${target.sales.map((s) => `${s.number} ${s.date}`).join(", ")}?`}
            </>
          )
        }
        body={ERASE_BODY}
        confirmLabel="Ta bort"
        confirmColor="error"
        busy={pending}
        onConfirm={confirm}
        onClose={() => setTarget(null)}
      />
    </>
  );
}
