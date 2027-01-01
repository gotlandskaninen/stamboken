// The public rabbit ads (#60): types and pure helpers. No server imports, so client components can use them;
// the fetchers are in marknad-server.ts. The types follow the views in app/utils/annonser.py.

export interface ListingPhoto {
  id: string;
  photographer: string | null;
}

export interface ListingParent {
  name: string | null;
  color: string | null;
  photo: ListingPhoto | null;
  /** Only for members and staff. */
  number?: string;
}

export interface ListingRabbit {
  name: string | null;
  sex: string | null;
  color: string | null;
  rex: boolean;
  /** "2026-05" */
  born_month: string | null;
  certificate: "digital" | "papper" | null;
  /** The "Verifierad" mark. */
  badge: "digital" | "digital_aldre" | "papper" | null;
  photos: ListingPhoto[];
  mother: ListingParent | null;
  father: ListingParent | null;
  /** For members and staff, and for everyone when the advertiser ticked it. */
  number?: string;
  /** Only for members and staff, as is birth_date. */
  certificate_number?: string | null;
  birth_date?: string | null;
}

export interface ListingKit {
  /** Its number in the litter's roster: "Unge 2". */
  position: number;
  /** Its name or marking there; none when it holds a number or a contact detail. */
  label: string | null;
  sex: string | null;
  color: string | null;
}

/** A litter in an ad: no rabbits, and `born` is a date for every reader. */
export interface ListingLitter {
  born: string | null;
  /** Left out when unknown. */
  size?: number;
  /** Those for sale. */
  kits: ListingKit[];
  mother: ListingParent | null;
  father: ListingParent | null;
  photos: ListingPhoto[];
}

/** An ad in the list. The nulls and an empty `rabbits` also occur in the advertiser's own draft. */
export interface Listing {
  id: number;
  /** "sok" is a wanted ad: no rabbits or price, and `breed` may be "bada". */
  kind: "salj" | "sok";
  breed: string;
  title: string;
  body: string;
  town: string | null;
  region: string | null;
  lat: number | null;
  lon: number | null;
  price: number | null;
  audience: "besattning" | "medlem" | "alla" | null;
  published_at: string | null;
  expires_at: string | null;
  rabbits: ListingRabbit[];
  /** Only on a litter's ad. */
  litter?: ListingLitter;
}

/** What the reader may do with an ad; only the single ad has it. */
export interface Viewer {
  signed_in: boolean;
  is_member: boolean;
  is_advertiser: boolean;
  may_contact: boolean;
  can_message: boolean;
  has_phone: boolean;
  has_email: boolean;
  removes_as: "egen" | "forening" | null;
}

/** A town as GET /api/v2/marknad/orter lists it, in `towns`. */
export type Town = [
  name: string,
  region: string,
  lat: number,
  lon: number,
  postalCodes: string[],
];

export const townLabel = ([name, region]: Town) => `${name}, ${region}`;

export const UNKNOWN_TOWN =
  "Vi hittar inte orten. Välj en i listan eller skriv ett postnummer.";

/** The one town that was meant, or why there is none. */
export function findTown(towns: Town[], text: string): Town | string {
  const value = text.trim().toLowerCase();
  const code = value.replace(/\s/g, "");
  if (/^\d{5}$/.test(code))
    return towns.find((town) => town[4].includes(code)) ?? UNKNOWN_TOWN;
  const exact = towns.find((town) => townLabel(town).toLowerCase() === value);
  if (exact) return exact;
  const named = towns.filter((town) => town[0].toLowerCase() === value);
  if (named.length > 1)
    return "Flera orter heter så. Välj den med rätt län i listan eller skriv ditt postnummer.";
  return named[0] ?? UNKNOWN_TOWN;
}

type Point = { lat: number; lon: number };

