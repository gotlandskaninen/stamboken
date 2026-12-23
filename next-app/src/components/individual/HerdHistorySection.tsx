"use client";

import React from "react";
import Link from "next/link";
import { useTranslation } from "react-i18next";
import {
  KIND_LABELS,
  reportHref,
  type HerdTrackingHistory,
  type HerdTrackingPeriod,
  type HerdTrackingRow,
} from "@/lib/herdTracking";
import styles from "./HerdHistorySection.module.css";

interface HerdHistorySectionProps {
  history: HerdTrackingHistory | null;
  onVoid?: (row: HerdTrackingRow) => void;
  onUndoOperation?: (row: HerdTrackingRow) => void;
  onCorrect?: () => void;
  /** The rabbit is dead: it lives nowhere now. Its day, when known */
  dead?: boolean;
  deathDate?: string | null;
}

/** "G2009 – -": the herd's name is a dash nobody filled in. */
const herdLabel = ({ label }: { label: string }) =>
  label.replace(/ – [-–.\s]*$/, "");

/** One herd the rabbit lived in, in whole sentences: "Kom hit 2026-08-02 från G1909 – Allans." */
function Period({
  period,
  from,
  next,
  dead,
  deathDate,
}: {
  period: HerdTrackingPeriod;
  /** The period before and after this one */
  from?: HerdTrackingPeriod;
  next?: HerdTrackingPeriod;
  dead?: boolean;
  deathDate?: string | null;
}) {
  const { t } = useTranslation();
  const { herd, start_kind: kind } = period;
  // A date never breaks over two lines
  const date = <T extends string>(day: T) => day.replace(/-/g, "\u2011");
  const say = (key: string, options: Record<string, unknown>) =>
    t(`individual.history.${key}`, options);
  const start = { date: date(period.from_date) };
  // GX1/MX1 hold the sold rabbits, and those that came from outside. A sale can also be entered as a correction
  const imported =
    herd.outside_genebank &&
    kind !== "TRANSFER" &&
    (!from || from.herd.outside_genebank);
  const arrived = herd.outside_genebank
    ? say(imported ? "outsideFrom" : "outside", start)
    : kind === "BIRTH"
      ? say("born", start)
      : kind === "CORRECTION"
        ? say("corrected", start)
        : kind === "ATTESTATION"
          ? say("reported", start)
          : !from?.herd.herd
            ? say("movedUnknown", start)
            : from.herd.outside_genebank
              ? say("movedOutside", start)
              : say("moved", { ...start, herd: herdLabel(from.herd) });
  const ended = next
    ? say(next.herd.outside_genebank ? "leftOutside" : "left", {
        date: date(next.from_date),
      })
    : deathDate
      ? say("died", { date: date(deathDate) })
      : null;
  const reports = period.attestation_ids.length;
  return (
    <li data-testid="ht-period" className={styles.period}>
      <div className={styles.periodHerd}>
        {herd.herd && !herd.outside_genebank ? (
          <Link
            className="sb-link sb-link-tap"
            href={`/stamboken/min-besattning?herd=${encodeURIComponent(herd.herd)}`}
          >
            {herdLabel(herd)}
          </Link>
        ) : imported ? (
          t("individual.history.outsideHerd")
        ) : (
          herdLabel(herd)
        )}
        {!next && !dead && !herd.outside_genebank && (
          <span className="sb-badge sb-badge-mossa">
            {t("individual.history.here")}
          </span>
        )}
      </div>
      <div>
        {[arrived, ended, reports > 0 && say("reports", { count: reports })]
          .filter(Boolean)
          .join(" ")}
      </div>
    </li>
  );
}

export const HEADING_ID = "herd-history-heading";

