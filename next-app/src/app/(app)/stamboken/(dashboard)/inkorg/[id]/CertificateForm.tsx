"use client";

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import Link from "next/link";
import { useTranslation } from "react-i18next";
import {
  RegistrationCorrectionForm,
  type RegistrationCorrection,
} from "@/components/herd/RegisterRabbitDialog";
import type { CorrectionBody, NumberCheck } from "../../min-besattning/actions";
import { NumberConflictDialog } from "@/components/herd/NumberConflictDialog";
import { useMode } from "@/lib/mode-context";
import { CoatChoice } from "@/components/herd/CoatChoice";
import { MarkDead, useMarkDead } from "@/components/herd/MarkDead";
import { markDeadOf } from "@/lib/markDead";
import {
  ProposalChecks,
  RegisterFromCertificate,
  type Lookup,
} from "@/components/register/RegisterFromCertificate";
import {
  correctDocument,
  tryCorrect,
  reconcileDocument,
  saveCertificate,
  trySave,
} from "../actions";
import {
  buildSavePayload,
  comparedEntries,
  compareTranscription,
  enteredKeys,
  DIGITAL_FORMATS,
  hasSellerBox,
  initialCertForm,
  PAPER_TEXTS,
  initialGrandparents,
  writtenGrandparents,
  initialSaveMode,
  takeRead,
  numberCheckOf,
  normalNumber,
  numberRead,
  rawText,
  shownProposal,
  type CertForm,
  type Grandparents,
  type InboxDocument,
  type NumberResolution,
  type Proposal,
  type ProposedField,
  type ReadAs,
  type Reconciliation,
  type RowKey,
  type SaveMode,
  trialLines,
  transcriptionGaps,
  litterTold,
  sameSaid,
  type TrialSave,
} from "../lib";
import {
  answeredRows,
  writtenRows,
  type Reading,
} from "../../inskick/ny/TranscriptionFields";
import {
  COUNTS,
  DATA_ROWS,
  differingRows,
  GRANDPARENTS,
  labelOf,
  missingRows,
  NUMBER_FIELDS,
  ReconcileTable,
  type ReconcileHandle,
  type Sides,
  withKept,
} from "./ReconcileTable";
import {
  isWritable,
  listed,
  SkiljerBox,
  THE,
  type Answer,
  type Question,
} from "./SkiljerBox";
import {
  SaleRequestFromItem,
  takeFocus as focusIfLost,
} from "./SaleRequestFromItem";
import { SaleDatePicker } from "@/components/individual/SaleDatePicker";

import {
  SEND_CORRECTED,
  copiedLine,
  parentsOf,
  whichIsDead,
  whoIs,
} from "./letter";
import { FormRoutine, type Routine } from "../HandbookLink";
import styles from "../inkorg.module.css";

/** The rows whose answer decides which litter and count the save goes by (#931). */
const DEAD_BY: string[] = [
  "paper_number",
  "mother",
  "father",
  "birth_date",
  "litter_size",
  "litter_size6w",
];

const RECOMPUTE_MS = 250; // after the last keystroke
// The table looks the registry up through …/avstamning, not number by number.
const noLookup: Lookup = async () => undefined;
// The numbers as the table matched them ("g9001 2411" is G9001-2411), so what stämmer is what Spara sends.
const NO_ERRORS = {}; // one object: the table tells saves apart by it
const NUMBERS = ["individual", "paper_number", "father", "mother"];
const asMatched = (payload: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(payload).map(([key, value]) => [
      key,
      NUMBERS.includes(key) && typeof value === "string"
        ? (normalNumber(value) ?? value)
        : value,
    ]),
  );