/** As the crow flies. */
export function distanceKm(a: Point, b: Point): number {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) *
      Math.cos(b.lat * rad) *
      Math.sin(((b.lon - a.lon) * rad) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

export function distanceText(km: number): string {
  return km < 10
    ? "mindre än 1 mil bort"
    : `cirka ${Math.round(km / 10)} mil bort`;
}

/** The age in whole calendar months from a birth month ("2026-05"): all an outsider gets to know. */
export function ageText(born: string, today: Date): string {
  const [year, month] = born.split("-").map(Number);
  const total =
    (today.getFullYear() - year) * 12 + today.getMonth() + 1 - month;
  const years = Math.floor(total / 12);
  const months = total % 12;
  const parts = [
    years > 0 && `${years} år`,
    months > 0 && `${months} ${months === 1 ? "månad" : "månader"}`,
  ].filter(Boolean);
  return parts.join(" och ") || "mindre än 1 månad";
}

const DAY = 86_400_000;
const daysOld = (born: string, today: Date) =>
  (Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()) -
    Date.parse(born)) /
  DAY;

/** The age at which kits may leave their mother (SJVFS 2019:24, 2 kap. 11 §). The manual says it too. */
export const MOVE_WEEKS = 6;

/** The day the kits may leave their mother; null once it has come. */
export const mayMoveFrom = (born: string, today: Date) =>
  daysOld(born, today) < MOVE_WEEKS * 7
    ? new Date(Date.parse(born) + MOVE_WEEKS * 7 * DAY).toISOString()
    : null;

/** A litter's age from its birth date: weeks while they are young, then as `ageText`. */
export function litterAge(born: string, today: Date): string {
  const days = daysOld(born, today);
  if (days >= 16 * 7) return ageText(born.slice(0, 7), today);
  const weeks = Math.floor(days / 7);
  if (weeks < 1) return "mindre än 1 vecka";
  return weeks === 1 ? "1 vecka" : `${weeks} veckor`;
}

export const kitsForSale = (count: number) =>
  `${count} ${count === 1 ? "unge" : "ungar"} till salu`;

/** A photo's address in the browser: the test host's API is under /api-test. */
export function imageUrl(
  id: number,
  key: string,
  size: "stor" | "liten",
  onTestHost: boolean,
): string {
  return `${onTestHost ? "/api-test" : "/api"}/v2/marknad/${id}/bild/${key}?s=${size}`;
}

/** What GET /<id>/avsandare says the seller gets to know about who is signed in. */
export interface Sender {
  lines: string[];
  /** The matrikel's address; null when the reply needs a typed one and a code. */
  reply_to: string | null;
  note?: string;
  /** Why no message more is taken, in the form's place. */
  refused?: string;
}

/** An action's answer: a refusal carries the server's own words and, when it names one, the field. */
export type Answer<T = object> =
  | ({ ok: true } & T)
  | { ok: false; status: number; error: string; field?: string };

export const NOT_SENT =
  "Det gick inte. Kontrollera att du har internet och försök igen.";

/** A rabbit the seller's form may list (GET /underlag). */
export interface FormRabbit {
  id: number;
  number: string;
  name: string | null;
  sex: string | null;
  color: string | null;
  born: string | null;
  certificate: "digital" | "papper" | null;
  valuable: boolean;
  badge: ListingRabbit["badge"];
  breed: string;
  mother: string | null;
  father: string | null;
  /** Applies in another live ad. */
  taken: boolean;
}

/** What the form starts from: the herd's rabbits and the advertiser's own details. */
export interface Underlag {
  rabbits: FormRabbit[];
  town: string | null;
  region: string | null;
  phone: string | null;
  email: string | null;
  /** In place of the rabbits, for a litter's ad. */
  litter?: FormLitter;
  /** For a new ad: the seller's draft of the same rabbit or litter, to go on with. */
  draft?: number | null;
}

export interface FormKit extends ListingKit {
  id: number;
  fate: string;
  /** False for a registered kit and for one that is sold or dead. */
  selectable: boolean;
  preselected: boolean;
}

export interface FormLitter {
  id: number;
  born: string | null;
  size: number | null;
  mother: string | null;
  father: string | null;
  kits: FormKit[];
}

export type WantedBreed = "gotlandskanin" | "mellerudskanin" | "bada";

export const breedText = (breed: string) =>
  breed === "bada" ? "gotlandskanin och mellerudskanin" : breed;

