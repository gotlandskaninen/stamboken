// The intake queue ("Inkorgen"): types, labels and the rules the two pages
// share. The API contract is docs/inkorg.md; Flask decides, this only chooses
// what to offer.
import { formatDate, formatDay, type SexChange } from "@/lib/inkorg";
import type { TFunction } from "i18next";
import type {
  NumberCheck,
  SaleRequest,
} from "@/app/(app)/stamboken/(dashboard)/min-besattning/actions";
import type { MarkDeadOffer } from "@/lib/markDead";
import { OUTSIDE_GENEBANK_HERDS } from "@/utils/saleRules";

export type ItemState =
  | "ny"
  | "tagen"
  | "vantar_uppfodare"
  | "vantar_kull"
  | "vantar_foralder"
  | "hos_genbanksansvarig"
  | "ofullstandig"
  | "klar"
  | "dubblett"
  | "skrap";

export type Person = { id: number; name: string };

export interface InboxItem {
  /** A sex request's rabbit and sexes (#682); null for other items. */
  sex_change?: Pick<SexChange, "number" | "before" | "after"> | null;
  /** #697: the rabbit of a photo check, purchase notice, proposed sale or sale request; null when it is removed. */
  rabbit_number?: string | null;
  id: number;
  kind: string;
  subject?: string | null;
  has_skipped?: boolean;
  member_name?: string | null;
  state: ItemState;
  genebank_id: number | null;
  herd: string | null;
  received_at: string;
  state_changed_at: string;
  closed_at: string | null;
  sender: Person | null;
  assigned_to: Person | null;
  assigned_at: string | null;
  duplicate_of: number | null;
  stalled: boolean;
  missing_proof: boolean;
  ref_type: string | null;
  ref_id: number | null;
  has_message: boolean;
  maybe_blurry: boolean;
  documents: number;
  documents_done: number;
  /** #599: whom the latest question went to, while the item waits for the answer (never an address). */
  waiting_on?: { to: AskTarget | "saljaren"; herd: string | null } | null;
  /** #743: the newest question or sale request of a waiting item, by id. */
  last_asked?: number | null;
  /** The item waits for its sale requests: its handler may ask for the next certificate meanwhile (#450). */
  waits_for_sales?: boolean;
  /** The item's genebank in lower case, and its managers' names (the label "Hos … · gotlandskanin"). */
  genebank_name?: string | null;
  genebank_managers?: string[];
  /** #743: what came on the reader's own item since they last had it open; in the list only. */
  news?: {
    kind: "svar" | "kollega" | "anteckning" | "kanske_svar";
    at: string;
  } | null;
  /** #409: its handler waits for the reader to look at it; in the list only. */
  asked?: boolean;
  /** #409: whom the reader, its handler, has asked to look at it and who has not answered; in the list only. */
  has_asked?: string[];
  /** #410: the colleague who last opened a case that nobody has, within the hour. */
  opened?: { name: string; at: string } | null;
  /** "Påminn mig" (#743): the day (YYYY-MM-DD) its handler wants it back. */
  follow_up_on?: string | null;
  /** #743: where the grouped list puts the item for the reader. */
  group?: QueueGroup;
}

/** #743: what an open item asks of the reader, in the list's order (app/utils/inbox.py GROUPS). */
export const QUEUE_GROUPS = [
  "nytt",
  "beslut",
  "folj",
  "liggande",
  "mina",
  "nya",
  "vantar",
  "andra",
] as const;
export type QueueGroup = (typeof QUEUE_GROUPS)[number];
/** The groups whose rows say what to do; the others tell what there is. */
export const YOUR_GROUPS: QueueGroup[] = [
  "nytt",
  "beslut",
  "folj",
  "liggande",
  "mina",
];

export type AskTarget = "innehavaren" | "avsandaren" | "genbanksansvarig";

export type DocStatus =
  | "ny"
  | "vantar_foralder"
  | "sparad"
  | "klar"
  | "avfardad";
export type DocType = "intyg" | "bevis" | "arsblankett" | "annat";
export type Rect = { x: number; y: number; w: number; h: number };

export interface InboxDocument {
  id: number;
  status: DocStatus;
  mime: string;
  warnings: string[];
  duplicates: { item_id: number; document_id: number }[];
  doc_type: DocType;
  cert_format: string | null;
  rotation: number;
  /** Degrees clockwise the photo is straightened by after its rotation, -15 to 15. */
  straighten: number;
  /** #834: each field's four corners, in fractions of the photo as the saved turn and angle show it. */
  field_frames?: Partial<Record<RowKey, [number, number][]>> | null;
  mask_rects: Rect[] | null;
  /** The part of the turned photo the copy keeps, or null: the whole photo. */
  copy_frame: Rect | null;
  /** The frame a handwritten certificate starts from: all but its lower third. */
  frame_suggestion: Rect | null;
  /** Which masking is stored: sent back when it is redone, so that a newer one is not replaced unseen. */
  mask_version?: string;
  waiting_for: string[] | null;
  interpretation_status: InterpretationStatus;
  /** Turned or straightened after it was read, and "Tolka igen" can be used (#726). */
  turned_since_reading?: boolean;
  proposal: Proposal | null;
  /** What the sender read off the certificate herself (#463), and the proposal built from it as the reading's is. */
  transcription?: Record<string, unknown> | null;
  transcription_proposal?: Proposal | null;
  individual: string | null;
  individual_id?: number | null;
  /** #803: the registration of the document's rabbit is undone, when and by whom. */
  registration_undone?: { id: number; at: string; by: Person | null } | null;
  /** #832: the latest letter that asks the breeder to correct this certificate; a new rabbit's save sends it back. */
  new_paper_asked?: number | null;
  /** The sale registered from the document (for a proof: the sale it shows). */
  herd_tracking_id?: number | null;
  /** #507: a proof shows up to two rabbits, one buyer and one date; the second rabbit and its sale. */
  second_individual?: string | null;
  /** #602: the rabbit sold or asked for through a document saved as none (a digital certificate, …/overlat). */
  sold_individual?: string | null;
  second_herd_tracking_id?: number | null;
  /** The herd and date of the proof's first sale, which "Beviset visar en kanin till" repeats; null before a sale. */
  first_sale?: { herd: string; date: string } | null;
  has_original?: boolean;
  has_copy: boolean;
  /** The document whose copy the rabbit's page shows instead of this one's */
  shown_copy?: {
    item_id: number;
    document_id: number;
    /** A reopened document: confirming it makes its copy the shown one */
    replaced_on_confirm?: boolean;
  } | null;
  /** The copy was checked against the registry (the rabbit's badge), or null. */
  verified_at?: string | null;
  seen_correction?: number;
  /** #763: the handler said that the certificate is wrong and Stamboken right: never marked as checked. */
  paper_wrong?: boolean;
  /** #870: done because the corrected certificate was saved. */
  replaced?: boolean;
  /** #870: it is saved as wrong and waits for a corrected one: the rows that still differ, and what it says there. */
  paper_waits?: {
    /** The save that said so: the answer to it is refused once another has been given. */
    event: number;
    rows: Reconciliation["rows"];
    says: Partial<Record<RowKey, string>>;
    /** What the handler compared it with, also where it agreed: a new comparison starts there. */
    on_paper: Partial<Record<RowKey, string>>;
    /** Every row it was wrong on agrees now. */
    settled: boolean;
    /** The breeder's herd, when the handler may write to it, and whether it can have a mail (#850). */
    holder?: string | null;
    holder_mail?: boolean;
    /**
     * #879: who has the certificate once the rabbit is sold: the herd, or `outside` the association the one that sold
     * it last. No herd: one the handler may not write to.
     */
    sold?: { herd: string | null; outside: boolean; mail: boolean } | null;
    /** The certificate the rabbit has got some other way since: the photo is not needed. */
    got?: { number: string; digital: boolean } | null;
  };
  /** #879: the latest letter about the certificate to the one who has the sold rabbit, and whether they can have a mail. */
  holder_told?: {
    herd: string;
    letter: "vanta" | "ratta" | "klart";
    at: string;
    mail: boolean;
  };
  /** A report photo's latest check ("Stämmer"/"Rättat"), or null; the masking follows it. Absent on other items. */
  checked?: "stammer" | "rattat" | null;
  /** The genebank of the rabbit the document is saved on: where its copy is redone or removed. */
  individual_genebank_id?: number | null;
  /** "Fråga uppfödaren": the herd of the rabbit's breeder, as the item detail tells it (docs/inkorg.md). */
  breeder_herd?: string | null;
  /** #374: the certificate's rabbit is held by another herd than the item's, for those who work the item. */
  held_elsewhere?: HeldElsewhere | null;
  /** #701: a colleague who works the queue sent it, so nothing bought is assumed. */
  from_colleague?: boolean;
  /** #842: the number read is another herd's rabbit and the name speaks against it. */
  name_refused?: boolean;
  /** How the sale request that made the document done ended (#450): it was not dismissed. */
  sale_ended?: "godkand" | "avvisad" | null;
}

export interface EscalatedSale extends SaleRequest {
  /** The herd holding the rabbit, which sells it to `herd`, the buyer. */
  seller: string;
  /** Why the request came to genbanksansvarig, in words. */
  why: string | null;
  /** The sale date the seller gave when a later row stopped the approval (#542), if not the buyer's. */
  seller_date?: string | null;
  /** The user answers it now, in the seller's place: a manager of the buyer's genebank, while it waits. */
  decides: boolean;
}

export interface HeldElsewhere {
  /** The rabbit itself: its number may pass to another. */
  id: number;
  number: string;
  name: string | null;
  /** The herd holding it now: the seller a request goes to. */
  herd: string;
  /** No certificate in Stamboken, so no sale to a herd of the genebank yet */
  uncertified?: boolean;
  /** Nobody can ask the seller, and the user is genbanksansvarig: the sale is registered at once (#450). */
  decides?: boolean;
  /**
   * The request already waiting for it to the item's herd; `escalated`: at genbanksansvarig, and for one `request`,
   * made from this item and answered here in the seller's place (#450), or `item`: its escalation, which answers it.
   */
  waiting: {
    id: number;
    herd: string;
    escalated?: boolean;
    /** Made from this item: its handler may take it back (Jonas 2026-12-07). */
    from_item?: boolean;
    /** #761: sent without a sale date, and the seller has given none. */
    undated?: boolean;
    request?: EscalatedSale | null;
    item?: number | null;
  } | null;
}

// The image reading (docs/inkorg.md, "Tolkning"): its status on a document and
// its proposal, fields with where each value came from and the checks in words.
export type InterpretationStatus =
  | "av"
  | "vantar"
  | "klar"
  | "misslyckad"
  /** Too small to read by itself (inbox_interpreter.MIN_READ_SIDE): Tolka igen reads it anyway. */
  | "for_litet";
