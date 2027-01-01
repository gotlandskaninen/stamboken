"use client";

import { useEffect, useId, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { numberForm } from "@/components/herd/NumberConflictDialog";
import { SaleDatePicker } from "@/components/individual/SaleDatePicker";
import { useMode } from "@/lib/mode-context";
import { isOutsideGenebankHerd } from "@/utils/saleRules";
import { fmtDate } from "../../arsrapport/lib";
import {
  AnswerSaleDialog,
  BuyerHerd,
} from "../../min-besattning/SaleRequestDialogs";
import type { EscalatedSale, HeldElsewhere } from "../lib";
import {
  createSaleRequest,
  findSaleRabbit,
  retractSaleRequest,
} from "./forsaljning";
import styles from "../inkorg.module.css";

/**
 * What a handler's action just did to a document: the refresh after it remounts the box (its key holds `held`), or
 * shows the document done (OutcomeHeading), so the new one announces it and takes the focus the replaced button had
 * (accessibility). For this mode, item and document, and a few seconds only: a later visit is not told.
 */
let done: { key: string; text: string; at: number } | null = null;
const outcomeKey = (env: string, item: number, document: number) =>
  `${env}:${item}:${document}`;
const told = (key: string) =>
  done?.key === key && Date.now() - done.at < 10_000 ? done.text : null;
/** Has the document's OutcomeHeading take the focus, and so come into view, after an action outside this box. */
export const announce = (
  env: string,
  item: number,
  document: number,
  text: string,
) => {
  done = { key: outcomeKey(env, item, document), text, at: Date.now() };
};
/** Focus `target` only when nothing else has it: the replaced button's focus fell away, never the handler's next. */
export const takeFocus = (target: HTMLElement | null) => {
  const now = document.activeElement;
  if (!target || (now && now !== document.body && !target.contains(now)))
    return false;
  target.focus();
  return true;
};

/**
 * A heading of the document's card, where focus goes when an action here just finished the box (a sale registered
 * at once): the done card's, or the masking's of a saved certificate. Looked at on every render: the card may have
 * been there before the refresh that took the box away.
 */
export function OutcomeHeading({
  itemId,
  documentId,
  className,
  children,
}: {
  itemId: number;
  documentId: number;
  className?: string;
  children: React.ReactNode;
}) {
  const env = useMode();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (told(outcomeKey(env, itemId, documentId)) && takeFocus(heading.current))
      done = null; // told once
  });
  return (
    <h2 className={className} ref={heading} tabIndex={-1}>
      {children}
    </h2>
  );
}

/**
 * #374 "Köpt kanin": the certificate is of a rabbit already in Stamboken in
 * another herd, so the sender needs a sale. The rabbit is the one the reading
 * found (`held`), or the one the handler finds by its number or its
 * certificate's; the item's handler (`canAsk`) asks the herd holding it to
 * approve the sale to `buyer`, the item's herd. The item waits for the answer.
 * When nobody can be asked and the handler is genbanksansvarig (`decides`), the
 * sale is registered at once, and a request waiting at genbanksansvarig is
 * answered here (#450). An older paper may carry the seller's signature
 * (`signable`): the handler says whether it does, and a signed sale is registered
 * at once too (#734). A request may lack its date (#761): the seller gives it.
 */
