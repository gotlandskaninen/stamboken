"use client";

import type { Differing } from "./ReconcileTable";
import styles from "../inkorg.module.css";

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
}) {
  if (!locked.length && !kept.length) return null;
  return (
    <section className={styles.note} aria-label="Skiljer från Stamboken">
      {locked.length > 0 && (
        <>
          <ul>
            {locked.map((r) => (
              <li key={r.key}>
                {r.label} skiljer: intyget visar {r.typed}, Stamboken har{" "}
                {r.registry}.
              </li>
            ))}
          </ul>
          <p>Vad gäller?</p>
          <div className={styles.row}>
            <button
              type="button"
              className="sb-btn sb-btn-secondary sb-btn-sm"
              onClick={onKeep}
            >
              Fotot lästes fel, Stamboken stämmer
            </button>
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
      {kept.length > 0 && (
        <p>
          {kept.map((r) => r.label).join(" och ")}: Stamboken gäller.{" "}
          <button
            type="button"
            className="sb-btn sb-btn-ghost sb-btn-sm"
            onClick={onUndo}
          >
            Ändra
          </button>
        </p>
      )}
    </section>
  );
}