export type Source = "läst" | "härlett" | "avviker" | "osäker";
export type ProposedField = {
  /** null for avviker and osäker: those are read off the photo. */
  value: string | number | null;
  source: Source;
  /** What the reading saw on the certificate. */
  read?: string;
  /** The registry's value, where it differs. */
  registry?: string | number;
  /** The name beside a grandparent's number on the paper, on one that differs. */
  name?: string;
  /** A number not confirmed, as the registry writes it; missing when `read` is no number. */
  number?: string;
};
/** A line under the form: ok true passed, false failed, null for information. */
export type Check = {
  ok: boolean | null;
  text: string;
  /** The box it is about, on the sender's own reading (#799). */
  field?: string;
  /** Says which litter or grandparent differs (#808). */
  explains?: boolean;
  /** The litter a line is about, and those an explanation tells of (#808). */
  litter?: number;
  litters?: number[];
  /** A button fills this row with this value; the handler decides (#348). */
  fill?: { key: RowKey; value: string };
  /** A link to this rabbit's page, which has its copy of the paper certificate. */
  rabbit?: string;
  /** The rows it is about: nothing to say once the certificate is said to be wrong there (#870). */
  about?: RowKey[];
};
export type Proposal = {
  fields: Partial<Record<string, ProposedField>>;
  checks: Check[];
  /** The seller and buyer read at the bottom of a queue certificate (rule 5 b), for the sale panel. */
  sale?: SaleReading;
};
/** What was read, never a confident value: the handler fills the sale with a click and checks it. */
export type SaleReading = {
  /** The buyer's herd as read; `found` only when it is one of the genebank's, and only then is it filled in. */
  buyer_herd: { herd: string; found: boolean } | null;
  buyer: {
    name: string;
    postal_address: string;
    town: string;
    email: string;
  } | null;
  date: string | null;
  /** As read; a check says when it is not the rabbit's herd of origin. */
  seller_herd: string | null;
  checks: Proposal["checks"];
};

export type InterpretationSummary = {
  interpreter: string;
  waiting: number;
  last_done_at: string | null;
  alarm: boolean;
};

/** The proposal the form shows: only a finished reading's. */
export const shownProposal = (doc: InboxDocument): Proposal | null =>
  doc.interpretation_status === "klar" ? doc.proposal : null;

const COMPARED: [keyof CertForm, string][] = [
  ["paper_number", "Individnummer"],
  ["paper_certificate", "Intygsnummer"],
  ["name", "Namn"],
  ["sex", "Kön"],
  ["birth_date", "Födelsedatum"],
  ["color", "Färg"],
  ["litter_size", "Födda i kullen"],
  ["litter_size6w", "Levande efter 6 veckor"],
  ["father", "Far"],
  ["mother", "Mor"],
];

/**
 * The sender's transcription against the image reading, over the fields she wrote. Never a confirmation: two
 * equal readings may both be wrong, and the handler compares with the photo all the same.
 */
const RAW_KEYS: Record<string, keyof CertForm> = {
  genbanksnr: "paper_number",
  ar_kull_individ: "paper_number",
  intygsnummer: "paper_certificate",
  fodelsedatum: "birth_date",
  kon: "sex",
  namn: "name",
  farg: "color",
  farganteckning: "color_note",
  ogonfarg: "eye_color",
  klofarg: "claw_color",
  bukfarg: "belly_color",
  fodda_i_kullen: "litter_size",
  levande_efter_6_veckor: "litter_size6w",
  far: "father",
  mor: "mother",
};

/** The number in a box of the sender's transcription as she wrote it, "" when she wrote none (a name alone). */
const boxText = (box: unknown) =>
  ["genbanksnr", "ar_kull_individ"]
    .map((part) => (box as Record<string, string> | null)?.[part])
    .filter(Boolean)
    .join(" ");

/** The form's rows the sender filled in, from her own transcription (not from what the register added to it). */
export function enteredKeys(
  raw: Record<string, unknown> | null | undefined,
): (keyof CertForm)[] {
  const keys = new Set<keyof CertForm>();
  // a parent's name alone says nothing of its number
  for (const [k, v] of Object.entries(raw ?? {}))
    if (RAW_KEYS[k] && (typeof v === "string" ? v : boxText(v)))
      keys.add(RAW_KEYS[k]);
  return [...keys];
}

/** Each row the sender wrote beside what the reading has of it, and whether the two say different things. */
export function comparedEntries(
  transcription: Proposal,
  reading: Proposal,
  raw: Record<string, unknown> | null | undefined,
): {
  key: keyof CertForm;
  label: string;
  written: string;
  read: string;
  differs: boolean;
}[] {
  // The value, else what was read when the register could not confirm it: a field the sender wrote is never skipped.
  // A date or a colour both sides understood is compared as understood: the form sends 2025-05-10 for "10/5-25".
  const meant = (key: string) =>
    (key === "birth_date" || key === "color") &&
    transcription.fields[key]?.value != null &&
    reading.fields[key]?.value != null;
  const text = (p: Proposal, key: string) => {
    const f = p.fields[key];
    if (meant(key)) return String(f?.value);
    // What was written, before the register resolves it: two numbers of one rabbit are still two readings.
    return String(f?.read ?? f?.value ?? "").trim();
  };
  // Only what she wrote: the register adds parents and counts of its own to the proposal (#790).
  const entered = enteredKeys(raw);
  // "G1274-2512" in one field and "G1274 2512" read in two are the same number; so are "Hona" and "hona"
  const bare = (s: string) => s.replace(/[\s\-–.]/g, "").toLowerCase();
  // A number keeps the herd's end: G123-22111 is not G1232-2111
  const numbers = ["Individnummer", "Far", "Mor"];
  return COMPARED.filter(([key]) => entered.includes(key))
    .map(([key, label]) => {
      const written = text(transcription, key);
      const read = text(reading, key);
      const differs = numbers.includes(label)
        ? !sameNumber(written, read) &&
          written.toUpperCase() !== read.toUpperCase()
        : bare(written) !== bare(read);
      return { key: key as keyof CertForm, label, written, read, differs };
    })
    .filter((d) => d.written !== "");
}

export function compareTranscription(
  transcription: Proposal,
  reading: Proposal | null,
  raw: Record<string, unknown> | null | undefined,
): {
  same: boolean;
  differences: { label: string; written: string; read: string }[];
} | null {
  if (!reading) return null;
  const entries = comparedEntries(transcription, reading, raw);
  if (entries.length === 0) return null; // nothing was compared
  const different = entries
    .filter((d) => d.differs)
    .map(({ label, written, read }) => ({ label, written, read }));
  return { same: different.length === 0, differences: different };
}

/** A field as the registry has it, in the sender's words rather than the API's. */
const registryText = (value: string | number) =>
  ({ female: "Hona", male: "Hane", eunuch: "Kastrerad hane" })[value] ?? value;

/** What she wrote for a row, for a field the server sent nothing about. */
export const rawText = (
  raw: Record<string, unknown> | null | undefined,
  key: keyof CertForm,
) =>
  Object.entries(raw ?? {})
    .filter(([k]) => RAW_KEYS[k] === key)
    .flatMap(([, v]) => (v && typeof v === "object" ? Object.values(v) : [v]))
    .filter((v) => typeof v === "string" && v)
    .join(" ");

/** The same number, however it is spaced; a letter left out is no difference, another letter is another genebank. */
const sameNumber = (written: unknown, theirs: unknown) => {
  const parts = (value: unknown) =>
    /^\s*([a-z]?)\s*(\d+)\D+(\d+)\s*$/i.exec(String(value ?? ""));
  const [a, b] = [parts(written), parts(theirs)];
  if (!a || !b) return false;
  return (
    a[2] === b[2] &&
    a[3] === b[3] &&
    (!a[1] || !b[1] || a[1].toUpperCase() === b[1].toUpperCase())
  );
};

const GRANDPARENTS = {
  farfar: "Farfar",
  farmor: "Farmor",
  morfar: "Morfar",
  mormor: "Mormor",
};
const NUMBERS_WRITTEN = [
  ["paper_number", "Individnummer"],
  ["father", "Far"],
  ["mother", "Mor"],
  ...Object.entries(GRANDPARENTS),
];

// Fields the server can leave unconfirmed without a check: the reason is said here.
const NO_CHECK: Partial<Record<keyof CertForm, string>> = {
  paper_certificate: "Insändaren skrev ett intygsnummer som är för långt.",
  name: "Insändaren skrev ett namn som är för långt.",
  sex: "Könet som insändaren skrev går inte att läsa.",
  birth_date: "Födelsedatumet som insändaren skrev går inte att läsa.",
  color: "Färgen som insändaren skrev finns inte i genbankens lista.",
  litter_size:
    "Insändaren skrev födda i kullen, men inte ett antal på minst 1.",
  litter_size6w:
    "Insändaren skrev levande efter 6 veckor, men inte ett antal på minst 1.",
};

/**
 * What the sender wrote that "Använd insändarens uppgifter" leaves empty, and what the handler should check, in the server's
 * words where it has any (#790). A transcription may be right and still lack what the server compares with.
 */
/** Whether a litter line tells of a litter that the facts above already tell of (#808). */
export function litterTold(line: Check, above: Check[]): boolean {
  return (
    line.litter !== undefined &&
    above.some((c) => c.litters?.includes(line.litter!))
  );
}

/** An explanation whoever said it: the sender's words and the photo's, saying the same (#808). */
export function sameSaid(text: string): string {
  return text
    .replace(
      /Insändaren skrev (\S+) också som (\w+)\./,
      "$1 står också som $2 på intyget.",
    )
    .replace(/Insändaren skrev|Intyget säger|På intyget står/g, "§");
}

