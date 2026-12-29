"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ColorPicker, optionLabel } from "@/components/herd/ColorPicker";
import { SaleDatePicker } from "@/components/individual/SaleDatePicker";
import type { ColorOption } from "../../min-besattning/actions";
import styles from "../inskick.module.css";

// What the sender read off one certificate, in the keys of the interpreter's reading
// (app/utils/inbox_transcription.py). Every field is optional.
export type Reading = {
  [key: string]: string | Record<string, string> | undefined;
  far?: Record<string, string>;
  farfar?: Record<string, string>;
  farmor?: Record<string, string>;
  mor?: Record<string, string>;
  morfar?: Record<string, string>;
  mormor?: Record<string, string>;
  /** What the sender says is wrong and what is right; never filled into the form. */
  anteckning?: string;
};

// The fields in the paper's order (#730). The individual number goes whole in genbanksnr: the proposal splits
// "G1274-2512" (inbox_proposal._parse_number). The counts take the number keyboard.
const OWN: [string, string, "numeric"?][] = [
  ["genbanksnr", "Individnummer"],
  ["intygsnummer", "Intygsnummer"],
  ["namn", "Namn"],
  ["kon", "Kön"],
  ["fodelsedatum", "Födelsedatum"],
  ["farg", "Färg"],
  ["farganteckning", "Färganteckning"],
  ["ogonfarg", "Ögonfärg"],
  ["klofarg", "Klofärg"],
  ["bukfarg", "Färg på buken"],
  ["fodda_i_kullen", "Födda i kullen", "numeric"],
  ["levande_efter_6_veckor", "Levande efter 6 veckor", "numeric"],
];
const ANCESTORS = [
  ["far", "Far"],
  ["farfar", "Farfar"],
  ["farmor", "Farmor"],
  ["mor", "Mor"],
  ["morfar", "Morfar"],
  ["mormor", "Mormor"],
] as const;
type Ancestor = (typeof ANCESTORS)[number][0];
const PARENT: [string, string][] = [
  ["genbanksnr", "Individnummer"],
  ["namn", "Namn"],
];

// #786: how a box of a parent compares with Stamboken (app/utils/certificate_check.py)
export type Answer =
  | "stammer"
  | "finns"
  | "saknas"
  | "annan"
  | "annan_foralder"
  | "hona"
  | "hane"
  | "annan_genbank";
export type Numbers = Partial<Record<"individ" | Ancestor, string>>;
export type Answers = Partial<Record<Ancestor, Answer>>;
/** null when Stamboken could not be asked. */
export type CertificateCheck = (numbers: Numbers) => Promise<Answers | null>;

// whose parent the box is
const childOf = (who: Ancestor) =>
  who === "far" || who === "mor"
    ? "individ"
    : who.startsWith("far")
      ? "far"
      : "mor";

const numbersOf = (r: Reading): Numbers => {
  const out: Numbers = {};
  // a number may come in two parts (app/utils/inbox_proposal.py, _number_text)
  const whole = (...parts: unknown[]) =>
    parts
      .filter((p) => typeof p === "string")
      .join(" ")
      .trim();
  const own = whole(r.genbanksnr, r.ar_kull_individ);
  if (own) out.individ = own;
  for (const [who] of ANCESTORS) {
    const number = whole(r[who]?.genbanksnr, r[who]?.ar_kull_individ);
    if (number) out[who] = number;
  }
  return out;
};

function answerText(who: Ancestor, answer: Answer, numbers: Numbers) {
  const written = (key: keyof Numbers) => (numbers[key] ?? "").toUpperCase();
  const legend = ANCESTORS.find(([key]) => key === who)![1].toLowerCase();
  const parent = who.endsWith("far") ? "far" : "mor";
  return {
    stammer: "Stämmer med Stamboken.",
    finns: "Finns i Stamboken.",
    saknas: "Hittades inte. Kontrollera numret.",
    // compared with the rabbit's own ancestor, or with the parent of the mother or father written
    annan: `Stamboken har en annan ${legend} till ${written("individ")}.`,
    annan_foralder: `Stamboken har en annan ${parent} till ${written(childOf(who))}.`,
    hona: `${written(who)} är en hona i Stamboken.`,
    hane: `${written(who)} är en hane i Stamboken.`,
    annan_genbank: `${written(who)} hör till en annan genbank och kontrolleras inte här.`,
  }[answer];
}

