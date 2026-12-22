import sv from "../../../../../../../messages/sv.json";
import { bodyfatLabels } from "@/lib/bodyfatLabels";
import { statusLabel } from "@/lib/membershipStatus";
import { KIND_LABELS } from "@/lib/herdTracking";
import { PRIVACY_LABEL } from "@/components/herd-contact/contactTypes";
import { ROLE_LABELS } from "@/app/(app)/medlem/matrikel/types";
import { fieldLabel, formatAuditTime } from "./auditLabels";

/**
 * Loggens nummer i klartext, {fält: {id: "Test Testsson (konto 12)"}}. Servern
 * slår upp dem när sidan läses (app/utils/audit_refs.py). Finns posten inte
 * längre, eller får läsaren inte se namnet, saknas den här och numret visas.
 */
export type AuditRefs = Record<string, Record<string, string>>;

export const EMPTY = "—";
/** Kolumnen är med bland de ändrade fälten, men värdet är dolt eller sparas inte. */
export const NOT_LOGGED = "Värdet visas inte i loggen";

export const LEVEL_TEXT: Record<string, string> = {
  admin: "Administratör",
  matrikel_admin: "Matrikeladministratör",
  manager: "Genbanksansvarig",
  helper: "Genbankshjälpare",
  viewer: "Läsrätt",
  owner: "Besättningsägare",
};

const SEX: Record<string, string> = {
  female: "Hona",
  male: "Hane",
  unknown: "Okänt",
};

const CHOICES: Record<string, Record<string, string>> = {
  sex: SEX,
  observed_sex: SEX,
  rex: { true: sv.coat.rex, false: sv.coat.normal },
  fate: sv.bunny.fate,
  bodyfat: bodyfatLabels,
  // koderna i raderna som koden skriver själv; ett uttags kod står redan i radens rubrik
  action: {
    last: "Köparens uppgifter lästes",
    adress_kontrollerad: "Adressen kontrollerades",
    bytt_mot_medlem: "Byttes mot en medlem",
    forsaljning_ogiltig: "Försäljningen ogiltigförklarades",
    radering: "Raderades på begäran",
    invandning: "Köparen invände",
    gallring_fem_ar: "Gallrades efter fem år",
    gallring_kvar: "Gallrades",
    gallring_forslag: "Gallrades",
    kopare_redan_raderad: "Köparen var redan raderad",
    rattat: "Intyget rättades",
    rattelse_angrad: "Rättelsen ångrades",
  },
  kind: KIND_LABELS,
  no_proof_reason: {
    aldre_intyg: sv.individual.sell.buyerReason_aldre_intyg,
    ville_inte: sv.individual.sell.buyerReason_ville_inte,
    aldrig_skrivet: sv.individual.sell.buyerReason_aldrig_skrivet,
    annan: sv.individual.sell.buyerReason_annan,
    framgar_inte: sv.individual.sell.buyerReason_framgar_inte,
  },
  auth: { password: "Lösenord", google: "Google" },
  role: ROLE_LABELS,
  bank_account_type: {
    bankkonto: "Bankkonto",
    bankgiro: "Bankgiro",
    plusgiro: "Plusgiro",
  },
  source: {
    admin: "Matrikeln",
    matrikel: "Matrikeln",
    cli: "Skript på servern",
    oauth: "Inloggning med Google",
    matrikel_epost: "Inloggning med e-postadressen i matrikeln",
    testmiljo: "Testmiljön",
    profil: "Medlemmens profil",
    herd: "Besättningens sida",
    login: "Årsrapporten",
    link: "Årsrapportens länk",
    paper: "Pappersblanketten",
    anonymize: "Anonymiseringen",
  },
};