export function transcriptionGaps(
  { fields, checks }: Proposal,
  raw: Record<string, unknown> | null | undefined,
  /** #809: the rows whose box has what she wrote though Stamboken has another value: the form asks about them. */
  inBox: readonly string[] = [],
): {
  reasons: Check[];
  unfilled: string[];
} {
  const entered = enteredKeys(raw);
  const empty = COMPARED.flatMap(([key, label]) => {
    if (!entered.includes(key) || fields[key]?.value != null) return [];
    // the server sends only the rabbit for one with a digital certificate: the rest is then hers as she wrote it
    const field: ProposedField = fields[key] ?? {
      value: null,
      source: "osäker",
    };
    return [{ key, label, field, read: field.read || rawText(raw, key) }];
  });
  // A parent filled with the very number she wrote: a doubt about it has been settled by its litter.
  const settled = (
    [
      ["father", "Far: "],
      ["mother", "Mor: "],
    ] as const
  ).filter(([key]) => {
    const field = fields[key];
    return field?.value != null && sameNumber(field.read, field.value);
  });
  const numberEmpty = empty.some((e) => e.key === "paper_number");
  const reasons = checks.filter((c) =>
    c.ok === false
      ? !settled.some(
          ([key, prefix]) => c.field === key || c.text.startsWith(prefix),
        )
      : // information, not a failure: the litters listed for parents not written, and why the number is not tried
        c.ok === null &&
        (c.text.startsWith("Kull i Stamboken") ||
          (numberEmpty && c.text.startsWith("Individnumret"))),
  );
  // Another number than she wrote, filled in or on the rabbit's own page: both are named.
  for (const [key, label] of NUMBERS_WRITTEN) {
    const field = fields[key];
    const theirs =
      field?.value ?? (key in GRANDPARENTS ? field?.registry : null);
    if (
      field?.read &&
      theirs != null &&
      !sameNumber(field.read, theirs) &&
      !reasons.some((c) => c.text.startsWith(`${label} skiljer sig`)) // (#808)
    )
      reasons.push({
        ok: false,
        text: `Insändaren skrev ${field.read} som ${label.toLowerCase()}, men Stamboken har ${theirs}.`,
      });
  }
  for (const { key, field } of empty) {
    const text =
      fields[key] &&
      (key === "sex" && /^okänt$/i.test(field.read ?? "")
        ? "Insändaren har valt Okänt som kön."
        : NO_CHECK[key]);
    if (field.source !== "osäker" || !text) continue;
    // the server has already said what is wrong with the date or the counts
    if (
      key === "birth_date" &&
      reasons.some(
        (c) =>
          (c.ok === false && /ödelsedat|född/.test(c.text)) ||
          c.text.includes("födelsedatumet"),
      )
    )
      continue;
    if (
      (key === "litter_size" || key === "litter_size6w") &&
      reasons.some((c) => c.text.startsWith("Fler levande"))
    )
      continue;
    reasons.push({ ok: null, text });
  }
  if (!reasons.length && empty.some((e) => e.field.registry === undefined))
    reasons.push(
      checks.find((c) => c.text.includes("digitalt intyg")) ?? {
        ok: null,
        text: "Stamboken kan inte bekräfta insändarens uppgifter.",
      },
    );
  return {
    reasons,
    unfilled: empty
      .filter(({ key }) => !inBox.includes(key))
      .map(({ label, field, read }) => {
        const theirs =
          field.registry === undefined || sameNumber(read, field.registry)
            ? "" // the number is hers: saying Stamboken has it too reads as nonsense
            : ` (Stamboken har ${registryText(field.registry)})`;
        // the paper's words alone are a phrase of their own, not a colour's name
        const written = read.startsWith("på intyget") ? `(${read})` : read;
        return `${label} ${written}${theirs}`;
      }),
  };
}

/**
 * Stamboken proposes "stämmer med registret": the reading names the rabbit the document is saved on, read and
 * confirmed by the registry, and no check failed. Only a proposal: the handler ticks the box herself.
 */
export const checksPass = (doc: InboxDocument): boolean => {
  const proposal = shownProposal(doc);
  if (!proposal || !doc.individual) return false;
  const { individual, paper_number } = proposal.fields;
  const same = [individual, paper_number].some(
    (f) => f?.source === "läst" && f.value === doc.individual,
  );
  // The certificate number too: a rabbit read with a digital certificate has none compared.
  const certificate = proposal.fields.paper_certificate?.source === "läst";
  // Any row of the paper that is not the rabbit's (a grandparent, the colour) speaks against it.
  const deviates = Object.values(proposal.fields).some(
    (f) => f?.source === "avviker",
  );
  return (
    same &&
    certificate &&
    !deviates &&
    !proposal.checks.some((c) => c.ok === false)
  );
};

export interface HerdChoice {
  herd: string;
  genebank_id: number;
  /** The certificates' (or the text's) letter points to this herd only. */
  suggested: boolean;
}

/** "Flytta till …" (#506): a genebank the reader may move the item to. */
export interface MoveTarget {
  id: number;
  /** The genebank's name in lower case, as in running text ("mellerudskanin"). */
  name: string;
  /** The reader has the item and does not work there: after the move it waits in that genebank's queue. */
  loses: boolean;
}

export interface InboxEvent {
  id: number;
  at: string;
  kind: string;
  user: Person | null;
  detail: Record<string, unknown> | null;
  /** A question's (`fraga`) mail: the recipient's name (never an address), the herd, the mail queue's status. */
  mail?: {
    name: string | null;
    herd: string | null;
    status: string;
    /** The status of the copies that may arrive, although `status` says that another did not. */
    reached?: string | null;
  } | null;
  /** The colleague a note asks to look at the case (#409). */
  to?: string | null;
  /** An answer's (`svar`) sender, by name, when it is a member or an account; null otherwise. */
  from?: string | null;
}

/** #403: whom an internal note may concern; `herd` for its holder. */
export interface NoteChoice {
  about: "avsandaren" | "innehavaren" | "ingen";
  herd?: string;
}

/** #404: what another item shares with this one: the person, the mailbox, or only the herd. */
export type SameAs = "person" | "address" | "herd";
export type OtherCase = {
  id: number;
  state: ItemState;
  assigned_to: Person | null;
  same: SameAs;
};
export type OtherCases = {
  /** The oldest first, at most ten of `open_total`. */
  open: OtherCase[];
  open_total: number;
  /** The three closed last, of `closed_total`. */
  closed: OtherCase[];
  closed_total: number;
  /** The open ones of the item's herd: what "Tilldela" would gather. */
  herd_open: number;
};
/** #406: an item that came in as maybe a reply about this one. */
export type MaybeReply = { id: number; state: ItemState; unverified: boolean };

export interface InboxDetail extends Omit<InboxItem, "documents"> {
  maybe_replies?: MaybeReply[];
  /** #412: the case this mail may be an answer in, and why it cannot move there when it cannot. */
  answer_to?:
    | (InboxItem & {
        refusal: string | null;
        /** The question it waits for, and the address it went to when that was its sender's. */
        asked?: { text: string | null; address: string | null };
        /** #851: the rabbit whose corrected certificate that case waits for, when this one seems to bring it. */
        corrects?: string;
      })
    | null;
  other_cases?: OtherCases | null;
  message: string | null;
  mentioned_individuals?: string[];
  sender_address: string | null;
  /** Who "Svara avsändaren" mails (a name or the address); null when the sender cannot be mailed. */
  reply_to?: string | null;
  /** A sale request made from the item waits for its answer, which closes the item (#599). */
  sales_waiting?: boolean;
  /** "Välj besättning": the sender's herds, while the item's herd may be chosen among them (docs/inkorg.md). */
  herd_choices?: HerdChoice[];
  /** The item's genebank in lower case, and where the reader may move it ([] while it may not move). */
  genebank?: string | null;
  move_to?: MoveTarget[];
  /** "Fråga genbanksansvarig": whether the item's genebank has another manager with an address to ask. */
  can_ask_managers?: boolean;
  /** "Skriv anteckning" (#403); null for a reader who does not work the item's genebank. */
  note_choices?: NoteChoice[] | null;
  /** #409: whom its handler, the reader, may ask to look at it, and who is asked and has not answered. */
  ask_choices?: Person[];
  asks?: { to: Person; event: number }[];
  /** A mailed item: whether the sender's authentication passed; null for uploads. */
  sender_authenticated: boolean | null;
  documents: InboxDocument[];
  events: InboxEvent[];
  /** What Stamboken mailed about the item (#450): to its sender, and its requests' answers to the buyer. */
  mails?: ItemMail[];
  /** #911: Stamboken's holder of the rabbit an uploaded purchase names. */
  purchase_holder?: {
    number: string;
    herd: string;
    since: string | null;
    certificate_number: boolean;
    /** False: genbanksansvarig decides, not the holder. */
    askable: boolean;
  } | null;
  /** #602: a bought rabbit of the item's certificates without its sale to the item's herd: the item waits for it. */
  sale_missing?: {
    document: number;
    number: string;
    herd: string;
    /** Every bought rabbit without its sale, the first one too. */
    rabbits: { document: number; number: string; herd: string }[];
  } | null;
  /** A report photo (kontroll, individual): the rabbit as the member registered it, keyed as CertForm; else null. */
  registered?:
    | (Partial<Record<keyof CertForm, string | number | null>> & {
        /** Sent from the page of a rabbit already in Stamboken (#532), not registered from the photo. */
        existing?: boolean;
        /** The member ticked that the registry's rows match the paper. */
        attested?: boolean;
      })
    | null;
  /** A sale proposal's round year, or that of the proposal a purchase notice matches. Null for other items. */
  report_year?: number | null;
  /** A sex-change request (ref_type "kon", #368) as its item shows it (#682); null for other items. */
  sex_change?:
    | (SexChange & {
        name: string | null;
        moved_to: string | null;
        /** the reason was purged: say nothing about it */
        reason_purged?: boolean;
        may_decide: boolean;
      })
    | null;
  /** A sale request at genbanksansvarig (ref_type "forsaljningsbegaran", #374), for those who work the item. */
  sale_request?: EscalatedSale | null;
  /** A purchase notice's fields (ref_type "kopanmalan"), or a bought rabbit's sent photos (an upload, S7). */
  ref_data?:
    | {
        number: string;
        from_herd: string;
        date: string;
        individual_id?: number; // a notice's only: sent photos are of a rabbit Stamboken lacks
      }
    | {
        vantande_unge: {
          number: string;
          year: number;
          answer: "sald" | "kvar";
          buyer_herd: string | null;
          sold_on?: string;
        };
      }
    | null;
}

export interface QueueList {
  items: InboxItem[];
  total: number;
  counts: Partial<Record<ItemState, number>>;
  next_untaken?: number[];
  /** With `after`: the next row of the filtered list and its page's offset (#742). */
  next_in_list?: { id: number; offset?: number; group?: QueueGroup } | null;
  /** The grouped list (#743): each group with its items, how many of them are sent, and all that need the reader. */
  groups?: { group: QueueGroup; count: number; shown: number }[];
  needs_you?: number;
  mode_counts?: Record<QueueMode, number>;
  interpretation?: InterpretationSummary;
  /** The scope the server applied, and the genebanks the user manages or helps in. */
  scope?: QueueScope;
  my_genebanks?: number[];
}

export type QueueMode = "nya" | "mina" | "oppna" | "klara";
export type QueueScope = "mina" | "alla";

/** An item of a genebank the user has no role in: readable, but nothing can be saved. */
export const lacksRole = (
  user: QueueUser,
  genebankId: number | null,
  myGenebanks: number[] | null,
) =>
  !user.is_admin &&
  genebankId !== null &&
  myGenebanks !== null &&
  !myGenebanks.includes(genebankId);