// nothing for the member to act on
const agrees = (answer: Answer) =>
  answer === "stammer" || answer === "finns" || answer === "annan_genbank";

/** What the sender was told that did not match, kept by the server beside what she wrote (#786). */
export function answeredRows(r: Reading): [string, string][] {
  const said = (r.svar ?? {}) as Answers;
  const numbers = numbersOf(r);
  return ANCESTORS.flatMap(([who, legend]): [string, string][] => {
    const answer = said[who];
    return answer
      ? [
          [
            `${legend}, Stambokens svar vid inskicket`,
            answerText(who, answer, numbers),
          ],
        ]
      : [];
  });
}

/** The reading without empty fields, or null when nothing is written. */
export function cleanReading(r: Reading | undefined): Reading | null {
  if (!r) return null;
  const out: Reading = {};
  for (const [key] of [...OWN, ["anteckning"]]) {
    const v = r[key];
    if (typeof v === "string" && v.trim()) out[key] = v.trim();
  }
  for (const [who] of ANCESTORS) {
    const sub: Record<string, string> = {};
    for (const [key] of PARENT) {
      const v = r[who]?.[key];
      if (v?.trim()) sub[key] = v.trim();
    }
    if (Object.keys(sub).length) out[who] = sub;
  }
  return Object.keys(out).length ? out : null;
}

// What is typed over what Stamboken already knows.
function filled(prefill: Reading | undefined, value: Reading | undefined) {
  const out: Reading = { ...prefill, ...value };
  for (const [who] of ANCESTORS)
    if (prefill?.[who]) out[who] = { ...prefill[who], ...value?.[who] };
  return out;
}

/** The reading without its number, which follows the dialog's when that is changed. */
export const withoutNumber = (r: Reading | undefined): Reading | undefined => {
  if (r?.genbanksnr === undefined) return r;
  const rest = { ...r };
  delete rest.genbanksnr;
  return rest;
};

/** What the sender wrote, as [label, text] in the paper's order, for someone to read. */
export function writtenRows(r: Reading): [string, string][] {
  const own = OWN.map(([key, label]) => [label, r[key]]);
  const kin = ANCESTORS.flatMap(([who, legend]) =>
    PARENT.map(([key, label]) => [
      `${legend}, ${label.toLowerCase()}`,
      r[who]?.[key],
    ]),
  );
  const wrote = [...own, ...kin, ["Anteckning", r.anteckning]].filter(
    (row): row is [string, string] => typeof row[1] === "string" && !!row[1],
  );
  return [...wrote, ...answeredRows(r)];
}

/**
 * What to send. What Stamboken filled in goes only with a field the sender wrote herself: a note alone is not her
 * reading of the paper, and nothing typed is nothing sent.
 */
export function writtenReading(
  value: Reading | undefined,
  prefill?: Reading,
): Reading | null {
  const own = cleanReading(value);
  if (!own || Object.keys(own).every((key) => key === "anteckning")) return own;
  return cleanReading(filled(prefill, value));
}

/**
 * "Skriv av intyget" (#756): one per picture, closed to begin with. Nothing is required, and a submission without
 * it is sent as before.
 */