/** What POST and PATCH take, and GET /<id>/redigera gives back. The server refuses the other kind's fields. */
export type ListingFields = SharedFields &
  (SaleFields | LitterFields | WantedFields);

interface SharedFields {
  body: string;
  town: string | null;
  region: string | null;
  show_phone: boolean;
  show_email: boolean;
  koharen: boolean;
}

interface SaleFields {
  kind?: "salj";
  individuals: number[];
  /** A text that is not a number is sent as it is written, for the server to refuse. */
  price: number | string | null;
  audience: Listing["audience"];
  show_number: boolean;
  /** By photo id: whether the ad shows it (#841). */
  photos?: Record<string, boolean>;
}

/** A litter's ad: no rabbits, and no tick for numbers (only members see the parents'). */
interface LitterFields
  extends Pick<SaleFields, "kind" | "price" | "audience" | "photos"> {
  litter: number;
  kits: number[];
}

interface WantedFields {
  kind: "sok";
  title: string | null;
  /** "" in a new form, for the server to ask for it. */
  breed: WantedBreed | "";
}

export type ListingState =
  | "utkast"
  | "publik"
  | "vilar"
  | "utgangen"
  | "borttagen"
  | "nekad";

export interface EditView {
  state: ListingState;
  /** Why a published ad does not apply now. */
  reason: OwnListing["reason"];
  /** With microseconds: sent back as seen_updated_at. */
  updated_at: string;
  expires_at: string | null;
  fields: ListingFields;
  underlag: Underlag;
}

export type Preview = Record<
  "utan_konto" | "medlem" | "besattning",
  Listing & { viewer: Viewer }
>;

/** A row of "Mina annonser". */
export interface OwnListing {
  id: number;
  kind: Listing["kind"];
  title: string | null;
  ended_note: string | null;
  state: ListingState;
  reason:
    | "ratt"
    | "atkomst"
    | "annan_annons"
    | "utan_intyg"
    | "sald"
    | "borta"
    | "kull_slut"
    | "kull_ofullstandig"
    | null;
  /** False when the server would refuse to extend it for its rabbits. */
  extendable: boolean;
  expires_at: string | null;
  advertiser_name: string;
  mine: boolean;
}

/** Has a herd by the old role: the account has no active membership, or has one but no right to the herd. */
export type NoRight = "ej_kopplad" | "ingen_ratt";

/** What the reader who may not advertise is told; "atkomst": the access rules refuse the account the form. */
export const NOT_ALLOWED: Partial<Record<string, string>> = {
  ej_kopplad: "ads.rabbit.notLinked",
  ingen_ratt: "ads.rabbit.noRight",
  atkomst: "ads.mine.reason.atkomst",
} satisfies Record<NoRight | "atkomst", string>;

/** Whether the reader may advertise a rabbit, as `state` on the rabbit's page; null without a herd. */
export type Sale = "kan" | "atkomst" | NoRight | null;

/** The `ad` field of the rabbit's page. */
export interface RabbitListingState {
  state: "kan" | "utan_intyg" | "utkast" | "publik" | NoRight;
  id: number | null;
  expires_at: string | null;
  mine: boolean;
  advertiser_name: string | null;
}

/** A litter's `ad` in GET /v2/marknad/kullar. "vilar": published, but does not apply now. */
export interface LitterListingState extends Omit<RabbitListingState, "state"> {
  state: "kan" | "saknar" | "utkast" | "publik" | "vilar" | NoRight;
  saknar?: ("mother" | "father" | "born" | "kits")[];
}

/** A moment from the server as the day it is in Sweden: "5 januari 2027". */
export const dayText = (moment: string, locale = "sv-SE") =>
  new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Europe/Stockholm",
  }).format(new Date(moment));

/** A rabbit's sex as the ads write it, mid-sentence. */
export const SEX: Record<string, [sign: string, label: string]> = {
  female: ["♀", "hona"],
  male: ["♂", "hane"],
  eunuch: ["♂", "hane (kastrerad)"],
};

export function priceText(price: number): string {
  return price === 0 ? "Skänks" : `${price.toLocaleString("sv-SE")} kr`;
}
