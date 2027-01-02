"use client";

import {
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useImperativeHandle,
  useRef,
  useState,
  type Ref,
} from "react";
import Link from "next/link";
import { useTranslation } from "react-i18next";
import type { Answer, Question } from "./SkiljerBox";
import {
  normalNumber,
  PAPER_TEXTS,
  takeRead,
  withLetter,
  type CertForm,
  type Grandparents,
  type Proposal,
  type ReadAs,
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
/** The litter's counts: compared, and never changed from here. */
export const COUNTS: RowKey[] = ["litter_size", "litter_size6w"];
export const labelOf = (key: RowKey) => ROWS.find(([k]) => k === key)![1];

/** A row that differs from the registry, with what the paper and Stamboken say, as the table shows them. */
export interface Differing {
  /** #756: where the typed value was read, when not where the row's kind says. */
  from?: string;
  key: RowKey;
  label: string;
  typed: string;
  registry: string;
  /** The rabbit, the row and its two values: an answer holds only for these. */
  id: string;
  /** The registry's value as the API gave it: sent with a kept choice, so that a changed one is noticed. */
  raw: string;
}

export function differingRows(
  answer: Reconciliation | null,
  values: CertForm & Grandparents,
  /** Which rabbit is compared: an answer is for this one only (Codex 2026-12-19, 2026-12-29). */
  rabbit: string,
): Differing[] {
  if (!answer) return [];
  answer = voidedSettled(answer, values);
  return DATA_ROWS.filter((key) => answer.rows[key]?.status === "skiljer").map(
    (key) => {
      const typed = values[key].trim();
      const registry = shown(key, answer.rows[key]?.registry);
      return {
        key,
        label: labelOf(key),
        typed: shown(key, typed),
        registry,
        id: `${rabbit}|${key}|${typed}|${registry}`,
        raw: String(answer.rows[key]?.registry ?? ""),
      };
    },
  );
}

/** #829: the same number on both sides (the registry's rabbit is voided) is nothing to ask about. */
function voidedSettled(
  answer: Reconciliation,
  values: CertForm & Grandparents,
): Reconciliation {
  const rows = { ...answer.rows };
  for (const key of [...NUMBER_FIELDS, ...GRANDPARENTS]) {
    const number = normalNumber(values[key]);
    const theirs = String(rows[key]?.registry ?? "").split(" ")[0];
    // the API takes the save unanswered only for this note
    if (
      rows[key]?.note === "makulerat i Stamboken" &&
      number &&
      number === normalNumber(theirs)
    )
      delete rows[key];
  }
  return { ...answer, rows };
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

/**
 * The values with Stamboken's counts where the handler has let them stand: they hold, not the paper's. A paper with the
 * wrong count born says nothing of how many were alive either: that count is not used, so it need not fit.
 */
export const withKept = (
  values: CertForm & Grandparents,
  questions: Question[],
) => {
  const kept = questions.filter(
    (q) =>
      COUNTS.includes(q.key) &&
      (q.answer === "misread" || q.answer === "wrong"),
  );
  const born = kept.find((q) => q.key === "litter_size");
  return {
    ...values,
    ...(born?.answer === "wrong" &&
      values.litter_size6w.trim() && { litter_size6w: born.raw }),
    ...Object.fromEntries(kept.map((q) => [q.key, q.raw])),
  };
};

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
/** The rows the image reading never has. */
const UNREAD: RowKey[] = [
  "color_note",
  "eye_color",
  "claw_color",
  "belly_color",
];

/** A row where the sender and the image reading do not say the same, or one of them cannot be taken (#787). */
export interface Sides {
  key: RowKey;
  /** The row and both readings: a choice holds only for these. */
  id: string;
  written: string;
  read: string;
  /** What was written or read, when the server took it for another number. */
  saidWritten?: string;
  saidRead?: string;
  /** Each as the field takes it; null when it cannot. */
  takeWritten: string | null;
  takeRead: string | null;
  /** Not chosen yet. */
  pending: boolean;
}
/** `text` with what is not the same as in `other` marked: 2101 beside 2011 is hard to see. */
function Marked({ text, other }: { text: string; other: string }) {
  let start = 0;
  while (start < text.length && text[start] === other[start]) start++;
  let end = 0;
  const most = Math.min(text.length, other.length) - start;
  while (end < most && text.at(-1 - end) === other.at(-1 - end)) end++;
  const part = text.slice(start, text.length - end);
  // two values with little in common: nothing to point at
  if (!part || part.length > text.length * 0.7) return text;
  return (
    <>
      {text.slice(0, start)}
      <mark>{part}</mark>
      {text.slice(text.length - end)}
    </>
  );
}

export type ReconcileHandle = { edit: (key: RowKey) => void };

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
 * The queue's certificate form, row by row (#787): first the rows that differ, one open at a time, with what the
 * sender wrote, what the image reading read and what Stamboken has beside each other; then the rest of the
 * certificate as fields. The checks are recomputed by the caller as the handler types. A number not in the registry
 * offers those one character off, a new rabbit's father or mother who it may be (#874), an osäker row offers to take
 * what was read, and a row the registry has a value for offers "Samma som Stamboken" (#706). A grandparent has a field
 * only in `typedGrandparents`. A new rabbit's number already in the registry offers to switch to that rabbit.
 */
export function ReconcileTable({
  mode,
  values,
  onChange: change,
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
  questions,
  onAnswer,
  onSuggested,
  onPaperRight,
  locked,
  canEdit,
  canAsk,
  sides = [],
  onChoose,
  onTakeHers,
  bulk,
  senderSays,
  readSays,
  takes,
  edited,
  reset = "",
  onRow,
  ref,
}: {
  mode: SaveMode;
  values: CertForm & Grandparents;
  onChange: (key: RowKey, value: string) => void;
  proposal: Proposal | null;
  answer: Reconciliation | null;
  /** No answer for this mode yet. */
  waiting: boolean;
  colors: string[];
  /** The same object until the next save: a new one opens its rows again. */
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
  /** #617, #809: the rows that differ from Stamboken and need the handler's answer. */
  questions: Question[];
  /** `paper`: the number read that the answer is about (#874). */
  onAnswer: (row: Question, answer: Answer, paper?: string) => void;
  /**
   * #874: a suggested father or mother is taken with its answer, or with "ask" the breeder is asked who it is; null when
   * the handler knows after all.
   */
  onSuggested?: (
    key: "father" | "mother",
    answer: "misread" | "wrong" | "ask" | null,
    number?: string,
    paper?: string,
  ) => void;
  /** #787: the number on the paper is right: what has to be changed in Stamboken is shown. */
  onPaperRight?: (row: Question) => void;
  /** A sale waits for its answer: the answers are not changed now. */
  locked: "sent" | "waiting" | null;
  canEdit: (key: RowKey) => boolean;
  /** Vet inte has a letter to the breeder. */
  canAsk: boolean;
  sides?: Sides[];
  onChoose?: (row: Sides, value: string) => void;
  /** What only the sender has, put in an empty field. */
  onTakeHers?: (key: RowKey, value: string) => void;
  /** All that one source has for the rows still to be chosen and the empty fields; left out when there is none. */
  bulk?: { onWritten?: () => void; onRead?: () => void };
  /** What the sender wrote and the reading read of a row, "" for nothing; null when there is no such source. */
  senderSays: ((key: RowKey) => string) | null;
  readSays: ((key: RowKey) => string) | null;
  /** What the field takes a source's text for; null when it cannot be used. */
  takes: (
    who: "sender" | "reading",
    key: RowKey,
    text: string,
  ) => string | null;
  /** The rows the handler has typed in or chosen. */
  edited: RowKey[];
  /** The rows of the first part stay there until this changes: the form filled anew, or another mode. */
  reset?: string;
  /** #834: the row being worked on, for the photo; null for none. A click on the photo leaves it as it was. */
  onRow?: (key: RowKey | null) => void;
  ref?: Ref<ReconcileHandle>;
}) {
  const { t } = useTranslation();
  const ownId = useId();
  const id = idPrefix ?? ownId;
  const kept = withKept(values, questions);

  // The first part's rows, in the order they were raised to it.
  const [raised, setRaised] = useState<RowKey[]>([]);
  // Rows of the first part being typed in: open until Klar or Enter.
  const [typing, setTyping] = useState<RowKey[]>([]);
  // Rows the handler is done with, and the value then: closed also where the registry has a remark.
  const [passed, setPassed] = useState<Partial<Record<RowKey, string>>>({});
  const [errorsAt, setErrorsAt] = useState(errors);
  const [picked, setPicked] = useState<RowKey | null>(null);
  const [reopened, setReopened] = useState<RowKey | null>(null);
  // The row of the second part with the focus: it does not move while it has it.
  const [focused, setFocused] = useState<RowKey | null>(null);
  // The last answer to arrive: a row is not settled merely because the next one is awaited.
  const [seen, setSeen] = useState(answer);
  const [resetAt, setResetAt] = useState(reset);
  // Where the focus goes after the handler's own click, never after an answer from the server.
  const [go, setGo] = useState<{ from: RowKey | null } | null>(null);
  const [target, setTarget] = useState<{ id: string } | null>(null);
  if (answer && answer !== seen) setSeen(answer);
  // by identity: the same refusal again, of a row the handler was done with, is said again
  if (errorsAt !== errors) {
    setErrorsAt(errors);
    setPassed((all) =>
      Object.fromEntries(
        Object.entries(all).filter(([key]) => !(key in errors)),
      ),
    );
  }
  const anew = resetAt !== reset;
  if (anew) {
    setResetAt(reset);
    setRaised([]);
    setPassed({});
    setTyping([]);
    setPicked(null);
    setReopened(null);
    setSeen(answer);
  }
  const onChange = (key: RowKey, value: string) => {
    if (raised.includes(key)) {
      setPicked(key);
      setTyping((keys) => (keys.includes(key) ? keys : [...keys, key]));
    }
    change(key, value);
  };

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
          key === "litter_size6w" &&
          whole(kept.litter_size) >= 1 &&
          kept.litter_size6w === values.litter_size6w
            ? whole(kept.litter_size)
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

  const fieldless = (key: RowKey) =>
    GRANDPARENTS.has(key) && !typedGrandparents.includes(key);
  const questionOf = (key: RowKey) => questions.find((q) => q.key === key);
  const sidesOf = (key: RowKey) => sides.find((s) => s.key === key);
  /** Not a question, yet not right either. */
  const doubtful = (key: RowKey) => {
    const status = seen?.rows[key]?.status;
    return (
      !fieldless(key) && // nothing to do about it here: its own row says so
      !questionOf(key) &&
      (status === "osaker" ||
        status === "skiljer" ||
        // #874: another rabbit is likelier than the one read; what the handler typed is not doubted
        (!!seen?.rows[key]?.suggested && !edited.includes(key)))
    );
  };
  const isPassed = (key: RowKey) => passed[key] === values[key];
  const errorOf = (key: RowKey) =>
    isPassed(key) ? undefined : errors[key as keyof CertForm];
  const settled = (key: RowKey) => {
    const q = questionOf(key);
    return !(
      typing.includes(key) ||
      sidesOf(key)?.pending ||
      (q && !q.answer) ||
      (!q?.askWho && lacks(mode, key, kept, colors)) ||
      (doubtful(key) && !isPassed(key)) ||
      errorOf(key)
    );
  };
  const rows = rowKeys(mode);
  const add = rows
    .map(([key]) => key)
    .filter(
      (key) =>
        !raised.includes(key) &&
        key !== focused &&
        (questionOf(key) || sidesOf(key)?.pending || doubtful(key)),
    );
  if (!anew && add.length) setRaised([...raised, ...add]);
  const up = rows
    .filter(([key]) => raised.includes(key))
    .sort(
      ([a], [b]) => Number(b === "paper_number") - Number(a === "paper_number"),
    );
  const order = up.map(([key]) => key);
  const open =
    reopened ??
    (picked && order.includes(picked) && !settled(picked)
      ? picked
      : order.find((key) => !settled(key)));
  const rowId = (key: RowKey) => `${id}-row-${key}`;
  // #834: the row told to the photo. The handler's focus or Klar changes it; an answer from the server only when it was
  // the open row, never from another row that is being read.
  const told = useRef<RowKey | null>(null);
  const wasOpen = useRef<RowKey | undefined>(undefined);
  const tell = (key: RowKey | null) => {
    told.current = key;
    onRow?.(key);
  };
  const follow = useEffectEvent(() => {
    const on = told.current === null || told.current === wasOpen.current;
    wasOpen.current = open;
    if (on && !go) tell(open ?? null); // `go` is about to say which is next
  });
  useEffect(() => follow(), [open]);
  useEffect(() => () => onRow?.(null), [onRow]);

  useEffect(() => {
    if (!go) return;
    const at = go.from ? order.indexOf(go.from) : -1;
    const next = [...order.slice(at + 1), ...order.slice(0, at + 1)].find(
      (key) => key !== go.from && !settled(key),
    );
    // the next row is known only once the click's own changes have rendered
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPicked(next ?? null);
    tell(next ?? null);
    setTarget({ id: next ? rowId(next) : `${id}-differs` });
    setGo(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [go]);
  useEffect(() => {
    if (target) document.getElementById(target.id)?.focus();
  }, [target]);
  /** The row is done with: on to the next. */
  const done = (key: RowKey) => {
    setTyping((keys) => keys.filter((k) => k !== key));
    setReopened(null);
    setGo({ from: key });
  };
  /** The row's value is chosen, and what applies is still to be answered here. */
  const stay = (key: RowKey) => {
    setTyping((keys) => keys.filter((k) => k !== key));
    setPicked(key);
    setTarget({ id: rowId(key) });
  };
  /** Klar, or Enter in its field: what the field has is the handler's word, also when it was not changed. */
  const finish = (key: RowKey) => {
    const both = sidesOf(key);
    if (both?.pending && !lacks(mode, key, kept, colors))
      onChoose?.(both, values[key]);
    setPassed((all) => ({ ...all, [key]: values[key] }));
    const q = questionOf(key);
    if (q?.askWho && !lacks(mode, key, kept, colors))
      onSuggested?.(key === "mother" ? "mother" : "father", null);
    if (q && !q.answer) stay(key);
    else done(key);
  };
  const show = (key: RowKey) => {
    setPicked(key);
    setReopened(settled(key) ? key : null);
    setTarget({ id: rowId(key) });
  };
  const write = (key: RowKey) => {
    setReopened(null);
    setPicked(key);
    setTyping((keys) => (keys.includes(key) ? keys : [...keys, key]));
    setTarget({ id: `${id}-${key}` });
  };
  useImperativeHandle(ref, () => ({
    edit: (key) =>
      raised.includes(key)
        ? write(key)
        : document.getElementById(`${id}-${key}`)?.focus(),
  }));

  const says = (key: RowKey) => ({
    sender: senderSays?.(key) ?? "",
    // #874: while the photo is read again the page has no reading, and the API asks about the last one
    reading:
      readSays?.(key) ||
      (questionOf(key)?.asks?.find((a) => a.from === "photo")?.number ?? ""),
  });
  const word = (key: RowKey, text: string) =>
    key === "sex"
      ? (SEX[text] ?? text)
      : NUMBER_FIELDS.includes(key) || GRANDPARENTS.has(key)
        ? text.replace(/^([A-Z]{1,2}\d+) (\d+)/i, "$1-$2") // the certificate has a box for each
        : text;
  const chip = (row: ReconciledRow | undefined, key: RowKey) =>
    row && !quiet(key, row) ? (
      <span className={styles.chip} data-status={row.status}>
        {row.note ?? WORD[row.status]}
      </span>
    ) : null;
  const registry = (row: ReconciledRow | undefined, key: RowKey) =>
    row?.link ? (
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
    );
  /** Under the name Stamboken: "Stamboken ger G1274-2512" is "ger G1274-2512". */
  const afterName = (text: string) => text.replace(/^Stamboken /, "");
  const requiredMark = (key: RowKey) =>
    REQUIRED[mode].includes(key) && (
      <span aria-hidden="true" className={styles.requiredMark}>
        *
      </span>
    );
  // the other genebank's letter left alone in a number field is nothing typed (#445)
  const dropLetter = (key: RowKey) => () => {
    if (
      (NUMBER_FIELDS.includes(key) || GRANDPARENTS.has(key)) &&
      /^\s*[GM]{1,2}\s*$/i.test(values[key])
    )
      change(key, "");
  };
  /** #874: why a new rabbit's father or mother (`number`) is not what was read: a button for each answer. */
  const answerButtons = (
    number: string,
    asks: ReadAs[],
    say: (answer: "misread" | "wrong", paper: string) => void,
    given?: Question,
    photoOnly = false,
  ) => (
    <>
      <button
        type="button"
        className="sb-btn sb-btn-secondary"
        aria-pressed={given && given.answer === "misread"}
        onClick={() => say("misread", asks[0].number)}
      >
        {t(`queueDetail.differs.parent.misread.${asks[0].from}`, { number })}
      </button>
      {(photoOnly ? [] : asks).map((a) => (
        <button
          key={a.number}
          type="button"
          className="sb-btn sb-btn-secondary"
          aria-pressed={
            given && given.answer === "wrong" && given.typed === a.number
          }
          onClick={() => say("wrong", a.number)}
        >
          {t(
            `queueDetail.differs.parent.${asks.length > 1 ? "wrongOf" : "wrong"}`,
            { number, paper: a.number },
          )}
        </button>
      ))}
    </>
  );
  /** What the registry offers for a row. `after` keeps the focus when the button clicked goes away. */
  const offers = (key: RowKey, after: () => void) => {
    const row = answer?.rows[key];
    const gp = GRANDPARENTS.has(key);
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
    const put = (value: string) => {
      change(key, value);
      after();
    };
    const button = "sb-btn sb-btn-secondary sb-btn-sm";
    const near = gp ? [] : (row?.near ?? []);
    const suggested = row?.suggested;
    // as likely: who of them a wrong paper should name is the breeder's to say
    const several =
      !!suggested && suggested.rabbits.length + suggested.more > 1;
    const parent = key === "mother" ? "mother" : "father";
    const existing = mode === "ny_kanin" ? row?.existing : undefined;
    return (
      <>
        {(same !== null || spelled !== null || existing) && (
          <div className={styles.rowButtons}>
            {same !== null && (
              <button
                type="button"
                className={button}
                aria-label={`Samma som Stamboken: ${labelOf(key)}`}
                onClick={() => put(same)}
              >
                Samma som Stamboken
              </button>
            )}
            {spelled !== null && (
              <button
                type="button"
                className={button}
                onClick={() => put(spelled)}
              >
                Skriv {spelled}
              </button>
            )}
            {existing && (
              <button
                type="button"
                className={button}
                onClick={() => onExisting(existing)}
              >
                Byt till kanin som finns
              </button>
            )}
          </div>
        )}
        {suggested && (
          <ul
            className={styles.suggested}
            aria-label={`${labelOf(key)} kan vara`}
            data-tyck-till="dolj"
          >
            {suggested.rabbits.map((r) => (
              <li key={r.number}>
                <span>{r.text}</span>
                {/* the row has its two answers, about the number typed: here one button, and the same two after it */}
                {r.asks?.length && !row?.asks?.length ? (
                  answerButtons(
                    r.number,
                    r.asks,
                    (answer, paper) => {
                      onSuggested?.(parent, answer, r.number, paper);
                      after();
                    },
                    undefined,
                    several,
                  )
                ) : (
                  <button
                    type="button"
                    className={button}
                    onClick={() => {
                      change(key, r.number);
                      if (r.asks?.length) stay(key);
                      else after();
                    }}
                  >
                    Fyll i {r.number}
                  </button>
                )}
              </li>
            ))}
            {suggested.more > 0 && <li>{suggested.more} till kan passa.</li>}
            {/* what the letter says is on the paper is settled first */}
            {several &&
              canAsk &&
              !!suggested.rabbits[0]?.asks?.length &&
              !row?.asks?.length &&
              !sidesOf(key)?.pending && (
                <li>
                  <button
                    type="button"
                    className="sb-btn sb-btn-secondary"
                    aria-pressed={questionOf(key)?.answer === "ask"}
                    onClick={() => {
                      onSuggested?.(parent, "ask");
                      after();
                    }}
                  >
                    {t(`queueDetail.differs.parent.ask.${parent}`)}
                  </button>
                </li>
              )}
          </ul>
        )}
        {near.length > 0 && (
          <div className={styles.near} data-tyck-till="dolj">
            <span>Menar du:</span>
            {near.map((r) => (
              <button
                key={r.number}
                type="button"
                className={button}
                onClick={() => put(r.number)}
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
        )}
      </>
    );
  };

  /** Who had it wrong when the paper says what Stamboken says. */
  const misreadBy = (q: Question) => {
    if (q.source !== "paper")
      return q.source === "written" ? "sender" : "photo";
    const value = values[q.key].trim();
    const has = (who: "sender" | "reading") => {
      const text = says(q.key)[who];
      return !!text && takes(who, q.key, text) === value;
    };
    return has("sender") && !has("reading") ? "sender" : "photo";
  };
  /** The answers to a question in their order, the same for every row: what was misread, what is wrong, or not known. */
  const answersOf = (q: Question): [Answer | "right", string][] => {
    // of a rabbit its number only, and none to say is right when it is voided or not there
    const number =
      !q.conflict && (NUMBER_FIELDS.includes(q.key) || GRANDPARENTS.has(q.key))
        ? (answer ?? seen)?.rows[q.key]?.link
        : q.registry;
    const from = `queueDetail.differs.${number ? "parent" : "answer"}`;
    return [
      ["misread", t(`${from}.misread.${misreadBy(q)}`, { number })],
      ...(q.empty
        ? []
        : [["wrong", t(`${from}.wrong`, { number })] as ["wrong", string]]),
      ...(q.conflict
        ? [["right", t("queueDetail.differs.numberRight")] as ["right", string]]
        : []),
      ...(q.mayChange
        ? [
            ["change", t("queueDetail.differs.answer.change")] as [
              "change",
              string,
            ],
          ]
        : []),
      ["ask", t(`queueDetail.differs.answer.${canAsk ? "ask" : "unsure"}`)],
    ];
  };

  /** A settled row's line: the result, and where it is from. */
  const result = (key: RowKey): [string, string] => {
    const q = questionOf(key);
    if (q?.asks && q.answer === "misread")
      return [
        q.registry,
        q.asks
          .map(
            (a) =>
              `${a.from === "photo" ? "Fotot lästes" : "Insändaren skrev"} fel: ${a.number}.`,
          )
          .join(" "),
      ];
    if (q?.answer === "wrong")
      return [q.registry, `Intyget är fel: där står ${q.typed}.`];
    if (q?.answer === "misread")
      return [
        q.registry,
        `${misreadBy(q) === "sender" ? "Insändaren skrev" : "Fotot lästes"} fel: ${q.typed}.`,
      ];
    if (q?.answer === "change")
      return [q.typed, `Ändras i Stamboken, som har ${q.registry}.`];
    if (q?.answer === "ask")
      return [
        t(`queueDetail.differs.answer.${canAsk ? "ask" : "unsure"}`),
        q.askWho
          ? `På intyget står ${q.typed}.`
          : `På intyget står ${q.typed}, i Stamboken ${q.registry}.`,
      ];
    const value = values[key].trim();
    const both = sidesOf(key);
    const { sender, reading } = says(key);
    const has = (who: "sender" | "reading", text: string) =>
      !!value && !!text && (takes(who, key, text) ?? text) === value;
    const from = [
      (both ? both.takeWritten === value : has("sender", sender)) &&
        "insändaren",
      (both ? both.takeRead === value : has("reading", reading)) &&
        "bildtolkningen",
    ].filter(Boolean);
    const theirs = seen?.rows[key];
    const note = doubtful(key) ? (theirs?.note ?? WORD[theirs!.status]) : "";
    const remark = note && ` ${note[0].toUpperCase()}${note.slice(1)}.`;
    return [
      shown(key, value || null),
      from.length
        ? `Från ${from.join(" och ")}.${remark}`
        : value && String(theirs?.value ?? "") === value
          ? "Samma som i Stamboken."
          : key === "paper_number" &&
              value &&
              theirs?.registry === `Stamboken ger ${value}`
            ? "Numret som Stamboken ger."
            : value && edited.includes(key)
              ? `Du skrev det.${remark}`
              : remark.trim(),
    ];
  };

  const closed = (key: RowKey, label: string) => {
    const q = questionOf(key);
    const data = {
      "data-row": label,
      "data-question": q ? true : undefined,
      "data-grandparent": GRANDPARENTS.has(key) || undefined,
      "data-missing": lacks(mode, key, kept, colors) || undefined,
    };
    if (settled(key)) {
      const [value, from] = result(key);
      const unsure = q?.answer === "ask";
      const mark = unsure ? "?" : doubtful(key) ? "!" : "✓";
      return (
        <div
          key={key}
          className={styles.settled}
          data-unsure={mark !== "✓"}
          {...data}
        >
          <span aria-hidden="true">{mark}</span>
          <div>
            <small>{label}</small>
            <strong>{value}</strong>
            <span>{from}</span>
          </div>
          <button
            type="button"
            className="sb-btn sb-btn-secondary sb-btn-sm"
            aria-label={`Ändra ${label}`}
            onClick={() => show(key)}
          >
            Ändra
          </button>
        </div>
      );
    }
    const both = sidesOf(key);
    const { sender, reading } = says(key);
    const hers = word(key, both?.written ?? sender);
    const its = word(key, both?.read ?? reading);
    // typed and left without Klar: that is what the field has
    const own = typing.includes(key) ? shown(key, values[key].trim()) : "";
    const said = [
      ["Du har skrivit", own],
      ...(hers && hers === its
        ? [["insändaren och bildtolkningen", hers]]
        : [
            ["insändaren", hers],
            ["bildtolkningen", its],
          ]),
      [
        "Stamboken",
        both || answer?.rows[key]?.registry == null
          ? ""
          : afterName(shown(key, answer.rows[key]!.registry)),
      ],
    ].filter(([, text]) => text);
    return (
      <button
        key={key}
        type="button"
        className={styles.closedRow}
        onClick={() => show(key)}
        {...data}
      >
        <strong>{label}</strong>
        <span>
          {said.length
            ? said.map(([who, text], i) => (
                <span key={who}>
                  {i > 0 ? `, ${who}` : who[0].toUpperCase() + who.slice(1)}{" "}
                  <b>{text}</b>
                </span>
              ))
            : (answer?.rows[key]?.note ?? "Att avgöra")}
        </span>
        {values[key].trim() && doubtful(key) && chip(seen?.rows[key], key)}
        {errorOf(key) && <span className={styles.error}>{errorOf(key)}</span>}
      </button>
    );
  };

  const openRow = (key: RowKey, label: string) => {
    const q = questionOf(key);
    // a question stays while the next answer is awaited, with all it says: its buttons do not move under a click
    const row = (answer ?? (q && seen))?.rows[key];
    const both = sidesOf(key);
    const gp = GRANDPARENTS.has(key);
    const error = errors[key as keyof CertForm];
    const typed = typing.includes(key);
    const field_ = !fieldless(key) && (typed || !!error || (!both && !q));
    const { sender, reading } = says(key);
    const take =
      !gp && !both && row?.status === "osaker" && proposal?.fields[key]?.read
        ? takeRead(key, proposal.fields[key]!.read!, colors)
        : null;
    const cell = (who: "ins" | "bt" | "sb") => {
      const name = {
        ins: "Insändaren",
        bt: "Bildtolkningen",
        sb: "Stamboken",
      }[who];
      // #756: the question says which source its value is from
      const source =
        q &&
        q.source !== "paper" &&
        who === (q.source === "read" ? "bt" : "ins")
          ? q.source
          : undefined;
      const text =
        who === "sb"
          ? row?.registry != null
            ? row.link
              ? registry(row, key)
              : afterName(shown(key, row.registry))
            : (q?.registry ?? "") // kept while the next answer is awaited
          : source && !q!.asks && !q!.askWho
            ? q!.typed
            : word(
                key,
                who === "ins"
                  ? (both?.written ?? sender)
                  : (both?.read ?? reading),
              );
      const why =
        who === "sb"
          ? !answer
            ? "inte jämfört" // awaited, or the comparison failed
            : mode === "ny_kanin"
              ? "ny kanin"
              : values.individual.trim()
                ? "har inget"
                : "ingen kanin vald"
          : who === "ins"
            ? senderSays
              ? "skrev inget"
              : "skrev inte av"
            : !readSays
              ? "har inte läst fotot"
              : UNREAD.includes(key)
                ? "läser inte det här"
                : "läste inget";
      const said = who === "ins" ? both?.saidWritten : both?.saidRead;
      const body = (
        <>
          <small>{name}</small>
          {text ? (
            <strong id={who === "bt" ? `${id}-${key}-read` : undefined}>
              {both && who !== "sb" && typeof text === "string" ? (
                <Marked
                  text={text}
                  other={word(key, who === "ins" ? both.read : both.written)}
                />
              ) : (
                text
              )}
            </strong>
          ) : (
            <span>{why}</span>
          )}
          {who !== "sb" && said && (
            <em>
              {who === "ins" ? "skrev" : "läste"} {said}
            </em>
          )}
        </>
      );
      const value =
        who === "sb"
          ? null
          : who === "ins"
            ? both?.takeWritten
            : both?.takeRead;
      if (both && who !== "sb" && value != null && !fixed.includes(key))
        return (
          <button
            key={who}
            type="button"
            className={styles.source}
            data-who={who}
            data-said={source}
            aria-label={`${name} ${text}${said ? `, ${who === "ins" ? "skrev" : "läste"} ${said}` : ""}`} // the marked part would be read as a word of its own
            aria-pressed={!both.pending && values[key].trim() === value}
            onClick={() => {
              onChoose?.(both, value);
              // unless this is what Stamboken has, a question is to be answered here; a grandparent's comes only
              // with the next comparison
              const same = gp
                ? normalNumber(value) ===
                  normalNumber(String(row?.registry ?? "").split(" ")[0])
                : value.toLowerCase() ===
                  String(row?.value ?? "").toLowerCase();
              const awaited = !q && gp && row?.registry != null;
              if (!same && awaited) setReopened(key);
              if (!same && (awaited || (q && !q.answer)))
                setTarget({ id: rowId(key) });
              else done(key);
            }}
          >
            {body}
          </button>
        );
      if (who === "bt" && take !== null)
        return (
          <button
            key={who}
            type="button"
            className={styles.source}
            data-who={who}
            aria-label={`Ta inläst: ${label}`}
            aria-describedby={`${id}-${key}-read`}
            onClick={() => {
              change(key, take);
              done(key);
            }}
          >
            {body}
            <em>Ta inläst</em>
          </button>
        );
      return (
        <div
          key={who}
          className={styles.source}
          data-who={who}
          data-said={source}
        >
          {body}
          {both && who !== "sb" && value == null && (
            <em>
              {key === "birth_date"
                ? "Går inte att läsa som ett datum."
                : key === "color"
                  ? "Finns inte i färglistan."
                  : "Går inte att läsa."}
            </em>
          )}
        </div>
      );
    };
    const link = (text: string) => (
      <button
        type="button"
        className={styles.linkButton}
        onClick={() => write(key)}
      >
        {text}
      </button>
    );
    return (
      <section
        key={key}
        id={rowId(key)}
        tabIndex={-1}
        className={styles.openRow}
        aria-label={`Att avgöra: ${label}`}
        data-row={label}
        data-question={q ? true : undefined}
        data-grandparent={gp || undefined}
        data-missing={lacks(mode, key, kept, colors) || undefined}
        onFocus={() => {
          setPicked(key);
          tell(key);
        }}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          const tag = (e.target as HTMLElement).tagName;
          if (tag !== "INPUT" && tag !== "SELECT") return;
          const picking = e.defaultPrevented; // a hit picked in the search
          e.preventDefault(); // never Spara from a row's field
          if (!picking && (both?.pending || !(q && !q.answer))) finish(key);
        }}
      >
        <h4>
          {field_ ? <label htmlFor={`${id}-${key}`}>{label}</label> : label}
          {requiredMark(key)}
          {(q || both) && (
            <span>
              {q && !both?.pending
                ? t("queueDetail.differs.title")
                : "Klicka på det som står på fotot"}
            </span>
          )}
        </h4>
        <div className={styles.sources}>
          {cell("ins")}
          {cell("bt")}
          {cell("sb")}
        </div>
        {q?.source === "paper" &&
          ![sender, reading].some((text) => word(key, text) === q.typed) && (
            <p>På intyget står: {q.typed}</p>
          )}
        {chip(row, key)}
        {!field_ && row?.tip && <p>{row.tip}</p>}
        {row?.advice && !both?.pending && (
          <p className={styles.note}>{row.advice.text}</p>
        )}
        {field_ && <div onBlur={dropLetter(key)}>{field(key, label)}</div>}
        {offers(key, () => done(key))}
        {q?.asks && !both?.pending && (
          <div className={styles.answers}>
            {answerButtons(
              q.registry,
              q.asks,
              (answer, paper) => {
                onAnswer(q, answer, paper);
                done(key);
              },
              q,
            )}
          </div>
        )}
        {q && !q.asks && !q.askWho && !both?.pending && (
          <>
            {q.mayChange === false && <p>{t("queueDetail.differs.mayNot")}</p>}
            <div className={styles.answers}>
              {answersOf(q).map(([a, text]) => (
                <button
                  key={a}
                  type="button"
                  className="sb-btn sb-btn-secondary"
                  aria-pressed={a === "right" ? undefined : q.answer === a}
                  aria-haspopup={a === "right" ? "dialog" : undefined}
                  disabled={!!locked}
                  onClick={() => {
                    if (a === "right") return onPaperRight?.(q);
                    if (a === "misread" && q.conflict) {
                      // the paper has Stamboken's number: nothing differs, and the certificate is saved as usual
                      change(key, q.registry);
                      setPassed((all) => ({ ...all, [key]: q.registry }));
                    } else onAnswer(q, a);
                    done(key);
                  }}
                >
                  {text}
                </button>
              ))}
            </div>
            {COUNTS.includes(key) && (
              <p>{t("queueDetail.differs.countRight")}</p>
            )}
          </>
        )}
        {!field_ && !fieldless(key) && !fixed.includes(key) && (
          <>
            {both
              ? link(
                  `Ingen stämmer, ${key === "sex" || key === "color" ? "välj" : "skriv"} själv`,
                )
              : q &&
                !locked &&
                canEdit(key) &&
                link(`${t("queueDetail.differs.other")} Skriv själv`)}
          </>
        )}
        {(typed ||
          reopened === key ||
          (field_ && !lacks(mode, key, kept, colors))) &&
          (both?.pending || !(q && !q.answer)) && (
            <button
              type="button"
              className={`sb-btn sb-btn-secondary ${styles.done}`}
              onClick={() => finish(key)}
            >
              Klar
            </button>
          )}
      </section>
    );
  };

  const cellOf = (key: RowKey, label: string) => {
    const row = answer?.rows[key];
    const gp = GRANDPARENTS.has(key);
    const bare = fieldless(key);
    const { sender, reading } = says(key);
    const value = values[key].trim();
    const isNumber = gp || NUMBER_FIELDS.includes(key);
    const as = (who: "sender" | "reading", text: string) =>
      (isNumber && normalNumber(word(key, text).split(" ")[0])) ||
      (gp ? text : (takes(who, key, text) ?? text));
    const only =
      senderSays && readSays && !sender !== !reading
        ? `bara ${sender ? "insändaren" : "bildtolkningen"}`
        : null;
    // what either source has that the field does not, so that an empty one says why
    const matched = bare && row?.status === "stammer" && row.registry != null;
    // not in Köpt kanin, where hers are only shown
    const offered =
      onTakeHers && !gp && !value && sender
        ? takes("sender", key, sender)
        : null;
    const compared = matched
      ? String(row.registry).split(" ")[0]
      : bare
        ? (normalNumber(
            (written?.[key as keyof Grandparents] ?? "").split(" ")[0],
          ) ?? "")
        : value;
    const other = [
      sender &&
        as("sender", sender) !== compared &&
        `insändaren skrev ${word(key, sender)}`,
      reading &&
        as("reading", reading) !== compared &&
        `bildtolkningen läste ${word(key, reading)}`,
    ].filter(Boolean);
    return (
      <div
        key={key}
        className={styles.cell}
        data-row={label}
        data-wide={key === "father" || key === "mother" || undefined}
        data-grandparent={gp || undefined}
        data-missing={lacks(mode, key, kept, colors) || undefined}
        onFocus={() => {
          setFocused(key);
          tell(key);
        }}
        onBlur={(e) => {
          if (e.currentTarget.contains(e.relatedTarget)) return;
          const leave = () => setFocused((now) => (now === key ? null : now));
          // the row may move now: not between a button's press and its release, or the click misses it
          if (document.querySelector("button:active"))
            window.addEventListener("pointerup", () => setTimeout(leave), {
              once: true,
            });
          else leave();
        }}
      >
        <div className={styles.cellLabel}>
          {bare ? label : <label htmlFor={`${id}-${key}`}>{label}</label>}
          {requiredMark(key)}
        </div>
        <div onBlur={dropLetter(key)}>
          {bare ? (
            <span>
              {matched
                ? registry(row, key)
                : written?.[key as keyof Grandparents] || "–"}
            </span>
          ) : (
            field(key, label)
          )}
        </div>
        <div className={styles.cellLine}>
          {chip(row, key)}
          {row?.registry != null &&
            !matched &&
            row.registry !== row.note &&
            (row.link || String(row.registry) !== value) && (
              <span data-label="I Stamboken">
                {/* "Stamboken ger G1274-2512" says it itself */}
                {!String(row.registry).startsWith("Stamboken") &&
                  "I Stamboken "}
                {registry(row, key)}
              </span>
            )}
          {only && !other.length && <span>{only}</span>}
          {other.length > 0 && <span>{other.join(", ")}</span>}
          {offered && (
            <button
              type="button"
              className={styles.linkButton}
              aria-label={`Ta insändarens: ${label}`}
              onClick={() => {
                onTakeHers?.(key, offered);
                document.getElementById(`${id}-${key}`)?.focus();
              }}
            >
              Ta insändarens
            </button>
          )}
        </div>
        {offers(key, () => document.getElementById(`${id}-${key}`)?.focus())}
      </div>
    );
  };

  return (
    <div className={styles.reconcile}>
      <div className={styles.decide}>
        <p className={styles.reconcileSummary} aria-live="polite">
          {answer ? (
            summaryText(answer, mode)
          ) : waiting ? (
            <>
              <span>Jämför med registret …</span>
              {/* keeps the height, so that the rows below do not move under a click */}
              {seen && (
                <span aria-hidden="true">{summaryText(seen, mode)}</span>
              )}
            </>
          ) : null}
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
        {up.length > 0 && (
          <div className={styles.raised} data-tyck-till="dolj">
            <h3 id={`${id}-differs`} tabIndex={-1}>
              {order.every(settled)
                ? questions.some((q) => q.answer === "ask")
                  ? "Kvar att reda ut"
                  : "Alla rader är avgjorda"
                : "Att avgöra"}
            </h3>
            {locked && questions.length > 0 && (
              <p>{t(`queueDetail.differs.locked.${locked}`)}</p>
            )}
            {up.map(([key, label]) =>
              key === open ? openRow(key, label) : closed(key, label),
            )}
          </div>
        )}
        {(bulk?.onWritten || bulk?.onRead) && (
          <div className={styles.bulk}>
            <p>Stämmer allt från en av dem med fotot?</p>
            <div className={styles.rowButtons}>
              {(
                [
                  ["Använd insändarens uppgifter", bulk.onWritten],
                  ["Fyll i det inlästa", bulk.onRead],
                ] as const
              ).map(
                ([text, take]) =>
                  take && (
                    <button
                      key={text}
                      type="button"
                      className="sb-btn sb-btn-secondary"
                      onClick={() => {
                        take();
                        setTyping([]);
                        setReopened(null);
                        setGo({ from: null });
                      }}
                    >
                      {text}
                    </button>
                  ),
              )}
            </div>
          </div>
        )}
      </div>
      <div className={styles.sheetPart}>
        <h3>{up.length ? "Resten av intyget" : "Hela intyget"}</h3>
        <p className={styles.muted}>
          Jämför med fotot. I Stamboken står det Stamboken har; för en ny kanin
          det nummer Stamboken skulle ge den.{" "}
          <HelpTooltip tooltip={LEGEND} label="Vad färgerna betyder">
            Raden säger vad den jämfördes med.
          </HelpTooltip>
        </p>
        <div
          className={styles.sheet}
          data-tyck-till="dolj"
          onKeyDown={(e) => {
            // only a click on Spara saves
            if (
              e.key === "Enter" &&
              ["INPUT", "SELECT"].includes((e.target as HTMLElement).tagName)
            )
              e.preventDefault();
          }}
        >
          {rows
            .filter(([key]) => !raised.includes(key))
            .map(([key, label]) => cellOf(key, label))}
        </div>
      </div>
    </div>
  );
}
