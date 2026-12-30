"use client";

import { useId } from "react";
import { useTranslation } from "react-i18next";
import type { Differing } from "./ReconcileTable";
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
};

/**
 * #617, #809: each row of the table where the paper differs from the registry needs the handler's answer before the
 * certificate is saved or the sale asked for. The rows are asked about one by one, each with both values, and an
 * answer can be changed at any time. What the paper says is typed in the table: here it is only shown.
 */
export function SkiljerBox({
  rows,
  onAnswer,
  locked,
  canEdit,
  onEdit,
  asking,
  onAsk,
  telling,
  onTell,
  tellTo,
  numbers,
  onNumber,
  newName,
  naming,
  onName,
  onUndoName,
}: {
  rows: Question[];
  onAnswer: (row: Question, answer: Answer) => void;
  /** A sale waits for its answer: what was said went with it, when it was `sent` from here, and is not changed now. */
  locked: "sent" | "waiting" | null;
  /** Whether the row has a field in the table, and a click to it. */
  canEdit: (key: RowKey) => boolean;
  onEdit: (key: RowKey) => void;
  /** The question's form is open, below (it is a form of its own, so never inside the one with Spara). */
  asking: boolean;
  /** Left out when this handler may not ask the breeder. */
  onAsk?: () => void;
  telling: boolean;
  /** Write to who has the rabbit that the paper needs correcting; left out when this handler may not ask. */
  onTell?: () => void;
  /** Whom that letter goes to: the breeder of a new rabbit, in no herd yet, and in Köpt kanin the seller (#813). */
  tellTo: "holder" | "breeder" | "seller";
  /**
   * The rabbit's number has to be chosen before a letter: the ones read off the photo and by the sender, none when
   * neither is a number. Null when the number is known.
   */
  numbers: { from: "photo" | "sender"; number: string }[] | null;
  onNumber: (number: string) => void;
  /** The paper's name, for a rabbit Stamboken has none of. */
  newName: string | null;
  naming: boolean;
  onName: () => void;
  onUndoName: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  if (!rows.length && !newName) return null;
  const has = (answer: Answer) => rows.some((r) => r.answer === answer);
  return (
    <section
      className={styles.differs}
      aria-label={t("queueDetail.differs.label")}
    >
      {rows.length > 0 && <h3>{t("queueDetail.differs.title")}</h3>}
      {rows.length > 0 && locked && (
        <p>{t(`queueDetail.differs.locked.${locked}`)}</p>
      )}
      {rows.map((r) => (
        <fieldset key={r.key}>
          <legend>{r.label}</legend>
          <dl data-tyck-till="dolj">
            <div>
              <dt>{t(`queueDetail.differs.source.${r.source}`)}</dt>
              <dd>{r.typed}</dd>
            </div>
            <div>
              <dt>{t("queueDetail.differs.registry")}</dt>
              <dd>{r.registry}</dd>
            </div>
          </dl>
          {r.tip && <p>{r.tip}</p>}
          {!locked && canEdit(r.key) && (
            <p>
              {t("queueDetail.differs.other")}{" "}
              <button
                type="button"
                className="sb-btn sb-btn-secondary sb-btn-sm"
                onClick={() => onEdit(r.key)}
              >
                {t("queueDetail.differs.edit")}
              </button>
            </p>
          )}
          {r.mayChange === false && <p>{t("queueDetail.differs.mayNot")}</p>}
          {(
            [
              r.mayChange && "change",
              !r.empty && "wrong",
              "misread",
              "ask",
            ] as const
          ).map(
            (answer) =>
              answer && (
                <label key={answer}>
                  <input
                    type="radio"
                    name={`${id}-${r.key}`}
                    checked={r.answer === answer}
                    disabled={!!locked}
                    onChange={() => onAnswer(r, answer)}
                  />
                  {t(
                    answer === "ask" && !onAsk
                      ? "queueDetail.differs.answer.unsure"
                      : `queueDetail.differs.answer.${answer}`,
                  )}
                </label>
              ),
          )}
        </fieldset>
      ))}
      {numbers && ((has("ask") && onAsk) || (has("wrong") && onTell)) && (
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
          {onAsk && !numbers && (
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
      {/* a new rabbit's stands beside Spara, which waits for it (#832) */}
      {has("wrong") && onTell && !numbers && tellTo !== "breeder" && (
        <div className={styles.differsNext}>
          <button
            type="button"
            className="sb-btn sb-btn-secondary"
            aria-expanded={telling}
            onClick={onTell}
          >
            {t(`queueDetail.differs.tell.${tellTo}`)}
          </button>
          <p>
            {t(
              tellTo === "seller"
                ? "queueDetail.differs.tellNoteSale"
                : "queueDetail.differs.tellNote",
            )}
          </p>
        </div>
      )}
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
