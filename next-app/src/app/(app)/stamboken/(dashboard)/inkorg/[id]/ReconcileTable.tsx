"use client";

import { useCallback, useId, useRef, useState } from "react";
import Link from "next/link";
import {
  PAPER_TEXTS,
  takeRead,
  withLetter,
  type CertForm,
  type Grandparents,
  type Proposal,
  type ReconciledRow,
  type Reconciliation,
  type RowKey,
  type RowStatus,
  type SaveMode,
} from "../lib";
import HelpTooltip from "@/components/genetics/HelpTooltip";
import { IndividualAutocomplete } from "@/components/herd/IndividualAutocomplete";
import { useMode } from "@/lib/mode-context";
import { searchRabbits } from "../actions";
import styles from "../inkorg.module.css";

const ROWS: [RowKey, string][] = [
  ["individual", "Individnummer i Stamboken"],
  ["paper_number", "Individnummer på pappret"],
  ["paper_certificate", "Intygsnummer"],
  ["name", "Namn"],
  ["sex", "Kön"],
  ["birth_date", "Födelsedatum"],
  ["color", "Färg"],
  ["color_note", "Färganteckning"],
  ["eye_color", "Ögonfärg"],
  ["claw_color", "Klofärg"],
  ["belly_color", "Färg på buken"],
  ["litter_size", "Antal födda"],
  ["litter_size6w", "Levande efter 6 veckor"],
  ["father", "Far"],
  ["farfar", "Farfar"],
  ["farmor", "Farmor"],
  ["mother", "Mor"],
  ["morfar", "Morfar"],
  ["mormor", "Mormor"],
];
export const GRANDPARENTS = new Set<RowKey>([
  "farfar",
  "farmor",
  "morfar",
  "mormor",
]);
/** The fields that hold an individual number: they start with the genebank's letter (#445). */
export const NUMBER_FIELDS: RowKey[] = [
  "individual",
  "paper_number",
  "father",
  "mother",
];
// What Spara needs in each mode. A new rabbit, as in "Registrera kanin" (Jonas 2026-11-27): nothing on the
// paper is left out; a certificate that cannot be read waits until the handler has found the details.
const REQUIRED: Record<SaveMode, RowKey[]> = {
  pappersintyg: ["individual", "paper_number", "paper_certificate"],
  ny_kanin: [
    "paper_number",
    "paper_certificate",
    "sex",
    "birth_date",
    "color",
    "litter_size",
    "litter_size6w",
    "father",
    "mother",
  ],
};
const whole = (s: string) => (/^\d+$/.test(s.trim()) ? Number(s) : 0);

/** The rows a handler weighs against the registry (#617): the numbers have their own flows. */
export const DATA_ROWS = ROWS.map(([key]) => key).filter(
  (key) => !["individual", "paper_number", "paper_certificate"].includes(key),
);
export const labelOf = (key: RowKey) => ROWS.find(([k]) => k === key)![1];

/** A row that differs from the registry, with what the paper and Stamboken say, as the table shows them. */
export interface Differing {
  /** #756: where the typed value was read, when not where the row's kind says. */
  from?: string;
  key: RowKey;
  label: string;
  typed: string;
  registry: string;
  /** The row and its two values: a kept choice holds only for these. */
  id: string;
  /** The registry's value as the API gave it: sent with a kept choice, so that a changed one is noticed. */
  raw: string;
}

export function differingRows(
  answer: Reconciliation | null,
  values: CertForm & Grandparents,
): Differing[] {
  if (!answer) return [];
  return DATA_ROWS.filter((key) => answer.rows[key]?.status === "skiljer").map(
    (key) => {
      const typed = values[key].trim();
      const registry = shown(key, answer.rows[key]?.registry);
      return {
        key,
        label: labelOf(key),
        typed: shown(key, typed),
        registry,
        // a choice is for this rabbit's row: another rabbit with the same difference is asked again (Codex 2026-12-19)
        id: `${values.individual.trim()}|${key}|${typed}|${registry}`,
        raw: String(answer.rows[key]?.registry ?? ""),
      };
    },
  );
}

