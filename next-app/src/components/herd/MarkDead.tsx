"use client";

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Checkbox, FormControlLabel, Radio } from "@mui/material";
import { useTranslation } from "react-i18next";
import type { MarkDeadBody, MarkDeadOffer } from "@/lib/markDead";
import styles from "./MarkDead.module.css";

type Told = { about: string; offer: MarkDeadOffer | null };

/**
 * What the form has told and the kits chosen in it; `body` is the field the save sends, so that the API marks them.
 * `about`: what the form says of the litter and the number. Once it changes, what was told is not about it any more.
 */
export function useMarkDead(about: string) {
  const [told, setLast] = useState<(Told & { picked: number[] }) | null>(null);
  const setTold = useCallback(
    (next: Told) =>
      setLast((last) => ({
        ...next,
        // a kit chosen for another litter or count is chosen anew
        picked: last?.offer && last.about === next.about ? last.picked : [],
      })),
    [],
  );
  const setChosen = (picked: number[]) =>
    setLast((last) => last && { ...last, picked });
  const offer = told?.about === about ? told.offer : null;
  const chosen = (told?.picked ?? []).filter((id) =>
    offer?.rows?.some((r) => r.id === id),
  );
  return {
    offer,
    setTold,
    tell: (offer: MarkDeadOffer | null) => setTold({ about, offer }),
    chosen,
    setChosen,
    ready: !offer?.rows || chosen.length === offer.count,
    body: (offer
      ? {
          mark_dead: {
            litter: offer.litter,
            count: offer.count,
            alive: offer.alive,
            ...(offer.rows ? { rows: chosen } : {}),
          },
        }
      : {}) as { mark_dead?: MarkDeadBody },
  };
}

/** The kits that will be marked as dead with the certificate: a sentence, or the choice when they can be told apart. */
export function MarkDead({
  offer,
  chosen,
  onChange,
  disabled,
  button,
  ask,
}: {
  offer: MarkDeadOffer;
  chosen: number[];
  onChange: (ids: number[]) => void;
  disabled?: boolean;
  /** The button that was refused and is pressed again: this form has no "När du sparar" to tell it beforehand. */
  button?: string;
  /** The queue's last choice: the handler does not know, and asks the breeder (`more`, once it is chosen). */
  ask?: {
    label: string;
    chosen: boolean;
    onChoose: (on: boolean) => void;
    more: ReactNode;
  };
}) {
  const { t } = useTranslation();
  const name = useId();
  const { count, alive, rows } = offer;
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (button) box.current?.scrollIntoView?.({ block: "nearest" });
  }, [button, offer]);
  const again = button && (
    <p>{t(rows ? "markDead.chooseAgain" : "markDead.again", { button })}</p>
  );
  if (!rows)
    return (
      <div className={styles.box} role="alert" ref={box}>
        <p>{offer.text}</p>
        {again}
      </div>
    );
  const one = count === 1;
  const Mark = one ? Radio : Checkbox; // as Päls above it
  const choice = (
    <fieldset className={styles.box} disabled={disabled}>
      <legend>{t("markDead.which", { count })}</legend>
      <p>{t("markDead.why", { listed: alive + count, alive })}</p>
      {rows.map((row) => (
        <FormControlLabel
          key={row.id}
          className={styles.row}
          label={row.text}
          control={
            <Mark
              size="small"
              name={name}
              slotProps={{ input: { required: one } }} // not the prop: it puts an asterisk on every kit
              disabled={disabled}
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
          }
        />
      ))}
      {ask && (
        <FormControlLabel
          className={styles.row}
          label={ask.label}
          control={
            <Mark
              size="small"
              name={name}
              disabled={disabled}
              checked={ask.chosen}
              onChange={(e) => ask.onChoose(e.target.checked)}
            />
          }
        />
      )}
      {ask?.chosen && ask.more}
      {again}
    </fieldset>
  );
  return (
    <div ref={box} role={button ? "alert" : undefined}>
      {choice}
    </div>
  );
}