export function SaleRequestFromItem({
  itemId,
  documentId,
  held,
  read,
  buyer,
  canAsk,
  canRetract = canAsk,
  signable = false,
  search: searchable = true,
  blocked = null,
  waiting = false,
  saveFirst,
  extra,
  onFound,
  onRefused,
}: {
  itemId: number;
  documentId: number;
  held: HeldElsewhere | null;
  /** What the reading saw for the rabbit's number: the search to start from. */
  read: string;
  buyer: string | null;
  canAsk: boolean;
  /** The item's handler, who may take back its waiting request also while it waits for something else. */
  canRetract?: boolean;
  /** The certificate may have a box the seller signed the sale in (hasSellerBox). */
  signable?: boolean;
  /** False for a saved certificate: it asks for the rabbit it was saved on. */
  search?: boolean;
  /** #617: why sending waits (a row of the table to decide), shown by the button. */
  blocked?: string | null;
  /** #617: the table's answer for the values now is not in yet: nothing is sent, and no reason is given. */
  waiting?: boolean;
  /** #870: the certificate is wrong, so it is saved on the rabbit before the sale: opens that view. */
  saveFirst?: () => void;
  /** The request or registration was refused: the table beside it is asked again. */
  onRefused?: () => void;
  /** #617: the table's `compared` and `registry_kept`, sent with the request. */
  extra?: Record<string, unknown>;
  /** The rabbit the box shows, as it is now: the table beside it compares with that one, and a letter goes to its herd. */
  onFound?: (found: HeldElsewhere | null) => void;
}) {
  const env = useMode();
  const router = useRouter();
  const queryId = useId();
  const signedId = useId();
  const [query, setQuery] = useState(held?.number ?? read);
  const [found, setFound] = useState<HeldElsewhere | null>(held);
  useEffect(() => {
    onFound?.(found);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [found]);
  const [date, setDate] = useState("");
  const [signed, setSigned] = useState<boolean | null>(null); // null: not answered yet
  const asksSigned =
    signable && !!found && !found.decides && !isOutsideGenebankHerd(found.herd);
  const registers = !!found?.decides || (asksSigned && signed === true);
  const [dateUnknown, setDateUnknown] = useState(false);
  // Only a request may lack the date (#761): a sale registered at once never does.
  const mayLackDate = !registers && !(asksSigned && signed === null);
  const undated = mayLackDate && dateUnknown;
  const [error, setError] = useState<string | null>(null);
  const [answering, setAnswering] = useState(false);
  const [pending, start] = useTransition();
  const box = useRef<HTMLElement & HTMLFormElement>(null);
  const key = outcomeKey(env, itemId, documentId);
  const [status, setStatus] = useState(() => told(key));
  const inherited = useRef(status); // what this box took over from the one the refresh replaced
  useEffect(() => {
    if (!status) return;
    takeFocus(box.current);
    if (status === inherited.current && done?.key === key) done = null; // told once
  }, [status, key]);
  const tell = (text: string) => {
    done = { key, text, at: Date.now() };
    setStatus(text);
  };
  const statusLine = status && (
    <p role="status" className={styles.muted}>
      {status}
    </p>
  );

  const where = found && (
    <p>
      {found.name ? `${found.number} ${found.name}` : found.number}{" "}
      {isOutsideGenebankHerd(found.herd)
        ? "är såld utanför genbanken."
        : `står i besättning ${found.herd}.`}
    </p>
  );
  if (found?.waiting) {
    const { id, herd, escalated, request, item } = found.waiting;
    const retractable = canRetract && found.waiting.from_item;
    const retract = () =>
      start(async () => {
        setError(null);
        const res = await retractSaleRequest(itemId, id, env);
        if (!res.ok) setError(res.problem.detail);
        if (!res.ok && res.problem.status !== 409) return;
        // As it is now: gone, or answered meanwhile; and whether genbanksansvarig registers at once (`decides`).
        const again = await findSaleRabbit(itemId, found.number, env);
        if (again.ok) setFound(again.data);
        else if (res.ok) setFound({ ...found, waiting: null });
        if (res.ok) tell("Begäran är tillbakadragen.");
        router.refresh();
      });
    return (
      <section
        aria-label="Köpt kanin"
        className={styles.saleRequest}
        ref={box}
        tabIndex={-1}
      >
        {statusLine}
        {where}
        <p className={styles.muted}>
          {escalated
            ? "Försäljningsbegäran ligger hos genbanksansvarig, som svarar i säljarens ställe."
            : `En försäljningsbegäran till ${herd} väntar på svar.`}
          {found.waiting.undated && " Säljdatumet är okänt."}
          {retractable &&
            (found.waiting.undated && !escalated
              ? " Får du veta datumet, eller har den skickats av misstag, kan du dra tillbaka den och skicka en ny."
              : " Har den skickats av misstag kan du dra tillbaka den och skicka en ny.")}
          {retractable &&
            asksSigned &&
            !escalated &&
            " Har säljaren undertecknat försäljningen på intyget, dra tillbaka begäran och registrera försäljningen direkt."}
        </p>
        {request?.why && (
          <p className={styles.muted}>
            {request.why}
            {request.reason && ` Säljarens skäl: ${request.reason}`}
          </p>
        )}
        {item && (
          <Link
            className="sb-btn sb-btn-sm"
            prefetch={false}
            href={`/stamboken/inkorg/${item}`}
          >
            Öppna begäran
          </Link>
        )}
        {request && (
          <button
            type="button"
            className="sb-btn sb-btn-sm"
            onClick={() => setAnswering(true)}
          >
            Svara i säljarens ställe
          </button>
        )}
        {retractable && (
          <button
            type="button"
            className="sb-btn sb-btn-sm"
            disabled={pending}
            onClick={retract}
          >
            Dra tillbaka begäran
          </button>
        )}
        {error && (
          <p className="sb-meta" role="alert">
            {error}
          </p>
        )}
        {answering && request && (
          <AnswerSaleDialog
            request={request}
            seller={request.seller}
            onClose={() => setAnswering(false)}
          />
        )}
      </section>
    );
  }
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
  // The latest lookup's answer: a refresh that changes `held` remounts the box.
  const uncertified = found?.uncertified;
  const noCertificate = (
    <p className={styles.muted}>
      Kaninen har inget intyg i Stamboken. Spara intyget på kaninen först
      (Pappersintyg på en kanin som finns), och registrera sedan försäljningen.
    </p>
  );
  // The item's note says how to go on: take it, or work on.
  if (!canAsk && uncertified)
    return (
      <section aria-label="Köpt kanin" className={styles.saleRequest}>
        {where}
        {noCertificate}
      </section>
    );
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
    setSigned(null); // the answer was about the rabbit shown before
    start(async () => {
      setError(null);
      setStatus(null);
      const res = await findSaleRabbit(itemId, query.trim(), env);
      if (res.ok) setFound(res.data);
      else setError(res.problem.detail);
    });
  };
  const send = () =>
    start(async () => {
      if (!found) return;
      setError(null);
      setStatus(null);
      // the rows were answered for the rabbit the table compared
      const compared = extra?.compared_rabbit;
      if (compared != null && compared !== found.id) {
        setError(
          "Numret har gått till en annan kanin sedan raderna jämfördes. Se över raderna och försök igen.",
        );
        onRefused?.();
        const again = await findSaleRabbit(itemId, found.number, env);
        setSigned(null);
        if (again.ok) setFound(again.data);
        return;
      }
      const res = await createSaleRequest(
        itemId,
        documentId,
        found.number,
        found.herd,
        buyer,
        undated ? null : date,
        env,
        !!found.decides,
        { ...extra, compared_rabbit: found.id }, // the one the answer was about
        asksSigned && signed === true,
      );
      if (!res.ok) {
        setError(res.problem.detail);
        onRefused?.();
        // The register changed meanwhile (the seller can be asked now, the rabbit moved): show it as it is.
        if (res.problem.status !== 409) return;
        const again = await findSaleRabbit(itemId, found.number, env);
        if (again.ok) {
          setSigned(null); // the answer was about how it was before
          return setFound(again.data);
        }
        if (![404, 409].includes(again.problem.status)) return; // the lookup failed: the form and its reason stay
        setFound(null); // no longer to be asked for: its reason instead
        setError(again.problem.detail);
        router.refresh();
        return;
      }
      // Registered: the document is done, and the refresh shows it so.
      if (res.data.state === "vantar")
        setFound({
          ...found,
          waiting: {
            id: res.data.id,
            herd: found.herd,
            from_item: true,
            undated,
          },
        });
      tell(
        res.data.state === "vantar"
          ? "Försäljningsbegäran är skickad."
          : "Försäljningen är registrerad.",
      );
      router.refresh();
    });

  return (
    <form
      className={styles.saleRequest}
      aria-label="Försäljningsbegäran"
      ref={box}
      tabIndex={-1}
      onSubmit={(e) => {
        e.preventDefault();
        if (
          found &&
          !uncertified &&
          !saveFirst &&
          !blocked &&
          !waiting &&
          !(asksSigned && signed === null)
        )
          send();
        else search();
      }}
    >
      {statusLine}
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
              placeholder={`${numberForm(buyer)} eller XXXXXX`}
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
      {found && uncertified && noCertificate}
      {found && !uncertified && saveFirst && (
        <>
          <p className={styles.muted}>
            Intyget är fel. Spara det på kaninen först, så väntar ärendet på ett
            rättat intyg. Registrera sedan försäljningen här i ärendet.
          </p>
          <button
            type="button"
            className="sb-btn sb-btn-secondary"
            onClick={saveFirst}
          >
            Spara intyget på kaninen först
          </button>
        </>
      )}
      {found && !uncertified && !saveFirst && (
        <>
          {asksSigned && (
            <fieldset className={styles.noteAbout} disabled={pending}>
              <legend>
                Har säljaren, {found.herd}, undertecknat försäljningen till{" "}
                {buyer} på intyget?
              </legend>
              {(
                [
                  [true, "Ja, registrera försäljningen nu"],
                  [false, "Nej eller osäkert, fråga säljaren först"],
                ] as const
              ).map(([value, label]) => (
                <label key={label}>
                  <input
                    type="radio"
                    name={signedId}
                    checked={signed === value}
                    onChange={() => {
                      setSigned(value);
                      setError(null);
                    }}
                  />
                  {label}
                </label>
              ))}
            </fieldset>
          )}
          {!undated && (
            <SaleDatePicker
              value={date}
              onChange={(value) => {
                setDate(value);
                setError(null);
              }}
            />
          )}
          {mayLackDate && (
            <div className={styles.noteAbout}>
              <label>
                <input
                  type="checkbox"
                  checked={dateUnknown}
                  disabled={pending}
                  onChange={(e) => {
                    setDateUnknown(e.target.checked);
                    setError(null);
                  }}
                />
                Datumet är okänt
              </label>
            </div>
          )}
          {asksSigned && signed === null ? (
            <p className={styles.muted}>
              Svara först på frågan om underskriften. Titta efter säljarens
              namnteckning på fotot.
            </p>
          ) : asksSigned && signed ? (
            <p className={styles.muted}>
              Skriv datumet som står på intyget. Kaninen flyttas till {buyer}{" "}
              direkt, och säljaren får ingen fråga. Avsändaren får veta att
              försäljningen är registrerad.
            </p>
          ) : found.decides ? (
            <p className={styles.muted}>
              {isOutsideGenebankHerd(found.herd)
                ? "Ingen säljare kan få frågan"
                : `${found.herd} kan inte få frågan`}
              , så du registrerar försäljningen till {buyer} direkt som
              genbanksansvarig. Avsändaren får ett mejl om att kaninen är
              registrerad.
            </p>
          ) : (
            <p className={styles.muted}>
              {isOutsideGenebankHerd(found.herd)
                ? `Begäran går till genbanksansvarig, som godkänner eller avvisar försäljningen till ${buyer}.`
                : `${found.herd} får en notis och ett mejl och godkänner eller avvisar försäljningen till ${buyer}. Kan ${found.herd} inte få frågan går den till genbanksansvarig.`}{" "}
              {undated &&
                (isOutsideGenebankHerd(found.herd)
                  ? "Genbanksansvarig skriver säljdatumet. "
                  : `${found.herd} skriver säljdatumet, och kan inte godkänna utan det. `)}
              Avsändaren får veta att begäran är skickad. Ärendet väntar på
              svaret.
            </p>
          )}
          <button
            type="submit"
            className="sb-btn"
            disabled={
              pending ||
              (!date && !undated) ||
              !!blocked ||
              waiting ||
              (asksSigned && signed === null)
            }
          >
            {registers
              ? "Registrera försäljningen"
              : "Skicka försäljningsbegäran"}
          </button>
          {blocked && (
            <p className={styles.muted}>
              Kvar att fylla i:{" "}
              {blocked.charAt(0).toLowerCase() + blocked.slice(1)}.
            </p>
          )}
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
  return (
    <section aria-label="Försäljningsbegäran">
      <p>
        <BuyerHerd {...sale} /> har köpt {rabbit} av {sale.seller} och ber om
        att försäljningen registreras.{" "}
        {sale.sale_date
          ? sale.state === "godkand" // its date is then the one the sale was registered with
            ? `Försäljningen gjordes ${fmtDate(sale.sale_date)}.`
            : `Köparen anger att den gjordes ${fmtDate(sale.sale_date)}.`
          : !sale.seller_date && "Säljdatumet är okänt."}
      </p>
      {sale.state === "vantar" && sale.why && (
        <p className={styles.muted}>
          {sale.why}
          {sale.reason ? ` Säljarens skäl: ${sale.reason}` : ""}
          {sale.seller_date
            ? ` Säljaren angav säljdatum ${fmtDate(sale.seller_date)}.`
            : ""}
        </p>
      )}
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