/** A mandatory row that is empty or not yet what saving takes (a colour off the list, a count out of range). */
function lacks(
  mode: SaveMode,
  key: RowKey,
  values: CertForm & Grandparents,
  colors: string[],
) {
  if (!REQUIRED[mode].includes(key)) return false;
  const value = values[key].trim();
  switch (key) {
    case "color": // no list (an item without a genebank, or the list not fetched): nothing to choose from
      return !colors.includes(value);
    case "litter_size":
      return whole(value) < 1;
    case "litter_size6w":
      return (
        whole(value) < 1 ||
        (whole(values.litter_size) >= 1 &&
          whole(value) > whole(values.litter_size))
      );
    default:
      return !value;
  }
}

/** The labels of the mandatory rows still to fill in, in the table's order: Spara waits for none. */
export const missingRows = (
  mode: SaveMode,
  values: CertForm & Grandparents,
  colors: string[],
) =>
  rowKeys(mode)
    .filter(([key]) => lacks(mode, key, values, colors))
    .map(([, label]) => label);
/** Whether …/spara sends the row: in "kanin som finns" only the three numbers, never a grandparent. */
const saved = (mode: SaveMode, key: RowKey) =>
  mode === "pappersintyg"
    ? REQUIRED.pappersintyg.includes(key)
    : !GRANDPARENTS.has(key);
// A row's own note says what it was checked against; these are for a row without one.
const WORD: Record<RowStatus, string> = {
  stammer: "stämmer med registret",
  skiljer: "skiljer sig från registret",
  osaker: "osäker",
  ingen: "inget att jämföra",
};
const LEGEND =
  "Grön: raden stämmer med registret, eller så finns mor, far eller kaninen, intygsnumret är ledigt, " +
  "numret passar kullen, kullen finns eller färgen finns i listan. " +
  "Orange: raden skiljer sig från registret, eller så finns numret inte, finns redan, används redan, " +
  "har använts förut, passar inte kullen, hör till en annan genbank eller ser inte ut som ett intygsnummer. " +
  "Gul: tolkningen läste något här, men du har inte skrivit av det. " +
  "Grå: registret har inget att jämföra med.";
/** #729: an optional row with nothing to say: neither counted nor given a status. */
const quiet = (key: RowKey, row: ReconciledRow | undefined) =>
  (PAPER_TEXTS as readonly string[]).includes(key) &&
  row?.status === "ingen" &&
  !row.note;
const SEX: Record<string, string> = {
  female: "Hona",
  male: "Hane",
};

export const rowKeys = (mode: SaveMode) =>
  ROWS.filter(([key]) => mode === "pappersintyg" || key !== "individual");

/** "9 i ordning · 2 osäkra · 1 avviker · 2 utan jämförelse" */
export function summaryText(answer: Reconciliation, mode: SaveMode) {
  const n: Record<RowStatus, number> = {
    stammer: 0,
    osaker: 0,
    skiljer: 0,
    ingen: 0,
  };
  for (const [key] of rowKeys(mode)) {
    const row = answer.rows[key];
    if (row && !quiet(key, row)) n[row.status]++;
  }
  return [
    `${n.stammer} i ordning`,
    `${n.osaker} ${n.osaker === 1 ? "osäker" : "osäkra"}`,
    `${n.skiljer} avviker`,
    `${n.ingen} utan jämförelse`,
  ].join(" · ");
}

const shown = (key: RowKey, value: string | number | null | undefined) =>
  value === null || value === undefined
    ? "–"
    : key === "sex"
      ? (SEX[value] ?? String(value))
      : String(value);

