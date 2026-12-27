// Pure helpers for the intake queue UI (docs/inkorg.md). No server imports,
// so client components and tests can use them.

export type InskickStatus =
  | "mottaget"
  | "under_arbete"
  | "fragat"
  | "klart"
  | "avfardat"
  | "delvis_avfardat"
  | "avslutat";

export interface Inskick {
  id: number;
  status: InskickStatus;
  received_at: string;
  herd: string;
  documents: number;
  individuals: string[];
  sex_change?: SexChange | null;
  /** The questions to the sender and the sender's own answers, oldest first; never a name or an address. */
  exchange?: InskickMessage[];
  /** A question about a rabbit (#676): "Fråga om G1274-2113: …" */
  question?: string | null;
  /** We wait for the sender's answer: the item is incomplete, or the last question went to them. */
  waiting_for_you?: boolean;
  /** The sender may still add a comment: the item is open (#528). */
  can_comment?: boolean;
  /** The sender's documents dismissed, numbered as they came in, with the API's words ("Intyg 2: Avfärdat. …"). */
  dismissed?: { n: number; doc_type: string; digital: boolean; text: string }[];
}

/** One mail of ours to the sender (`fraga`) or one of the sender's answers (`svar`; null text: none, e.g. only photos). */
export interface InskickMessage {
  kind: "fraga" | "svar";
  at: string;
  text: string | null;
}

/** A request to change the sex of a rabbit with a certificate (#368); `number` is the rabbit's. */
export interface SexChange {
  before: string | null; // a legacy value (unknown, eunuch) is possible
  after: "female" | "male";
  number: string;
  decision: "godkand" | "avslagen" | null;
  reason: string | null;
}

const SEX_SV: Record<string, string> = {
  female: "hona",
  male: "hane",
  eunuch: "kastrat",
};

/** "Ändring av kön på G1-1: hona till hane", for the queue and Mina inskick. */
export const sexChangeText = (c: SexChange) =>
  `Ändring av kön på ${c.number}: ${(c.before && SEX_SV[c.before]) || "okänt"} till ${SEX_SV[c.after]}`;

export interface Notice {
  id: number;
  kind: string;
  text: string;
  item_id: number | null;
  individual_number: string | null;
  herd?: string | null; // #374: the herd a sale request's notice is about
  /** "klar" when a photo of the sender's was dismissed: which one, as Mina inskick says it */
  lines?: string[];
  created_at: string;
  read_at: string | null;
}

export interface InboxCount {
  unread: number;
  works_in_queue: boolean;
}

export interface MenuCount extends InboxCount {
  /** The queue's cases that need the user, as at the top of the Inkorg (#743); 0 for one who does not work there. */
  needs_you: number;
}

// The API sends UTC; the association reads Stockholm time. An explicit zone
// also keeps server and browser rendering the same text (no hydration mismatch).
const STHLM = { timeZone: "Europe/Stockholm" } as const;
export const formatTime = (iso: string) =>
  new Date(iso).toLocaleString("sv-SE", STHLM);
export const formatDate = (iso: string) =>
  new Date(iso).toLocaleDateString("sv-SE", STHLM);

const LOCALE: Record<string, string> = { en: "en-GB", de: "de-DE" };
/** "21 december", with the year when it is another one than now. */
export const formatDay = (iso: string, lang = "sv") => {
  const at = new Date(iso);
  const year = (d: Date) => d.toLocaleDateString("sv-SE", STHLM).slice(0, 4);
  return at.toLocaleDateString(LOCALE[lang] ?? "sv-SE", {
    ...STHLM,
    day: "numeric",
    month: "long",
    ...(year(at) !== year(new Date()) && { year: "numeric" }),
  });
};
/** "21 december kl. 11:20" */
export const formatDayTime = (iso: string, lang = "sv") =>
  `${formatDay(iso, lang)}${lang === "sv" ? " kl. " : ", "}${new Date(
    iso,
  ).toLocaleTimeString(LOCALE[lang] ?? "sv-SE", {
    ...STHLM,
    hour: "2-digit",
    minute: "2-digit",
  })}`;

export const NO_INBOX: MenuCount = {
  unread: 0,
  works_in_queue: false,
  needs_you: 0,
};

