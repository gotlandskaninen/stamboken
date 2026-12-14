"use client";

import styles from "../inskick.module.css";

// What the sender read off one certificate, in the keys of the interpreter's reading
// (app/utils/inbox_transcription.py). Every field is optional.
export type Reading = {
  [key: string]: string | Record<string, string> | undefined;
  far?: Record<string, string>;
  mor?: Record<string, string>;
};

const OWN: [string, string][] = [
  ["genbanksnr", "Besättning, till exempel G1274"],
  ["ar_kull_individ", "År, kull och individ, till exempel 2512"],
  ["intygsnummer", "Intygsnummer"],
  ["fodelsedatum", "Födelsedatum"],
  ["kon", "Kön"],
  ["namn", "Namn"],
  ["farg", "Färg"],
  ["fodda_i_kullen", "Födda i kullen"],
  ["levande_efter_6_veckor", "Levande efter 6 veckor"],
];
const PARENT: [string, string][] = [
  ["genbanksnr", "Besättning"],
  ["ar_kull_individ", "År, kull och individ"],
  ["namn", "Namn"],
];

/** The reading without empty fields, or null when nothing is written. */
export function cleanReading(r: Reading | undefined): Reading | null {
  if (!r) return null;
  const out: Reading = {};
  for (const [key] of OWN) {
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
  const set = (key: string, text: string) =>
    onChange({ ...value, [key]: text });
  const setParent = (parent: "far" | "mor", key: string, text: string) =>
    onChange({ ...value, [parent]: { ...value?.[parent], [key]: text } });
  const input = (
    name: string,
    caption: string,
    text: string | undefined,
    change: (t: string) => void,
  ) => (
    <label key={name} className={styles.readField}>
      <span className="sb-label">{caption}</span>
      <input
        className="sb-input"
        name={name}
        maxLength={60}
        value={text ?? ""}
        disabled={disabled}
        onChange={(e) => change(e.target.value)}
      />
    </label>
  );
  return (
    <details className={styles.read}>
      <summary>Skriv av intyget (frivilligt)</summary>
      <p className={styles.help}>
        Skriv det du ser på intyget för {label}. Du kan hoppa över det: den som
        lägger in kaninen jämför med bilden.
        {pdf && " Har PDF:en flera intyg gäller avskriften det första."}
      </p>
      <div className={styles.readGrid} role="group" aria-label={label}>
        {OWN.map(([key, caption]) =>
          input(`${key}`, caption, value?.[key] as string | undefined, (t) =>
            set(key, t),
          ),
        )}
      </div>
      {(["far", "mor"] as const).map((parent) => (
        <fieldset key={parent} className={styles.readParent}>
          <legend>
            {parent === "far" ? "Far" : "Mor"} på {label}
          </legend>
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
