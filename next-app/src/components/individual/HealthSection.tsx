"use client";

import React from "react";
import { useTranslation } from "react-i18next";
import type { Individual } from "@/redux/api/apiSlice";
import { bodyfatLabels } from "@/lib/bodyfatLabels";
import styles from "./rabbit.module.css";

const newestFirst = <T extends { date: string }>(
  values: T[] | null | undefined,
): T[] =>
  [...(values ?? [])].sort(
    (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime(),
  );

export const latest = <T extends { date: string }>(
  values: T[] | null | undefined,
): T | undefined => newestFirst(values)[0];

/**
 * All weights and body condition scores, on request; the latest of each is a row in RabbitFacts. One row a day, so
 * the weight stands beside the condition it explains (drift #235).
 */
export function HealthSection({ individual }: { individual: Individual }) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = React.useState(false);
  const weights = individual.weights ?? [];
  const bodyfats = individual.bodyfat ?? [];
  if (weights.length < 2 && bodyfats.length < 2) return null;
  const on = <T extends { date: string }>(values: T[], date: string) =>
    values.filter((value) => value.date === date);
  const dates = newestFirst(
    [...new Set([...weights, ...bodyfats].map(({ date }) => date))].map(
      (date) => ({ date }),
    ),
  );

  return (
    <div>
      {expanded && (
        <table className={styles.measurements}>
          <thead>
            <tr>
              <th scope="col">{t("individual.view.date")}</th>
              <th scope="col">{t("individual.view.weight")}</th>
              <th scope="col">{t("individual.view.bodyfat")}</th>
            </tr>
          </thead>
          <tbody>
            {dates.map(({ date }) => (
              <tr key={date}>
                <th scope="row">{date}</th>
                {/* Weighed twice in a day: both */}
                <td>
                  {on(weights, date)
                    .map(({ weight }) => `${weight} kg`)
                    .join(", ")}
                </td>
                <td>
                  {on(bodyfats, date)
                    .map(({ bodyfat }) => bodyfatLabels[bodyfat] || bodyfat)
                    .join(", ")}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <button
        type="button"
        className={styles.textButton}
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        {t(
          expanded
            ? "individual.view.fewerMeasurements"
            : "individual.view.allMeasurements",
        )}
      </button>
    </div>
  );
}