export function TranscriptionFields({
  label,
  pdf,
  value,
  onChange,
  disabled,
  prefill,
  colors = [],
  check,
  checkFor = "",
}: {
  label: string;
  pdf: boolean;
  value: Reading | undefined;
  onChange: (next: Reading) => void;
  disabled: boolean;
  prefill?: Reading;
  /** The genebank's colours; none (not yet known, or not fetched) leaves the colour a free text. */
  colors?: ColorOption[];
  /** Looks the parents' numbers up (#786); without it nothing is said. */
  check?: CertificateCheck;
  /** The herd `check` asks for: another one asks again. */
  checkFor?: string;
}) {
  const id = useId();
  // what is typed in the colour's list: null while a chosen colour is shown
  const [typedColour, setTypedColour] = useState<string | null>(null);
  // open when it holds text already, as after "Byt foto": what follows a new photo is seen, not hidden
  const [open, setOpen] = useState(() => !!writtenReading(value));
  const shown = filled(prefill, value);
  const numbers = numbersOf(shown);
  const [told, setTold] = useState<{
    herd: string;
    numbers: Numbers;
    rows: Answers;
  }>();
  const asked = useRef("");
  // Asked when a field is left, never while it is typed, and only for numbers the sender wrote herself.
  const lookUp = () => {
    if (!check || !ANCESTORS.some(([who]) => value?.[who]?.genbanksnr?.trim()))
      return;
    const key = JSON.stringify([checkFor, numbers]);
    if (key === asked.current) return;
    asked.current = key;
    const failed = () => {
      if (asked.current === key) asked.current = ""; // the next field left asks again
    };
    check(numbers).then((rows) => {
      if (!rows) failed();
      else if (asked.current === key)
        setTold({ herd: checkFor, numbers, rows });
    }, failed);
  };
  // The herd and the rabbit's number can be set outside these fields, after the parents were written.
  const dialogNumber = prefill?.genbanksnr;
  const lookUpNow = useRef(lookUp);
  useEffect(() => {
    lookUpNow.current = lookUp;
  });
  useEffect(() => lookUpNow.current(), [checkFor, dialogNumber]);
  // An answer stands only while what it was asked about does.
  const answerFor = (who: Ancestor) => {
    const answer = told?.rows[who];
    const child = childOf(who);
    return answer &&
      value?.[who]?.genbanksnr?.trim() &&
      told.herd === checkFor &&
      told.numbers[who] === numbers[who] &&
      told.numbers[child] === numbers[child] &&
      // the rabbit's own parents decide its grandparents
      told.numbers.individ === numbers.individ
      ? answer
      : undefined;
  };
  const differs = ANCESTORS.some(([who]) => {
    const answer = answerFor(who);
    return answer && !agrees(answer);
  });
  const set = (key: string, text: string) =>
    onChange({ ...value, [key]: text });
  const setParent = (parent: Ancestor, key: string, text: string) =>
    onChange({ ...value, [parent]: { ...value?.[parent], [key]: text } });
  const input = (
    name: string,
    caption: string,
    text: string | undefined,
    change: (t: string) => void,
    inputMode?: "numeric",
    describedBy?: string,
  ) => (
    <label key={name} className={styles.readField}>
      <span className="sb-label">{caption}</span>
      <input
        className="sb-input"
        name={name}
        maxLength={60}
        autoComplete="off"
        inputMode={inputMode}
        aria-describedby={describedBy}
        value={text ?? ""}
        disabled={disabled}
        onChange={(e) => change(e.target.value)}
      />
    </label>
  );
  // #786: what can be wrong on sight is chosen, not typed. The keys and their texts stay as the server reads them.
  const field = (key: string, caption: string, mode?: "numeric") => {
    const text = shown[key] as string | undefined;
    if (key === "kon")
      return (
        // the label beside, not around: the options are no part of the field's name
        <div key={key} className={styles.readField}>
          <label className="sb-label" htmlFor={`${id}-kon`}>
            {caption}
          </label>
          <select
            className="sb-input"
            id={`${id}-kon`}
            name={key}
            value={text ?? ""}
            disabled={disabled}
            onChange={(e) => set(key, e.target.value)}
          >
            {["", "Hona", "Hane", "Okänt"].map((sex) => (
              <option key={sex} value={sex}>
                {sex || "Välj"}
              </option>
            ))}
          </select>
        </div>
      );
    if (key === "fodelsedatum")
      return (
        <SaleDatePicker
          key={key}
          label={caption}
          value={text ?? ""}
          onChange={(day) => set(key, day)}
          required={false}
          disabled={disabled}
          tooLate="Datumet kan inte vara senare än i dag."
          helperText="Saknas en del av datumet, skriv det längst ner."
        />
      );
    // No list (no herd chosen yet, or not fetched): the plain input below, which has the 60 characters' limit.
    if (key === "farg" && colors.length > 0) {
      const listed = colors.find(
        (c) => c.name.toLowerCase() === text?.toLowerCase(),
      );
      return (
        <ColorPicker
          key={key}
          label={caption}
          options={colors}
          genebank=""
          atlas={false} // the paper's colour is copied, not worked out; the atlas needs a login the link lacks
          clearable
          disabled={disabled}
          value={listed?.name ?? ""}
          // Typed and never picked is sent as typed, not lost or swapped for the last pick.
          typed={typedColour ?? (text && !listed ? text : null)}
          onTyped={(t) => {
            const typed = t.slice(0, 60);
            setTypedColour(typed);
            // "2 Viltgrå" typed as the list shows it is that colour
            const own = colors.find(
              (c) => optionLabel(c).toLowerCase() === typed.toLowerCase(),
            );
            set(key, own?.name ?? typed);
          }}
          onChange={(name) => {
            setTypedColour(null);
            set(key, name);
          }}
        />
      );
    }
    const change = (t: string) => {
      // what the plain field now holds is what the list shows when it comes back
      if (key === "farg") setTypedColour(null);
      set(key, t);
    };
    return input(key, caption, text, change, mode);
  };
  return (
    <div className={styles.read}>
      <p>
        Hjälp oss: skriv av allt som står på intyget. Då behöver vi bara jämföra
        med fotot, och kaninen kommer in i Stamboken fortare.
      </p>
      <button
        type="button"
        className="sb-btn sb-btn-secondary"
        aria-expanded={open}
        aria-controls={`${id}-fields`}
        onClick={() => setOpen(!open)}
      >
        Skriv av intyget
      </button>
      {writtenReading(value, prefill) && (
        <span className={styles.readDone}> · ifyllt</span>
      )}
      <p className={styles.help}>Det går bra att skicka bara fotot.</p>
      <div id={`${id}-fields`} hidden={!open} onBlur={lookUp}>
        <p className={styles.help}>
          Skriv det du ser på intyget, uppifrån och ner. Du kan hoppa över fält.
          Finns inte färgen i listan, välj den närmaste och skriv det som står
          på intyget under Färganteckning.
          {pdf && " Har PDF:en flera intyg gäller avskriften det första."}
        </p>
        <div
          className={styles.readGrid}
          role="group"
          aria-label={`Avskrift av ${label}`}
        >
          {OWN.map(([key, caption, mode]) => {
            if (key === "farganteckning") return null; // under the colour, below
            if (key !== "farg") return field(key, caption, mode);
            return (
              // one cell, so the note stands right under the colour at every width (#802)
              <div key={key} className={styles.readStack}>
                {field(key, caption)}
                {field("farganteckning", "Färganteckning")}
              </div>
            );
          })}
        </div>
        {ANCESTORS.map(([who, legend]) => (
          <fieldset key={who} className={styles.readParent}>
            <legend>{legend}</legend>
            <div className={styles.readGrid}>
              {PARENT.map(([key, caption]) => {
                // Stamboken's answer is about the number, so it stands under that box and no other
                const said = key === "genbanksnr" ? `${id}-${who}-said` : "";
                const box = input(
                  `${who}-${key}`,
                  caption,
                  shown[who]?.[key],
                  (t) => setParent(who, key, t),
                  undefined,
                  said || undefined,
                );
                if (!said) return box;
                const answer = answerFor(who);
                return (
                  <div key={key}>
                    {box}
                    <p
                      className={styles.readAnswer}
                      id={said}
                      aria-live="polite"
                    >
                      {answer && answerText(who, answer, numbers)}
                    </p>
                  </div>
                );
              })}
            </div>
          </fieldset>
        ))}
        <div aria-live="polite">
          {differs && (
            <p className={styles.help}>
              Stämmer det inte: läs intyget en gång till. Har du köpt kaninen,
              fråga uppfödaren. Är det din egen kanin, rätta ditt intyg och ta
              ett nytt foto. Felet kan också ligga i Stamboken, och du kan
              skicka ändå.
            </p>
          )}
        </div>
        <div className={`${styles.readField} ${styles.readNote}`}>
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
      </div>
    </div>
  );
}