/** Mor, far or the rabbit itself: typed as before, or picked from a search by number or name (#445). */
function RabbitField({
  sex,
  value,
  onType,
  onPick,
  id,
  required,
  error,
  htmlInput,
}: {
  sex?: "female" | "male";
  value: string;
  /** Returns what the field then shows. */
  onType: (text: string, ownLetter: boolean) => string;
  onPick: (number: string) => void;
  id: string;
  required: boolean;
  error: boolean;
  htmlInput: React.InputHTMLAttributes<HTMLInputElement>;
}) {
  const env = useMode();
  // the last input left nothing but the genebank's letter, typed over what was there: it is the user's, not the shown one
  const ownLetter = useRef(false);
  const [total, setTotal] = useState(0);
  const search = useCallback(
    async (text: string) => {
      const found = await searchRabbits(text, env, sex);
      setTotal(found.total);
      return found.items;
    },
    [env, sex],
  );
  return (
    <IndividualAutocomplete
      id={id}
      label=""
      sex={sex}
      search={search}
      freeSolo
      value={value}
      onInputChange={(text, deleting) => {
        const shown = onType(text, ownLetter.current);
        ownLetter.current = !deleting && text.trim().toUpperCase() === shown;
        return shown;
      }}
      onChange={(item) => {
        if (!item) return;
        setTotal(0); // "Många träffar" is about a search, not the rabbit picked
        onPick(item.number);
      }}
      required={required}
      error={error}
      htmlInput={htmlInput}
      noOptionsText="Ingen kanin hittades. Numret går att skriva."
      helperText={
        total > 20 ? "Många träffar: skriv mer för att se rätt kanin." : null
      }
    />
  );
}

/**
 * The queue's certificate form as a table: per row what the image reading
 * read (Inläst från fotot), what the handler types off the paper (Avskrivet), the
 * registry's value and a status in words, recomputed by the caller as she
 * types. A number not in the registry offers those one character off, an
 * osäker row offers to take what was read, and a row the registry has a value
 * for offers "Samma som Stamboken" (#706). A grandparent has a field only in `typedGrandparents`. A new rabbit's number already in
 * the registry offers to switch to that rabbit. In a narrow pane each row is a
 * card.
 */
