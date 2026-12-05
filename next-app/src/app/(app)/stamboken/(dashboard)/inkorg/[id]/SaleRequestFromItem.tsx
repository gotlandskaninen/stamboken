"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useMode } from "@/lib/mode-context";
import { isOutsideGenebankHerd } from "@/utils/saleRules";
import { fmtDate } from "../../arsrapport/lib";
import { AnswerSaleDialog } from "../../min-besattning/SaleRequestDialogs";
import type { EscalatedSale, HeldElsewhere } from "../lib";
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
        En försäljningsbegäran till {held.waiting.herd} väntar på svar.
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
          {isOutsideGenebankHerd(held.herd)
            ? `Kaninen är såld utanför genbanken, så begäran går till genbanksansvarig, som godkänner eller avvisar försäljningen till ${buyer}.`
            : `${held.herd} får en notis och ett mejl och godkänner eller avvisar försäljningen till ${buyer}. Kan ${held.herd} inte få frågan går den till genbanksansvarig.`}{" "}
          Avsändaren får veta att begäran är skickad. Ärendet väntar på svaret.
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

/**
 * #374 step 3: a sale request at genbanksansvarig. Its facts, and for a manager
 * of the buyer's genebank (`sale.decides`) the seller's own answer: approve,
 * with the date, or reject with a reason the buyer reads.
 */
export function EscalatedSaleCard({ sale }: { sale: EscalatedSale }) {
  const [answering, setAnswering] = useState(false);
  const rabbit = sale.name ? `${sale.number} ${sale.name}` : sale.number;
  const buyer = sale.holder_name
    ? `${sale.herd} (${sale.holder_name})`
    : sale.herd;
  return (
    <section aria-label="Försäljningsbegäran">
      <p>
        {buyer} har köpt {rabbit} av {sale.seller} och ber om att försäljningen
        registreras. Köparen anger att den gjordes {fmtDate(sale.sale_date)}.
      </p>
      {sale.why && <p className={styles.muted}>{sale.why}</p>}
      {sale.state !== "vantar" ? (
        <p className={styles.muted}>Begäran är avgjord.</p>
      ) : sale.decides ? (
        <button
          type="button"
          className="sb-btn sb-btn-sm"
          onClick={() => setAnswering(true)}
        >
          Svara i säljarens ställe
        </button>
      ) : (
        <p className={styles.muted}>Genbanksansvarig svarar på begäran.</p>
      )}
      {answering && (
        <AnswerSaleDialog
          request={sale}
          seller={sale.seller}
          onClose={() => setAnswering(false)}
        />
      )}
    </section>
  );
}