// Tidsstämplar i JSON: med tidszon räknas de om till svensk tid, utan visas de som de står.
const TIMESTAMP =
  /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})(\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/;

const TIME_FIELD = /_(at|until|from|active)$/;

function text(field: string, v: unknown, refs: AuditRefs): string {
  if (v === null || v === undefined || v === "") return EMPTY;
  const choice = CHOICES[field]?.[String(v)];
  if (choice) return choice;
  if (v === true) return "Ja";
  if (v === false) return "Nej";
  if (typeof v === "number") return refs[field]?.[v] ?? String(v);
  if (typeof v !== "string") return JSON.stringify(v);
  if (field.endsWith("_privacy")) return PRIVACY_LABEL[v] ?? v;
  if (field === "membership_status") return statusLabel(v);
  // bara i tidsfälten: en anteckning visas som den skrevs
  const time = TIME_FIELD.test(field) ? TIMESTAMP.exec(v) : null;
  if (time) return time[4] ? formatAuditTime(v) : `${time[1]} ${time[2]}`;
  return v;
}

function roleText(role: Record<string, unknown>, refs: AuditRefs): string {
  const level = LEVEL_TEXT[String(role.level)] ?? String(role.level);
  if (role.herd != null) return `${level}: ${text("herd_id", role.herd, refs)}`;
  if (role.genebank != null)
    return `${level}: ${text("genebank_id", role.genebank, refs)}`;
  return level;
}

function parsed(v: unknown): unknown {
  if (typeof v !== "string") return v;
  try {
    return JSON.parse(v);
  } catch {
    return v;
  }
}

/** Värdets delar när det är en lista (roller, fält, besättningar), annars null. */
function listItems(
  field: string,
  v: unknown,
  refs: AuditRefs,
): string[] | null {
  // hbuser.privileges är JSON i en textkolumn
  const value = field === "privileges" ? parsed(v) : v;
  // herd.physical_address: "gata|postnr|ort"
  if (field === "physical_address" && typeof v === "string")
    return v.split("|").filter(Boolean);
  if (Array.isArray(value))
    return value.map((item) => {
      if (field === "contact_pending") return fieldLabel(String(item));
      if (field === "privileges" && typeof item === "object" && item)
        return roleText(item as Record<string, unknown>, refs);
      return text(field, item, refs);
    });
  if (typeof value === "object" && value !== null)
    return Object.entries(value).map(
      ([key, item]) => `${fieldLabel(key)}: ${text(key, item, refs)}`,
    );
  return null;
}

const EMPTY_LIST: Record<string, string> = {
  contact_pending: "Inget att stämma av",
  privileges: "Inga roller",
};

function emptyText(field: string, v: unknown): string {
  if (v === undefined) return NOT_LOGGED;
  if (Array.isArray(v) || v === "[]") return EMPTY_LIST[field] ?? "Inga";
  // herd.contact_pending, app/utils/herd_contact.py: NULL är inte jämförd, [] är jämförd och klar
  if (field === "contact_pending") return "Inte jämförda med matrikeln";
  if (field === "inbreeding_check_max") return "Ingen övre gräns";
  return EMPTY;
}

const isEmpty = (field: string, v: unknown) =>
  v === null ||
  v === undefined ||
  v === "" ||
  (field === "privileges" && v === "[]") ||
  (Array.isArray(v) && v.length === 0);

/** Ett värde ur loggen som text. `undefined`: värdet finns inte i loggen. */
export function auditValue(
  field: string,
  v: unknown,
  refs: AuditRefs = {},
): string {
  if (isEmpty(field, v)) return emptyText(field, v);
  const items = listItems(field, v, refs);
  // en adress utan innehåll är "||"
  return items ? items.join(", ") || EMPTY : text(field, v, refs);
}

/** En bit av ett värde. `changed`: finns bara på den här sidan av ändringen. */
export interface DiffPart {
  text: string;
  changed: boolean;
}

const whole = (value: string, changed: boolean): DiffPart[] => [
  { text: value, changed },
];

const words = (s: string) => s.match(/\s*\S+/g) ?? [];

// shortcut: jämförelsen kräver ord × ord celler; över gränsen markeras hela
// texten. Loggens längsta fält är anteckningar på några hundra ord.
const MAX_CELLS = 1_000_000;

/** De ord som finns kvar i samma ordning på båda sidor (längsta gemensamma delsekvens). */
function keptWords(a: string[], b: string[]): [Set<number>, Set<number>] {
  const width = b.length + 1;
  const length = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      length[i * width + j] =
        a[i] === b[j]
          ? length[(i + 1) * width + j + 1] + 1
          : Math.max(length[(i + 1) * width + j], length[i * width + j + 1]);
  const kept: [Set<number>, Set<number>] = [new Set(), new Set()];
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    if (a[i] === b[j]) {
      kept[0].add(i++);
      kept[1].add(j++);
    } else if (length[(i + 1) * width + j] >= length[i * width + j + 1]) i++;
    else j++;
  }
  return kept;
}

/** Orden som sammanhängande bitar; mellanrummet före en markering ligger utanför den. */
function wordParts(tokens: string[], kept: Set<number>): DiffPart[] {
  const parts: DiffPart[] = [];
  tokens.forEach((token, i) => {
    const changed = !kept.has(i);
    const last = parts[parts.length - 1];
    if (last?.changed === changed) last.text += token;
    else if (changed) {
      const word = token.trimStart();
      const space = token.slice(0, token.length - word.length);
      if (last) last.text += space;
      parts.push({ text: word, changed });
    } else parts.push({ text: token, changed });
  });
  return parts;
}

function wordDiff(before: string, after: string): [DiffPart[], DiffPart[]] {
  const [a, b] = [words(before), words(after)];
  if (a.length * b.length > MAX_CELLS)
    return [whole(before, true), whole(after, true)];
  const kept = keptWords(
    a.map((w) => w.trim()),
    b.map((w) => w.trim()),
  );
  // bara mellanrum eller radbrytningar skiljer
  if (kept[0].size === a.length && kept[1].size === b.length)
    return [whole(before, true), whole(after, true)];
  return [wordParts(a, kept[0]), wordParts(b, kept[1])];
}

function listDiff(items: string[], other: string[]): DiffPart[] {
  return items.flatMap((item, i) => [
    ...(i > 0 ? whole(", ", false) : []),
    ...whole(item, !other.includes(item)),
  ]);
}

/** Före och Efter med det som skiljer utpekat: poster i en lista, ord i en text, annars hela värdet. */
export function auditDiff(
  field: string,
  before: unknown,
  after: unknown,
  refs: AuditRefs = {},
): [DiffPart[], DiffPart[]] {
  const [a, b] = [before, after].map((v) => auditValue(field, v, refs));
  if (a === b) return [whole(a, false), whole(b, false)];
  const lists = [before, after].map((v) =>
    isEmpty(field, v) ? [] : listItems(field, v, refs),
  );
  if (lists[0] && lists[1] && (lists[0].length > 0 || lists[1].length > 0))
    return [
      lists[0].length ? listDiff(lists[0], lists[1]) : whole(a, false),
      lists[1].length ? listDiff(lists[1], lists[0]) : whole(b, false),
    ];
  // Tomt är inget borttaget eller tillagt värde: bara den ifyllda sidan markeras.
  if (isEmpty(field, before) !== isEmpty(field, after))
    return [
      whole(a, !isEmpty(field, before)),
      whole(b, !isEmpty(field, after)),
    ];
  // Ett namn som slagits upp, eller "kull 1 född …", byts i sin helhet.
  if (
    typeof before === "string" &&
    typeof after === "string" &&
    !field.endsWith("_id")
  )
    return wordDiff(a, b);
  return [whole(a, true), whole(b, true)];
}
