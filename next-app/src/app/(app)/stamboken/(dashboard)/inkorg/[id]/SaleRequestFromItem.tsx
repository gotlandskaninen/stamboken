"use client";

import { useId, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useMode } from "@/lib/mode-context";
import { isOutsideGenebankHerd } from "@/utils/saleRules";
import { fmtDate } from "../../arsrapport/lib";
import { AnswerSaleDialog } from "../../min-besattning/SaleRequestDialogs";
import type { EscalatedSale, HeldElsewhere } from "../lib";
import { createSaleRequest, findSaleRabbit } from "./forsaljning";
import styles from "../inkorg.module.css";

const today = () => new Date().toLocaleDateString("sv-SE"); // YYYY-MM-DD in the browser's day

/**
 * #374 "Köpt kanin": the certificate is of a rabbit already in Stamboken in
 * another herd, so the sender needs a sale. The rabbit is the one the reading
 * found (`held`), or the one the handler finds by its number or its
 * certificate's; the item's handler (`canAsk`) asks the herd holding it to
 * approve the sale to `buyer`, the item's herd. The item waits for the answer.
 */
export function SaleRequestFromItem({
  itemId,
  documentId,
  held,
  read,
  buyer,
  canAsk,
  search: searchable = true,
}: {
  itemId: number;
  documentId: number;
  held: HeldElsewhere | null;
  /** What the reading saw for the rabbit's number: the search to start from. */
  read: string;
  buyer: string | null;
  canAsk: boolean;
  /** False for a saved certificate: it asks for the rabbit it was saved on. */
  search?: boolean;
}) {
  const env = useMode();
  const router = useRouter();
  const queryId = useId();
  const [query, setQuery] = useState(held?.number ?? read);
  const [found, setFound] = useState<HeldElsewhere | null>(held);
  const [date, setDate] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const where = found && (
    <p>
      {found.name ? `${found.number} ${found.name}` : found.number}{" "}
      {isOutsideGenebankHerd(found.herd)
        ? "är såld utanför genbanken."
        : `står i besättning ${found.herd}.`}
    </p>
  );
  if (found?.waiting)
    return (
      <section aria-label="Köpt kanin" className={styles.saleRequest}>
        {where}
        <p className={styles.muted}>
          En försäljningsbegäran till {found.waiting.herd} väntar på svar.
        </p>
      </section>
    );
  if (!buyer)
    return (
      <section aria-label="Köpt kanin" className={styles.saleRequest}>
        {where}
        <p className={styles.muted}>
          Välj postens besättning för att skapa en försäljningsbegäran: den är
          köparen.
        </p>
      </section>
    );
  // The item's note says how to go on: take it, or work on.
  if (!canAsk)
    return (
      where ?? (
        <p className={styles.muted}>
          Tolkningen hittade ingen kanin i en annan besättning.
        </p>
      )
    );

  const search = () => {
    if (pending || !query.trim()) return; // Enter too
    start(async () => {
      setError(null);
      const res = await findSaleRabbit(itemId, query.trim(), env);
      if (res.ok) setFound(res.data);
      else setError(res.problem.detail);
    });
  };
  const send = () =>
    start(async () => {
      if (!found) return;
      setError(null);
      const res = await createSaleRequest(
        itemId,
        documentId,
        found.number,
        found.herd,
        buyer,
        date,
        env,
      );
      if (!res.ok) return setError(res.problem.detail);
      setFound({ ...found, waiting: { id: res.data.id, herd: found.herd } });
      router.refresh();
    });

  return (
    <form
      className={styles.saleRequest}
      aria-label="Försäljningsbegäran"
      onSubmit={(e) => {
        e.preventDefault();
        if (found) send();
        else search();
      }}
    >
      {searchable && (
        <>
          <label className="sb-label" htmlFor={queryId}>
            Individnummer eller intygsnummer
          </label>
          <div className={styles.saleSearch}>
            <input
              id={queryId}
              className="sb-input"
              value={query}
              readOnly={pending} // a late answer belongs to the number it was asked for
              placeholder="M1173-2511 eller 100533"
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => {
                setQuery(e.target.value);
                setFound(null);
                setError(null);
              }}
            />
            <button
              type="button"
              className="sb-btn sb-btn-secondary"
              disabled={pending || !query.trim()}
              onClick={search}
            >
              Sök
            </button>
          </div>
        </>
      )}
      {where}
      {found && (
        <>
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
            {isOutsideGenebankHerd(found.herd)
              ? `Begäran går till genbanksansvarig, som godkänner eller avvisar försäljningen till ${buyer}.`
              : `${found.herd} får en notis och ett mejl och godkänner eller avvisar försäljningen till ${buyer}. Kan ${found.herd} inte få frågan går den till genbanksansvarig.`}{" "}
            Avsändaren får veta att begäran är skickad. Ärendet väntar på
            svaret.
          </p>
          <button type="submit" className="sb-btn" disabled={pending || !date}>
            Skicka försäljningsbegäran
          </button>
        </>
      )}
      {error && (
        <p className="sb-meta" role="alert">
          {error}
        </p>
      )}
    </form>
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
