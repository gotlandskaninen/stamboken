"use client";

import {
  Fragment,
  useCallback,
  useEffect,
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
import type { CorrectionBody } from "../../min-besattning/actions";
import { useMode } from "@/lib/mode-context";
import { CoatChoice } from "@/components/herd/CoatChoice";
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
  compareTranscription,
  enteredKeys,
  DIGITAL_FORMATS,
  hasSellerBox,
  initialCertForm,
  PAPER_TEXTS,
  initialGrandparents,
  writtenGrandparents,
  initialSaveMode,
  numberCheckOf,
  normalNumber,
  shownProposal,
  type CertForm,
  type Grandparents,
  type InboxDocument,
  type Proposal,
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
  DATA_ROWS,
  differingRows,
  GRANDPARENTS,
  missingRows,
  NUMBER_FIELDS,
  ReconcileTable,
} from "./ReconcileTable";
import { isWritable, listed, SkiljerBox, THE } from "./SkiljerBox";
import { SaleRequestFromItem } from "./SaleRequestFromItem";
import { SaleDatePicker } from "@/components/individual/SaleDatePicker";

import styles from "../inkorg.module.css";

const RECOMPUTE_MS = 250; // after the last keystroke
// The table looks the registry up through …/avstamning, not number by number.
const noLookup: Lookup = async () => undefined;
// The numbers as the table matched them ("g9001 2411" is G9001-2411), so what stämmer is what Spara sends.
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
}: {
  /** The form has her words: the box says so instead of offering them again. */
  filled?: boolean;
  filledRef?: (el: HTMLParagraphElement | null) => void;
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
  const compared = proposal && compareTranscription(proposal, reading, raw);
  const gaps = proposal && transcriptionGaps(proposal, raw);
  // The reading has no free texts (#729): they are shown here, and never called the same.
  const unread = (
    [
      ["farganteckning", "Färganteckning"],
      ["ogonfarg", "Ögonfärg"],
      ["klofarg", "Klofärg"],
      ["bukfarg", "Färg på buken"],
    ] as const
  ).filter(([key]) => raw?.[key]);
  const fill = onFill && !filled && (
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
      {gaps && gaps.unfilled.length > 0 && (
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
    text: string,
    herd: string | null,
    onDone: () => void,
  ) => ReactNode;
  onSaved: (document: InboxDocument) => void;
  onSkip: () => void;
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
  canAsk = canSave,
  canRetract,
  buyer = null,
  canBuy = true,
  askBreeder,
  onSaved,
  onSkip,
}: CertificateFormProps) {
  // The reading may finish while the form is open. What the handler has typed
  // is never replaced: an untouched form takes the reading, a touched one is
  // offered it ("Fyll i det inlästa").
  const env = useMode();
  const latest = shownProposal(doc);
  const note = doc.transcription?.anteckning;
  const senderNote = typeof note === "string" && note ? note : null;
  const [applied, setApplied] = useState(latest !== null);
  // What the form was last filled from: the sender's transcription must not be replaced by a reading that arrives
  // later, and the reading stays on offer.
  const [filledFrom, setFilledFrom] = useState<"reading" | "transcription">(
    "reading",
  );
  const [touched, setTouched] = useState(false);
  // A button that fills the form goes away: the line saying what was done takes its focus.
  const focusFilled = useRef(false);
  const takeFocus = (el: HTMLElement | null) => {
    if (!el || !focusFilled.current) return;
    focusFilled.current = false;
    el.focus();
  };
  const [mode, setModeState] = useState<SaveMode>(() =>
    initialSaveMode(latest),
  );
  const [form, setForm] = useState<CertForm>(() => initialCertForm(latest));
  const [rex, setRex] = useState(false);
  // #602: the sale to the item's herd, saved with a new rabbit born in another herd; the photo's date if read.
  // the date read off the photo is offered, never filled by itself: the handler fills the sale with a click
  const [saleDate, setSaleDate] = useState("");
  const readSaleDate = latest?.sale?.date ?? null;
  // "Köpt kanin" (#374): first when the rabbit is in another herd, or the photo is of a digital certificate
  // (as PR #446 reads the formats: the rabbit is registered, so most likely bought), until the handler chooses or
  // types; a reading that comes later counts too.
  const [choice, setChoice] = useState<boolean | null>(null);
  const buying =
    canBuy &&
    (choice ??
      (!touched &&
        (!doc.from_colleague || !!doc.held_elsewhere?.waiting) &&
        (doc.held_elsewhere != null ||
          DIGITAL_FORMATS.includes(doc.cert_format ?? ""))));
  const readOf = (key: string) =>
    latest?.fields[key]?.value ?? latest?.fields[key]?.read;
  // Bumped at once on every change: an answer is shown only beside the values it was asked for.
  const [version, setVersion] = useState(0);
  const setMode = (value: SaveMode) => {
    setTouched(true);
    setVersion((v) => v + 1);
    setModeState(value);
  };
  const set = (key: RowKey, value: string) => {
    setTouched(true);
    setVersion((v) => v + 1);
    setForm((f) => ({ ...f, [key]: value }));
  };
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
  const { grandparents, written } = useMemo(() => {
    const read = initialGrandparents(latest, comparedLetter);
    const own =
      filledFrom === "transcription"
        ? initialGrandparents(
            writtenGrandparents(doc.transcription),
            comparedLetter,
          )
        : null;
    const merged = { ...read };
    for (const key of Object.keys(read) as (keyof typeof read)[])
      if (own?.[key]) merged[key] = own[key];
    return { grandparents: merged, written: own };
  }, [latest, comparedLetter, filledFrom, doc.transcription]);
  const isWritten = (key: RowKey) =>
    !!written?.[key as keyof typeof grandparents];
  const fill = (p: Proposal, from: "reading" | "transcription" = "reading") => {
    setFilledFrom(from);
    setVersion((v) => v + 1);
    // the reading never has the free texts (#729): what is typed there stays
    setForm((f) => ({
      ...initialCertForm(p),
      ...Object.fromEntries(PAPER_TEXTS.map((key) => [key, f[key]])),
    }));
    setModeState(initialSaveMode(p));
    setApplied(true);
  };
  if (!latest && applied) setApplied(false);
  if (latest && !applied && !touched) fill(latest);

  // The table's rows and checks, recomputed by the API from what is typed.
  // Server Actions run one at a time, so at most one recompute is in flight:
  // changes meanwhile ask once more, for the latest values, and an answer to
  // values since changed is dropped. While Spara saves nothing is asked, so
  // the save never waits behind a recompute it does not need. An answer shows
  // only for the version of the values it was asked for; until the current
  // one has its answer the table waits. A failed recompute, or one the
  // network rejected, shows the error line, and the next change asks again.
  // Spara waits until nothing mandatory is left, as in "Registrera kanin" (Jonas 2026-11-27).
  const letter = form.paper_number.trim().charAt(0).toUpperCase();
  const colors =
    colorsByLetter === undefined
      ? itemColors
      : (colorsByLetter?.[letter] ?? []);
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
  const withSale = (payload: Record<string, unknown>) =>
    sellTo ? { ...payload, sale: { date: saleDate, buyer: sellTo } } : payload;
  const [answer, setAnswer] = useState<{
    version: number;
    result: Reconciliation;
    /** Undefined when the form was not complete; null when the trial failed. */
    trial?: TrialSave | null;
  } | null>(null);
  // #617: the buying view shows the same table, of a rabbit that exists
  const effective: SaveMode = buying ? "pappersintyg" : mode;
  const shown = answer?.version === version ? answer.result : null;
  // The last answer to arrive, of any version, keeps the box and the question to the breeder from unmounting while
  // the next one is awaited; nothing is saved or sent on it (`waiting`).
  const last = answer?.result ?? null;
  const waiting = effective === "pappersintyg" && !shown;
  // The rows where the paper differs from the registry: a choice kept holds only for the two values it was made for.
  const [kept, setKept] = useState<string[]>([]);
  // #763: those of them where the handler said the paper is wrong, not the photo read wrong
  const [wrong, setWrong] = useState<string[]>([]);
  // the rabbit the open question is about: another one compared closes it (Codex 2026-12-19)
  const [asking, setAsking] = useState<string | null>(null);
  const differs =
    effective === "pappersintyg"
      ? differingRows(last, { ...form, ...grandparents }).map((r) =>
          !GRANDPARENTS.has(r.key)
            ? r
            : isWritten(r.key)
              ? { ...r, from: "i avskriften står" }
              : // what the reading saw, not the number it was compared as
                { ...r, typed: latest?.fields[r.key]?.read ?? r.typed },
        )
      : [];
  // #701, #729: "the paper is right" for the name and the free texts, when nothing else differs. A name Stamboken has
  // none of locks nothing and is offered by itself. A choice holds for the rabbit and the values it was made for.
  const [changeId, setChangeId] = useState<string | null>(null);
  const [nameId, setNameId] = useState<string | null>(null);
  const writes = effective === "pappersintyg" && !buying;
  const keptNow = differs.filter((r) => kept.includes(r.id));
  const pending = differs.filter((r) => !kept.includes(r.id));
  // not in Köpt kanin: the sale request records no such choice
  const wrongNow = writes ? keptNow.filter((r) => wrong.includes(r.id)) : [];
  // the rows carry the same rabbit and right: the rabbit page's
  const nameRow = last?.rows.name;
  const owner = last?.rows[pending[0]?.key ?? "name"];
  const change =
    writes && pending.length && pending.every((r) => isWritable(r.key))
      ? { rows: pending, may: !!owner?.may_change }
      : null;
  // with the rabbit: a number that has passed to another rabbit asks again
  const changeKey =
    change && `${change.rows.map((r) => r.id).join()}|${owner?.rabbit}`;
  const changing = !!change?.may && changeId === changeKey;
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
  const locked = changing ? [] : pending;
  // field -> the registry's value the handler saw
  const changed: Record<string, string> = {
    ...(naming ? { name: "" } : {}),
    ...(changing
      ? Object.fromEntries(change.rows.map((r) => [r.key, r.raw]))
      : {}),
  };
  const changedKeys = JSON.stringify(changed);
  // The rows kept, with the registry value seen: a value changed since is refused by the API.
  // A free text kept stays kept after another has cleared it: the API then refuses, and the typed text is not
  // written over the handler's "Stamboken is right" (#729). A count likewise while the registry has none: one made
  // preliminary since must not be confirmed from the paper the handler set aside. A count that now agrees is let go.
  const held = ([...PAPER_TEXTS, "litter_size", "litter_size6w"] as const)
    .filter(
      (key) =>
        !differs.some((r) => r.key === key) &&
        ((PAPER_TEXTS as readonly string[]).includes(key) ||
          last?.rows[key]?.registry == null),
    )
    .flatMap((key) => {
      const prefix = `${form.individual.trim()}|${key}|${form[key].trim()}|`;
      const id = kept.findLast((k) => k.startsWith(prefix));
      return id ? [[key, id.slice(prefix.length)]] : [];
    });
  const keptRows = Object.fromEntries([
    ...held,
    ...keptNow.map((r) => [r.key, r.raw]),
  ]);
  // The rabbit first compared for this number: the free texts are filled in on that one only, also after a refusal
  // asks again and the number has passed to another (#729).
  const comparedNumber = form.individual.trim();
  const comparedId = shown?.rows.eye_color?.rabbit;
  const [first, setFirst] = useState<{ number: string; id: unknown } | null>(
    null,
  );
  if (writes && comparedId != null && first?.number !== comparedNumber)
    setFirst({ number: comparedNumber, id: comparedId });
  const keptKeys = JSON.stringify(keptRows);
  const skiljerBody = (values: Record<string, string>) =>
    effective === "pappersintyg"
      ? {
          compared: Object.fromEntries(
            DATA_ROWS.map((key) => [key, (values[key] ?? "").trim()]),
          ),
          registry_kept: keptRows,
          ...(wrongNow.length
            ? { paper_wrong: wrongNow.map((r) => r.key) }
            : {}),
          // the free texts are filled in on this rabbit only (#729)
          compared_rabbit:
            first?.number === comparedNumber
              ? first.id
              : last?.rows.eye_color?.rabbit,
          ...(changedKeys !== "{}"
            ? {
                registry_changed: {
                  ...changed,
                  rabbit: (changing ? owner : nameRow)?.rabbit,
                },
              }
            : {}),
        }
      : {};
  const onPaper = (key: RowKey) =>
    !GRANDPARENTS.has(key)
      ? "på intyget"
      : isWritten(key)
        ? "i avskriften står"
        : "tolkningen av fotot läste";
  const draft = `Hej! Vi lägger in pappersintyget för ${form.individual.trim()} i Stamboken. Intyget och Stamboken skiljer sig åt:\n${differs
    .map(
      (r) =>
        `- ${r.label}: ${onPaper(r.key)} ${r.typed}, i Stamboken ${r.registry}`,
    )
    .join(
      "\n",
    )}\nVilket är rätt? Är det intyget som är fel, rätta det gärna. Är det Stamboken, svara med det rätta så rättar vi där.`;
  // as the compared rabbit's herd: the breeder is the holder of the herd in its number
  const comparedHerd = (normalNumber(form.individual) ?? "").split("-")[0];
  const breederHerd = /^[A-Z]+\d+$/.test(comparedHerd) ? comparedHerd : null;
  const fixDraft = `Hej! Pappersintyget för ${form.individual.trim()} har fel uppgifter och behöver rättas:\n${wrongNow
    .map(
      // no right value to give where Stamboken has none; a number only when it names a rabbit (not voided)
      (r) => {
        const right = NUMBER_FIELDS.includes(r.key) || GRANDPARENTS.has(r.key);
        const known = right ? !!last?.rows[r.key]?.link : r.raw !== "";
        return `- ${r.label}: ${onPaper(r.key)} ${r.typed}${known ? `, rätt är ${r.registry}` : ""}`;
      },
    )
    .join("\n")}`;
  // the letter is for this rabbit, holder and rows: another of any closes it
  const telling = [
    "rätta",
    form.individual.trim(),
    last?.holder,
    ...wrongNow.map((r) => r.id),
  ].join("|");
  const blockedBy = locked.length
    ? `Vad som gäller för ${locked.map((r) => r.label.toLowerCase()).join(" och ")}`
    : null;
  const lacking = [
    ...missingRows(effective, { ...form, ...grandparents }, colors),
    ...(blockedBy ? [blockedBy] : []),
    ...(sellTo && !saleDate ? ["Säljdatum"] : []),
  ];
  // With nothing left to fill in, the same recompute also runs the save and
  // rolls it back (…/provspara), so "När du sparar" says what Spara writes.
  const complete = canSave && lacking.length === 0 && !waiting;

  const [failed, setFailed] = useState(false);
  const typed = useRef({
    version: 0,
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
            trial = await trySave(itemId, doc.id, sent.payload, env);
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
    // a choice made while the trial was out: its plan is not for what is shown now
    if (sent !== typed.current) trial = undefined;
    if (result) setAnswer({ version: sent.version, result, trial });
  }, [itemId, doc.id, env]);
  useEffect(() => {
    typed.current = {
      version,
      values: { mode: effective, ...form, ...grandparents },
      payload:
        complete && !buying
          ? {
              ...asMatched(buildSavePayload(mode, form, undefined, rex)),
              ...skiljerBody({ ...form, ...grandparents }),
              ...(sellTo ? { sale: { date: saleDate, buyer: sellTo } } : {}),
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
    keptKeys, // skiljerBody reads these two
    changedKeys,
    wrongNow.length,
    form,
    grandparents,
    latest,
    ask,
    complete,
    rex,
    sellTo,
    saleDate,
  ]);
  const trial = answer?.version === version ? answer.trial : undefined;
  // #762: before everything is answered the trial cannot be run (…/provspara refuses): "När du sparar" then says
  // what is left, and what the table already knows is added.
  const adds =
    shown?.checks.filter((c) => c.adds).map((c) => c.text) ?? ([] as string[]);
  const left = locked.length
    ? `Svara först på vad som gäller för ${listed(locked.map((r) => THE[r.key] ?? r.label.toLowerCase()))}.`
    : lacking.length
      ? `Fyll först i: ${lacking.map((l) => l.toLowerCase()).join(", ")}.`
      : null;
  const early =
    canSave && !complete && effective === "pappersintyg" && !waiting && left
      ? locked.length || adds.length
        ? [left, ...adds]
        : null
      : null;

  const fillWritten = () => {
    // An edit of the form: only the rows the sender filled in are replaced, also with an empty value when
    // the register could not confirm hers; the rest of the form stays.
    const tp = doc.transcription_proposal ?? null;
    const written = initialCertForm(tp);
    const keys = enteredKeys(doc.transcription);
    setTouched(true);
    setVersion((v) => v + 1);
    setFilledFrom("transcription");
    if (keys.includes("paper_number")) {
      // The rabbit she names decides what is saved: a new rabbit, or the paper on one that exists.
      setModeState(initialSaveMode(tp));
      keys.push("individual");
    }
    setForm((f) => ({
      ...f,
      ...Object.fromEntries(keys.map((k) => [k, written[k]])),
    }));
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
        filledRef={takeFocus}
        onFill={
          onFill &&
          (() => {
            focusFilled.current = true;
            onFill();
          })
        }
      />
    );
  // #808: the table explains only what the form holds, so what the image reading says of the litter is shown
  // until the table says the same or the handler has changed what it is about.
  const asRead = initialCertForm(latest);
  const told = [
    ...(shown?.checks ?? []),
    ...(doc.transcription_proposal?.checks ?? []),
  ].map((c) => sameSaid(c.text));
  const explained =
    latest &&
    (["paper_number", "birth_date", "mother", "father"] as const).every(
      (key) => !form[key] || form[key] === asRead[key],
    )
      ? latest.checks.filter(
          (c) => c.explains && !told.includes(sameSaid(c.text)),
        )
      : [];
  const header = (
    <>
      <h2 className={styles.cardTitle}>Det intyget visar</h2>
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
      {latest && (!applied || filledFrom === "transcription") && !buying && (
        <p className={styles.note}>
          Bildtolkningen har läst fotot.{" "}
          <button
            type="button"
            className="sb-btn sb-btn-secondary sb-btn-sm"
            onClick={() => {
              focusFilled.current = true;
              fill(latest);
            }}
          >
            Fyll i det inlästa
          </button>
        </p>
      )}
      {!buying && senderWrote(fillWritten)}
      {latest && applied && filledFrom === "reading" && !buying && (
        <p className={styles.note} ref={takeFocus} tabIndex={-1}>
          Jämför varje rad med fotot innan du sparar. Rader där tolkningen var
          osäker eller där pappret avviker från registret är tomma: skriv av dem
          från fotot.
        </p>
      )}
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
    </>
  );
  const dropTrial = () => setAnswer((a) => a && { ...a, trial: undefined });
  const skiljer = (
    <SkiljerBox
      locked={locked}
      kept={keptNow}
      canAsk={!!askBreeder}
      change={change}
      changing={changing}
      onChange={() => {
        setChangeId(changeKey);
        dropTrial(); // "När du sparar" is asked again
        setAsking(null);
      }}
      onUndoChange={() => {
        setChangeId(null);
        dropTrial();
      }}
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
      asking={asking === form.individual.trim()}
      onAsk={() => setAsking(form.individual.trim())}
      onKeep={() => {
        setKept((k) => [...k, ...locked.map((r) => r.id)]);
        setChangeId(null);
        setAsking(null); // the question is for rows still to decide
      }}
      onUndo={() => {
        const undone = (id: string) => keptNow.some((r) => r.id === id);
        setKept((k) => k.filter((id) => !undone(id)));
        setWrong((k) => k.filter((id) => !undone(id)));
        setAsking(null);
      }}
      wrong={wrongNow}
      onWrong={
        writes
          ? () => {
              setKept((k) => [...k, ...locked.map((r) => r.id)]);
              setWrong((k) => [...k, ...locked.map((r) => r.id)]);
              setChangeId(null);
              setAsking(null);
              dropTrial();
            }
          : undefined
      }
      // only to the herd the API says has the rabbit, never a guess from the number
      onTell={
        askBreeder && shown?.holder ? () => setAsking(telling) : undefined
      }
      telling={asking === telling}
    />
  );
  // the question to the breeder is a form: beside the one with Spara, not in it
  const askForm =
    asking === form.individual.trim() && locked.length > 0
      ? askBreeder?.(draft, breederHerd, () => setAsking(null))
      : asking === telling && wrongNow.length > 0
        ? askBreeder?.(fixDraft, last?.holder ?? null, () => setAsking(null))
        : null;
  const saleRead = String(
    readOf("individual") ?? readOf("paper_certificate") ?? "",
  );

  if (buying)
    return (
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
          errors={{}}
          onExisting={() => {}}
          fixed={["individual"]}
        />
        {skiljer}
        <Fragment key={asking}>{askForm}</Fragment>
        <SaleRequestFromItem
          blocked={blockedBy}
          waiting={waiting}
          onRefused={() => setVersion((v) => v + 1)}
          extra={skiljerBody({ ...form, ...grandparents })}
          onFound={(number) => {
            // the table compares the rabbit the sale is for, or none
            if ((number ?? "") !== form.individual) {
              setVersion((v) => v + 1);
              setForm((f) => ({ ...f, individual: number ?? "" }));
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
        <div className={styles.row}>
          <button
            type="button"
            className="sb-btn sb-btn-secondary"
            onClick={onSkip}
          >
            Hoppa över
          </button>
        </div>
      </section>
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
        canSave={canSave && lacking.length === 0 && !waiting}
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
                ...asMatched(payload),
                ...skiljerBody({ ...form, ...grandparents }),
              }),
              env,
            );
          } finally {
            saving.current = false;
          }
          if (res.ok) onSaved(res.data.document);
          else void ask(); // a refusal: the plan shown may be stale, so the trial is asked again
          return res;
        }}
        header={header}
        table={(errors) => (
          <>
            <ReconcileTable
              written={written}
              mode={mode}
              values={{ ...form, ...grandparents }}
              onChange={set}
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
            {failed && (
              <p className={styles.muted} role="status">
                Kontrollerna kunde inte räknas om just nu.
              </p>
            )}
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
                // a grandparent has no field to fill
                checks={shown.checks
                  .filter(
                    (c) =>
                      !litterTold(c, [
                        ...shown.checks,
                        ...(doc.transcription_proposal?.checks ?? []),
                        ...explained,
                      ]),
                  )
                  .map((c) =>
                    c.fill && GRANDPARENTS.has(c.fill.key)
                      ? { ...c, fill: undefined }
                      : c,
                  )}
                onFill={set}
              />
            )}
            {skiljer}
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
                    trialLines(trial) ?? [
                      "Stamboken kunde inte prova sparandet just nu. Rutan visas igen när du ändrar något.",
                    ]
                  ).map((line, i) => (
                    <li key={`${i}-${line}`}>{line}</li>
                  ))}
                </ul>
              </section>
            )}
          </>
        }
        buttons={
          <button
            type="button"
            className="sb-btn sb-btn-secondary"
            onClick={onSkip}
          >
            Hoppa över
          </button>
        }
        footer={
          <>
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
      {/* a new letter for another choice: AskBreeder reads its draft once */}
      <Fragment key={asking}>{askForm}</Fragment>
    </>
  );
}
