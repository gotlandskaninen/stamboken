"use client";

import { useId } from "react";
import styles from "../inskick.module.css";

// What the sender read off one certificate, in the keys of the interpreter's reading
// (app/utils/inbox_transcription.py). Every field is optional.
export type Reading = {
  [key: string]: string | Record<string, string> | undefined;
  far?: Record<string, string>;
  mor?: Record<string, string>;
  /** What the sender says is wrong and what is right; never filled into the form. */
  anteckning?: string;
};

// The individual number goes whole in genbanksnr: the proposal splits "G1274-2512" (inbox_proposal._parse_number).
// The counts take the number keyboard.
const OWN: [string, string, "numeric"?][] = [
  ["genbanksnr", "Individnummer"],
  ["intygsnummer", "Intygsnummer"],
  ["fodelsedatum", "Födelsedatum"],
  ["kon", "Kön"],
  ["namn", "Namn"],
  ["farg", "Färg"],
  ["fodda_i_kullen", "Födda i kullen", "numeric"],
  ["levande_efter_6_veckor", "Levande efter 6 veckor", "numeric"],
];
const PARENT: [string, string][] = [
  ["genbanksnr", "Individnummer"],
  ["namn", "Namn"],
];

/** The reading without empty fields, or null when nothing is written. */
export function cleanReading(r: Reading | undefined): Reading | null {
  if (!r) return null;
  const out: Reading = {};
  for (const [key] of [...OWN, ["anteckning"]]) {
    const v = r[key];
    if (typeof v === "string" && v.trim()) out[key] = v.trim();
  }
  for (const parent of ["far", "mor"] as const) {
    const sub: Record<string, string> = {};
    for (const [key] of PARENT) {
      const v = r[parent]?.[key];
      if (v?.trim()) sub[key] = v.trim();
    }
    if (Object.keys(sub).length) out[parent] = sub;
  }
  return Object.keys(out).length ? out : null;
}

/**
 * "Skriv av intyget (frivilligt)": closed to begin with, one per picture. Nothing is required, and a
 * submission without it is sent as before.
 */
export function TranscriptionFields({
  label,
  pdf,
  value,
  onChange,
  disabled,
}: {
  label: string;
  pdf: boolean;
  value: Reading | undefined;
  onChange: (next: Reading) => void;
  disabled: boolean;
}) {
  const id = useId();
  const set = (key: string, text: string) =>
    onChange({ ...value, [key]: text });
  const setParent = (parent: "far" | "mor", key: string, text: string) =>
    onChange({ ...value, [parent]: { ...value?.[parent], [key]: text } });
  const input = (
    name: string,
    caption: string,
    text: string | undefined,
    change: (t: string) => void,
    inputMode?: "numeric",
  ) => (
    <label key={name} className={styles.readField}>
      <span className="sb-label">{caption}</span>
      <input
        className="sb-input"
        name={name}
        maxLength={60}
        autoComplete="off"
        inputMode={inputMode}
        value={text ?? ""}
        disabled={disabled}
        onChange={(e) => change(e.target.value)}
      />
    </label>
  );
  return (
    <details className={styles.read}>
      <summary>
        Skriv av eller kommentera intyget (frivilligt)
        {cleanReading(value) && (
          <span className={styles.readDone}> · ifyllt</span>
        )}
      </summary>
      <div className={styles.readField}>
        <label className="sb-label" htmlFor={`${id}-note`}>
          Stämmer något inte?
        </label>
        <span className={styles.help} id={`${id}-hint`}>
          Skriv vad som är fel och vad som är rätt, på intyget eller i
          Stamboken. Till exempel: Farfar står fel på intyget, det ska vara
          G1274-2401.
        </span>
        <textarea
          className="sb-input"
          id={`${id}-note`}
          name="anteckning"
          rows={3}
          maxLength={500}
          aria-describedby={`${id}-hint`}
          value={value?.anteckning ?? ""}
          disabled={disabled}
          onChange={(e) => set("anteckning", e.target.value)}
        />
      </div>
      <p className={styles.help}>
        Skriv det du ser på intyget, till exempel individnummer G1274-2512. Du
        kan hoppa över fält: den som lägger in kaninen jämför med bilden.
        {pdf && " Har PDF:en flera intyg gäller avskriften det första."}
      </p>
      <div
        className={styles.readGrid}
        role="group"
        aria-label={`Avskrift av ${label}`}
      >
        {OWN.map(([key, caption, mode]) =>
          input(
            `${key}`,
            caption,
            value?.[key] as string | undefined,
            (t) => set(key, t),
            mode,
          ),
        )}
      </div>
      {(["far", "mor"] as const).map((parent) => (
        <fieldset key={parent} className={styles.readParent}>
          <legend>{parent === "far" ? "Far" : "Mor"}</legend>
          <div className={styles.readGrid}>
            {PARENT.map(([key, caption]) =>
              input(`${parent}-${key}`, caption, value?.[parent]?.[key], (t) =>
                setParent(parent, key, t),
              ),
            )}
          </div>
        </fieldset>
      ))}
    </details>
  );
}
