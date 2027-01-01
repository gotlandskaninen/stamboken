"use client";

import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import styles from "./MarkDead.module.css";

/** The kits too many in the kullista, as the API tells them (roster_deaths.settle, #931). */
export type MarkDeadOffer = {
  count: number;
  alive: number;
  /** The kits to choose from; null when they cannot be told apart. */
  rows: { id: number; name: string; text: string }[] | null;
  /** What the save does, or what to choose. */
  text: string;
};

/** The offer in a refused save, or null. */
export const markDeadOf = (problem?: {
  extensions?: Record<string, unknown>;
}) => (problem?.extensions?.mark_dead as MarkDeadOffer | undefined) ?? null;

/** What the form has told and the kits chosen in it; `body` is the field the save sends, so that the API marks them. */
export function useMarkDead() {
  const [offer, setOffer] = useState<MarkDeadOffer | null>(null);
  const [picked, setPicked] = useState<number[]>([]);
  const chosen = picked.filter((id) => offer?.rows?.some((r) => r.id === id));
  return {
    offer,
    setOffer,
    chosen,
    setChosen: setPicked,
    ready: !offer?.rows || chosen.length === offer.count,
    body: offer
      ? {
          mark_dead: {
            count: offer.count,
            alive: offer.alive,
            ...(offer.rows ? { rows: chosen } : {}),
          },
        }
      : {},
  };
}

/** The kits that will be marked as dead with the certificate: a sentence, or the choice when they can be told apart. */
export function MarkDead({
  offer,
  chosen,
  onChange,
  disabled,
}: {
  offer: MarkDeadOffer;
  chosen: number[];
  onChange: (ids: number[]) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const name = useId();
  const { count, alive, rows } = offer;
  if (!rows)
    return (
      <p className={styles.box} role="status">
        {offer.text}
      </p>
    );
  const one = count === 1;
  return (
    <fieldset className={styles.box} disabled={disabled}>
      <legend>{t("markDead.which", { count })}</legend>
      <p>{t("markDead.why", { listed: alive + count, alive })}</p>
      {rows.map((row) => (
        <label key={row.id}>
          <input
            type={one ? "radio" : "checkbox"}
            name={name}
            checked={chosen.includes(row.id)}
            onChange={(e) =>
              onChange(
                one
                  ? [row.id]
                  : e.target.checked
                    ? [...chosen, row.id]
                    : chosen.filter((id) => id !== row.id),
              )
            }
          />
          {row.text}
        </label>
      ))}
    </fieldset>
  );
}
