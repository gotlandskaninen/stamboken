"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useMode } from "@/lib/mode-context";
import type { HeldElsewhere } from "../lib";
import { createSaleRequest } from "./forsaljning";
import styles from "../inkorg.module.css";

const today = () => new Date().toLocaleDateString("sv-SE"); // YYYY-MM-DD in the browser's day

/**
 * #374: the certificate's rabbit is already in Stamboken in another herd, so
 * the sender needs a sale. The item's handler (`canAsk`) asks that herd to
 * approve the sale to `buyer`, the item's herd; the item waits for the answer.
 */
export function SaleRequestFromItem({
  itemId,
  documentId,
  held,
  buyer,
  canAsk,
}: {
  itemId: number;
  documentId: number;
  held: HeldElsewhere;
  buyer: string | null;
  canAsk: boolean;
}) {
  const env = useMode();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const rabbit = held.name ? `${held.number} ${held.name}` : held.number;

  let next: React.ReactNode = null;
  if (held.waiting)
    next = (
      <p className={styles.muted}>
        En försäljningsbegäran väntar på svar från {held.waiting.herd}.
      </p>
    );
  else if (held.outside)
    next = (
      <p className={styles.muted}>
        Kaninen är såld utanför genbanken. Genbanksansvarig registrerar
        försäljningen.
      </p>
    );
  else if (!buyer)
    next = (
      <p className={styles.muted}>
        Välj postens besättning för att skapa en försäljningsbegäran.
      </p>
    );
  else if (canAsk && !open)
    next = (
      <button
        type="button"
        className="sb-btn sb-btn-secondary sb-btn-sm"
        onClick={() => setOpen(true)}
      >
        Skapa försäljningsbegäran
      </button>
    );
  else if (canAsk)
    next = (
      <form
        className={styles.ask}
        aria-label="Skapa försäljningsbegäran"
        onSubmit={(e) => {
          e.preventDefault();
          start(async () => {
            setError(null);
            const res = await createSaleRequest(
              itemId,
              documentId,
              held.number,
              held.herd,
              buyer,
              date,
              env,
            );
            if (!res.ok) return setError(res.problem.detail);
            setOpen(false);
            router.refresh();
          });
        }}
      >
        <label className="sb-label">
          Säljdatum
          <input
            className="sb-input"
            type="date"
            value={date}
            max={today()}
            onChange={(e) => setDate(e.target.value)}
            required
          />
        </label>
        <p className={styles.muted}>
          {held.herd} får en notis och ett mejl och godkänner eller avvisar
          försäljningen till {buyer}. Avsändaren får veta att begäran är
          skickad. Ärendet väntar på svaret och stängs när {held.herd} har
          svarat.
        </p>
        {error && (
          <p className="sb-meta" role="alert">
            {error}
          </p>
        )}
        <div className={styles.row}>
          <button
            type="submit"
            className="sb-btn sb-btn-sm"
            disabled={pending || !date}
          >
            Skicka begäran
          </button>
          <button
            type="button"
            className="sb-btn sb-btn-ghost sb-btn-sm"
            onClick={() => {
              setOpen(false);
              setError(null);
            }}
          >
            Avbryt
          </button>
        </div>
      </form>
    );

  return (
    <section aria-label="Kaninen finns i Stamboken">
      <p>
        {rabbit} finns redan i Stamboken hos besättning {held.herd}.
      </p>
      {next}
    </section>
  );
}
