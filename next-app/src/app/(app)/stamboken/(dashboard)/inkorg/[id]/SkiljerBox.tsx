"use client";

import { useTranslation } from "react-i18next";
import type { Differing } from "./ReconcileTable";
import type { ReadAs, ReconciledRow, RowKey } from "../lib";
import type { NumberCheck } from "../../min-besattning/actions";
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

/**
 * What the handler says of a row (#809): the paper is right and Stamboken is changed; Stamboken is right, for the
 * photo was misread or the paper is wrong; or the breeder is asked.
 */
export type Answer = "change" | "misread" | "wrong" | "ask";
export type Question = Differing & {
  answer: Answer | null;
  /** Where `typed` comes from: a grandparent may be known only as it was read, or as the sender wrote it. */
  source: "paper" | "written" | "read";
  /** #763: the year the number carries, on the birth date. */
  tip?: string;
  /** Nothing in the row's box: `typed` is what was read, so nobody has said yet what the paper has. */
  empty?: boolean;
  /** Whether this handler may change the row in Stamboken; undefined for a row never changed from here. */
  mayChange?: boolean;
  /** #874: a new rabbit's father or mother (`registry`) is another than these: misread, or wrong on the paper. */
  asks?: ReadAs[];
  /** #874: several fit, so the breeder is asked who the father or mother is. */
  askWho?: boolean;
  /** #787: a new rabbit's number (`typed`) is not the one Stamboken gives (`registry`). */
  conflict?: NumberCheck;
};

/**
 * #617, #809: what follows from the answers about the rows that differ (ReconcileTable asks them): the number for a
 * letter, the question to the breeder, the word that the paper is wrong, and a name Stamboken has none of.
 */
export function SkiljerBox({
  rows,
  onEdit,
  asking,
  onAsk,
  telling,
  onTell,
  tellTo,
  sold = false,
  numbers,
  numberOpen = false,
  onNumber,
  newName,
  naming,
  onName,
  onUndoName,
}: {
  rows: Question[];
  /** A click to the row's field. */
  onEdit: (key: RowKey) => void;
  /** The question's form is open, below (it is a form of its own, so never inside the one with Spara). */
  asking: boolean;
  /** Left out when this handler may not ask the breeder. */
  onAsk?: () => void;
  telling: boolean;
  /** Write to who has the rabbit that the paper needs correcting; left out when this handler may not ask. */
  onTell?: () => void;
  tellTo: "breeder" | "holder";
  /** #879: the rabbit is sold: two letters, written once the certificate is saved as wrong. */
  sold?: boolean;
  /**
   * The rabbit's number has to be chosen before a letter: the ones read off the photo and by the sender, none when
   * neither is a number. Null when the number is known.
   */
  numbers: { from: "photo" | "sender"; number: string }[] | null;
  /** #787: the question about the number has no answer yet, and a letter would name it. */
  numberOpen?: boolean;
  onNumber: (number: string) => void;
  /** The paper's name, for a rabbit Stamboken has none of. */
  newName: string | null;
  naming: boolean;
  onName: () => void;
  onUndoName: () => void;
}) {
  const { t } = useTranslation();
  const has = (answer: Answer) => rows.some((r) => r.answer === answer);
  const chooseNumber =
    !!numbers && ((has("ask") && !!onAsk) || (has("wrong") && !!onTell));
  const tells = has("wrong") && !!onTell && !numbers;
  const soldNote = sold && has("wrong");
  if (!chooseNumber && !has("ask") && !tells && !newName && !soldNote)
    return null;
  return (
    <section
      className={styles.differs}
      aria-label={t("queueDetail.differs.label")}
    >
      {chooseNumber && numbers && (
        <div className={styles.differsNext}>
          <p>
            {t(
              `queueDetail.differs.number.${(["write", "one", "two"] as const)[numbers.length]}`,
            )}
          </p>
          {numbers.map(({ from, number }) => (
            <button
              key={from}
              type="button"
              className="sb-btn sb-btn-secondary"
              data-tyck-till="dolj"
              onClick={() => onNumber(number)}
            >
              {t(`queueDetail.differs.number.${from}`, { number })}
            </button>
          ))}
          <button
            type="button"
            className="sb-btn sb-btn-secondary"
            onClick={() => onEdit("paper_number")}
          >
            {t("queueDetail.differs.number.other")}
          </button>
        </div>
      )}
      {has("ask") && (
        <div className={styles.differsNext}>
          {onAsk && numberOpen && <p>{t("queueDetail.differs.numberFirst")}</p>}
          {onAsk && !numbers && !numberOpen && (
            <button
              type="button"
              className="sb-btn sb-btn-secondary"
              aria-expanded={asking}
              onClick={onAsk}
            >
              {t("queueDetail.differs.askBreeder")}
            </button>
          )}
          <p>{t("queueDetail.differs.askNote")}</p>
        </div>
      )}
      {tells && (
        <div className={styles.differsNext}>
          <button
            type="button"
            className="sb-btn sb-btn-secondary"
            aria-expanded={telling}
            onClick={onTell}
          >
            {t(`queueDetail.differs.tell.${tellTo}`)}
          </button>
          <p>{t("queueDetail.differs.tellNote")}</p>
        </div>
      )}
      {soldNote && <p>{t("queueDetail.differs.tellSold")}</p>}
      {newName && (
        <div className={styles.differsNext}>
          <p>
            {t(
              naming
                ? "queueDetail.differs.naming"
                : "queueDetail.differs.noName",
              { name: newName },
            )}
          </p>
          <button
            type="button"
            className="sb-btn sb-btn-secondary"
            onClick={naming ? onUndoName : onName}
          >
            {t(
              naming
                ? "queueDetail.differs.undoName"
                : "queueDetail.differs.addName",
              { name: newName },
            )}
          </button>
        </div>
      )}
    </section>
  );
}
