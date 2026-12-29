"use client";

import { GRANDPARENTS, type Differing } from "./ReconcileTable";
import type { RowKey } from "../lib";
import styles from "../inkorg.module.css";

/** The rows the certificate's save may write on the rabbit (#701, #729), as a sentence names them. */
export const THE: Partial<Record<RowKey, string>> = {
  name: "namnet",
  color_note: "färganteckningen",
  eye_color: "ögonfärgen",
  claw_color: "klofärgen",
  belly_color: "färgen på buken",
};
export const isWritable = (key: RowKey) => key in THE;

export const listed = (words: string[]) =>
  words.length > 1
    ? `${words.slice(0, -1).join(", ")} och ${words[words.length - 1]}`
    : words[0];
const capital = (text: string) => text[0].toUpperCase() + text.slice(1);

/**
 * #617: a row of the table where the paper differs from the registry needs the handler's word before the
 * certificate is saved or the sale asked for: the photo was misread and Stamboken stands, or the breeder is asked.
 * `locked` are the rows still to decide, `kept` those the handler let Stamboken stand for.
 */
export function SkiljerBox({
  locked,
  kept,
  canAsk,
  asking,
  onAsk,
  onKeep,
  onUndo,
  wrong,
  onWrong,
  onTell,
  telling,
  change,
  changing,
  onChange,
  onUndoChange,
  newName,
  naming,
  onName,
  onUndoName,
}: {
  locked: Differing[];
  kept: Differing[];
  /** Whether this handler may ask the breeder; without it the second choice is not offered. */
  canAsk: boolean;
  /** The question's form is open, below (it is a form of its own, so never inside the one with Spara). */
  asking: boolean;
  onAsk: () => void;
  onKeep: () => void;
  onUndo: () => void;
  /** #763: the rows of `kept` where the handler said the paper is wrong. */
  wrong: Differing[];
  /** Left out where that is not recorded (Köpt kanin). */
  onWrong?: () => void;
  /** Write to who has the rabbit that the paper needs correcting; left out when this handler may not ask. */
  onTell?: () => void;
  telling: boolean;
  /** #701, #729: the paper's values may replace Stamboken's. `may` false: not for this handler. */
  change: { rows: Differing[]; may: boolean } | null;
  changing: boolean;
  onChange: () => void;
  onUndoChange: () => void;
  /** The paper's name, for a rabbit Stamboken has none of. */
  newName: string | null;
  naming: boolean;
  onName: () => void;
  onUndoName: () => void;
}) {
  if (!locked.length && !kept.length && !changing && !newName) return null;
  const words = change?.rows.map((r) => THE[r.key]!) ?? [];
  const onlyName = change?.rows.length === 1 && change.rows[0].key === "name";
  return (
    <section className={styles.note} aria-label="Skiljer från Stamboken">
      {locked.length > 0 && (
        <>
          <ul>
            {locked.map((r) => (
              <li key={r.key}>
                {r.label} skiljer:{" "}
                {r.from ??
                  (GRANDPARENTS.has(r.key)
                    ? "tolkningen av fotot läste"
                    : "intyget visar")}{" "}
                {r.typed}, Stamboken har {r.registry}.
              </li>
            ))}
          </ul>
          <p>Vad gäller?</p>
          {change && !change.may && (
            <p>
              Du får inte ändra {listed(words)}. Stämmer intyget, lämna ärendet
              till genbanksansvarig.
            </p>
          )}
          <div className={styles.row}>
            {change?.may && (
              <button
                type="button"
                className="sb-btn sb-btn-secondary sb-btn-sm"
                onClick={onChange}
              >
                Intyget stämmer: ändra {listed(words)} i Stamboken
                {change.rows.length === 1 && ` till ${change.rows[0].typed}`}
              </button>
            )}
            <button
              type="button"
              className="sb-btn sb-btn-secondary sb-btn-sm"
              onClick={onKeep}
            >
              Fotot lästes fel, Stamboken stämmer
            </button>
            {onWrong && (
              <button
                type="button"
                className="sb-btn sb-btn-secondary sb-btn-sm"
                onClick={onWrong}
              >
                Intyget är fel, Stamboken stämmer
              </button>
            )}
            {canAsk && (
              <button
                type="button"
                className="sb-btn sb-btn-secondary sb-btn-sm"
                aria-expanded={asking}
                onClick={onAsk}
              >
                Intyget kan vara fel: fråga uppfödaren
              </button>
            )}
          </div>
        </>
      )}
      {newName && !naming && (
        <>
          <p>Stamboken har inget namn på kaninen.</p>
          <div className={styles.row}>
            <button
              type="button"
              className="sb-btn sb-btn-secondary sb-btn-sm"
              onClick={onName}
            >
              Lägg in namnet {newName} i Stamboken
            </button>
          </div>
        </>
      )}
      {naming && (
        <p>
          Namnet blir {newName} när du sparar.{" "}
          <button
            type="button"
            className="sb-btn sb-btn-secondary sb-btn-sm"
            onClick={onUndoName}
          >
            Ändra inte namnet
          </button>
        </p>
      )}
      {changing && change && (
        <p>
          {change.rows.map((r) => (
            <span key={r.key}>
              {capital(THE[r.key]!)} ändras från {r.registry} till {r.typed} när
              du sparar.{" "}
            </span>
          ))}
          <button
            type="button"
            className="sb-btn sb-btn-secondary sb-btn-sm"
            onClick={onUndoChange}
          >
            {onlyName ? "Ändra inte namnet" : "Ändra inte i Stamboken"}
          </button>
        </p>
      )}
      {kept.length > 0 && (
        <p>
          {wrong.length < kept.length &&
            `${kept
              .filter((r) => !wrong.includes(r))
              .map((r) => r.label)
              .join(" och ")}: Stamboken gäller. `}
          {wrong.length > 0 &&
            `${wrong.map((r) => r.label).join(" och ")}: intyget är fel, Stamboken gäller. `}
          <button
            type="button"
            className="sb-btn sb-btn-ghost sb-btn-sm"
            onClick={onUndo}
          >
            Ändra
          </button>
        </p>
      )}
      {wrong.length > 0 && onTell && (
        <>
          <div className={styles.row}>
            <button
              type="button"
              className="sb-btn sb-btn-secondary sb-btn-sm"
              aria-expanded={telling}
              onClick={onTell}
            >
              Skriv till den som har kaninen att pappret behöver rättas
            </button>
          </div>
          <p className={styles.muted}>
            Frivilligt. Skickar du väntar ärendet på svar: gör det till tagen
            igen för att spara.
          </p>
        </>
      )}
    </section>
  );
}