/** An RFC 9457 problem as a server action hands it to the client. */
export type Problem = {
  status: number;
  title: string;
  detail: string;
  extensions?: Record<string, unknown>;
};

export const OPEN_STATES: ItemState[] = [
  "ny",
  "tagen",
  "vantar_uppfodare",
  "vantar_foralder",
  "hos_genbanksansvarig",
  "ofullstandig",
];
export const CLOSED_STATES: ItemState[] = ["klar", "dubblett", "skrap"];
// The states in which the item has a handler (app/utils/inbox.py HELD_STATES).
const HELD_STATES: ItemState[] = [
  "tagen",
  "vantar_uppfodare",
  "vantar_foralder",
  "ofullstandig",
];

export const STATE_LABEL: Record<ItemState, string> = {
  ny: "Ny",
  tagen: "Pågår",
  vantar_uppfodare: "Väntar på svar",
  vantar_kull: "Väntar på att modern överförs",
  vantar_foralder: "Väntar på förälder",
  hos_genbanksansvarig: "Hos genbanksansvarig",
  ofullstandig: "Väntar på komplettering",
  klar: "Klart",
  dubblett: "Dubblett",
  skrap: "Skräp",
};

export const KIND_LABEL: Record<string, string> = {
  upload: "Uppladdning",
  mail: "Mejl",
  meddelande: "Meddelande",
  kontroll: "Ärende",
  avisering: "Avisering",
};

export const DOC_STATUS_LABEL: Record<DocStatus, string> = {
  ny: "Att lägga in",
  vantar_foralder: "Väntar på förälder",
  sparad: "Inlagt, maskning kvar",
  klar: "Klart",
  avfardad: "Avfärdat",
};

/**
 * #803: an undone registration the document still shows, its original erased (or a report photo): no rabbit is saved.
 * A released document is "ny" again and saved as any other.
 */
export const undoneKept = (
  d: Pick<InboxDocument, "status" | "registration_undone">,
) =>
  !!d.registration_undone &&
  d.status !== "ny" &&
  d.status !== "vantar_foralder";

/** A document's status in words: one a sale request's answer made done says how the request ended (#450). */
export function docStatusLabel(
  d: Pick<
    InboxDocument,
    "status" | "sale_ended" | "registration_undone" | "paper_waits" | "replaced"
  >,
): string {
  if (d.paper_waits)
    return d.paper_waits.got ? "Fotot behövs inte" : "Väntar på rättat intyg";
  if (d.replaced) return "Ersatt av det rättade intyget";
  if (undoneKept(d)) return "Registreringen ångrad";
  if (d.status === "avfardad" && d.sale_ended)
    return d.sale_ended === "godkand"
      ? "Försäljningen registrerad"
      : "Försäljningen avvisad";
  return DOC_STATUS_LABEL[d.status] ?? d.status;
}

export interface ItemMail {
  kind: string;
  at: string;
  status: string;
  /** The item's sender, the buyer herd's main member (a sale request's answer), or the litter's breeder (#931). */
  to: "sender" | "buyer" | "breeder";
  /** The state of the sale request the mail is about, if any. */
  sale: string | null;
  /** The event whose note the mail carries (an incomplete item). */
  event?: number | null;
}

export const DOC_TYPE_LABEL: Record<DocType, string> = {
  intyg: "Intyg",
  bevis: "Bevis",
  arsblankett: "Årsblankett",
  annat: "Annat",
};

/**
 * The new certificate has no boxes for the seller and the buyer: its copy is the whole photo, never masked
 * (Jonas 2026-12-08). An old one, or one whose format is not set, is masked. The API's WHOLE_COPY_FORMATS decides.
 */
export const UNMASKED_FORMATS = ["intyg_b"];

/**
 * A digital certificate, on screen or printed: the rabbit is in Stamboken already, so a photo of one is never saved
 * (#446) nor copied onto the rabbit, but dismissed (Jonas 2026-12-08). The API's DIGITAL_FORMATS decides.
 */
export const DIGITAL_FORMATS = ["digitalt_v2", "v1_pdf"];

/** An older paper has a box where the seller signs the sale (#734); a format not set may be one. */
export const hasSellerBox = (format: string | null | undefined): boolean =>
  ![...UNMASKED_FORMATS, ...DIGITAL_FORMATS].includes(format ?? "");

export const CERT_FORMAT_LABEL: Record<string, string> = {
  handskrivet: "Handskrivet (grönt)",
  datorskrivet: "Datorskrivet",
  v1_pdf: "Utskriven PDF",
  intyg_b: "Intyg B (nytt, tomt)",
  digitalt_v2: "Digitalt med QR-kod",
};

export const WARNING_LABEL: Record<string, string> = {
  lag_upplosning: "låg upplösning",
  suddig: "kan vara oskarp",
  for_mork: "för mörk",
  for_ljus: "för ljus",
};

export const kindLabel = (kind: string) => KIND_LABEL[kind] ?? kind;

// #697: the sorts of a `kontroll` item whose title names the case and its rabbit (a sex request has its own).
const CASE_SORTS = [
  "individual",
  "kopanmalan",
  "sale_proposal",
  "forsaljningsbegaran",
];

export const caseSort = (item: { ref_type?: string | null }) =>
  item.ref_type && CASE_SORTS.includes(item.ref_type) ? item.ref_type : null;

export const caseTitle = (
  item: Partial<Pick<InboxItem, "ref_type" | "rabbit_number">>,
  t: TFunction,
) => {
  const sort = caseSort(item);
  if (!sort) return null;
  return item.rabbit_number
    ? t(`queue.cases.${sort}.title`, { number: item.rabbit_number })
    : t(`queue.cases.${sort}.bare`);
};

/** Where a purchase notice's sale is made: the status view while the seller's waits, else the rabbit's page. */
export const purchaseStep = (
  item: Pick<
    InboxDetail,
    "report_year" | "genebank_id" | "herd" | "rabbit_number"
  >,
  data: { date: string },
  miljo: string,
) => {
  if (item.report_year && item.genebank_id)
    return {
      pending: true as const,
      href: `/stamboken/arsrapport/status/${item.report_year}?genebank_id=${item.genebank_id}`,
    };
  // The number the rabbit has now, never the notice's: that one may be another rabbit's since a renumbering.
  if (!item.rabbit_number) return null;
  const sale = new URLSearchParams({
    salj: "1",
    till: item.herd ?? "",
    datum: data.date,
    miljo, // the rabbit page opens the sale only in the notice's environment
  });
  return {
    pending: false as const,
    href: `/stamboken/individ/${encodeURIComponent(item.rabbit_number)}?${sale}`,
  };
};

/** An upload has no subject: its photos and herd name it (#743); null for the rest, and without a herd or photos. */
export const uploadTitle = (
  item: Pick<InboxItem, "subject" | "kind"> & {
    herd?: string | null;
    documents?: number | unknown[];
  },
  t: TFunction,
) => {
  const count = Array.isArray(item.documents)
    ? item.documents.length
    : item.documents;
  return item.kind === "upload" && !item.subject?.trim() && item.herd && count
    ? t("queue.photosFrom", { count, herd: item.herd })
    : null;
};

export const queueSubject = (
  item: Pick<InboxItem, "subject" | "kind" | "sex_change"> &
    Partial<Pick<InboxItem, "ref_type" | "rabbit_number">> &
    Parameters<typeof uploadTitle>[0],
  t: TFunction,
) =>
  (item.sex_change &&
    t("sexCase.subject", {
      number: item.sex_change.number,
      before: t(`sexCase.sex.${item.sex_change.before || "unknown"}`),
      after: t(`sexCase.sex.${item.sex_change.after}`),
    })) ||
  caseTitle(item, t) ||
  item.subject?.trim() ||
  uploadTitle(item, t) ||
  t(`queue.kinds.${item.kind}`, { defaultValue: kindLabel(item.kind) });

type StateFacts = Pick<InboxItem, "state" | "assigned_to"> &
  Partial<
    Pick<
      InboxItem,
      | "sender"
      | "member_name"
      | "waiting_on"
      | "genebank_name"
      | "genebank_managers"
    >
  >;

// The genebank's managers as the label names them: one, or two joined by "och"; none or more: null.
const managerNames = (item: StateFacts, t: TFunction) => {
  const names = item.genebank_managers ?? [];
  return names.length === 1 || names.length === 2
    ? names.join(` ${t("queue.and")} `)
    : null;
};

/** Whom the item's question went to; null when that is not known. */
const askedWho = (item: StateFacts, t: TFunction) => {
  const asked = item.waiting_on;
  return asked?.to === "innehavaren" || asked?.to === "saljaren"
    ? asked.herd
    : asked?.to === "avsandaren"
      ? (item.sender?.name ?? item.member_name)
      : asked?.to === "genbanksansvarig"
        ? t("queue.genebankManager")
        : null;
};

/** #599: one name per state; the text says exactly where the item is (docs/inkorg.md "Lägen"). */
export function queueStatus(item: StateFacts, userId: number, t: TFunction) {
  const name = item.assigned_to?.name;
  if (item.state === "tagen") {
    if (item.assigned_to?.id === userId) return t("queue.states.mine");
    return name ? t("queue.states.tagen", { name }) : t("queue.states.taken");
  }
  if (item.state === "vantar_uppfodare") {
    const who = askedWho(item, t);
    return who
      ? t("queue.states.waitingFrom", { who })
      : t("queue.states.vantar_uppfodare");
  }
  if (item.state === "hos_genbanksansvarig") {
    const breed = item.genebank_name;
    if (!breed) return t("queue.states.hos_genbanksansvarig");
    return t("queue.states.hosNamed", {
      who: managerNames(item, t) ?? t("queue.genebankManager"),
      breed,
    });
  }
  return t(`queue.states.${item.state}`);
}

/** One who sent the item works it too: their name as handler is the sender's. */
export const handlerSent = (
  item: Pick<InboxItem, "assigned_to"> & Partial<Pick<InboxItem, "sender">>,
) => Boolean(item.sender) && item.sender?.id === item.assigned_to?.id;

/** The label names the sender: hidden from a Tyck till report (docs/tyck-till.md), as the sender's name is. */
export const namesSender = (item: StateFacts) =>
  (item.state === "vantar_uppfodare" && item.waiting_on?.to === "avsandaren") ||
  (item.state === "tagen" && handlerSent(item));

/** The button that hands the item to genbanksansvarig, naming who gets it. */
export function handoverLabel(item: StateFacts, t: TFunction) {
  const breed = item.genebank_name;
  if (!breed) return ACTION_LABEL.hos_genbanksansvarig;
  const who = managerNames(item, t);
  return who
    ? t(
        item.genebank_managers?.length === 2
          ? "queue.handoverNamedTwo"
          : "queue.handoverNamed",
        { who, breed },
      )
    : t("queue.handover", { breed });
}