/** What the sender wrote off the certificate, read-only: where no form compares it (#756, Köpt kanin). */
export function WrittenList({ reading }: { reading: Reading }) {
  return (
    <dl
      aria-label="Avskriften"
      className={styles.written}
      data-tyck-till="dolj"
    >
      <dt>Avskriften, som medlemmen skrev den</dt>
      {writtenRows(reading).map(([label, value]) => (
        <div key={label}>
          <dt className="sb-label">{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * What the sender wrote off the certificate (#463) beside the image reading: a button fills the form with it, and
 * the lines say only whether the two are the same. The handler compares with the photo either way. Her note on what
 * is wrong and what is right is shown as she wrote it, also when she transcribed nothing.
 */
function TranscriptionNote({
  proposal,
  raw,
  note,
  reading,
  onFill,
  grandparents,
  answered,
  filled = false,
  filledRef,
  inBox,
  bulk = false,
}: {
  /** #787: the two buttons stand under the rows that differ instead. */
  bulk?: boolean;
  /** The form has her words: the box says so instead of offering them again. */
  filled?: boolean;
  filledRef?: (el: HTMLParagraphElement | null) => void;
  /** #809: the rows whose box has her words though they differ from Stamboken. */
  inBox: string[];
  answered: [string, string][];
  proposal: Proposal | null;
  /** What she wrote, without what the register added to the proposal. */
  raw: InboxDocument["transcription"];
  note: string | null;
  reading: Proposal | null;
  /** None where the form is not hers to fill (Köpt kanin). */
  onFill?: () => void;
  /** #756: she wrote grandparents, which the comparison below does not cover. */
  grandparents: boolean;
}) {
  // #787: outside Köpt kanin the form's rows show what each source has
  const inRows = !!onFill;
  const gaps = proposal && transcriptionGaps(proposal, raw, inBox);
  // The reading has no free texts (#729): they are shown here, and never called the same.
  const unread = (
    [
      ["farganteckning", "Färganteckning"],
      ["ogonfarg", "Ögonfärg"],
      ["klofarg", "Klofärg"],
      ["bukfarg", "Färg på buken"],
    ] as const
  ).filter(([key]) => !inRows && raw?.[key]);
  const compared =
    inRows || !proposal ? null : compareTranscription(proposal, reading, raw);
  const fill = onFill && !filled && !bulk && (
    <button
      type="button"
      className="sb-btn sb-btn-secondary sb-btn-sm"
      onClick={onFill}
    >
      Använd insändarens uppgifter
    </button>
  );
  return (
    <div className={styles.note}>
      {filled ? (
        <>
          {/* its own element, so that it takes the focus the button leaves */}
          <p key="filled" ref={filledRef} tabIndex={-1}>
            Formuläret har insändarens uppgifter. Jämför varje rad med fotot
            innan du sparar.
          </p>
          {note && <p>Insändaren skriver:</p>}
        </>
      ) : (
        <p>
          {!proposal
            ? "Insändaren skriver:"
            : `Insändaren har också skrivit av uppgifterna på intyget${note ? " och skriver:" : "."}`}
          {proposal && !note && fill && <> {fill}</>}
        </p>
      )}
      {note && (
        <blockquote className={styles.senderNote} data-tyck-till="dolj">
          {note}
        </blockquote>
      )}
      {proposal && note && fill && <p>{fill}</p>}
      {gaps && gaps.reasons.length > 0 && (
        <>
          <p>Det här behöver du kontrollera:</p>
          <ul aria-label="Det här behöver du kontrollera">
            {gaps.reasons.map(({ text, rabbit }, i) => (
              <li key={`${i}-${text}`}>
                {text}
                {rabbit && (
                  <>
                    {" "}
                    {/* A new tab: the typed form lives only in this page's state. */}
                    <Link
                      href={`/stamboken/individ/${encodeURIComponent(rabbit)}`}
                      target="_blank"
                      rel="noopener"
                    >
                      Öppna {rabbit} i ny flik
                    </Link>
                  </>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {!inRows && gaps && gaps.unfilled.length > 0 && (
        <p>
          Fylls inte i: {gaps.unfilled.join(", ")}. Jämför med fotot och skriv
          in själv.
        </p>
      )}
      {answered.length > 0 && (
        <ul aria-label="Stambokens svar vid inskicket">
          {answered.map(([label, text]) => (
            <li key={label}>
              {label}: {text}
            </li>
          ))}
        </ul>
      )}
      {unread.length > 0 && (
        <>
          <p>Det här läser inte bildtolkningen, jämför med fotot:</p>
          <ul aria-label="Det bildtolkningen inte läser" data-tyck-till="dolj">
            {unread.map(([key, label]) => (
              <li key={key}>
                {label}: {String(raw?.[key])}
              </li>
            ))}
          </ul>
        </>
      )}
      {compared?.same && !grandparents && unread.length === 0 && (
        <p>Samma i avskriften och bildtolkningen.</p>
      )}
      {compared && !compared.same && (
        <ul aria-label="Avskriften och bildtolkningen skiljer sig">
          {compared.differences.map((d) => (
            <li key={d.label}>
              {d.label}: avskriften {d.written}, bildtolkningen{" "}
              {d.read || "ingenting"}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * What a certificate shows, saved with …/spara: a new rabbit, or the paper
 * certificate on a rabbit that exists. Each row starts empty or with what the
 * image reading read and the registry confirmed, beside the registry in
 * ReconcileTable, with the checks recomputed from what is typed. Nothing is
 * saved until Spara. The saving is RegisterFromCertificate's, shared with the
 * yearly report.
 */
interface CertificateFormProps {
  correct?: RegistrationCorrection;
  optionalReason?: boolean;
  itemId: number;
  doc: InboxDocument;
  /** The colours of the item's genebank; empty when the list could not be fetched. */
  colors: string[];
  /**
   * An item without a genebank: each genebank's colours by its letter, the list taken by the letter of the paper's
   * number; null when the lists could not be fetched. Left out for an item with a genebank.
   */
  colorsByLetter?: Record<string, string[]> | null;
  /** The item's genebank's letter (G or M): the empty number fields start with it (#445). */
  genebankLetter?: string;
  canSave: boolean;
  /** Why it may not be saved, with the button that changes it (#827): beside Spara. */
  lockNote?: ReactNode;
  /** Köpt kanin may send a request: also while the item waits for its other requests (#450). */
  canAsk?: boolean;
  /** Köpt kanin may take back the item's waiting request: its handler (Jonas 2026-12-07). */
  canRetract?: boolean;
  /** The item's herd: a bought rabbit's buyer. */
  buyer?: string | null;
  /** Whether the item may ask for a sale at all (sale_request._askable): no Köpt kanin otherwise. */
  canBuy?: boolean;
  /** #617: the question to the breeder about rows that differ, as a form; left out when this handler may not ask. */
  askBreeder?: (
    /** null: no row needs the letter any longer. */
    text: string | null,
    herd: string | null,
    /** `gone`: closed by itself, with nothing left to write about. */
    onDone: (gone?: boolean) => void,
    /** Not to be sent now: why, or true while the table is compared anew. */
    blocked: string | boolean,
    /** The question or the correction: another one goes to its own recipient. */
    about: "ask" | "tell",
    /** The handler has written in it. */
    onOwn: (own: boolean) => void,
    /** The rabbit `herd` was found to have, and what to do when the letter is refused; null for a breeder. */
    held: { rabbit: number; onRefused: (why: string) => void } | null,
    /** The letter asks for a corrected certificate, which a new rabbit waits for (#832). */
    newPaper: boolean,
  ) => ReactNode;
  onSaved: (document: InboxDocument) => void;
  onSkip: () => void;
  /** #870: the rabbit the certificate is saved on, when it is saved again. */
  savedOn?: string;
  /** #878: the rabbit whose corrected certificate the case waits for: filled in when no number is read off this one. */
  corrects?: string;
  /** Why Spara was refused: the refresh may have put another card here, which then says it. */
  onRefused?: (why: string) => void;
  /** Hoppa över opens another document, so what is written here goes. */
  leavesOnSkip?: boolean;
  /** #834: the row being worked on. */
  onRow?: (key: RowKey | null) => void;
  /** #916: which routine in the handbook the form is about. */
  onRoutine?: (routine: Routine | null) => void;
}

export function CertificateForm(props: CertificateFormProps) {
  if (props.correct)
    return <CorrectDocumentForm {...props} correct={props.correct} />;
  return <NewCertificateForm {...props} />;
}

function CorrectDocumentForm({
  itemId,
  doc,
  correct,
  onSkip,
  onSaved,
  optionalReason,
}: CertificateFormProps & { correct: RegistrationCorrection }) {
  const { t } = useTranslation();
  const env = useMode();
  const preview = useCallback(
    async (body: CorrectionBody) => {
      const trial = await tryCorrect(
        itemId,
        doc.id,
        { ...body, individual_id: correct.individualId },
        env,
      );
      if (!trial || trial.busy) return null;
      return trial.problem ? [trial.problem.detail] : trial.plan;
    },
    [itemId, doc.id, correct.individualId, env],
  );
  return (
    <section className={styles.card}>
      <h2 className={styles.cardTitle}>
        {t("individual.registration.correctTitle")}
      </h2>
      <RegistrationCorrectionForm
        correct={correct}
        optionalReason={optionalReason}
        onClose={onSkip}
        onTrial={preview}
        onSave={async (body) => {
          const result = await correctDocument(
            itemId,
            doc.id,
            { ...body, individual_id: correct.individualId },
            env,
          );
          if (!result.ok)
            return {
              success: false,
              error: result.problem.detail,
              numberCheck: numberCheckOf(result.problem) ?? undefined,
            };
          onSaved(result.data.document);
          return { success: true };
        }}
      />
    </section>
  );
}

function NewCertificateForm({
  itemId,
  doc,
  colors: itemColors,
  colorsByLetter,
  genebankLetter,
  canSave,
  lockNote,
  canAsk = canSave,
  canRetract,
  buyer = null,
  canBuy = true,
  askBreeder,
  onSaved,
  onSkip,
  savedOn,
  corrects,
  onRefused,
  leavesOnSkip = true,
  onRow,
  onRoutine,
}: CertificateFormProps) {
  // The reading may finish while the form is open. What the handler has typed
  // is never replaced: an untouched form takes the reading, a touched one is
  // offered it ("Fyll i det inlästa").
  const { t } = useTranslation();
  const env = useMode();
  const latest = shownProposal(doc);
  const note = doc.transcription?.anteckning;
  const senderNote = typeof note === "string" && note ? note : null;
  // What the form was last filled from: the sender's transcription must not be replaced by a reading that arrives
  // later, and the reading stays on offer.
  const [filledFrom, setFilledFrom] = useState<"reading" | "transcription">(
    "reading",
  );
  // The reading the form was filled with: its rows stay in their boxes, and asked about, while the photo is read anew.
  const [filledWith, setFilledWith] = useState(latest);
  const reading = latest ?? filledWith;
  const [touched, setTouched] = useState(false);
  // A button that fills the form goes away: the line saying what was done takes its focus.
  const focusFilled = useRef(false);
  const takeFocus = (el: HTMLElement | null) => {
    if (!el || !focusFilled.current) return;
    focusFilled.current = false;
    el.focus();
  };
  // #870: a certificate saved as wrong is compared again from what was on it then, never from the reading, which may
  // have Stamboken's value where the paper has another
  const onSavedPaper = (savedOn && doc.paper_waits?.on_paper) || {};
  // only while neither the reading nor the sender says which rabbit it is
  const unnumbered = ![doc.proposal, doc.transcription_proposal].some(
    (p) => p?.fields.individual?.value || p?.fields.paper_number?.read,
  );
  const assumed = unnumbered ? corrects : undefined;
  const valuesOf = (p: Proposal | null): CertForm => ({
    ...initialCertForm(p),
    ...(assumed && { individual: assumed }),
  });
  const modeOf = (p: Proposal | null): SaveMode =>
    assumed ? "pappersintyg" : initialSaveMode(p);
  const [mode, setModeState] = useState<SaveMode>(() =>
    savedOn ? "pappersintyg" : modeOf(latest),
  );
  // What the handler typed and what was filled in; `form` below adds the readings that differ from Stamboken.
  const [own, setForm] = useState<CertForm>(() => ({
    ...valuesOf(latest),
    ...(savedOn && {
      paper_number: savedOn, // unless the paper has another
      ...Object.fromEntries(
        Object.entries(onSavedPaper).filter(
          ([key]) => !GRANDPARENTS.has(key as RowKey),
        ),
      ),
      individual: savedOn,
    }),
  }));
  // The boxes the handler has typed in, emptied or filled with a button: nothing is put there again.
  const [edited, setEdited] = useState<RowKey[]>(
    savedOn
      ? [
          "individual",
          "paper_number",
          ...(Object.keys(onSavedPaper) as RowKey[]),
        ]
      : [],
  );
  const [ownGrandparents, setOwnGrandparents] = useState<Partial<Grandparents>>(
    () =>
      savedOn
        ? Object.fromEntries(
            Object.entries(onSavedPaper).filter(([key]) =>
              GRANDPARENTS.has(key as RowKey),
            ),
          )
        : {},
  );
  const fieldId = useId();
  const [rex, setRex] = useState(false);
  // #602: the sale to the item's herd, saved with a new rabbit born in another herd; the photo's date if read.
  // the date read off the photo is offered, never filled by itself: the handler fills the sale with a click
  const [saleDate, setSaleDate] = useState("");
  // the number the date was filled in beside, which need not have been typed (#787)
  const [saleFor, setSaleFor] = useState("");
  const readSaleDate = latest?.sale?.date ?? null;
  // "Köpt kanin" (#374): first when the rabbit is in another herd, or the photo is of a digital certificate
  // (as PR #446 reads the formats: the rabbit is registered, so most likely bought), until the handler chooses or
  // types; a reading that comes later counts too.
  const [choice, setChoice] = useState<boolean | null>(null);
  const buying =
    canBuy &&
    !savedOn &&
    (choice ??
      (!touched &&
        (!doc.from_colleague || !!doc.held_elsewhere?.waiting) &&
        (doc.held_elsewhere != null ||
          DIGITAL_FORMATS.includes(doc.cert_format ?? ""))));
  const readOf = (key: string) =>
    latest?.fields[key]?.value ?? latest?.fields[key]?.read;
  // The rabbit Köpt kanin shows. Its herd may be another than when the rows were compared: they are compared anew.
  const [bought, setBought] = useState(doc.held_elsewhere ?? null);
  // Bumped at once on every change: an answer is shown only beside the values it was asked for.
  const [edits, setVersion] = useState(0);
  // "Försök igen" after a failed comparison (#812): the `edits` it was clicked at, so a later change ends it
  const [again, setAgain] = useState<number | null>(null);
  const [modePicked, setModePicked] = useState(!!savedOn);
  const setMode = (value: SaveMode) => {
    setTouched(true);
    setModePicked(true);
    setVersion((v) => v + 1);
    setModeState(value);
  };
  const set = (key: RowKey, value: string) => {
    setTouched(true);
    setVersion((v) => v + 1);
    setEdited((keys) => [...keys.filter((k) => k !== key), key]);
    if (GRANDPARENTS.has(key))
      setOwnGrandparents((g) => ({ ...g, [key]: value }));
    else setForm((f) => ({ ...f, [key]: value }));
  };
  const [answer, setAnswer] = useState<{
    version: string;
    /** The values the answers of a new rabbit depend on (#787). */
    weighed: string;
    /** The answer about a new rabbit's number that `trial` was run with. */
    resolved?: string;
    misread?: string;
    result: Reconciliation;
    /** Undefined when the form was not complete; null when the trial failed. */
    trial?: TrialSave | null;
  } | null>(null);
  // the last comparison failed
  const [failed, setFailed] = useState(false);
  // #617: the buying view shows the same table, of a rabbit that exists
  const effective: SaveMode = buying ? "pappersintyg" : mode;
  const writes = effective === "pappersintyg" && !buying;
  // The last answer to arrive, of any version, keeps the box and the question to the breeder from unmounting while
  // the next one is awaited; nothing is saved or sent on it (`waiting`).
  const last = answer?.result ?? null;
  // #870: where the rabbit's last certificate was wrong, a number one character off is not taken for the registry's
  const wrongBefore = `${effective === "pappersintyg" ? (last?.wrong_before ?? []).join() : ""}`;
  // the number's, or of one shown because it does not fit its litter: then Stamboken gives one of the same herd (#787)
  const letter = (
    own.paper_number.trim() ||
    String(filledWith?.fields.paper_number?.registry ?? "")
  )
    .charAt(0)
    .toUpperCase();
  const numberLetter =
    `${own.individual} ${own.paper_number}`.match(/[GM](?=\s*\d)/i)?.[0] ??
    genebankLetter ??
    "";
  const colors =
    colorsByLetter === undefined
      ? itemColors
      : (colorsByLetter?.[letter] ?? []);
  // #809: a rabbit in Stamboken, and what was read is not what Stamboken has. The proposal leaves such a row empty;
  // here its box has the reading (or what the sender wrote, once the form is filled with that) until the handler
  // types there, and the row is asked about below. In Ny kanin only a parent that is in Stamboken with other
  // parents than the paper's, the litter's counts, and a number of the litter's herd (#787), for those are asked
  // about; never in Köpt kanin.
  const senders =
    filledFrom === "transcription" ? enteredKeys(doc.transcription) : [];
  // #809: one answer per row where the paper differs from the registry. It holds only for the rabbit and the two
  // values it was given for (the row's id), and a change also only for the rabbit with that database id. The latest
  // one is last.
  const [answers, setAnswers] = useState<
    {
      id: string;
      key: RowKey;
      /** What the row had when it was given. */
      value: string;
      answer: Answer;
      rabbit?: number;
      /** The letter asking for a corrected certificate that had been sent when it was given (#832). */
      letter?: number | null;
      /** #874: the number read that it is about, of a new rabbit's father or mother. */
      paper?: string;
      /** #874: and all the numbers read then. */
      asks?: ReadAs[];
    }[]
  >([]);
  // Köpt kanin fills in nothing the reading is unsure of, but an answer given in another view says what the paper has:
  // that row goes along, for the same rabbit, and is sent with the sale (#813).
  const answeredFor = normalNumber(own.individual) ?? own.individual.trim();
  const answered = useCallback(
    (key: RowKey, text: string | null) =>
      !!text &&
      answers.some(
        ({ id }) =>
          id.startsWith(`${answeredFor}#`) && id.includes(`|${key}|${text}|`),
      ),
    [answers, answeredFor],
  );
  // A grandparent known to differ whose number cannot be made out has a box, and its parent is not filled in, until
  // the handler has typed it (Codex 2026-12-29).
  const hers = useMemo(
    () => writtenGrandparents(doc.transcription, doc.transcription_proposal),
    [doc.transcription, doc.transcription_proposal],
  );
  const unread = (["farfar", "farmor", "morfar", "mormor"] as const).filter(
    (key) => {
      const field = filledWith?.fields[key];
      return (
        field?.source === "avviker" &&
        !!field.read &&
        !numberRead(field, numberLetter) &&
        !(
          filledFrom === "transcription" &&
          numberRead(hers.fields[key], numberLetter)
        ) &&
        !normalNumber(ownGrandparents[key] ?? "")
      );
    },
  );
  const differsAsRead = (key: RowKey) => {
    if (GRANDPARENTS.has(key) || edited.includes(key)) return null;
    if (writes && wrongBefore.split(",").includes(key)) {
      const near = filledWith?.fields[key];
      if (near?.source === "härlett" && near.read)
        return NUMBER_FIELDS.includes(key)
          ? numberRead({ ...near, value: null }, numberLetter)
          : takeRead(key, String(near.read), colors);
    }
    if (own[key as keyof CertForm]) return null;
    if (key === "paper_number" && effective !== "ny_kanin") return null;
    const source = (senders as RowKey[]).includes(key)
      ? doc.transcription_proposal
      : filledWith; // a later one is offered, not filled in
    const field = source?.fields[key];
    const taken = field?.read
      ? takeRead(key, String(field.read), colors)
      : null;
    // a number read without its letter is the genebank's; one that is no number is left to the handler
    const text =
      taken && NUMBER_FIELDS.includes(key)
        ? numberRead(field, numberLetter)
        : taken;
    if (key === "paper_number") {
      const herd = String(field?.registry ?? "").split("-")[0];
      return field?.source === "avviker" &&
        herd &&
        text?.split("-")[0] === herd &&
        !(saleDate && text !== saleFor)
        ? text
        : null;
    }
    if (effective === "ny_kanin" && COUNTS.includes(key))
      return field?.source === "avviker" && last?.rows[key]?.value !== undefined
        ? text
        : null;
    if (effective === "ny_kanin")
      // `registry` is there only for the parent of a rabbit in Stamboken, which this one then is not
      return (key === "father" || key === "mother") &&
        field?.source === "avviker" &&
        field.registry === undefined &&
        !unread.some((gp) => gp.startsWith(key === "father" ? "far" : "mor"))
        ? text
        : null;
    const theirs = last?.rows[key]?.value;
    if (theirs === undefined || !(writes || (buying && answered(key, text))))
      return null;
    return text && text.toLowerCase() !== String(theirs).toLowerCase()
      ? text
      : null;
  };
  const asRead = JSON.stringify(
    Object.fromEntries(
      [...DATA_ROWS, "paper_number" as RowKey]
        .map((key) => [key, differsAsRead(key)])
        .filter(([, text]) => text),
    ),
  );
  const form = useMemo<CertForm>(
    () => ({ ...own, ...JSON.parse(asRead) }),
    [own, asRead],
  );
  // #931: told for this litter, count and number
  const deadAbout = JSON.stringify([
    mode,
    [form.individual, form.paper_number, form.mother, form.father],
    [form.birth_date, form.litter_size6w],
    // that the paper's count is wrong leaves Stamboken's, with other kits too many or none
    answers.filter((a) => DEAD_BY.includes(a.key)).map((a) => [a.id, a.answer]),
  ]);
  const markDead = useMarkDead(deadAbout);
  const { setTold } = markDead;
  const [unsure, setUnsure] = useState<string | null>(null); // Vet inte, and about what
  const deadUnsure = unsure === deadAbout;
  // #759: the genebank's letter before the numbers, on until switched off; without a genebank what the paper's says.
  // Only shown: a number already filled in is never rewritten.
  const [letterOff, setLetterOff] = useState(false);
  const paperLetter =
    form.paper_number.match(/^\s*([GM])/i)?.[1].toUpperCase() ?? "";
  const shownLetter = letterOff ? "" : genebankLetter || paperLetter;
  // no fields (#445): compared as the reading has them; a bare number in the genebank the table looks in, which is
  // the rabbit's own number's before the item's
  const comparedLetter =
    (form.individual || form.paper_number)
      .match(/^\s*([GM])/i)?.[1]
      .toUpperCase() ??
    (genebankLetter || paperLetter);
  // #756: the sender's, after a fill from the transcription; a box she left empty keeps the reading's
  // Köpt kanin has no box for them, so what was typed in another view does not lock the sale, unless it was answered
  const typedIn = useMemo<Partial<Grandparents>>(
    () =>
      buying
        ? Object.fromEntries(
            Object.entries(ownGrandparents).filter(([key, text]) =>
              answered(key as RowKey, text.trim()),
            ),
          )
        : ownGrandparents,
    [buying, ownGrandparents, answered],
  );
  const { grandparents, written, grandparentsBy } = useMemo(() => {
    const numbers = (from: Proposal | null) => {
      const all = initialGrandparents(from, comparedLetter);
      // #832: a number one character off is taken for the registry's. The paper of a new rabbit may be what is wrong,
      // so the number read is compared, and asked about.
      const before = wrongBefore.split(",");
      if (!buying)
        for (const key of Object.keys(all) as (keyof typeof all)[]) {
          const field = from?.fields[key];
          if (
            field?.source === "härlett" &&
            (effective === "ny_kanin" || before.includes(key))
          )
            all[key] =
              numberRead({ ...field, value: null }, comparedLetter) ?? all[key];
        }
      if (!buying) return all;
      const sure = initialGrandparents(from, comparedLetter, true);
      for (const key of Object.keys(all) as (keyof typeof all)[])
        if (answered(key, all[key])) sure[key] = all[key];
      return sure;
    };
    const read = numbers(reading);
    const byHer = numbers(hers);
    const own = filledFrom === "transcription" ? byHer : null;
    const merged = { ...read };
    for (const key of Object.keys(read) as (keyof typeof read)[])
      if (own?.[key]) merged[key] = own[key];
    return {
      grandparents: { ...merged, ...typedIn },
      written: own,
      grandparentsBy: { sender: byHer, reading: read },
    };
  }, [
    reading,
    comparedLetter,
    filledFrom,
    hers,
    typedIn,
    buying,
    answered,
    effective,
    wrongBefore,
  ]);
  // An answer is for exactly what was sent: also the grandparents, which a new reading changes under a form the
  // handler has begun, the view, and the readings, which the API compares too (Codex 2026-12-29).
  const version = JSON.stringify([
    edits,
    asRead,
    grandparents,
    effective,
    buying,
    buying && [bought?.id, bought?.herd],
    latest,
    hers,
  ]);
  /**
   * What the paper has in a row and where that is from, for the question, the letters and the save alike: the box;
   * for a grandparent the handler has not typed the sender's or the reading's number, quoted as read when that has
   * another shape, with the name beside it; and what was read when the box is empty.
   */
  const onPaper = (
    key: RowKey,
    typed: string,
  ): { typed: string; source: Question["source"] } => {
    const gp = key as keyof Grandparents;
    if (!GRANDPARENTS.has(key) || typedIn[gp])
      return { typed, source: "paper" };
    const photo = reading?.fields[key];
    const her = {
      text: hers.fields[key]?.read,
      name: (doc.transcription?.[key] as { namn?: string } | undefined)?.namn,
    };
    const differing = (field?: ProposedField) =>
      field?.source === "avviker" &&
      !!field.read &&
      numberRead(field, comparedLetter) !== String(field.registry ?? "");
    // with an empty box, the one that differs is why the row is asked about
    const fromHer = typed
      ? !(key in typedIn) && !!written?.[gp]
      : !!her.text &&
        (!photo?.read ||
          (!differing(photo) &&
            differing(doc.transcription_proposal?.fields[key])));
    const text = fromHer
      ? typed || her.text
      : normalNumber(String(photo?.read ?? "")) && typed
        ? typed
        : photo?.read;
    const name = fromHer ? her.name : photo?.name;
    return {
      typed: [text, name].filter(Boolean).join(" "),
      source: fromHer ? "written" : text === typed ? "paper" : "read",
    };
  };
  // #787: a row where the sender and the reading do not say the same waits for the handler's choice. Its id holds both,
  // so that a new reading asks again; what the handler has typed is not asked about.
  const [chosen, setChosen] = useState<string[]>([]);
  // how many times the form has been filled anew: the table's first part starts over
  const [fills, setFills] = useState(0);
  const rowsTable = useRef<ReconcileHandle>(null);
  const theirs = doc.transcription_proposal ?? null;
  const wasRead = (field: ProposedField | undefined) =>
    !!field?.read || field?.source === "läst";
  const taken = (key: RowKey, field: ProposedField | undefined, text: string) =>
    (NUMBER_FIELDS.includes(key)
      ? numberRead(field, numberLetter)
      : key === "paper_certificate" && field?.value // "990 074" is no certificate number as it stands
        ? String(field.value)
        : takeRead(key, text, colors)) ??
    (field?.value != null ? String(field.value) : null);
  const hasChosen = (key: RowKey) =>
    chosen.some((c) => c.startsWith(`${key}|`));
  const isPending = (key: RowKey, id: string) =>
    !chosen.includes(id) && !(edited.includes(key) && !hasChosen(key));
  // `reading`: while the photo is read again, and if that fails, the last one still counts
  const sides: Sides[] = (
    buying || !reading || !theirs
      ? []
      : comparedEntries(theirs, reading, doc.transcription)
  ).flatMap(({ key, written, read, differs }) => {
    // a count or a parent filled in from the registry was not read
    if (!read || !wasRead(reading!.fields[key])) return [];
    const takeWritten = taken(key, theirs!.fields[key], written);
    const takeFromPhoto = taken(key, reading!.fields[key], read);
    if (
      takeWritten !== null &&
      takeFromPhoto !== null &&
      // a number left without its letter is the genebank's: M9003-2311 is not 9003-2311 in G
      ((!differs && !NUMBER_FIELDS.includes(key)) ||
        takeWritten === takeFromPhoto) &&
      // chosen, or filled in by itself, before the photo was read again, and now neither of them says it
      !(
        (hasChosen(key) || (own[key] && !edited.includes(key))) &&
        own[key] !== takeWritten &&
        own[key] !== takeFromPhoto
      )
    )
      return [];
    const id = `${key}|${written}|${read}`;
    // a click fills in what the box says: the number the server took it for, with what was written beside it
    const number = (take: string | null, said: string) => {
      if (!take || !NUMBER_FIELDS.includes(key)) return { text: said };
      const own = normalNumber(said) ?? normalNumber(numberLetter + said);
      return own === take ? { text: take } : { text: take, said };
    };
    const hersIs = number(takeWritten, written);
    const itsIs = number(takeFromPhoto, read);
    return [
      {
        key,
        id,
        written: hersIs.text,
        read: itsIs.text,
        saidWritten: hersIs.said,
        saidRead: itsIs.said,
        takeWritten,
        takeRead: takeFromPhoto,
        pending: isPending(key, id),
      },
    ];
  });
  // A grandparent is only compared, so the two are chosen between where the one the form has is Stamboken's: where it
  // is not, the row is a question already. Not known when the comparison failed: then chosen between all the same.
  for (const key of ["farfar", "farmor", "morfar", "mormor"] as const) {
    const { sender, reading: photo } = grandparentsBy;
    if (buying || !reading || !sender[key] || !photo[key]) continue;
    if (
      sender[key] === photo[key] &&
      !(hasChosen(key) && grandparents[key] !== photo[key])
    )
      continue;
    const id = `${key}|${sender[key]}|${photo[key]}`;
    const compared = answer?.version === version || !failed;
    // a choice already made can be changed, also when it became a question
    if (
      compared &&
      !chosen.includes(id) &&
      last?.rows[key]?.status !== "stammer"
    )
      continue;
    sides.push({
      key,
      id,
      written: sender[key],
      read: photo[key],
      takeWritten: sender[key],
      takeRead: photo[key],
      pending: isPending(key, id),
    });
  }
  const unchosen = sides.filter((s) => s.pending);
  /** Typed by hand: no longer a choice between the two. */
  const type = (key: RowKey, value: string, id?: string) => {
    // an answer about the number or a count is for what the box had then, not for when the same is typed once more;
    // a count Stamboken has lost since is still held back (heldAnswers)
    if (
      key === "paper_number" ||
      (effective === "ny_kanin" &&
        COUNTS.includes(key) &&
        last?.rows[key]?.registry != null)
    )
      setAnswers((all) => all.filter((a) => a.key !== key));
    setChosen((all) => [
      ...all.filter((c) => !c.startsWith(`${key}|`)),
      ...(id ? [id] : []),
    ]);
    set(key, value);
  };
  /** The sender's, before the photo is read: a reading that says something else asks. */
  const takeHers = (key: RowKey, value: string) => type(key, value, `${key}|`);
  const chooseOne = (row: Sides, value: string) => {
    type(row.key, value, row.id);
    if (row.key !== "paper_number") return;
    if (value === row.takeWritten) goTo(theirs, reading);
    else if (value === row.takeRead) goTo(reading, theirs); // else neither's: typed, then Klar
  };
  // A rabbit picked or emptied by hand is never changed by what a source says.
  const rabbitPicked = mode === "pappersintyg" && edited.includes("individual");
  // One with a sale date typed for it is picked too (#726).
  const isAnother = (number: string) => {
    const mine = rabbitPicked
      ? own.individual.trim()
      : saleDate && (own.paper_number || saleFor);
    return !!mine && normalNumber(number) !== normalNumber(mine);
  };
  /** The number says which rabbit it is: one in Stamboken, or a new one. As when all of hers are used. */
  const goTo = (from: Proposal | null, other: Proposal | null) => {
    if (rabbitPicked) return;
    const rabbit = initialCertForm(from).individual;
    const others = initialCertForm(other).individual;
    if (!rabbit && (!others || own.individual !== others)) return;
    if (!modePicked) setModeState(initialSaveMode(from));
    setForm((f) => ({ ...f, individual: rabbit }));
  };
  /**
   * Puts in what the sources say, everywhere it is done for the handler: what the handler has typed, chosen or emptied
   * stays. A number that names another rabbit than the one picked by hand is left empty, so that it is asked for.
   */
  const putIn = (
    values: Partial<CertForm>,
    from: Proposal | null,
    /** An answer holds the number: it says which rabbit it is, as one typed by hand. */
    answeredNumber = false,
  ) => {
    const numbered = answeredNumber || edited.includes("paper_number");
    const stays = (key: string) =>
      key === "individual"
        ? rabbitPicked || numbered
        : edited.includes(key as RowKey);
    setVersion((v) => v + 1);
    setForm((f) => {
      const next = {
        ...f,
        ...Object.fromEntries(
          Object.entries(values).filter(([key]) => !stays(key)),
        ),
      };
      return !numbered && isAnother(next.paper_number)
        ? { ...next, paper_number: "" }
        : next;
    });
    if (from && !modePicked && !rabbitPicked && !numbered)
      setModeState(modeOf(from));
  };
  /** What the sender filled in, also empty where the register could not confirm it. */
  const sendersValues = (): Partial<CertForm> => {
    const written = initialCertForm(theirs);
    const keys = enteredKeys(doc.transcription);
    // the rabbit she names decides what is saved: a new rabbit, or the paper on one that exists
    if (keys.includes("paper_number")) keys.push("individual");
    return Object.fromEntries(keys.map((k) => [k, written[k]]));
  };
  /** The reading never has the free texts (#729): what is there stays. */
  const readingsValues = (p: Proposal): Partial<CertForm> =>
    Object.fromEntries(
      Object.entries(valuesOf(p)).filter(
        ([key]) => !(PAPER_TEXTS as readonly string[]).includes(key),
      ),
    );
  const fill = (p: Proposal) => {
    setFilledFrom("reading");
    setFilledWith(p);
    putIn(readingsValues(p), p);
  };
  if (latest && !touched && !filledWith) {
    fill(latest);
    setFills((n) => n + 1);
  }

  // The table's rows and checks, recomputed by the API from what is typed.
  // Server Actions run one at a time, so at most one recompute is in flight:
  // changes meanwhile ask once more, for the latest values, and an answer to
  // values since changed is dropped. While Spara saves nothing is asked, so
  // the save never waits behind a recompute it does not need. An answer shows
  // only for the version of the values it was asked for; until the current
  // one has its answer the table waits. A failed recompute, or one the
  // network rejected, shows the error line with "Försök igen"; the next change asks again too.
  // Spara waits until nothing mandatory is left, as in "Registrera kanin" (Jonas 2026-11-27).
  // No list to choose from: the fetch failed, or an item without a genebank has no number to tell it yet.
  const noList = mode === "ny_kanin" && colors.length === 0;
  const unfetched = colorsByLetter === undefined || colorsByLetter === null;
  // #602: a new rabbit whose number is another herd's, sent in for the item's herd (its buyer), is sold to it in the
  // same save.
  // as the save sends it: "g9001 2511" and "G9001–2511" are G9001-2511 (Codex 2026-12-18)
  const bornIn = (normalNumber(form.paper_number) ?? "").split("-")[0];
  const sellTo =
    mode === "ny_kanin" &&
    canBuy &&
    !doc.from_colleague &&
    buyer &&
    /^[A-Z]+\d+$/.test(bornIn) &&
    bornIn !== buyer.toUpperCase()
      ? buyer
      : null;
  // #879: a corrected copy counts when the original is gone; the handler says so, the photo is not asked about
  const [originalGone, setOriginalGone] = useState(false);
  const withSale = (payload: Record<string, unknown>) =>
    sellTo ? { ...payload, sale: { date: saleDate, buyer: sellTo } } : payload;
  const shown = answer?.version === version ? answer.result : null;
  const waiting = effective === "pappersintyg" && !shown;
  // Whom the rows, the letters and the answers are about. A new rabbit has only the paper's number: the one in its
  // box, else the one read, by the sender or off the photo as the form is filled. Unless the two agree the handler
  // chooses first when the box is empty: no letter goes to a herd on a guess (Codex 2026-12-29).
  const isNew = effective === "ny_kanin";
  const boxNumber = (isNew ? form.paper_number : form.individual).trim();
  const numbersRead = (
    [
      ["photo", reading?.fields.paper_number],
      [
        "sender",
        enteredKeys(doc.transcription).includes("paper_number")
          ? doc.transcription_proposal?.fields.paper_number
          : undefined,
      ],
    ] as const
  ).flatMap(([from, field]) =>
    field?.read ? [{ from, number: numberRead(field, numberLetter) }] : [],
  );
  const readNumber =
    numbersRead.find(
      ({ from }) =>
        from ===
        ((senders as RowKey[]).includes("paper_number") ? "sender" : "photo"),
    )?.number ?? "";
  const subject =
    normalNumber(boxNumber) ?? (boxNumber || (isNew ? readNumber : ""));
  // nor while the two are still to be chosen between, though the box is filled in
  const numberRow = sides.find((s) => s.key === "paper_number");
  const needsNumber =
    !!numberRow?.pending ||
    (isNew &&
      (!normalNumber(subject) ||
        (!boxNumber &&
          (numbersRead.length < 2 ||
            numbersRead[0].number !== numbersRead[1].number))));
  const comparedAs = isNew
    ? subject
    : `${subject}#${last?.rows.eye_color?.rabbit ?? last?.rows.name?.rabbit ?? ""}`;
  // the open letter: the question about the rows with Vet inte, or that the paper needs correcting
  const [asking, setAsking] = useState<"ask" | "tell" | "kits" | null>(null);
  const [letterGone, setLetterGone] = useState(false);
  // why the letter was not sent: the rabbit has moved, so the rows are compared again
  const [notSent, setNotSent] = useState<string | null>(null);
  const openLetter = (kind: "ask" | "tell" | "kits") => {
    setAsking(kind);
    setLetterGone(false);
    setNotSent(null);
  };
  // A new rabbit's counts are its litter's (#787): an answer about one holds for another number, not for another litter.
  const litter = [
    normalNumber(form.mother) ?? form.mother,
    normalNumber(form.father) ?? form.father,
    form.birth_date,
  ].join("/");
  // In Ny kanin only the parents of a mother or father who is in Stamboken, and the counts its litter has (#787): the
  // other rows have their own checks.
  const kin = differingRows(last, { ...form, ...grandparents }, comparedAs)
    .filter(({ key }) => {
      if (effective === "pappersintyg") return true;
      if (COUNTS.includes(key)) return last?.rows[key]?.value !== undefined;
      const parent = /^far/.test(key) ? "father" : "mother";
      return (
        GRANDPARENTS.has(key) &&
        !!last?.rows[key]?.known &&
        last.rows[parent]?.status === "stammer"
      );
    })
    .map((r) => ({
      ...r,
      ...(isNew && COUNTS.includes(r.key)
        ? { id: `${litter}${r.id.slice(comparedAs.length)}` }
        : {}),
      empty: !r.typed,
      ...onPaper(r.key, r.typed),
    }));
  // #874: a new rabbit's father or mother who is another than the one read, and one the breeder is asked about.
  const parentId = (key: RowKey, asks: ReadAs[], number: string) =>
    `${comparedAs}|${key}|${asks.map((a) => a.number).join("+")}|${number}`;
  const parents = (isNew ? (["father", "mother"] as const) : []).flatMap(
    (key): Question[] => {
      const row = last?.rows[key];
      const value = form[key].trim();
      const taken = row?.suggested?.rabbits.find((r) => r.number === value);
      // read again since, and nothing else is read now: what the handler saw on the paper stands
      const given = answers.find((a) => a.key === key && a.asks);
      const asks =
        row?.asks ??
        taken?.asks ??
        (given && given.answer !== "misread" ? given.asks : undefined);
      const base = { key, label: labelOf(key), registry: value, raw: value };
      // the letter aside, as the API: one only, for GX1 is not G1
      const digits = (text: string) =>
        (normalNumber(text) ?? text).replace(/^[A-Z]/, "");
      if (asks?.length && value && digits(value) !== digits(asks[0].number)) {
        const id = parentId(key, asks, value);
        const paper = answers.find((a) => a.id === id)?.paper;
        const typed = paper ?? asks[0].number;
        const source = asks[0].from === "photo" ? "read" : "written";
        return [{ ...base, id, typed, source, asks, answer: null }];
      }
      // stays until the handler says who it is, also when no one is suggested any more
      return given?.answer === "ask" && given.asks?.length
        ? [
            {
              ...base,
              id: given.id,
              typed: given.asks[0].number,
              source: "paper",
              askWho: true,
              answer: null,
            },
          ]
        : [];
    },
  );
  // #787: a new rabbit's number that is not its litter's, asked about for the number it was compared with.
  const conflict = isNew ? last?.rows.paper_number?.conflict : undefined;
  const numberAsked: Question[] =
    conflict?.stamboken_number &&
    last?.rows.paper_number?.typed === form.paper_number.trim()
      ? [
          {
            key: "paper_number",
            label: "Individnummer",
            typed: normalNumber(form.paper_number) ?? conflict.paper_number,
            registry: conflict.stamboken_number,
            raw: conflict.stamboken_number,
            // with what is wrong: something more that is wrong is another question
            id: `${comparedAs}|paper_number|${conflict.stamboken_number}|${conflict.conflicts.map((c) => c.kind).join("+")}`,
            source: "paper",
            conflict,
            answer: null,
          },
        ]
      : [];
  const [paperRight, setPaperRight] = useState<NumberCheck | null>(null);
  const differs: (Omit<Question, "answer"> & { empty?: boolean })[] = [
    ...numberAsked,
    ...parents,
    ...kin,
  ];
  // A name Stamboken has none of locks nothing and is offered by itself.
  const [nameId, setNameId] = useState<string | null>(null);
  const answerOf = (r: (typeof differs)[number]): Answer | null => {
    // what the paper has is not said yet, so nothing can be answered or written about it
    if (unchosen.some((s) => s.key === r.key)) return null;
    const given = answers.find((a) => a.id === r.id);
    // "Klicka på det som står på fotot" and the sender's was clicked: the photo was misread
    if (!given && r.asks) {
      const side = sides.find((s) => s.key === r.key);
      return side?.takeWritten === r.registry &&
        chosen.includes(side.id) &&
        // that photo, as read then, and not since a corrected certificate was asked for
        side.takeRead === r.asks[0].number &&
        // nor once the handler has answered: a click says less than an answer
        !answers.some((a) => a.key === r.key && a.asks) &&
        !doc.new_paper_asked
        ? "misread"
        : null;
    }
    const row = last?.rows[r.key];
    if (given?.answer === "change")
      // #701, #729: the rabbit page's right; a number that has passed to another rabbit asks again
      return writes && row?.may_change && given.rabbit === row.rabbit
        ? "change"
        : null;
    // #832: given before the breeder was asked to correct this very paper, "the photo was misread" is asked again
    if (
      given?.answer === "misread" &&
      (given.letter ?? null) !== (doc.new_paper_asked ?? null)
    )
      return null;
    return given?.answer ?? null;
  };
  // #787: until the handler has said which number is right, a letter would name the one that may be misread
  const numberOpen = numberAsked.some((r) => !answerOf(r));
  const rowsWith = (...wanted: (Answer | null)[]) =>
    differs.filter((r) => wanted.includes(answerOf(r)));
  const changeRows = rowsWith("change");
  const keptNow = rowsWith("misread", "wrong");
  const wrongNow = rowsWith("wrong");
  const readRows = keptNow.filter((r) => r.asks);
  const keptKin = keptNow.filter((r) => !r.asks && !r.conflict);
  const misreadRows = rowsWith("misread")
    .filter((r) => !r.asks)
    .map((r) => r.key)
    .join(",");
  const askRows = rowsWith("ask");
  const locked = rowsWith(null, "ask");
  const nameRow = last?.rows.name;
  const typedName = form.name.trim();
  const newName =
    writes &&
    typedName &&
    nameRow?.status === "ingen" &&
    !nameRow.registry &&
    nameRow.may_change
      ? typedName
      : null;
  const nameKey = `${form.individual.trim()}|${newName}|${nameRow?.rabbit}`;
  const naming = !!newName && nameId === nameKey;
  // field -> the registry's value the handler saw
  const changed: Record<string, string> = {
    ...(naming ? { name: "" } : {}),
    ...Object.fromEntries(changeRows.map((r) => [r.key, r.raw])),
  };
  const changedKeys = JSON.stringify(changed);
  // The rows kept, with the registry value seen: a value changed since is refused by the API.
  // A free text kept stays kept after another has cleared it: the API then refuses, and the typed text is not
  // written over the handler's "Stamboken is right" (#729). A count likewise while the registry has none: one made
  // preliminary since must not be confirmed from the paper the handler set aside. A count that now agrees is let go.
  const heldAnswers = (
    [...PAPER_TEXTS, "litter_size", "litter_size6w"] as const
  )
    .filter(
      (key) =>
        !differs.some((r) => r.key === key) &&
        ((PAPER_TEXTS as readonly string[]).includes(key) ||
          last?.rows[key]?.registry == null),
    )
    .flatMap((key) => {
      // whichever rabbit has the number now: the API refuses another than the one first compared (compared_rabbit)
      const row = `|${key}|${form[key].trim()}|`;
      const id = answers.findLast(
        (a) =>
          (a.answer === "misread" || a.answer === "wrong") &&
          a.id.startsWith(isNew ? `${litter}|` : `${subject}#`) &&
          a.id.includes(row),
      )?.id;
      return id
        ? [{ id, row: [key, id.slice(id.indexOf(row) + row.length)] }]
        : [];
    });
  // The form is filled anew: only what holds now is kept, so that no answer once given to a value that comes back is
  // taken up again.
  const dropOldAnswers = () => {
    const now = new Set([...differs, ...heldAnswers].map(({ id }) => id));
    setAnswers((all) => all.filter((a) => now.has(a.id)));
  };
  // #787: the photo was read again under a form already filled. What no one has touched follows the sources, and
  // an answer about what the paper says stays with the value it was given for, until the handler changes it (#832).
  if (
    latest &&
    filledWith &&
    !(buying && touched) &&
    JSON.stringify(latest) !== JSON.stringify(filledWith)
  ) {
    const now = { ...own, ...ownGrandparents } as CertForm & Grandparents;
    const said = [...DATA_ROWS, "paper_number" as const].flatMap((key) => {
      const last = answers.findLast(
        (a) =>
          a.key === key &&
          // the new reading may give a new rabbit another number: the value stays, and is asked about for that one
          (isNew || a.id.startsWith(`${comparedAs}|`)),
      );
      return last?.value &&
        (last.answer === "wrong" || last.answer === "change") &&
        (!edited.includes(key) || now[key] === last.value)
        ? [last]
        : [];
    });
    const isSaid = (key: string) => said.some((a) => a.key === key);
    const written = filledFrom === "transcription" ? sendersValues() : {};
    const values = { ...readingsValues(latest), ...written };
    putIn(
      Object.fromEntries(
        Object.entries(values).filter(([key]) => !isSaid(key)),
      ),
      "individual" in written ? theirs : latest,
      isSaid("paper_number"),
    );
    for (const { key, value } of said)
      if (GRANDPARENTS.has(key))
        setOwnGrandparents((all) => ({ ...all, [key]: value }));
      else setForm((f) => ({ ...f, [key]: value }));
    if (said.length) {
      setEdited((all) => [
        ...all.filter((k) => !isSaid(k)),
        ...said.map((a) => a.key),
      ]);
      setChosen((all) => all.filter((c) => !isSaid(c.split("|")[0])));
    }
    setFilledWith(latest);
    if (!touched && !answers.length) setFills((n) => n + 1);
  }
  const keptRows = Object.fromEntries([
    ...heldAnswers.map(({ row }) => row),
    ...keptKin.map((r) => [r.key, r.raw]),
  ]);
  const parentsRead = Object.fromEntries(
    readRows.map((r) => [r.key, { read: r.typed, answer: answerOf(r) }]),
  );
  // The rabbit first compared for this number: the free texts are filled in on that one only, also after a refusal
  // asks again and the number has passed to another (#729).
  const comparedNumber = form.individual.trim();
  const comparedId = shown?.rows.eye_color?.rabbit;
  const [first, setFirst] = useState<{ number: string; id: unknown } | null>(
    null,
  );
  if (writes && comparedId != null && first?.number !== comparedNumber)
    setFirst({ number: comparedNumber, id: comparedId });
  const mayBeCopy = !!wrongBefore && !doc.paper_waits && !wrongNow.length;
  const keptKeys = JSON.stringify([
    keptRows,
    wrongNow.map((r) => r.key),
    parentsRead,
  ]);
  const comparedRows = (values: Record<string, string>) =>
    Object.fromEntries(
      DATA_ROWS.map((key) => [key, (values[key] ?? "").trim()]),
    );
  const wrongKin = keptKin
    .filter((r) => answerOf(r) === "wrong")
    .map((r) => r.key);
  const paperWrong = wrongKin.length ? { paper_wrong: wrongKin } : {};
  // #787: the number is wrong on the paper: as the same answer in NumberConflictDialog
  const wrongNumber = wrongNow.find((r) => r.conflict);
  const resolution: NumberResolution | undefined = wrongNumber && {
    expected_number: wrongNumber.registry,
    choice: "use_stamboken_number",
    kinds: wrongNumber.conflict!.conflicts.map((c) => c.kind),
  };
  const resolved = JSON.stringify(resolution);
  const skiljerBody = (values: Record<string, string>) =>
    effective === "pappersintyg"
      ? {
          compared: comparedRows(values),
          registry_kept: keptRows,
          ...paperWrong,
          // the free texts are filled in on this rabbit only (#729)
          compared_rabbit:
            first?.number === comparedNumber
              ? first.id
              : last?.rows.eye_color?.rabbit,
          ...(changedKeys !== "{}"
            ? {
                registry_changed: {
                  ...changed,
                  // the rows carry the same rabbit
                  rabbit: last?.rows[changeRows[0]?.key ?? "name"]?.rabbit,
                },
              }
            : {}),
        }
      : {
          compared: comparedRows(values),
          registry_kept: keptRows,
          ...paperWrong,
          ...(readRows.length ? { parents_read: parentsRead } : {}),
        };
  const SAYS = {
    paper: "på intyget",
    written: "i avskriften står",
    read: "tolkningen av fotot läste",
  };
  const quoted = (r: (typeof differs)[number]) =>
    `${SAYS[r.source]} ${r.typed}`;
  // #880: the same rabbit in two boxes, once it is settled what the other box says
  const copied = (r: (typeof differs)[number]) => {
    const sameAs = last?.rows[r.key]?.advice?.same_as;
    return sameAs &&
      !unchosen.some((s) => labelOf(s.key).toLowerCase() === sameAs)
      ? copiedLine(
          { ...r, paper: r.typed, sameAs },
          r.source === "paper" ? undefined : SAYS[r.source],
        )
      : null;
  };
  // the year the number carries (#763), under the birth date
  const tipOf = (key: RowKey) => last?.rows[key]?.tip;
  const withTip = (line: string, key: RowKey) =>
    tipOf(key) ? `${line}. ${tipOf(key)}` : line;
  // #869: where the paper may have another father or mother, the breeder is asked who it is, never told who fits
  const mayBeAnother = (r: (typeof differs)[number]) =>
    !!r.askWho || last?.rows[r.key]?.advice?.kind === "foralder";
  const named = (rows: typeof differs) =>
    listed(rows.map((r) => THE[r.key] ?? r.label.toLowerCase()));
  const askWho = askRows.filter(mayBeAnother);
  const askWhat = askRows.filter((r) => !mayBeAnother(r));
  const draft = [
    // the rabbit's right number, and what its paper has instead (#787)
    `Hej! Vi lägger in pappersintyget för ${wrongNumber?.registry ?? subject} i Stamboken. Intyget och Stamboken skiljer sig åt:`,
    ...(wrongNumber
      ? [
          `- ${wrongNumber.label}: ${quoted(wrongNumber)}, rätt är ${wrongNumber.registry}`,
        ]
      : []),
    ...askRows.map((r) =>
      r.askWho
        ? `- ${r.label}: på intyget står ${r.typed}. Det stämmer inte med Stamboken.`
        : (copied(r) ??
          withTip(
            `- ${r.label}: ${quoted(r)}, i Stamboken ${r.registry}`,
            r.key,
          )),
    ),
    ...(askWho.length
      ? [
          whoIs(
            askWho.map((r) =>
              r.askWho ? { key: r.key === "father" ? "far" : "mor" } : r,
            ),
            askWhat.length > 0,
          ),
        ]
      : []),
    ...(askWhat.length
      ? [
          `Vilket är rätt${askWho.length || wrongNumber ? ` för ${named(askWhat)}` : ""}? Kontrollera hela intyget. Är det fel: rätta samma papper och svara på det här mejlet med ett nytt foto. Är Stamboken fel: skriv vad som är rätt.`,
        ]
      : []),
  ].join("\n");
  // as the compared rabbit's herd: the breeder is the holder of the herd in its number
  const comparedHerd = (normalNumber(subject) ?? "").split("-")[0];
  const breederHerd = /^[A-Z]+\d+$/.test(comparedHerd) ? comparedHerd : null;
  // Only to the herd the API says has the rabbit, never a guess from the number. A new rabbit is saved first, sold or
  // not, and the letter is then PaperWaits' (#870).
  const tellHerd = isNew ? null : (last?.holder ?? null);
  const wrongPaper = `Hej! Pappersintyget för ${subject} har fel uppgifter och behöver rättas`;
  const fixDraft = `${wrongPaper}:\n${wrongNow
    .map(
      // no right value to give where Stamboken has none; a number only when it names a rabbit (not voided)
      (r) => {
        const right = NUMBER_FIELDS.includes(r.key) || GRANDPARENTS.has(r.key);
        const known = right ? !!last?.rows[r.key]?.link : r.raw !== "";
        return (
          copied(r) ??
          withTip(
            `- ${r.label}: ${quoted(r)}${known ? `, rätt är ${r.registry}` : ""}`,
            r.key,
          )
        );
      },
    )
    .join("\n")}\n${SEND_CORRECTED}`; // #870: the case waits for it once saved
  const wrongWho = wrongNow.filter(mayBeAnother);
  const wrongPlain = wrongNow.filter((r) => !mayBeAnother(r));
  // The open letter follows the rows, once they are compared and the rabbit's number is known: AskBreeder writes an
  // untouched text anew, and asks before it replaces the handler's own.
  const closedLine = useRef<HTMLParagraphElement>(null);
  // a button that went away gives its focus to the line that says why, here and below
  useEffect(() => {
    if (letterGone) focusIfLost(closedLine.current);
  }, [letterGone]);
  const [letterOwn, setLetterOwn] = useState(false);
  // Hoppa över with a letter the handler has written in asks first: another click takes the text away
  const [skipAsked, setSkipAsked] = useState(false);
  if (skipAsked && !letterOwn) setSkipAsked(false);
  const [letterNow, setLetterNow] = useState<{
    text: string | null;
    herd: string | null;
  } | null>(null);
  if (!asking && letterNow) setLetterNow(null);
  // #869: the advice, and so the letter, is for the rows said to be misread when it was asked for
  const advised = !!shown && answer?.misread === misreadRows;
  if (asking && shown && !needsNumber && !numberOpen) {
    const [text, herd] =
      asking === "ask"
        ? [askRows.length ? draft : null, breederHerd]
        : asking === "kits"
          ? [
              deadUnsure && markDead.offer?.rows
                ? whichIsDead(subject, markDead.offer)
                : null,
              breederHerd,
            ]
          : [
              wrongNow.length && tellHerd && !last?.sold ? fixDraft : null, // #879: written once it is saved
              tellHerd,
            ];
    // it opens at once, held until the advice is there, and closes at once with nothing left to ask
    if (
      (advised || text === null || !letterNow) &&
      (letterNow?.text !== text || letterNow?.herd !== herd)
    )
      setLetterNow({ text, herd });
  }
  const blockedBy = locked.length
    ? `Vad som gäller för ${listed(locked.map((r) => r.label.toLowerCase()))}`
    : null;
  const questions = differs.map((r) => ({
    ...r,
    answer: answerOf(r),
    tip: tipOf(r.key),
    mayChange:
      writes && isWritable(r.key) ? !!last?.rows[r.key]?.may_change : undefined,
  }));
  const missing = missingRows(
    effective,
    withKept({ ...form, ...grandparents }, questions),
    colors,
  );
  // #870: what was wrong on the last certificate is not saved unread
  const compared = comparedRows({ ...form, ...grandparents });
  const unreadWrong = DATA_ROWS.filter(
    (key) =>
      writes &&
      wrongBefore.split(",").includes(key) &&
      !String(compared[key] ?? "").trim(),
  );
  const lacking = [
    // a row that is asked about is named once, with its question
    ...missing.filter((l) => !locked.some((r) => labelOf(r.key) === l)),
    ...unreadWrong.map(labelOf).filter((l) => !missing.includes(l)),
    ...unchosen.map((s) => labelOf(s.key)).filter((l) => !missing.includes(l)),
    ...(blockedBy ? [blockedBy] : []),
    ...(letterOwn ? [t("queueDetail.ask.unsent")] : []),
    ...(sellTo && !saleDate ? ["Säljdatum"] : []),
  ];
  // With nothing left to fill in, the same recompute also runs the save and
  // rolls it back (…/provspara), so "När du sparar" says what Spara writes.
  const complete = canSave && lacking.length === 0 && !waiting;
  // A new rabbit: what the save wants answered is known once the values are compared (#787), and an answer is for the
  // ones it was given for. When they cannot be compared the save itself asks.
  const weighed = JSON.stringify([
    effective,
    latest,
    theirs,
    form.paper_number.trim(),
    litter,
    form.litter_size,
    form.litter_size6w,
    grandparents,
  ]);
  const comparing = isNew && answer?.weighed !== weighed && !failed;

  const typed = useRef({
    version: "",
    deadAbout: "",
    weighed: "",
    resolved: undefined as string | undefined,
    values: {} as Record<string, string>,
    payload: null as Record<string, unknown> | null,
  });
  const inFlight = useRef(false);
  const saving = useRef(false);
  const dirty = useRef(false);
  const ask = useCallback(async () => {
    if (inFlight.current || saving.current) {
      dirty.current = true;
      return;
    }
    inFlight.current = true;
    let sent = typed.current;
    let result: Reconciliation | null = null;
    let trial: TrialSave | null | undefined;
    try {
      do {
        dirty.current = false;
        sent = typed.current;
        trial = undefined;
        try {
          result = await reconcileDocument(itemId, doc.id, sent.values, env);
        } catch {
          result = null; // the request never reached the API
        }
        // The trial takes the save's locks: never beside a save, nor for values already changed. One skipped for a
        // save is asked again if the save is refused (onSave), and the trial shown meanwhile stays.
        if (result && sent.payload && saving.current) dirty.current = true;
        else if (result && sent.payload && sent === typed.current) {
          try {
            trial = await trySave(
              itemId,
              doc.id,
              // #870: the comparison it is shown with, which may be the first
              { ...sent.payload, seen_wrong_before: result.wrong_before },
              env,
            );
          } catch {
            trial = null;
          }
        }
      } while (dirty.current && !saving.current);
    } finally {
      inFlight.current = false;
    }
    if (dirty.current) return; // asked again once the save is done
    setFailed(result === null);
    if (!result) setAgain(null);
    // a choice made while the trial was out: its plan is not for what is shown now
    if (sent !== typed.current) trial = undefined;
    // a trial refused for another reason, as the number's dialog, never came to the kullista: what was told stands
    if (trial && !trial.busy && (trial.mark_dead || !trial.refused))
      setTold({ about: sent.deadAbout, offer: trial.mark_dead ?? null });
    if (result)
      setAnswer({
        version: sent.version,
        weighed: sent.weighed,
        resolved: sent.resolved,
        misread: sent.values.misread,
        result,
        trial,
      });
  }, [itemId, doc.id, env, setTold]);
  useEffect(() => {
    typed.current = {
      version,
      deadAbout,
      weighed,
      resolved,
      values: {
        mode: effective,
        ...form,
        ...grandparents,
        ...(buying ? { buying: "true" } : {}),
        misread: misreadRows, // #869: the advice on the other rows counts them as Stamboken has them
      },
      payload:
        complete && !buying
          ? {
              ...asMatched(buildSavePayload(mode, form, resolution, rex)),
              seen_undo: doc.registration_undone?.id, // #803
              seen_new_paper_asked: doc.new_paper_asked, // #832
              seen_wrong: doc.paper_waits?.event, // #870
              ...skiljerBody({ ...form, ...grandparents }),
              ...(sellTo ? { sale: { date: saleDate, buyer: sellTo } } : {}),
              ...markDead.body,
            }
          : null,
    };
    const timer = setTimeout(ask, RECOMPUTE_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    version,
    mode,
    effective,
    buying,
    misreadRows,
    keptKeys, // skiljerBody reads these two
    changedKeys,
    form,
    grandparents,
    latest,
    ask,
    complete,
    weighed,
    resolved,
    rex,
    sellTo,
    saleDate,
  ]);
  const compareLine = useRef<HTMLParagraphElement>(null);
  const compareDone = !failed && !!shown && again === edits;
  useEffect(() => {
    if (compareDone) focusIfLost(compareLine.current);
  }, [compareDone]);
  // Köpt kanin has no trial save: an answer that still holds is all it needs
  const mayRetry = failed && !(buying && shown);
  // the line stays in the page, empty, so that the focus it took is not lost when the form compares once more
  const compareStatus = (
    <div className={mayRetry || compareDone ? styles.row : undefined}>
      <p role="status" className={styles.muted} ref={compareLine} tabIndex={-1}>
        {mayRetry
          ? t("queueDetail.compare.failed")
          : compareDone && t("queueDetail.compare.done")}
      </p>
      {mayRetry && (
        <button
          type="button"
          className="sb-btn sb-btn-secondary sb-btn-sm"
          aria-disabled={again === edits}
          onClick={() => {
            if (again === edits) return;
            setAgain(edits);
            void ask(); // the same version: an answer that still holds stays
          }}
        >
          {t(`queueDetail.compare.${again === edits ? "asking" : "again"}`)}
        </button>
      )}
    </div>
  );
  const trial =
    answer?.version === version && answer.resolved === resolved
      ? answer.trial
      : undefined;
  // #762: before everything is answered the trial cannot be run (…/provspara refuses): "När du sparar" then says
  // what is left, and what the table already knows is added.
  const adds =
    shown?.checks.filter((c) => c.adds).map((c) => c.text) ?? ([] as string[]);
  const left = rowsWith(null).length
    ? `Svara först på vad som gäller för ${named(rowsWith(null))}.`
    : askRows.length
      ? `Du har svarat Vet inte om ${named(askRows)}. Byt svar när du vet vad som gäller.`
      : lacking.length
        ? `Fyll först i: ${lacking.map((l) => l.toLowerCase()).join(", ")}.`
        : null;
  const early =
    canSave &&
    !complete &&
    (effective === "pappersintyg" || locked.length > 0) &&
    !waiting &&
    left
      ? locked.length || adds.length
        ? [left, ...adds]
        : null
      : null;

  const fillWritten = () => {
    // only the rows the sender filled in; the rest of the form stays
    const values = sendersValues();
    dropOldAnswers();
    setTouched(true);
    setFilledFrom("transcription");
    putIn(values, "individual" in values ? theirs : null);
  };
  const senderWrote = (onFill?: () => void) =>
    (doc.transcription_proposal || senderNote) && (
      <TranscriptionNote
        proposal={doc.transcription_proposal ?? null}
        raw={doc.transcription}
        note={senderNote}
        reading={latest}
        answered={answeredRows((doc.transcription ?? {}) as Reading)}
        grandparents={["farfar", "farmor", "morfar", "mormor"].some(
          (key) => doc.transcription?.[key],
        )}
        filled={!!onFill && filledFrom === "transcription"}
        bulk={sides.length > 0}
        filledRef={takeFocus}
        inBox={
          filledFrom === "transcription"
            ? DATA_ROWS.filter((key) => form[key as keyof CertForm])
            : []
        }
        onFill={
          onFill &&
          (() => {
            focusFilled.current = true;
            setFills((n) => n + 1);
            onFill();
          })
        }
      />
    );
  // #808: the table explains only what the form holds, so what the image reading says of the litter is shown
  // until the table says the same or the handler has changed what it is about.
  const fromPhoto = initialCertForm(latest);
  const told = [
    ...(shown?.checks ?? []),
    ...(doc.transcription_proposal?.checks ?? []),
  ].map((c) => sameSaid(c.text));
  const explained =
    latest &&
    (["paper_number", "birth_date", "mother", "father"] as const).every(
      (key) => !own[key] || own[key] === fromPhoto[key],
    )
      ? latest.checks.filter(
          (c) => c.explains && !told.includes(sameSaid(c.text)),
        )
      : [];
  const header = (
    <div className={styles.formHead}>
      <h2 className={styles.cardTitle}>Det intyget visar</h2>
      {onRoutine && (
        <FormRoutine
          routine={savedOn ? "fel" : buying ? "kopt" : mode}
          onChange={onRoutine}
        />
      )}
      {doc.interpretation_status === "vantar" && (
        <p className={styles.muted}>
          Fotot tolkas. Det inlästa kommer om några minuter; ladda om sidan då.
        </p>
      )}
      {doc.interpretation_status === "misslyckad" && (
        <p className={styles.muted}>
          Fotot gick inte att tolka. Skriv av fälten, eller vrid fotot rätt och
          klicka Tolka igen.
        </p>
      )}
      {doc.interpretation_status === "for_litet" && (
        <p className={styles.muted}>
          Fotot är för litet för att tolkas av sig självt.
          {canSave &&
            " Be uppfödaren om ett större foto, skriv av fälten, eller klicka Tolka igen för att tolka det ändå."}
        </p>
      )}
      {latest &&
        (!filledWith || filledFrom === "transcription") &&
        !buying &&
        sides.length === 0 && (
          <p className={styles.note}>
            Bildtolkningen har läst fotot.{" "}
            <button
              type="button"
              className="sb-btn sb-btn-secondary sb-btn-sm"
              onClick={() => {
                focusFilled.current = true;
                setFills((n) => n + 1);
                dropOldAnswers();
                fill(latest);
              }}
            >
              Fyll i det inlästa
            </button>
          </p>
        )}
      {!buying && senderWrote(fillWritten)}
      {latest && filledWith && filledFrom === "reading" && !buying && (
        <p className={styles.note} ref={takeFocus} tabIndex={-1}>
          {writes
            ? "Jämför varje rad med fotot innan du sparar, och rätta det som är fel läst. Rader där tolkningen var osäker är tomma: skriv av dem från fotot."
            : "Jämför varje rad med fotot innan du sparar. Är en rad tom var tolkningen osäker, eller så avviker pappret från registret: skriv av den från fotot."}
        </p>
      )}
      {!savedOn && (
        <div
          className={`${styles.segment}`}
          role="group"
          aria-label="Vad ska sparas"
        >
          {(
            [
              ["ny_kanin", "Ny kanin"],
              ["pappersintyg", "Pappersintyg på en kanin som finns"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              className="sb-btn sb-btn-secondary sb-btn-sm"
              aria-pressed={!buying && mode === value}
              onClick={() => {
                setChoice(false);
                setMode(value);
              }}
            >
              {label}
            </button>
          ))}
          {canBuy && (
            <button
              type="button"
              className="sb-btn sb-btn-secondary sb-btn-sm"
              aria-pressed={buying}
              onClick={() => setChoice(true)}
            >
              Köpt kanin
            </button>
          )}
        </div>
      )}
    </div>
  );
  const dropTrial = () => setAnswer((a) => a && { ...a, trial: undefined });
  const tell =
    askBreeder &&
    shown &&
    !isNew &&
    !buying &&
    !last?.sold &&
    (tellHerd || needsNumber)
      ? () => openLetter("tell")
      : undefined;
  const senderSays =
    doc.transcription_proposal || doc.transcription
      ? (key: RowKey) => {
          if (GRANDPARENTS.has(key)) {
            const box = doc.transcription?.[key] as
              | { namn?: string }
              | undefined;
            return [hers.fields[key]?.read, box?.namn]
              .filter(Boolean)
              .join(" ");
          }
          if (!(enteredKeys(doc.transcription) as RowKey[]).includes(key))
            return "";
          const field = theirs?.fields[key];
          return String(
            field?.read ??
              field?.value ??
              rawText(doc.transcription, key as keyof CertForm),
          );
        }
      : null;
  /** What the table asks and shows, in both views. */
  const tableRows = {
    ref: rowsTable,
    onRow,
    questions,
    onSuggested: (
      key: "father" | "mother",
      given: "misread" | "wrong" | "ask" | null,
      number = "",
      paper?: string,
    ) => {
      dropTrial();
      if (!given) {
        // the handler knows who it is after all
        setAnswers((all) =>
          all.filter((a) => a.key !== key || a.answer !== "ask"),
        );
        return;
      }
      const rabbits = last?.rows[key]?.suggested?.rabbits ?? [];
      const asks =
        (rabbits.find((r) => r.number === number) ?? rabbits[0])?.asks ?? [];
      const id = parentId(key, asks, number);
      if (number) type(key, number);
      setAnswers((all) => [
        ...all.filter((a) => a.key !== key),
        {
          id,
          key,
          value: number,
          answer: given,
          letter: doc.new_paper_asked,
          paper,
          asks,
        },
      ]);
    },
    onAnswer: (r: Question, given: Answer, paper?: string) => {
      setAnswers((all) => [
        // of a parent only the latest: an earlier one is not taken up when the same number is read once more
        ...all.filter((a) => a.id !== r.id && !(r.asks && a.key === r.key)),
        {
          id: r.id,
          key: r.key,
          value: { ...form, ...grandparents }[r.key],
          answer: given,
          rabbit: last?.rows[r.key]?.rabbit,
          letter: doc.new_paper_asked,
          paper,
          asks: r.asks,
        },
      ]);
      setLetterGone(false);
      setNotSent(null);
      dropTrial(); // "När du sparar" is asked again
    },
    onPaperRight: (r: Question) => {
      // an answer given before no longer holds: what is wrong is in Stamboken
      setAnswers((all) => all.filter((a) => a.key !== r.key));
      dropTrial();
      setPaperRight(r.conflict ?? null);
    },
    locked:
      buying && bought?.waiting
        ? bought.waiting.from_item
          ? ("sent" as const)
          : ("waiting" as const)
        : null,
    canEdit: (key: RowKey) => !buying || !GRANDPARENTS.has(key),
    canAsk: !!askBreeder,
    sides,
    senderSays,
    // only what was read: the proposal has counts and parents from the registry too
    readSays: reading
      ? (key: RowKey) => {
          const field = reading.fields[key];
          return wasRead(field)
            ? [field!.read ?? field!.value, field!.name]
                .filter(Boolean)
                .join(" ")
            : "";
        }
      : null,
    takes: (who: "sender" | "reading", key: RowKey, text: string) =>
      taken(key, (who === "sender" ? theirs : reading)?.fields[key], text),
    edited,
    reset: `${effective}|${fills}`,
  };
  /**
   * All that one of them has for the rows not chosen yet and for the empty fields: what the handler has typed or chosen
   * stays. An unsure reading takes a click of its own.
   */
  const rest = (who: "sender" | "reading") => {
    const from = who === "sender" ? theirs : latest;
    const now = { ...own, ...grandparents };
    const rows = unchosen.flatMap((row) => {
      const value = who === "sender" ? row.takeWritten : row.takeRead;
      return value === null ||
        (edited.includes(row.key) && now[row.key] !== value) ||
        (row.key === "paper_number" && isAnother(value)) ||
        (who === "reading" && reading?.fields[row.key]?.source === "osäker")
        ? []
        : [{ row, value }];
    });
    const has = initialCertForm(from);
    const empty = (
      who === "sender"
        ? enteredKeys(doc.transcription)
        : (Object.keys(has) as (keyof CertForm)[])
    ).flatMap((key) => {
      if (
        key === "individual" ||
        form[key] ||
        edited.includes(key) ||
        sides.some((s) => s.key === key)
      )
        return [];
      const value =
        who === "sender"
          ? taken(key, from?.fields[key], senderSays?.(key) ?? "")
          : has[key];
      return value && !(key === "paper_number" && isAnother(value))
        ? [{ key, value }]
        : [];
    });
    if (!sides.length || !(rows.length + empty.length)) return undefined;
    return () => {
      for (const { row, value } of rows) chooseOne(row, value);
      for (const { key, value } of empty) {
        takeHers(key, value);
        if (key === "paper_number")
          goTo(from, who === "sender" ? reading : theirs);
      }
    };
  };
  const bulk = { onWritten: rest("sender"), onRead: rest("reading") };
  const skiljer = (
    <SkiljerBox
      rows={questions}
      onEdit={(key) => rowsTable.current?.edit(key)}
      asking={asking === "ask"}
      onAsk={askBreeder && (() => openLetter("ask"))}
      telling={asking === "tell"}
      onTell={tell}
      tellTo={
        // its last certificate was wrong, and the API names its breeder, who may have sold it since (#870)
        (doc.paper_waits || wrongBefore) &&
        !!tellHerd &&
        tellHerd === breederHerd
          ? "breeder"
          : "holder"
      }
      sold={!buying && !isNew && !!last?.sold}
      numberOpen={numberOpen}
      numbers={
        needsNumber
          ? numbersRead.flatMap(({ from, number }) =>
              number ? [{ from, number }] : [],
            )
          : null
      }
      onNumber={(number) =>
        numberRow ? chooseOne(numberRow, number) : set("paper_number", number)
      }
      newName={newName}
      naming={naming}
      onName={() => {
        setNameId(nameKey);
        dropTrial();
      }}
      onUndoName={() => {
        setNameId(null);
        dropTrial();
      }}
    />
  );
  // the grandparents have a field once they differ, and keep it while the handler types; and where the last
  // certificate was wrong, read or not: it is not saved with that row empty (#870)
  const typedGrandparents = [...GRANDPARENTS].filter(
    (key) =>
      !buying &&
      (key in typedIn ||
        sides.some((s) => s.key === key) ||
        differs.some((r) => r.key === key) ||
        (unread as RowKey[]).includes(key) ||
        (writes && wrongBefore.split(",").includes(key))),
  );
  // the question to the breeder is a form: beside the one with Spara, not in it
  const heldRabbit = last?.rows.eye_color?.rabbit;
  const askForm = (
    <>
      {notSent && (
        <p role="alert" className={styles.note}>
          {notSent}
        </p>
      )}
      {asking &&
        letterNow &&
        askBreeder?.(
          letterNow.text,
          letterNow.herd,
          (gone = false) => {
            setAsking(null);
            setLetterGone(gone);
            if (!gone) setNotSent(null);
          },
          needsNumber
            ? t("queueDetail.ask.numberFirst")
            : numberOpen
              ? t("queueDetail.differs.numberFirst")
              : !advised && (!failed || t("queueDetail.ask.notCompared")),
          asking === "kits" ? "ask" : asking,
          setLetterOwn,
          asking === "tell" && heldRabbit != null
            ? {
                rabbit: heldRabbit,
                onRefused: (why) => {
                  setNotSent(why);
                  setVersion((v) => v + 1);
                },
              }
            : null,
          asking === "tell",
        )}
      {asking && !letterNow && failed && (
        <p role="status" className={styles.note}>
          {t("queueDetail.ask.notCompared")}
        </p>
      )}
      <p
        role="status"
        className={letterGone && !notSent ? styles.note : undefined}
        ref={closedLine}
        tabIndex={-1}
      >
        {letterGone && !notSent && t("queueDetail.ask.closed")}
      </p>
    </>
  );
  const skipButton = (
    <button
      type="button"
      className="sb-btn sb-btn-secondary"
      onClick={
        letterOwn && leavesOnSkip && !skipAsked
          ? () => setSkipAsked(true)
          : onSkip
      }
    >
      {skipAsked ? t("queueDetail.ask.skipAnyway") : "Hoppa över"}
    </button>
  );
  const skipQuestion = skipAsked && (
    <p role="alert">{t("queueDetail.ask.skipAsks")}</p>
  );
  const saleRead = String(
    readOf("individual") ?? readOf("paper_certificate") ?? "",
  );

  if (buying)
    return (
      <>
        <section className={styles.card} aria-label="Det intyget visar">
          {header}
          {senderWrote()}
          {doc.transcription && (
            // the answers are in the note above
            <WrittenList
              reading={{ ...(doc.transcription as Reading), svar: undefined }}
            />
          )}
          {/* what the paper does not share with the registry: another rabbit's certificate, or misread */}
          {latest && (
            <ProposalChecks
              checks={latest.checks.filter((c) => c.ok === false)}
            />
          )}
          <ReconcileTable
            {...tableRows}
            idPrefix={fieldId}
            typedGrandparents={typedGrandparents}
            written={written}
            mode="pappersintyg"
            values={{ ...form, ...grandparents }}
            onChange={(key, value) => {
              setChoice(true); // an edit must not take the handler out of Köpt kanin
              set(key, value);
            }}
            letter={shownLetter}
            genebankLetter={genebankLetter}
            onLetter={(on) => setLetterOff(!on)}
            proposal={latest}
            answer={shown}
            waiting={!shown && !failed}
            colors={colors}
            errors={NO_ERRORS}
            onExisting={() => {}}
            fixed={["individual"]}
          />
          {compareStatus}
          {skiljer}
          <SaleRequestFromItem
            blocked={
              (failed && !shown && t("queueDetail.compare.first")) ||
              blockedBy ||
              (letterOwn ? t("queueDetail.ask.unsent") : null)
            }
            waiting={waiting}
            // #870: a sale carries no word that the certificate is wrong; a digital one is never saved as a paper's
            saveFirst={
              wrongNow.length &&
              !DIGITAL_FORMATS.includes(doc.cert_format ?? "")
                ? () => {
                    setChoice(false);
                    setMode("pappersintyg");
                  }
                : undefined
            }
            onRefused={() => setVersion((v) => v + 1)}
            extra={skiljerBody({ ...form, ...grandparents })}
            onFound={(found) => {
              setBought(found);
              // the table compares the rabbit the sale is for, or none
              const number = found?.number ?? "";
              if (number !== form.individual) {
                setVersion((v) => v + 1);
                setForm((f) => ({ ...f, individual: number }));
              }
            }}
            key={JSON.stringify([buyer, doc.held_elsewhere, saleRead])} // a refresh or a later reading starts over
            itemId={itemId}
            documentId={doc.id}
            held={doc.held_elsewhere ?? null}
            read={saleRead}
            buyer={buyer}
            canAsk={canAsk}
            canRetract={canRetract}
            signable={hasSellerBox(doc.cert_format)}
          />
          {!canAsk && lockNote}
          <div className={styles.row}>{skipButton}</div>
          {skipQuestion}
        </section>
        {/* in the same place as below: a letter being written stays when the handler changes view */}
        {askForm}
      </>
    );

  return (
    <>
      <RegisterFromCertificate
        mode={mode}
        form={form}
        onChange={set}
        rex={rex}
        colors={colors}
        lookup={noLookup}
        canSave={complete && !comparing && markDead.ready}
        submitLabel={
          sellTo ? "Spara kaninen och försäljningen" : "Spara och nästa"
        }
        conflictHint="Stämmer pappret? Lämna ärendet till genbanksansvarig."
        onSave={async (payload) => {
          saving.current = true;
          let res;
          try {
            res = await saveCertificate(
              itemId,
              doc.id,
              withSale({
                resolution, // the dialog's own goes before it
                ...asMatched(payload),
                seen_undo: doc.registration_undone?.id, // #803
                seen_new_paper_asked: doc.new_paper_asked, // #832
                seen_wrong: doc.paper_waits?.event, // #870
                seen_wrong_before: last?.wrong_before,
                original_gone: (mayBeCopy && originalGone) || undefined,
                ...markDead.body,
                ...skiljerBody({ ...form, ...grandparents }),
              }),
              env,
            );
          } finally {
            saving.current = false;
          }
          if (res.ok) onSaved(res.data.document);
          else {
            onRefused?.(res.problem.detail);
            setVersion((v) => v + 1); // the table and the plan may be stale: asked again, no letter meanwhile
            const told = markDeadOf(res.problem);
            if (told) {
              markDead.tell(told); // #931: saved before "När du sparar" had told it, or changed since
              const detail = `${told.text} Inget är sparat än. Läs under När du sparar och spara igen.`;
              return { ok: false, problem: { ...res.problem, detail } };
            }
          }
          return res;
        }}
        header={header}
        table={(errors) => (
          <>
            <ReconcileTable
              {...tableRows}
              onChoose={chooseOne}
              onTakeHers={takeHers}
              bulk={bulk}
              idPrefix={fieldId}
              typedGrandparents={typedGrandparents}
              written={written}
              mode={mode}
              values={{ ...form, ...grandparents }}
              onChange={type}
              letter={shownLetter}
              genebankLetter={genebankLetter}
              onLetter={(on) => setLetterOff(!on)}
              proposal={latest}
              answer={shown}
              waiting={!shown && !failed}
              colors={colors}
              errors={errors}
              onExisting={(number) => {
                setMode("pappersintyg");
                set("individual", number); // the button names this rabbit, whatever was there before
              }}
            />
            {mode === "ny_kanin" && (
              <CoatChoice
                rex={rex}
                onChange={(value) => {
                  setTouched(true);
                  setVersion((v) => v + 1); // the trial save sends it
                  setRex(value);
                }}
              />
            )}
          </>
        )}
        afterFields={
          <>
            {sellTo && (
              <fieldset className={styles.saleWith}>
                <legend>Försäljningen till {sellTo}</legend>
                <p className={styles.muted}>
                  Kaninen är född i {bornIn}. {sellTo} skickade in intyget, så
                  försäljningen till {sellTo} sparas tillsammans med kaninen.
                </p>
                <SaleDatePicker
                  value={saleDate}
                  onChange={(date) => {
                    setVersion((v) => v + 1);
                    setSaleDate(date);
                    setSaleFor(form.paper_number);
                    setTouched(true); // a later reading must not put another rabbit beside the date (#726)
                  }}
                />
                {readSaleDate && readSaleDate !== saleDate ? (
                  <button
                    type="button"
                    className="sb-btn sb-btn-secondary sb-btn-sm"
                    onClick={() => {
                      setVersion((v) => v + 1);
                      setSaleDate(readSaleDate);
                      setSaleFor(form.paper_number);
                      setTouched(true);
                    }}
                  >
                    Använd datumet på fotot: {readSaleDate}
                  </button>
                ) : (
                  !readSaleDate && (
                    <p className={styles.muted}>
                      Står inget säljdatum på intyget? Fråga uppfödaren och den
                      som skickade in innan du sparar.
                    </p>
                  )
                )}
              </fieldset>
            )}
            {mayBeCopy && (
              <label className={styles.letter}>
                <input
                  type="checkbox"
                  checked={originalGone}
                  onChange={(e) => setOriginalGone(e.target.checked)}
                />
                {t("queueDetail.paperWaits.originalGone")}
              </label>
            )}
            {compareStatus}
            {explained.length > 0 && (
              <div className={styles.note}>
                <p>Bildtolkningen, kontrollera mot fotot:</p>
                <ul aria-label="Bildtolkningen, kontrollera mot fotot">
                  {explained.map((c) => (
                    <li key={c.text}>{c.text}</li>
                  ))}
                </ul>
              </div>
            )}
            {shown && (
              <ProposalChecks
                // a grandparent has a field to fill only where it differs, and what was read off a new rabbit's
                // paper is asked about instead (#832)
                checks={shown.checks
                  .filter(
                    (c) =>
                      // #870: answered, and the letter asks
                      !c.about?.every((key) =>
                        wrongNow.some((r) => r.key === key),
                      ) &&
                      !litterTold(c, [
                        ...shown.checks,
                        ...(doc.transcription_proposal?.checks ?? []),
                        ...explained,
                      ]),
                  )
                  .map((c) =>
                    c.fill &&
                    GRANDPARENTS.has(c.fill.key) &&
                    (!typedGrandparents.includes(c.fill.key) ||
                      (isNew && !(c.fill.key in typedIn)))
                      ? { ...c, fill: undefined }
                      : c,
                  )}
                onFill={set}
              />
            )}
            {skiljer}
            {/* a letter written in it locks Spara, and the question stays */}
            {(complete || asking === "kits") && markDead.offer?.rows && (
              <MarkDead
                offer={markDead.offer}
                chosen={markDead.chosen}
                onChange={(ids) => {
                  setVersion((v) => v + 1); // the trial save tells what it marks
                  markDead.setChosen(ids);
                  setUnsure(null);
                }}
                ask={{
                  label: t(
                    `queueDetail.differs.answer.${askBreeder ? "ask" : "unsure"}`,
                  ),
                  chosen: deadUnsure,
                  onChoose: (on) => {
                    setVersion((v) => v + 1);
                    markDead.setChosen([]);
                    setUnsure(on ? deadAbout : null);
                  },
                  more: (
                    <div className={styles.differsNext}>
                      {askBreeder && (
                        <button
                          type="button"
                          className="sb-btn sb-btn-secondary"
                          aria-expanded={asking === "kits"}
                          onClick={() => openLetter("kits")}
                        >
                          {t("queueDetail.differs.askBreeder")}
                        </button>
                      )}
                      <p>{t("markDead.askNote")}</p>
                    </div>
                  ),
                }}
              />
            )}
            {early && (
              <section
                className={styles.plan}
                aria-label="När du sparar"
                data-state="unknown"
              >
                <h3>När du sparar</h3>
                <ul>
                  {early.map((line, i) => (
                    <li key={`${i}-${line}`}>{line}</li>
                  ))}
                </ul>
              </section>
            )}
            {complete && trial !== undefined && (
              <section
                className={styles.plan}
                aria-label="När du sparar"
                data-state={
                  trial === null || trial.busy
                    ? "unknown"
                    : trial.refused
                      ? "refused"
                      : undefined
                }
              >
                <h3>När du sparar</h3>
                <ul>
                  {(
                    (deadUnsure && trial?.refused && trial.mark_dead?.rows
                      ? [t("markDead.unsure", { count: trial.mark_dead.count })]
                      : trialLines(trial)) ?? [
                      "Stamboken kunde inte prova sparandet just nu. Rutan visas igen när du ändrar något.",
                    ]
                  )
                    .concat(
                      // told before, and not by this trial: refused for another reason, or not done
                      markDead.offer &&
                        !markDead.offer.rows &&
                        !trial?.mark_dead
                        ? [markDead.offer.text]
                        : [],
                    )
                    .map((line, i) => (
                      <li key={`${i}-${line}`}>{line}</li>
                    ))}
                </ul>
              </section>
            )}
          </>
        }
        buttons={skipButton}
        footer={
          <>
            {skipQuestion}
            {!canSave && lockNote}
            {isNew && wrongNow.length > 0 && canSave && (
              <div className={styles.note} role="status">
                {wrongWho.length > 0 &&
                  `${t("queueDetail.differs.registered.who", {
                    parents: listed(parentsOf(wrongWho)),
                  })} `}
                {t("queueDetail.differs.registered.why")}
                {sellTo && ` ${t("queueDetail.differs.registered.sold")}`}
              </div>
            )}
            {canSave && noList && unfetched && (
              <p className={styles.error}>
                Färglistan kunde inte hämtas, så en ny kanin kan inte sparas här
                nu. Ladda om sidan, eller lämna ärendet till genbanksansvarig.
              </p>
            )}
            {canSave && noList && !unfetched && (
              <p className={styles.muted}>
                Välj färg när individnumret på pappret är ifyllt: färgerna är
                genbankens, och numret visar vilken genbank det är.
              </p>
            )}
            {canSave && lacking.length > 0 && (
              <p className={styles.muted} aria-live="polite">
                Kvar att fylla i:{" "}
                {lacking
                  .map((label) => label[0].toLowerCase() + label.slice(1))
                  .join(", ")}
                .
              </p>
            )}
            <p className={styles.muted}>
              Samma kontroller som när uppfödaren registrerar kaninen.
            </p>
          </>
        }
      />
      {askForm}
      {paperRight && (
        <NumberConflictDialog
          check={paperRight}
          litter={{
            herd: paperRight.paper_number.split("-")[0],
            birthDate: form.birth_date,
            mother: form.mother.trim() || null,
            father: form.father.trim() || null,
            litterSize: Number(form.litter_size) || null,
          }}
          inbox
          paperRight
          isSaving={false}
          onClose={() => setPaperRight(null)}
        />
      )}
    </>
  );
}