/** Periods by default, the raw event list behind "Visa allt" — in server order, never re-sorted. */
export function HerdHistorySection({
  history,
  onVoid,
  onUndoOperation,
  onCorrect,
  dead,
  deathDate,
}: HerdHistorySectionProps) {
  const { t } = useTranslation();
  const [showAll, setShowAll] = React.useState(false);
  // "Visa ångrade" is off for owners, on for genebank managers/admin.
  const [showVoided, setShowVoided] = React.useState(
    history?.viewer.can_manage ?? false,
  );

  const heading = (
    <h2 id={HEADING_ID} tabIndex={-1} className="sb-h6">
      {t("individual.history.title")}
    </h2>
  );

  if (!history) {
    return (
      <section className={styles.section} aria-labelledby={HEADING_ID}>
        {heading}
        <p className="sb-meta">Besättningshistoriken kunde inte hämtas.</p>
      </section>
    );
  }
  // Managers can add missing history even when there is none yet.
  const correctButton = history.viewer.can_manage && onCorrect && (
    <button
      type="button"
      className="sb-btn sb-btn-secondary sb-btn-sm"
      onClick={onCorrect}
    >
      Rätta historiken
    </button>
  );

  if (history.rows.length === 0) {
    return (
      <section className={styles.section} aria-labelledby={HEADING_ID}>
        <div className={styles.header}>
          {heading}
          {correctButton}
        </div>
        <p className="sb-meta">Ingen besättningshistorik registrerad.</p>
      </section>
    );
  }

  const periods = [...history.periods].reverse();
  const rows = history.rows.filter((r) => showVoided || r.voided_at === null);

  return (
    <section className={styles.section} aria-labelledby={HEADING_ID}>
      <div className={styles.header}>
        {heading}
        {correctButton}
      </div>

      {showAll ? (
        <>
          <label className={styles.toggle}>
            <input
              type="checkbox"
              checked={showVoided}
              onChange={(e) => setShowVoided(e.target.checked)}
            />
            Visa ångrade
          </label>
          {rows.length === 0 ? (
            <p className="sb-meta">Ingen besättningshistorik registrerad.</p>
          ) : (
            <ol className={styles.list} aria-label="Alla händelser">
              {rows.map((row) => (
                <li
                  key={row.id}
                  data-testid="ht-row"
                  className={
                    row.voided_at
                      ? `${styles.row} ${styles.voided}`
                      : styles.row
                  }
                >
                  <span className="sb-meta">{row.date}</span>
                  <span>{KIND_LABELS[row.kind]}</span>
                  <span>{herdLabel(row.herd)}</span>
                  {row.voided_at && <span className="sb-badge">Ångrad</span>}
                  {row.confirmed === false && (
                    <span className="sb-badge sb-badge-lera">ej bekräftad</span>
                  )}
                  {row.buyer && "member" in row.buyer ? (
                    <span className="sb-meta" data-tyck-till="dolj">
                      {row.buyer.name
                        ? `Köpt av medlemmen ${row.buyer.name}`
                        : "Köpt av en medlem"}
                    </span>
                  ) : (
                    row.buyer && (
                      <span className="sb-meta" data-tyck-till="dolj">
                        Köpare: {row.buyer.name}, {row.buyer.town}
                      </span>
                    )
                  )}
                  {row.no_proof_reason && (
                    <span className="sb-meta">
                      Försäljningsbevis saknas: {row.no_proof_reason}
                    </span>
                  )}
                  {row.voided_reason && (
                    <span className="sb-meta">{row.voided_reason}</span>
                  )}
                  {row.notes && <span className="sb-meta">{row.notes}</span>}
                  <span className={styles.actions}>
                    {row.report && !row.can_void && row.voided_at === null && (
                      <Link
                        className="sb-btn sb-btn-ghost sb-btn-sm"
                        href={reportHref(row.report)}
                      >
                        Ändra i årsrapporten
                      </Link>
                    )}
                    {row.can_void && onVoid && (
                      <button
                        type="button"
                        className="sb-btn sb-btn-ghost sb-btn-sm"
                        onClick={() => onVoid(row)}
                      >
                        Ångra
                      </button>
                    )}
                    {row.can_undo_operation && onUndoOperation && (
                      <button
                        type="button"
                        className="sb-btn sb-btn-ghost sb-btn-sm"
                        onClick={() => onUndoOperation(row)}
                      >
                        Ångra hela åtgärden
                      </button>
                    )}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </>
      ) : (
        <ol className={styles.list} aria-label="Perioder">
          {periods.map((period, i) => (
            <Period
              key={period.start_row_id}
              period={period}
              from={periods[i + 1]} // newest first
              next={periods[i - 1]}
              dead={dead}
              deathDate={deathDate}
            />
          ))}
        </ol>
      )}

      <button
        type="button"
        className="sb-btn sb-btn-ghost sb-btn-sm"
        aria-expanded={showAll}
        onClick={() => setShowAll(!showAll)}
      >
        {t(
          showAll
            ? "individual.history.showPeriods"
            : "individual.history.showAll",
        )}
      </button>
    </section>
  );
}