export const STATUS_TEXT: Record<InskickStatus, string> = {
  mottaget: "Mottaget",
  under_arbete: "Under arbete",
  fragat: "Vi har frågat dig något",
  klart: "Klart",
  avfardat: "Avfärdat",
  delvis_avfardat: "Delvis avfärdat",
  avslutat: "Avslutat",
};

export const STATUS_BADGE: Record<InskickStatus, string> = {
  mottaget: "",
  under_arbete: "sb-badge-himmel",
  fragat: "sb-badge-lera",
  klart: "sb-badge-mossa",
  avfardat: "sb-badge-lera",
  delvis_avfardat: "sb-badge-lera",
  avslutat: "",
};

export function statusText(status: string): string {
  return STATUS_TEXT[status as InskickStatus] ?? status;
}

export const WARNING_TEXT: Record<string, string> = {
  lag_upplosning: "Bilden har låg upplösning. Ta om den närmare?",
  suddig: "Bilden ser suddig ut. Ta om den?",
  for_mork: "Bilden är för mörk. Ta om den?",
  for_ljus: "Bilden är för ljus. Ta om den?",
};

export function warningText(code: string): string {
  return WARNING_TEXT[code] ?? "Bilden kan vara svår att läsa. Ta om den?";
}

// The server's limit for one certificate photo, checked before it is sent. nginx lets 26 MB through only on the
// report's pages (/stamboken/arsrapport/…, /rapport) and on Min besättning (the registration dialog): a new page
// with a photo upload needs a location there.
export const MAX_BYTES = 25 * 1024 * 1024;
export const MAX_SIDE = 3000;

export type ImagePlan =
  | { action: "keep" }
  | { action: "resize"; width: number; height: number };

/**
 * What to do with a picked file, given its type and decoded size (null when the
 * browser could not decode it). PDFs and anything undecodable are sent as is;
 * a JPEG already within MAX_SIDE is kept to avoid a second lossy pass; every
 * other decodable image is scaled to MAX_SIDE at most and re-encoded as JPEG.
 */
export function planImage(
  type: string,
  size: { width: number; height: number } | null,
): ImagePlan {
  if (!type.startsWith("image/") || !size) return { action: "keep" };
  const longest = Math.max(size.width, size.height);
  if (longest <= MAX_SIDE) {
    return type === "image/jpeg"
      ? { action: "keep" }
      : { action: "resize", width: size.width, height: size.height };
  }
  const ratio = MAX_SIDE / longest;
  return {
    action: "resize",
    width: Math.round(size.width * ratio),
    height: Math.round(size.height * ratio),
  };
}

/** Where a member changes the address in the matrikel: Min profil, Kontaktuppgifter. */
export const EMAIL_CHANGE_HREF = "/stamboken/profil#kontaktuppgifter";

/** Where a notice leads: a rabbit's page, `klar` to Mina inskick, the rest to the queue. */
export function noticeHref(
  n: Pick<Notice, "kind" | "item_id" | "individual_number" | "herd">,
): string {
  if (n.kind === "kopare_adresskontroll" && n.individual_number != null)
    return `/stamboken/notiser/koparadress/${encodeURIComponent(n.individual_number)}`;
  // #584: a litter that waited for a bought doe is finished in the report, after the round under Kullar och parningar
  if (n.kind === "kull_kan_slutforas") return "/stamboken/arsrapport";
  if (n.kind === "kull_registreras")
    return "/stamboken/min-besattning?tab=breeding";
  if (n.kind === "mejladress") return EMAIL_CHANGE_HREF;
  // #374: the seller answers, and the buyer reads a rejection's reason, under Min besättning
  if (
    n.kind === "forsaljning_begard" ||
    n.kind === "forsaljning_avvisad" ||
    n.kind === "forsaljning_skickad" ||
    n.kind === "forsaljning_atertagen"
  )
    return n.herd
      ? `/stamboken/min-besattning?herd=${encodeURIComponent(n.herd)}`
      : "/stamboken/min-besattning";
  if (n.individual_number != null)
    return `/stamboken/individ/${encodeURIComponent(n.individual_number)}`;
  if (n.item_id == null) return "/stamboken/inskick";
  return n.kind === "klar"
    ? `/stamboken/inskick#arende-${n.item_id}`
    : `/stamboken/inkorg/${n.item_id}`;
}