export function queueWait(from: string, now: number, t: TFunction) {
  const minutes = Math.max(0, (now - Date.parse(from)) / 60_000);
  if (minutes < 60)
    return t("queue.minutes", { count: Math.max(1, Math.floor(minutes)) });
  if (minutes < 1440)
    return t("queue.hours", { count: Math.round(minutes / 60) });
  return t("queue.days", { count: Math.floor(minutes / 1440) });
}

/** #409: the note in which the case's handler asks the reader to look at it, while it has no answer. */
export function askOf(item: InboxDetail, userId: number) {
  const ask = item.asks?.find(({ to }) => to.id === userId);
  const note = ask && item.events.find(({ id }) => id === ask.event);
  return note?.user
    ? {
        event: note.id,
        by: note.user.name,
        text: String(note.detail?.anteckning ?? ""),
      }
    : null;
}

/** #409: the last answer to what the case's handler asked, for the handler and the one who answered. */
export function lastAnswer(item: InboxDetail, userId: number) {
  const handler = item.assigned_to?.id;
  const answer =
    !item.closed_at &&
    item.events.findLast(
      (e) =>
        e.detail?.answers &&
        (handler === userId || e.user?.id === userId) &&
        item.events.some(
          (asked) =>
            asked.id === e.detail?.answers && asked.user?.id === handler,
        ),
    );
  return answer
    ? {
        by: answer.user?.id === userId ? null : (answer.user?.name ?? null),
        text: String(answer.detail?.anteckning ?? ""),
      }
    : null;
}

/** #743: what a row of the reader's groups asks for, and the word on its button. `named`: it names the sender. */
export function queueTodo(
  item: InboxItem,
  userId: number,
  now: number,
  t: TFunction,
  lang = "sv",
) {
  const time = queueWait(item.state_changed_at, now, t);
  const say = (key: string, action: string, who?: string | null) => ({
    text: t(`queue.todo.${key}`, {
      time,
      who: who || t("queue.todo.sender"),
    }),
    action: t(`queue.todo.${action}`),
    named: Boolean(who),
  });
  if (item.group === "nytt") {
    if (item.asked) return say("toLookAt", "answer", item.assigned_to?.name);
    if (item.assigned_to && item.assigned_to.id !== userId)
      return say("answered", "open", item.assigned_to.name);
    return item.news
      ? say(
          item.news.kind,
          item.news.kind === "kanske_svar" ? "compare" : "read",
        )
      : say("seen", "open"); // read by opening it, which the reader is doing
  }
  if (item.group === "beslut") {
    if (item.sex_change) return say("sex", "open");
    if (item.ref_type === "kopanmalan") return say("bought", "open");
    if (item.ref_type === "sale_proposal") return say("sold", "open");
    // who asked is in the case: the handler may have changed since
    return say(
      item.waiting_on?.to === "genbanksansvarig" ? "asked" : "decide",
      "open",
    );
  }
  if (
    item.group === "folj" &&
    item.follow_up_on &&
    item.assigned_to?.id === userId
  )
    return {
      ...say("waited", "chase"),
      text:
        item.follow_up_on === formatDate(new Date(now).toISOString())
          ? t("queue.todo.followUpToday")
          : t("queue.todo.followUp", {
              day: formatDay(item.follow_up_on, lang),
            }),
    };
  if (item.state === "tagen")
    return item.group === "folj" || item.group === "liggande"
      ? say("stalled", item.assigned_to?.id === userId ? "goOn" : "chase")
      : item.has_asked?.length
        ? say("hasAsked", "goOn", item.has_asked.join(", "))
        : say("started", "goOn");
  if (item.state === "vantar_uppfodare") {
    // an escalated sale waits for them only since the escalation, not since the state began
    if (item.waiting_on?.to === "genbanksansvarig")
      return say("managerSilent", "chase");
    const who = askedWho(item, t);
    return who ? say("unanswered", "chase", who) : say("noAnswer", "chase");
  }
  if (item.state === "ofullstandig")
    return say("incomplete", "chase", accountOrLink(item) ?? item.member_name);
  return say(item.state === "vantar_foralder" ? "parent" : "waited", "chase");
}

const WAITED_LONG = 7 * 86_400_000; // as the first reminder (app/utils/inbox_purge.py REMIND_WAITING_AFTER)

/** The day still to come that the handler has chosen (#743). */
export const plannedDay = (item: InboxItem, now: number) =>
  item.follow_up_on &&
  item.follow_up_on > formatDate(new Date(now).toISOString())
    ? item.follow_up_on
    : null;

/**
 * #743: how long the row's state has lasted: a new item since it came, any other since it got there. `late` when it
 * has waited a week for someone; an item being worked on is late only when it stands still.
 */
export function queueSince(item: InboxItem, now: number, t: TFunction) {
  const from =
    item.closed_at ??
    (item.state === "ny" ? item.received_at : item.state_changed_at);
  const time = queueWait(from, now, t);
  const key = item.closed_at
    ? "closed"
    : item.state === "ny"
      ? "came"
      : item.state === "tagen"
        ? "since"
        : "waited";
  const late =
    !item.closed_at &&
    !plannedDay(item, now - WAITED_LONG) && // nor in the week after the day, as in queue_groups
    (item.stalled ||
      (item.state !== "tagen" && now - Date.parse(from) >= WAITED_LONG));
  return { text: t(`queue.age.${key}`, { time }), late };
}

// Who sent an item with an account; the report's photo through a member's personal link has none, so the
// link is named by the herd of its report code (old items too: no event is read). A sale request at
// genbanksansvarig (#374) has no sender either: its herd is the buyer that asked.
export const accountOrLink = (item: {
  kind: string;
  herd: string | null;
  sender: Person | null;
  ref_type?: string | null;
}): string | null =>
  item.sender?.name ??
  (item.ref_type === "forsaljningsbegaran"
    ? `Försäljningsbegäran från besättning ${item.herd}`
    : item.kind === "kontroll" && item.herd
      ? `Länken för besättning ${item.herd}`
      : null);

// Who sent the item: its account, else the link or the account its arrival names (a purchase notice has no
// sender_user: a link's history says `via`, an account's is the event's user), else the mail's address. The user of a
// forwarded mail's arrival (#601) only passed it on.
export function senderText(item: InboxDetail): string | null {
  const arrived = item.events.find((e) => e.kind === "inkommen");
  const via = arrived?.detail?.via;
  return (
    item.sender?.name ??
    (typeof via === "string" ? via : null) ??
    (arrived?.detail?.forwarded ? null : arrived?.user?.name) ??
    accountOrLink(item) ??
    item.sender_address
  );
}

/** #412: the case where this one's mail now lies as an answer, or null. */
export const answerMovedTo = (item: InboxDetail) =>
  item.events.some((e) => e.kind === "svar_flyttat") ? item.duplicate_of : null;

/** Its handler may write to someone: also one more question while it waits for an answer to one (#758). */
export const mayAsk = (
  item: Pick<
    InboxItem,
    "ref_type" | "assigned_to" | "state" | "waiting_on" | "waits_for_sales"
  >,
  user: Pick<QueueUser, "id">,
) =>
  item.ref_type !== "kon" &&
  item.assigned_to?.id === user.id &&
  (item.state === "tagen" ||
    (item.state === "vantar_uppfodare" &&
      !item.waits_for_sales &&
      !!item.waiting_on &&
      item.waiting_on.to !== "saljaren"));

/** Time since `from`, in plain words. */
export function waited(from: string, now = Date.now()): string {
  const hours = (now - Date.parse(from)) / 3_600_000;
  if (!(hours >= 1)) return "under en timme";
  if (hours < 48) {
    const h = Math.floor(hours);
    return h === 1 ? "1 timme" : `${h} timmar`;
  }
  return `${Math.floor(hours / 24)} dagar`;
}

// ---------------------------------------------------------------------------
// Who may do what (docs/inkorg.md "Lägen" and "Roller")

export type QueueUser = {
  id: number;
  is_admin: boolean;
  is_manager: number[] | null;
};

/** A manager of the genebank, or an admin; an item without genebank: any manager. */
export function manages(user: QueueUser, genebankId: number | null): boolean {
  const managed = user.is_manager ?? [];
  if (user.is_admin) return true;
  return genebankId === null
    ? managed.length > 0
    : managed.includes(genebankId);
}

export type ItemAction =
  | "ta"
  | "arbeta_vidare"
  | "ta_over"
  | "tilldela"
  | "hos_genbanksansvarig"
  | "vantar_foralder"
  | "ofullstandig"
  | "dubblett"
  | "skrap"
  | "klar"
  | "klar_utan_forsaljning"
  | "oppna";

export const ACTION_LABEL: Record<ItemAction, string> = {
  ta: "Jag tar den",
  arbeta_vidare: "Arbeta vidare",
  ta_over: "Ta över",
  tilldela: "Tilldela",
  hos_genbanksansvarig: "Lämna till genbanksansvarig",
  vantar_foralder: "Väntar på förälder",
  ofullstandig: "Väntar på komplettering",
  dubblett: "Dubblett",
  skrap: "Skräp",
  klar: "Stäng ärendet",
  klar_utan_forsaljning: "Stäng utan försäljning",
  oppna: "Öppna igen",
};

type ItemFacts = Pick<InboxItem, "state" | "assigned_to" | "genebank_id"> & {
  /** The count (queue list) or the documents themselves (working view). */
  documents?: number | Pick<InboxDocument, "status">[];
  /** With the count: how many are done or dismissed. */
  documents_done?: number;
  ref_type?: InboxItem["ref_type"];
  sale_missing?: InboxDetail["sale_missing"];
  sales_waiting?: boolean;
};

// Decided outside the queue's actions, which all answer 409 (inbox.DECIDED_ELSEWHERE): a sex request (#368) by
// Godkänn or Avslå, a sale request at genbanksansvarig (#374) in its item.
const DECIDED_ELSEWHERE = ["kon", "forsaljningsbegaran"];

export const shownAssignment = (
  item: Pick<
    InboxItem,
    | "assigned_to"
    | "assigned_at"
    | "state"
    | "state_changed_at"
    | "follow_up_on"
    | "last_asked"
  >,
) => ({
  assigned_to: item.assigned_to?.id ?? null,
  assigned_at: item.assigned_at,
  state: item.state,
  state_changed_at: item.state_changed_at,
  follow_up_on: item.follow_up_on,
  last_asked: item.last_asked,
});

const isMine = (item: ItemFacts, user: QueueUser) =>
  item.assigned_to?.id === user.id;

/**
 * The actions the transition table allows this user on this item. "Arbeta
 * vidare" is …/ta by the handler of a waiting item: it becomes "tagen" again.
 */