export function ReconcileTable({
  mode,
  values,
  onChange,
  proposal,
  answer,
  waiting,
  colors,
  errors,
  onExisting,
  fixed = [],
  letter = "",
  genebankLetter,
  onLetter,
  written,
  idPrefix,
  typedGrandparents = [],
}: {
  mode: SaveMode;
  values: CertForm & Grandparents;
  onChange: (key: RowKey, value: string) => void;
  proposal: Proposal | null;
  answer: Reconciliation | null;
  /** No answer for this mode yet. */
  waiting: boolean;
  colors: string[];
  errors: Partial<Record<keyof CertForm, string>>;
  /** Pappersintyg på en kanin som finns, for the rabbit with this number. */
  onExisting: (number: string) => void;
  /** Rows shown but not typed into: Köpt kanin compares the rabbit the sale is for. */
  fixed?: RowKey[];
  /** The genebank's letter the empty number fields show; "" while unknown. */
  letter?: string;
  /** The item's genebank's: the button that puts it in front of the numbers (#759); none without a genebank. */
  genebankLetter?: string;
  onLetter?: (on: boolean) => void;
  /** #756: the sender's grandparents, which the reading column does not have. */
  written?: Partial<Grandparents> | null;
  /** The fields' ids start with it, so that the question below the table can take the handler to a row's field. */
  idPrefix?: string;
  /** #809: the grandparents with a field: those that differ from Stamboken, where the reading may be wrong. */
  typedGrandparents?: RowKey[];
}) {
  const ownId = useId();
  const id = idPrefix ?? ownId;

  const field = (key: RowKey, label: string) => {
    const error = errors[key as keyof CertForm];
    const isNumber = NUMBER_FIELDS.includes(key) || GRANDPARENTS.has(key);
    const prefix = isNumber ? letter : "";
    const type = (text: string, ownLetter = false) => {
      const stored = withLetter(prefix, text, !values[key] && !ownLetter);
      onChange(key, stored);
      return stored || prefix;
    };
    const props = {
      id: `${id}-${key}`,
      className: styles.reconcileInput,
      value: values[key] || prefix,
      required: REQUIRED[mode].includes(key),
      readOnly: fixed.includes(key),
      // Compared only, never saved: owned by no form, so it never stops Spara.
      form: saved(mode, key) ? undefined : `${id}-compared`,
      // false, not unset, until an error: Firefox and Safari read an empty required field as invalid from the start.
      "aria-invalid": error ? true : false,
      "aria-describedby": error ? `${id}-${key}-error` : undefined,
      onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
        type(e.target.value),
    };
    const searched =
      (key === "individual" || key === "mother" || key === "father") &&
      !fixed.includes(key);
    // Stamboken's colour may be off the list: the menu must still show it after "Samma som Stamboken".
    const options =
      values.color === answer?.rows.color?.value &&
      !colors.includes(values.color)
        ? [values.color, ...colors]
        : colors;
    const input = searched ? (
      <RabbitField
        sex={
          key === "mother" ? "female" : key === "father" ? "male" : undefined
        }
        id={props.id}
        value={props.value}
        onType={type}
        onPick={(number) => onChange(key, number)}
        required={props.required}
        error={!!error}
        htmlInput={{
          form: props.form,
          // only when set: undefined would take the help text's own link away
          ...(error && { "aria-describedby": props["aria-describedby"] }),
          spellCheck: false,
        }}
      />
    ) : key === "sex" || (key === "color" && colors.length > 0) ? (
      <select {...props}>
        <option value="">Välj</option>
        {key === "sex"
          ? Object.entries(SEX).map(([value, word]) => (
              <option key={value} value={value}>
                {word}
              </option>
            ))
          : options.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
      </select>
    ) : (
      <input
        {...props}
        type={
          key === "birth_date"
            ? "date"
            : key === "litter_size" || key === "litter_size6w"
              ? "number"
              : "text"
        }
        min={key === "litter_size" || key === "litter_size6w" ? 1 : undefined}
        max={
          key === "litter_size6w" && whole(values.litter_size) >= 1
            ? whole(values.litter_size)
            : undefined
        }
        maxLength={
          key === "paper_certificate"
            ? 20
            : key === "name"
              ? 50
              : (PAPER_TEXTS as readonly string[]).includes(key)
                ? 100
                : undefined
        }
        autoComplete="off"
        spellCheck={false}
      />
    );
    return (
      <>
        {input}
        {key === "birth_date" && answer?.rows.birth_date?.tip && (
          <span className={styles.reconcileHint}>
            {answer.rows.birth_date.tip}
          </span>
        )}
        {key === "litter_size6w" && (
          <span className={styles.reconcileHint}>
            Står inte alltid på intyget.
          </span>
        )}
        {error && (
          <span id={`${id}-${key}-error`} className={styles.error}>
            {error}
          </span>
        )}
      </>
    );
  };

  return (
    <div className={styles.reconcile}>
      <p className={styles.muted}>
        Inläst från fotot är det bildtolkningen läste. Avskrivet skriver du av
        från fotot. I Stamboken är det Stamboken har; för en ny kanin det nummer
        Stamboken skulle ge den.{" "}
        <HelpTooltip tooltip={LEGEND} label="Vad färgerna betyder">
          Status säger vad raden jämfördes med.
        </HelpTooltip>
      </p>
      <p className={styles.reconcileSummary} aria-live="polite">
        {answer
          ? summaryText(answer, mode)
          : waiting
            ? "Jämför med registret …"
            : null}
      </p>
      {genebankLetter && onLetter && (
        <label className={styles.letter}>
          <input
            type="checkbox"
            checked={letter !== ""}
            onChange={(e) => onLetter(e.target.checked)}
          />
          Börja numren med {genebankLetter}
        </label>
      )}
      <div className={styles.reconcileFrame}>
        <table>
          <thead>
            <tr>
              <th scope="col">Rad</th>
              <th scope="col">Inläst från fotot</th>
              <th scope="col">Avskrivet</th>
              <th scope="col">I Stamboken</th>
              <th scope="col">Status</th>
            </tr>
          </thead>
          <tbody>
            {rowKeys(mode).map(([key, label]) => {
              const row = answer?.rows[key];
              const read = proposal?.fields[key]?.read;
              const gp = GRANDPARENTS.has(key) || undefined;
              const bare = gp && !typedGrandparents.includes(key);
              const take =
                !gp && row?.status === "osaker" && read
                  ? takeRead(key, read, colors)
                  : null;
              // A colour in another case than the genebank's list: registration takes only the list's spelling.
              const spelled =
                key === "color" &&
                row?.value === undefined &&
                row?.status === "skiljer" &&
                typeof row.registry === "string" &&
                row.registry !== values.color &&
                row.registry.toLowerCase() === values.color.toLowerCase()
                  ? row.registry
                  : null;
              // #706: the handler read the paper, and it says what Stamboken says
              const same =
                !gp &&
                !fixed.includes(key) &&
                row?.value !== undefined &&
                (!values[key].trim() || row.status === "skiljer")
                  ? String(row.value)
                  : null;
              return [
                <tr
                  key={key}
                  className={styles.reconcileRow}
                  data-grandparent={gp}
                  // #729: an optional row with nothing beside the field takes no more room than the field
                  data-bare={
                    ((PAPER_TEXTS as readonly string[]).includes(key) &&
                      !read &&
                      row?.registry == null) ||
                    undefined
                  }
                  data-missing={lacks(mode, key, values, colors) || undefined}
                >
                  <th scope="row">
                    {bare ? (
                      label
                    ) : (
                      <label htmlFor={`${id}-${key}`}>{label}</label>
                    )}
                    {REQUIRED[mode].includes(key) && (
                      <span aria-hidden="true" className={styles.requiredMark}>
                        *
                      </span>
                    )}
                  </th>
                  <td
                    className={styles.reconcileRead}
                    data-label="Inläst från fotot"
                  >
                    {read || "–"}
                  </td>
                  <td
                    className={styles.reconcilePaper}
                    // the other genebank's letter left alone in a number field is nothing typed (#445)
                    onBlur={() => {
                      if (
                        (NUMBER_FIELDS.includes(key) || gp) &&
                        /^\s*[GM]{1,2}\s*$/i.test(values[key])
                      )
                        onChange(key, "");
                    }}
                  >
                    {bare
                      ? written?.[key as keyof Grandparents] || null
                      : field(key, label)}
                    {(take !== null || same !== null || spelled !== null) && (
                      <div className={styles.rowButtons}>
                        {take !== null && (
                          <button
                            type="button"
                            className="sb-btn sb-btn-secondary sb-btn-sm"
                            aria-label={`Ta inläst: ${label}`}
                            onClick={() => onChange(key, take)}
                          >
                            Ta inläst
                          </button>
                        )}
                        {same !== null && (
                          <button
                            type="button"
                            className="sb-btn sb-btn-secondary sb-btn-sm"
                            aria-label={`Samma som Stamboken: ${label}`}
                            onClick={() => onChange(key, same)}
                          >
                            Samma som Stamboken
                          </button>
                        )}
                        {spelled !== null && (
                          <button
                            type="button"
                            className="sb-btn sb-btn-secondary sb-btn-sm"
                            onClick={() => onChange(key, spelled)}
                          >
                            Skriv {spelled}
                          </button>
                        )}
                      </div>
                    )}
                  </td>
                  <td
                    className={styles.reconcileRegistry}
                    data-label="I Stamboken"
                  >
                    {row?.link ? (
                      // A new tab: the typed form lives only in this page's state.
                      <Link
                        prefetch={false}
                        href={`/stamboken/individ/${encodeURIComponent(row.link)}`}
                        target="_blank"
                        rel="noopener"
                        title="Öppnas i ny flik"
                      >
                        {shown(key, row.registry)}
                      </Link>
                    ) : (
                      shown(key, row?.registry)
                    )}
                  </td>
                  <td className={styles.reconcileStatus}>
                    {row && !quiet(key, row) && (
                      <span className={styles.chip} data-status={row.status}>
                        {row.note ?? WORD[row.status]}
                      </span>
                    )}
                    {mode === "ny_kanin" && row?.existing && (
                      <button
                        type="button"
                        className="sb-btn sb-btn-secondary sb-btn-sm"
                        onClick={() => onExisting(row.existing!)}
                      >
                        Byt till kanin som finns
                      </button>
                    )}
                  </td>
                </tr>,
                !gp && row?.near?.length ? (
                  <tr key={`${key}-near`} className={styles.nearRow}>
                    <td colSpan={5}>
                      <div className={styles.near}>
                        <span>Menar du:</span>
                        {row.near.map((r) => (
                          <button
                            key={r.number}
                            type="button"
                            className="sb-btn sb-btn-secondary sb-btn-sm"
                            onClick={() => onChange(key, r.number)}
                          >
                            {[
                              r.number,
                              r.name,
                              r.sex && `(${shown("sex", r.sex).toLowerCase()})`,
                            ]
                              .filter(Boolean)
                              .join(" ")}
                          </button>
                        ))}
                      </div>
                    </td>
                  </tr>
                ) : null,
              ];
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
