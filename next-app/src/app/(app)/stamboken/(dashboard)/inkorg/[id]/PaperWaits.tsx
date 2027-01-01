"use client";

import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import Link from "next/link";
import type { CertForm, Grandparents, InboxDocument, RowKey } from "../lib";
import styles from "../inkorg.module.css";
import { parentsOf, wrongPaperLetter } from "./letter";
import { DATA_ROWS, differingRows, NUMBER_FIELDS } from "./ReconcileTable";
import { OutcomeHeading } from "./SaleRequestFromItem";
import { listed } from "./SkiljerBox";

/**
 * #870: the rabbit is saved and its certificate is wrong, so neither the number nor the photo is put on it. The case
 * waits for the breeder's corrected one, which comes as a new document. The rows are compared anew each time: when
 * Stamboken was what had to be corrected none is left, and this certificate is saved after all (`onCompare`).
 */
export function PaperWaits({
  itemId,
  doc,
  asked,
  refused = false,
  ask,
  onCompare,
  onDismiss,
  onNext,
  pending,
  children,
}: {
  itemId: number;
  doc: InboxDocument & {
    paper_waits: NonNullable<InboxDocument["paper_waits"]>;
  };
  /** The breeder has been asked for a corrected one. */
  asked: boolean;
  /** The handler's Spara was refused because another had saved it as wrong. */
  refused?: boolean;
  /** The letter as a form; left out when this handler may not ask now. */
  ask?: (text: string, herd: string | null, onDone: () => void) => ReactNode;
  onCompare?: () => void;
  onDismiss?: () => void;
  /** Left out with no other document to go to. */
  onNext?: () => void;
  pending: boolean;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const [writing, setWriting] = useState(false);
  const { rows, says, holder, got, settled } = doc.paper_waits;
  const number = doc.individual ?? "";
  const values = Object.fromEntries(
    [...DATA_ROWS, ...NUMBER_FIELDS].map((key) => [key, says[key] ?? ""]),
  ) as unknown as CertForm & Grandparents;
  const wrong = [
    ...differingRows({ rows, checks: [] }, values, number).map((r) => ({
      key: r.key as RowKey,
      label: r.label,
      paper: r.typed,
      registry: r.registry,
      mayBeAnother: rows[r.key]?.advice?.kind === "foralder",
      advice: rows[r.key]?.advice?.text,
      sameAs: rows[r.key]?.advice?.same_as,
    })),
    // Stamboken's number was chosen over the paper's: the corrected one has to have it
    ...(says.paper_number
      ? [
          {
            key: "paper_number" as RowKey,
            label: "Individnummer",
            paper: says.paper_number,
            registry: number,
            mayBeAnother: false,
            advice: undefined,
          },
        ]
      : []),
  ];
  const parents = parentsOf(wrong.filter((r) => r.mayBeAnother));
  const plain = wrong.some((r) => !r.mayBeAnother);
  // the letter goes to the herd that has the rabbit, which may have bought it
  const breeder = !holder || number.startsWith(`${holder}-`);
  const step = got ? "got" : settled ? "settled" : "wrong";
  const mayAsk = step === "wrong" && wrong.length ? ask : undefined;
  return (
    <div className={styles.card}>
      <OutcomeHeading
        itemId={itemId}
        documentId={doc.id}
        className={styles.cardTitle}
      >
        {t(`queueDetail.paperWaits.title.${step}`)}
      </OutcomeHeading>
      {refused && <p role="alert">{t("queueDetail.paperWaits.refused")}</p>}
      <p>
        <Link
          href={`/stamboken/individ/${encodeURIComponent(number)}`}
          target="_blank"
          rel="noopener"
        >
          {number}
        </Link>{" "}
        {t(`queueDetail.paperWaits.why.${step}`, {
          kind: got?.digital ? "digitalt intyg" : "pappersintyg",
          certificate: got?.number,
        })}
      </p>
      {wrong.length > 0 && (
        <ul>
          {wrong.map((r) => (
            <li key={r.key}>
              {r.label}: på intyget {r.paper}, i Stamboken{" "}
              {r.registry || "inget"}.{r.advice && ` ${r.advice}`}
            </li>
          ))}
        </ul>
      )}
      {asked && step === "wrong" && (
        <p className={styles.note} role="status">
          {t(`queueDetail.paperWaits.asked.${breeder ? "breeder" : "holder"}`)}
        </p>
      )}
      <div className={styles.row}>
        {mayAsk && (
          <button
            type="button"
            className={asked ? "sb-btn sb-btn-secondary" : "sb-btn"}
            aria-expanded={writing}
            onClick={() => setWriting(true)}
          >
            {plain
              ? t(
                  `queueDetail.paperWaits.write.${breeder ? "breeder" : "holder"}`,
                )
              : t("queueDetail.differs.tell.who", { parents: listed(parents) })}
          </button>
        )}
        {onCompare && (
          <button
            type="button"
            className={
              step === "settled" ? "sb-btn" : "sb-btn sb-btn-secondary"
            }
            onClick={onCompare}
          >
            {t("queueDetail.paperWaits.compare")}
          </button>
        )}
        {onDismiss && (
          <button
            type="button"
            className={step === "got" ? "sb-btn" : "sb-btn sb-btn-secondary"}
            disabled={pending}
            onClick={onDismiss}
          >
            {t("queueDetail.paperWaits.dismiss")}
          </button>
        )}
        {onNext && (
          <button
            type="button"
            className="sb-btn sb-btn-secondary"
            onClick={onNext}
          >
            Nästa dokument
          </button>
        )}
      </div>
      {step === "wrong" && onCompare && (
        <p className={styles.muted}>
          {t("queueDetail.paperWaits.compareWhen")}
        </p>
      )}
      {writing &&
        mayAsk?.(wrongPaperLetter(number, wrong), holder ?? null, () =>
          setWriting(false),
        )}
      {children}
    </div>
  );
}