export function itemActions(
  item: ItemFacts,
  user: QueueUser,
  myGenebanks: number[] | null = null,
): ItemAction[] {
  const actions: ItemAction[] = [];
  if (item.ref_type && DECIDED_ELSEWHERE.includes(item.ref_type))
    return actions;
  // Seen by the whole queue, taken only by those with a role in its genebank.
  const mayTake = !lacksRole(user, item.genebank_id, myGenebanks);
  const mine = isMine(item, user);
  const boss = manages(user, item.genebank_id);
  if (OPEN_STATES.includes(item.state)) {
    if (!item.assigned_to) {
      if (mayTake) actions.push("ta");
    } else if (!mine) {
      if (mayTake) actions.push("ta_over");
    } else if (item.state !== "tagen") actions.push("arbeta_vidare");
    if (boss) actions.push("tilldela");
  }
  if (mine && item.state === "tagen")
    actions.push("hos_genbanksansvarig", "vantar_foralder", "ofullstandig");
  if (mine && HELD_STATES.includes(item.state))
    actions.push("dubblett", "skrap");
  // Nothing left to save: a message is closed once answered, whatever its kind, and one of the queue's own items
  // whose last document an answered sale request (#374) made done while it waited for something else. Another
  // feature's item (ref_type) closes by its own decision.
  const docs = item.documents;
  const count = Array.isArray(docs) ? docs.length : docs;
  const done = item.ref_type
    ? 0
    : Array.isArray(docs)
      ? docs.filter((d) => ["klar", "avfardad"].includes(d.status)).length
      : (item.documents_done ?? 0);
  // #599: in the working view (the documents themselves) the button is always there, disabled while anything is left
  // (klarLeft); the queue list's count only offers it once all is done.
  const always = !item.ref_type && Array.isArray(docs) && docs.length > 0;
  if (
    mine &&
    HELD_STATES.includes(item.state) &&
    count !== undefined &&
    (count - done === 0 || always)
  )
    // #602: a bought rabbit without its sale: Klar only as the handler's own decision
    // a request still waiting holds it first: its answer closes it, Stäng utan försäljning is refused (Codex 2026-12-20)
    actions.push(
      item.sale_missing && !item.sales_waiting && count - done === 0
        ? "klar_utan_forsaljning"
        : "klar",
    );
  if (CLOSED_STATES.includes(item.state) && boss) actions.push("oppna");
  return actions;
}

type StepDoc = Pick<
  InboxDocument,
  | "status"
  | "doc_type"
  | "cert_format"
  | "has_copy"
  | "registration_undone"
  | "paper_waits"
> & { name_refused?: boolean } & {
  id?: number;
  shown_copy?: InboxDocument["shown_copy"];
};

// A digital certificate is in Stamboken already: its photo is dismissed, never saved or copied (DIGITAL_FORMATS).
const digital = (d: StepDoc) =>
  d.doc_type === "intyg" && DIGITAL_FORMATS.includes(d.cert_format ?? "");

/** #599: what is left before the handler can finish the item, per document not done or dismissed; empty when ready. */
export function klarLeft(item: {
  documents: StepDoc[];
  sales_waiting?: boolean;
  sale_missing?: InboxDetail["sale_missing"];
}): string[] {
  const many = item.documents.length > 1;
  const left = item.documents.flatMap((d, i) => {
    if (d.status === "klar" || d.status === "avfardad") return [];
    // a digital certificate's bought rabbit lacking its sale: dismissing would close the item without it (Codex)
    const bought = item.sale_missing?.rabbits.find((r) => r.document === d.id);
    const what = undoneKept(d)
      ? "avfärda dokumentet"
      : digital(d)
        ? bought
          ? `registrera köpet av ${bought.number} under Köpt kanin`
          : d.name_refused
            ? "sök upp kaninen under Köpt kanin och registrera köpet, eller avfärda fotot om inget köptes"
            : "avfärda fotot av det digitala intyget"
        : d.paper_waits
          ? d.paper_waits.got
            ? "avfärda fotot"
            : "lägg in det rättade intyget, eller avfärda fotot"
          : d.status === "sparad"
            ? "lägg bilden på kaninens sida"
            : d.status === "vantar_foralder"
              ? "lägg in föräldern"
              : d.doc_type === "intyg"
                ? "spara kaninen, lägg bilden på kaninens sida"
                : "lägg in dokumentet";
    return [many ? `dokument ${i + 1}: ${what}` : what];
  });
  // the seller's answer closes the item itself (Codex 2026-12-20)
  return item.sales_waiting ? [...left, "svaret på försäljningsbegäran"] : left;
}

/** #599 "Klart när": the steps of each document not dismissed, with whether each is done. */
export function klarSteps(item: { documents: StepDoc[] }) {
  const many = item.documents.length > 1;
  return item.documents.flatMap((d, i) => {
    if (d.status === "avfardad" || undoneKept(d)) return [];
    // done without a copy (a sale registered from it), or a digital one: one step (Codex 2026-12-20)
    const steps =
      d.doc_type === "intyg" &&
      !digital(d) &&
      !(d.status === "klar" && !d.has_copy)
        ? [
            {
              text: "Kaninen är sparad",
              done: d.status === "sparad" || d.status === "klar",
            },
            {
              // #859: another document's copy is the one on the page
              text: d.paper_waits
                ? d.paper_waits.got
                  ? "Fotot är avfärdat"
                  : "Intyget är rättat och inlagt"
                : d.shown_copy
                  ? "Kopian är gjord"
                  : "Bilden ligger på kaninens sida",
              done: d.status === "klar",
            },
          ]
        : [{ text: "Inlagt", done: d.status === "klar" }];
    const label = (name: string) => (many ? `${i + 1}. ${name}` : name);
    return [{ doc: label(DOC_TYPE_LABEL[d.doc_type]), steps }];
  });
}

/** PATCH …/dokument and …/maskning: the handler, in a state with a handler. */
export const canEditDocuments = (item: ItemFacts, user: QueueUser) =>
  isMine(item, user) && HELD_STATES.includes(item.state);

/** …/spara and …/overlat: the handler, in "tagen", and no ref_type. */
export const canSave = (
  item: ItemFacts & Pick<InboxItem, "ref_type">,
  user: QueueUser,
) => isMine(item, user) && item.state === "tagen" && item.ref_type === null;

/** …/overlat: as canSave, and also a report photo (kontroll on a rabbit), which the queue closes itself (#515). */
export const canSell = (
  item: ItemFacts & Pick<InboxItem, "ref_type" | "kind">,
  user: QueueUser,
) =>
  canSave(item, user) ||
  (isMine(item, user) &&
    item.state === "tagen" &&
    item.kind === "kontroll" &&
    item.ref_type === "individual");

// ---------------------------------------------------------------------------
// Documents

const OPEN_DOCS: DocStatus[] = ["ny", "sparad"];

/**
 * The next document that needs work, from `currentId` on and round the list:
 * the current one first while it is still open (a saved certificate still
 * needs its masking), unless `skipCurrent` ("Hoppa över"). A document waiting
 * for a parent is not open. null when nothing is left.
 */
export function nextOpenDocument(
  docs: Pick<InboxDocument, "id" | "status">[],
  currentId: number | null,
  skipCurrent = false,
): number | null {
  const start = Math.max(
    0,
    docs.findIndex((d) => d.id === currentId),
  );
  for (let i = 0; i < docs.length; i++) {
    const doc = docs[(start + i) % docs.length];
    if (skipCurrent && doc.id === currentId) continue;
    if (OPEN_DOCS.includes(doc.status)) return doc.id;
  }
  return null;
}

// ---------------------------------------------------------------------------
// What a certificate shows (…/spara) and a sale (…/overlat)

/** One string per field on the certificate (docs/inkorg.md, "Spara det intyget visar"). */
export type CertForm = {
  paper_number: string;
  paper_certificate: string;
  name: string;
  sex: "" | "female" | "male";
  birth_date: string;
  color: string;
  /** #729: optional free text, not read by the interpreter. */
  color_note: string;
  eye_color: string;
  claw_color: string;
  belly_color: string;
  litter_size: string;
  litter_size6w: string;
  mother: string;
  father: string;
  /** pappersintyg: the rabbit's number in Stamboken. */
  individual: string;
};

export type SaveMode = "ny_kanin" | "pappersintyg";

const EMPTY_FORM: CertForm = {
  paper_number: "",
  paper_certificate: "",
  name: "",
  sex: "",
  birth_date: "",
  color: "",
  color_note: "",
  eye_color: "",
  claw_color: "",
  belly_color: "",
  litter_size: "",
  litter_size6w: "",
  mother: "",
  father: "",
  individual: "",
};

/**
 * The form's first values: empty, or what the image reading proposes (läst and härlett carry a value). The count
 * alive at 6 weeks only as read: one taken from the registry may be a litter's unconfirmed copy of its count born,
 * and saving would confirm it.
 */
export function initialCertForm(proposal: Proposal | null): CertForm {
  const form = { ...EMPTY_FORM };
  for (const key of Object.keys(EMPTY_FORM) as (keyof CertForm)[]) {
    if (key === "litter_size6w" && proposal?.fields[key]?.source !== "läst")
      continue;
    const value = proposal?.fields[key]?.value;
    if (value !== undefined && value !== null)
      Object.assign(form, { [key]: String(value) });
  }
  return form;
}

/** The grandparents on the paper: typed only to compare with the registry, never saved. */
export type Grandparents = Record<
  "morfar" | "mormor" | "farfar" | "farmor",
  string
>;
export type RowKey = keyof CertForm | keyof Grandparents;

/**
 * The number read in a field, as the registry writes it: as the proposal parsed it, else (a proposal stored before
 * #809) as `read` stands, with the genebank's letter when it has none. Null when it is no number.
 */
export const numberRead = (
  field: ProposedField | undefined,
  letter = "",
): string | null => {
  if (!field) return null;
  const read = field.read?.trim() ?? "";
  return (
    field.number ??
    (field.value ? String(field.value) : null) ??
    normalNumber(read) ??
    normalNumber(letter + read)
  );
};

/**
 * The grandparents as the reading has them: they have no field (#445), so this is what the table compares with the
 * registry. Nothing not read off the paper (the proposal fills an unread box from the registry itself), and nothing
 * the reading is unsure of. A number read without its letter gets the genebank's.
 */
export function initialGrandparents(
  proposal: Proposal | null,
  letter = "",
  /** Köpt kanin: only what stands as a number in `read`, for there is no box to correct it in (Codex 2026-12-29). */
  asItStands = false,
): Grandparents {
  const value = (key: keyof Grandparents) => {
    const field = proposal?.fields[key];
    if (!field?.read) return "";
    if (field.value !== undefined && field.value !== null)
      return String(field.value);
    if (field.source === "osäker") return "";
    return (
      numberRead(
        asItStands ? { ...field, number: undefined } : field,
        letter,
      ) ?? ""
    );
  };
  return {
    morfar: value("morfar"),
    mormor: value("mormor"),
    farfar: value("farfar"),
    farmor: value("farmor"),
  };
}

/** #756: the sender's grandparents, in the shape initialGrandparents reads a proposal. */
export const writtenGrandparents = (
  raw: Record<string, unknown> | null | undefined,
  proposal?: Proposal | null,
): Proposal => ({
  fields: Object.fromEntries(
    (["morfar", "mormor", "farfar", "farmor"] as const).map((key) => [
      key,
      {
        value: null,
        source: "läst",
        read: boxText(raw?.[key]),
        number: proposal?.fields[key]?.number,
      },
    ]),
  ),
  checks: [],
});

/** #874: a number read off the photo, or written by the sender. */
export type ReadAs = { number: string; from: "photo" | "sender" };

// The reconciliation table (docs/inkorg.md, "Avstämning"): each row beside the
// registry, recomputed from what the handler typed, and the checks in words.
export type RowStatus = "stammer" | "skiljer" | "osaker" | "ingen";
export type NearRabbit = {
  number: string;
  name: string | null;
  sex: string | null;
};
export type ReconciledRow = {
  /** A new rabbit's grandparent: Stamboken has one there whom the user may read, also a voided one, without `link` (#809). */
  known?: boolean;
  /** The number of the rabbit the row names, when the reader may open it (#268). */
  link?: string;
  registry: string | number | null;
  status: RowStatus;
  /** The registry's value as the field takes it, only where "Samma som Stamboken" may fill it in (#706). */
  value?: string | number;
  /** What the status was checked against, in words ("finns i registret", "ledigt"). */
  note?: string;
  /** A new rabbit's number already in the registry: that rabbit, to switch to. */
  existing?: string;
  /** #787: a new rabbit's number that is not its litter's, where Stamboken's may be taken: answered on the row. */
  conflict?: NumberCheck;
  /** And the number it is about, as it was typed. */
  typed?: string;
  /** A number not in the registry: those one character off, to pick from. */
  near?: NearRabbit[];
  /** #874: a new rabbit's father or mother: who it may be by the rest of the paper, and how many more as likely. */
  suggested?: {
    /** `asks`: as below, once this one is filled in. */
    rabbits: { number: string; text: string; asks?: ReadAs[] }[];
    more: number;
  };
  /** #874: a new rabbit's father or mother: the numbers read that are not the one typed. The save wants to know why. */
  asks?: ReadAs[];
  /** #763: the birth date row, when the typed year is not the one the number carries. */
  tip?: string;
  /** #869: a grandparent that differs: what is likeliest, a slip on the paper or another father or mother. */
  advice?: {
    kind: "skrivfel" | "foralder" | "oklart";
    text: string;
    /** #880: the box the number was copied from, "morfar". */
    same_as?: string;
  };
  /** #701: the name row of a rabbit in Stamboken: whether this handler may change its name. */
  may_change?: boolean;
  /** That rabbit's id, sent back with a change of its name. */
  rabbit?: number;
};
export type Reconciliation = {
  rows: Partial<Record<RowKey, ReconciledRow>>;
  /** `adds` (#762): a value the save adds to the rabbit, repeated under "När du sparar". */
  checks: (Proposal["checks"][number] & { adds?: boolean })[];
  /** #763: the herd that has the compared rabbit. */
  holder?: string;
  /** #879: another than its breeder has it: both are written to, once the certificate is saved. */
  sold?: boolean;
  /** #870: the rows that a certificate waiting on the rabbit is wrong on: compared as they are read. */
  wrong_before?: RowKey[];
};
/**
 * What Spara would write, from the save itself run and rolled back
 * (…/provspara): its lines, or the save's own refusal (`problem`, worded as
 * Spara's), or `busy` when another write in the herd held it up.
 */
export type TrialSave = {
  plan: string[];
  refused: boolean;
  busy?: boolean;
  problem?: { title: string; detail: string };
  /** #931: the kits of the kullista the save marks as dead, which Spara sends back. */
  mark_dead?: MarkDeadOffer;
};

/** The lines of "När du sparar"; null for a trial that could not be had. */
export function trialLines(trial: TrialSave | null): string[] | null {
  if (trial === null) return null;
  if (trial.busy)
    return [
      "Stamboken väntade på en annan ändring i samma besättning. Rutan visas igen när du ändrar något.",
    ];
  if (trial.refused && trial.mark_dead)
    return [
      trial.mark_dead.count === 1
        ? "Svara först på vilken unge som är död."
        : "Svara först på vilka ungar som är döda.",
    ];
  if (trial.problem)
    return [`Spara avvisas: ${problemText({ status: 400, ...trial.problem })}`];
  return trial.plan;
}

/** "g1 2511" as the registry writes it, "G1-2511"; null for another shape. */
export function normalNumber(text: string): string | null {
  const m = text
    .trim()
    .toUpperCase()
    .match(/^([A-Z]+)\s*(\d{1,5})\s*[-–\s]\s*(\d{4,5})$/);
  return m ? `${m[1]}${m[2]}-${m[3]}` : null;
}

/**
 * What a number field holds after `raw` was typed or pasted into it (#445): "" for the genebank's `letter` alone, the
 * letter before digits. While the field was `empty` it showed the letter, so a letter after it replaces it: another
 * number with its letter, or a name ("Gmira"). GX1 and MX1 are herds of their own.
 */
export function withLetter(letter: string, raw: string, empty = true): string {
  if (!letter) return raw;
  const text = raw.trimStart();
  if (text.toUpperCase() === letter) return "";
  if (/^\d/.test(text)) return letter + text;
  // never "MM1274-2512", whatever the field had
  const after =
    text.toUpperCase().startsWith(letter) &&
    (/^.[GM]\s*\d/i.test(text) ||
      (empty && /^.\p{L}/u.test(text) && !/^[GM]X(\d|$)/i.test(text)));
  return after ? text.slice(1) : raw;
}

/** A date read as ÅÅÅÅ-MM-DD, ÅÅMMDD or D/M-ÅÅ(ÅÅ), as ÅÅÅÅ-MM-DD; null otherwise, or in the future (98 is 1998). */
function isoDate(text: string): string | null {
  const t = text.trim().replace(/\.$/, "");
  const ymd =
    t.match(/^(\d{4})-?(\d{2})-?(\d{2})$/) ??
    t.match(/^(\d{2})(\d{2})(\d{2})$/);
  const dmy = t.match(/^(\d{1,2})\/(\d{1,2})[-/ ]?(\d{4}|\d{2})$/);
  const parts = ymd
    ? [ymd[1], ymd[2], ymd[3]]
    : dmy
      ? [dmy[3], dmy[2], dmy[1]]
      : null;
  if (!parts) return null;
  const [y, m, d] = parts.map(Number);
  const day = new Date(Date.UTC(y < 100 ? 2000 + y : y, m - 1, d));
  if (day.getUTCMonth() !== m - 1 || day.getUTCDate() !== d) return null;
  if (day.getTime() > Date.now()) return null;
  return day.toISOString().slice(0, 10);
}

/**
 * "Ta inläst": what the reading saw, as the field takes it (a number as the
 * registry writes it, a date as ÅÅÅÅ-MM-DD); null when the field cannot take
 * it (a sex, date, count or colour it has no value for).
 */
export function takeRead(
  key: RowKey,
  read: string,
  colors: string[],
): string | null {
  const text = read.trim();
  switch (key) {
    case "sex":
      return /^hon/i.test(text) ? "female" : /^han/i.test(text) ? "male" : null;
    case "birth_date":
      return isoDate(text);
    case "litter_size":
    case "litter_size6w":
      return text.match(/^(\d{1,2})\s*(st\.?)?$/i)?.[1] ?? null;
    case "color":
      if (!colors.length) return text;
      return colors.find((c) => c.toLowerCase() === text.toLowerCase()) ?? null;
    case "name":
    case "paper_certificate":
      return text;
    default:
      return normalNumber(text) ?? text;
  }
}

/** A proposal that found the rabbit in Stamboken is for its paper certificate. */
/**
 * #878: the rabbit whose corrected certificate the photo is sent as: it came in an answer, and the case waits for that
 * rabbit's, or for just one's. Undefined for the other photos of the case.
 */
export function correctedRabbit(
  item: Pick<InboxDetail, "events" | "documents">,
  doc: Pick<InboxDocument, "id">,
): string | undefined {
  const answer = item.events.find(
    (e) =>
      e.kind === "svar" &&
      (e.detail?.documents as number[] | undefined)?.includes(doc.id),
  )?.detail;
  if (!answer) return undefined;
  const letter = item.events.find((e) => e.id === answer.question)?.detail;
  const waiting = item.documents.filter(
    (d) =>
      d.paper_waits &&
      !d.paper_waits.got &&
      d.individual &&
      (answer.corrects
        ? d.individual_id === answer.corrects
        : !letter?.new_paper_for || d.id === letter.new_paper_for),
  );
  const rabbits = new Set(waiting.map((d) => d.individual as string));
  return rabbits.size === 1 ? [...rabbits][0] : undefined;
}

export const initialSaveMode = (proposal: Proposal | null): SaveMode =>
  proposal?.fields.individual ? "pappersintyg" : "ny_kanin";

const number = (s: string) => s.trim().toUpperCase();
const count = (s: string) => (/^\d+$/.test(s.trim()) ? Number(s) : undefined);

export type NumberResolution = {
  expected_number: string | null;
  choice: "use_stamboken_number";
  /** The conflicts the handler was shown: another one since is asked about (#787). */
  kinds?: string[];
};

/** #729: optional free text on a genebank certificate: a row each in the table, never required. */
export const PAPER_TEXTS = [
  "color_note",
  "eye_color",
  "claw_color",
  "belly_color",
] as const;

/** The body of POST …/spara. Empty optional fields are left out. */
export function buildSavePayload(
  mode: SaveMode,
  form: CertForm,
  resolution?: NumberResolution,
  rex = false,
): Record<string, unknown> {
  const born = count(form.litter_size);
  const alive = count(form.litter_size6w);
  if (mode === "pappersintyg") {
    // The counts are the paper's for a litter that lacks them; the server leaves a litter that has them (#516)
    return {
      action: "pappersintyg",
      individual: number(form.individual),
      paper_certificate: form.paper_certificate.trim(),
      paper_number: number(form.paper_number),
      ...(born !== undefined ? { litter_size: born } : {}),
      ...(alive !== undefined ? { litter_size6w: alive } : {}),
    };
  }
  const payload: Record<string, unknown> = {
    action: "ny_kanin",
    paper_number: number(form.paper_number),
    paper_certificate: form.paper_certificate.trim(),
    mother: number(form.mother),
    father: number(form.father),
    birth_date: form.birth_date,
    rex,
  };
  if (form.name.trim()) payload.name = form.name.trim();
  if (form.sex) payload.sex = form.sex;
  if (form.color.trim()) payload.color = form.color.trim();
  for (const key of PAPER_TEXTS)
    if (form[key].trim()) payload[key] = form[key].trim();
  if (born !== undefined) payload.litter_size = born;
  if (alive !== undefined) payload.litter_size6w = alive;
  if (resolution) payload.resolution = resolution;
  return payload;
}

export type SaleForm = {
  individual: string;
  herd: string;
  outside: boolean;
  date: string;
  /** The proof's second rabbit (#507): undefined until "+ Kanin 2 på samma bevis" adds its field. */
  second_individual?: string;
};

/** GX1 or MX1: the genebank's herd for rabbits sold outside the association. */
export function outsideHerd(individual: string): string | null {
  const letter = individual.trim().charAt(0).toUpperCase();
  return (
    (letter && OUTSIDE_GENEBANK_HERDS.find((h) => h.startsWith(letter))) || null
  );
}

/** The body of POST …/overlat. The herd field may hold a picked label, "G1274 – Name": the code is its first word. */
export function buildSalePayload(form: SaleForm) {
  const individual = number(form.individual);
  return {
    individual,
    herd: form.outside
      ? (outsideHerd(individual) ?? "")
      : number(form.herd.trim().split(/\s/)[0]),
    date: form.date,
    ...(form.second_individual?.trim()
      ? { second_individual: number(form.second_individual) }
      : {}),
  };
}

/**
 * The rule of the API's proven_sale: the sale a proof shows when it is already
 * registered, from the item or anywhere else, an active move of the rabbit (its
 * active rows, `sales`) to the same herd on the same date; null when there is
 * none. Its buyer came with that sale, unless it has none (`buyer`).
 */
export function provenSale<
  S extends { herd: string; date: string | null; kind: string },
>(
  doc: InboxDocument,
  payload: { herd: string; date: string },
  sales: S[],
): S | null {
  if (doc.doc_type !== "bevis") return null;
  return (
    sales.find(
      (s) =>
        (s.kind === "TRANSFER" || s.kind === "CORRECTION") &&
        s.herd === payload.herd &&
        s.date === payload.date,
    ) ?? null
  );
}

// ---------------------------------------------------------------------------
// API errors next to their field. The API names the request field in `field`
// where one applies; otherwise this goes by title and by the API's exact
// wording.

export type FieldKey = keyof CertForm | keyof SaleForm;

const DETAIL_FIELDS: [RegExp, FieldKey][] = [
  [
    /^Välj mor och far|^Modern |^Du får inte registrera kaniner i den här kullen/,
    "mother",
  ],
  [/^Fadern /, "father"],
  [/levande vid 6 veckor|litter_size6w/i, "litter_size6w"],
  [/antal födda/i, "litter_size"],
  [/^Födelsedatum/, "birth_date"],
  [/^name must/, "name"],
  // before the certificate's: these name the certificate number too
  [
    /^Individnumret börjar med besättningen|^Det här är intygsnumret|^Individnumret ska skrivas/,
    "paper_number",
  ],
  [
    /intygsnumret|Intygsnummer krävs|paper_certificate|certificate already exists/i,
    "paper_certificate",
  ],
  [/färg|color/i, "color"],
  [/^Kaninen finns inte/, "individual"],
  [/köparens besättning/, "herd"],
];

const FIELD_KEYS: string[] = [
  ...Object.keys(EMPTY_FORM),
  "herd",
  "date",
  "outside",
  "second_individual",
];

export function problemField(problem: Problem): FieldKey | null {
  const named = problem.extensions?.field;
  if (typeof named === "string" && FIELD_KEYS.includes(named))
    return named as FieldKey;
  switch (problem.title) {
    case "number_conflict":
      return "paper_number";
    case "too_young":
    case "litter_order_conflict":
      return "birth_date";
    case "Ogiltig försäljning":
      // The sale rules: a date too early or in the future, else the buyer herd.
      return /datum/i.test(problem.detail) ? "date" : "herd";
    case "Conflict":
      // Also "Mor eller far ändrades samtidigt": that one is for the whole form.
      return /certificate number/i.test(problem.detail)
        ? "paper_certificate"
        : null;
  }
  return DETAIL_FIELDS.find(([re]) => re.test(problem.detail))?.[1] ?? null;
}

// The registration answers some litter rules with a bare key as its detail;
// RegisterRabbitDialog words them the same way (messages/sv.json addRabbit.*).
const RULE_TEXT: Record<string, string> = {
  max_reached: "Kullen är full: högst 9 kaniner per kull kan få individnummer.",
  litter_size: "Antal registrerade kaniner matchar redan kullstorleken.",
  litter_size6w_required:
    "Fyll i hur många kaniner som var levande efter 6 veckor innan intyget kan sparas.",
  litter_size6w_preliminary:
    "Kullens antal levande vid 6 veckor är preliminärt. Bekräfta det innan intyget utfärdas.",
  certificate_quota_exceeded:
    "Kullen har inga intyg kvar att ge (antal levande efter 6 veckor).",
  roster_alive_exceeds_6w:
    "Kullen har fler levande kaniner än antalet levande efter 6 veckor. Rätta antalet, eller markera i kullistan vilka som är döda.",
};

/** The problem's detail for the user: rule keys in words, everything else as the API wrote it. */
export const problemText = (
  problem: Pick<Problem, "detail"> & Partial<Problem>,
) => RULE_TEXT[problem.detail] ?? problem.detail;

/** The number check in a 409 number_conflict, for NumberConflictDialog. */
export function numberCheckOf(problem: Problem): NumberCheck | null {
  if (problem.status !== 409 || problem.title !== "number_conflict")
    return null;
  const { check_status, ...fields } = problem.extensions ?? {};
  return {
    ...(fields as Omit<NumberCheck, "status">),
    status: check_status as NumberCheck["status"],
  };
}

/** The colour names of the item's genebank (matched by its name, as the list's keys are); empty when unknown. */
export function colorNamesFor(
  colors: Record<string, { name: string }[]> | null,
  genebank: string | null | undefined,
): string[] {
  const breed = genebank?.includes("Mellerud")
    ? "Mellerud"
    : genebank?.includes("Gotland")
      ? "Gotland"
      : null;
  const key = breed && Object.keys(colors ?? {}).find((k) => k.includes(breed));
  return (key && colors?.[key]?.map((c) => c.name)) || [];
}

/** The people a manager can pick: you, everyone the list shows, and `extra`. */
export function people(
  me: Person,
  items: InboxItem[],
  extra: Person[] = [],
): Person[] {
  const byId = new Map<number, Person>([[me.id, me]]);
  for (const p of [...items.map((i) => i.assigned_to), ...extra])
    if (p && !byId.has(p.id)) byId.set(p.id, p);
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name, "sv"));
}

export function queueHref(
  query: string,
  changes: Record<string, string | number | null>,
) {
  const params = new URLSearchParams(query);
  for (const [key, value] of Object.entries(changes)) {
    if (value === null || value === "") params.delete(key);
    else params.set(key, String(value));
  }
  const search = params.toString();
  return "/stamboken/inkorg" + (search ? `?${search}` : "");
}

/** A round as /v2/arsrapport/rundor lists it (newest year first). */
export type RoundRow = {
  year: number;
  start_date?: string | null;
  end_date?: string | null;
  genebanks: { genebank_id: number }[];
};

/**
 * The years of the form entry link, oldest first: the round the item's
 * genebank has open `today` (#264 keeps it to one); else its latest activated
 * round, and while that has not opened, also the latest that has, whose late
 * paper forms are still entered (D11). The handler picks the year on the form.
 */
export function reportYears(
  rounds: RoundRow[] | null,
  genebankId: number | null,
  today: string,
): number[] {
  if (genebankId === null) return [];
  // A round without both dates is never open (round_open), so it is no choice.
  const mine = [...(rounds ?? [])]
    .filter(
      (r) =>
        !!r.start_date &&
        !!r.end_date &&
        r.genebanks.some((g) => g.genebank_id === genebankId),
    )
    .sort((a, b) => b.year - a.year);
  const opened = (r: RoundRow) => r.start_date! <= today;
  const open = mine.find((r) => opened(r) && today <= r.end_date!);
  if (open) return [open.year];
  const [latest] = mine;
  if (!latest) return [];
  const before = opened(latest) ? undefined : mine.find(opened);
  return before ? [before.year, latest.year] : [latest.year];
}

/** A state in a line about another case; "tagen" without the name queue.states.tagen asks for. */
export const stateLabel = (state: ItemState, t?: TFunction) =>
  t?.(`queue.states.${state === "tagen" ? "taken" : state}`) ??
  STATE_LABEL[state];

const ROLES = {
  individual: "Kaninen",
  paper_number: "Kaninen",
  father: "Far",
  mother: "Mor",
};

/**
 * The numbers to look up for "Kaniner i Stamboken" (#268), each with what it is on the certificate: the rabbit's, its
 * mother's and father's, and the holder of the certificate number. Where the photo and Stamboken give different
 * numbers for one, each says which it is. A card is what the lookup answers, so a number that was misread, or one the
 * reader may not see, gives none.
 */
export function cardNumbers(
  doc: InboxDocument | null,
  /** The item's genebank's letter, G or M: the herd's first. */
  letter = "",
): { number: string; label: string }[] {
  const photo = doc && shownProposal(doc);
  const proposal = photo ?? doc?.transcription_proposal;
  if (!proposal) return [];
  const found = new Map<string, string[]>();
  const add = (value: unknown, label: string) => {
    const number = typeof value === "string" ? normalNumber(value) : null;
    if (!number) return;
    const labels = found.get(number) ?? [];
    if (!labels.includes(label)) found.set(number, [...labels, label]);
  };
  for (const [key, role] of Object.entries(ROLES)) {
    const field = proposal.fields[key];
    const theirs = [field?.value, field?.registry]
      .map((v) => (typeof v === "string" ? normalNumber(v) : null))
      .find((n) => n !== null);
    // A number is often written without the genebank's letter; the registry's or the herd's is then the one.
    const written = field?.read?.trim() ?? "";
    const read = normalNumber(
      /^\d/.test(written) ? `${theirs?.[0] ?? letter}${written}` : written,
    );
    const differ = !!read && !!theirs && read !== theirs;
    // without a reading of the photo, what was read is what the sender typed
    add(read, differ ? `${role} ${photo ? "på fotot" : "i avskriften"}` : role);
    add(theirs, differ ? `${role} i Stamboken` : role);
  }
  for (const check of proposal.checks) add(check.rabbit, "Har intygsnumret");
  return [...found].map(([number, labels]) => ({
    number,
    label: labels.join(", "),
  }));
}
