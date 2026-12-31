import type {
  FormKit,
  FormRabbit,
  Listing,
  ListingFields,
  ListingLitter,
  ListingRabbit,
  Preview,
  Underlag,
  Viewer,
} from "@/lib/marknad";

export const rabbit = (over: Partial<ListingRabbit> = {}): ListingRabbit => ({
  name: "Testa",
  sex: "female",
  color: "madagaskar",
  rex: false,
  born_month: "2026-05",
  certificate: "digital",
  badge: "digital",
  photos: [],
  mother: { name: "Mora", color: "chinchilla", photo: null },
  father: {
    name: "Faro",
    color: "gul",
    photo: { id: "f1", photographer: null },
  },
  ...over,
});

export const listing = (over: Partial<Listing> = {}): Listing => ({
  id: 7,
  kind: "salj",
  breed: "gotlandskanin",
  title: "Testa",
  body: "Lugn hona.",
  town: "Testby",
  region: "Testlän",
  lat: 57.6,
  lon: 18.3,
  price: 300,
  audience: "alla",
  published_at: "2026-12-01T10:00:00",
  expires_at: "2099-03-01T10:00:00",
  rabbits: [rabbit()],
  ...over,
});

/** An outsider on an ad for everyone, with a seller who takes messages. */
export const viewer = (over: Partial<Viewer> = {}): Viewer => ({
  signed_in: false,
  is_member: false,
  is_advertiser: false,
  may_contact: true,
  can_message: true,
  has_phone: false,
  has_email: false,
  removes_as: null,
  ...over,
});

export const formRabbit = (over: Partial<FormRabbit> = {}): FormRabbit => ({
  id: 1,
  number: "G9001-2601",
  name: "Greta",
  sex: "female",
  color: "madagaskar",
  born: "2026-05-04",
  certificate: "digital",
  valuable: false,
  badge: "digital",
  breed: "gotlandskanin",
  mother: "Mora",
  father: "Faro",
  taken: false,
  ...over,
});

export const underlag = (over: Partial<Underlag> = {}): Underlag => ({
  rabbits: [formRabbit()],
  town: "Testby",
  region: "Testlän",
  phone: "070-000 00 00",
  email: "m@example.com",
  ...over,
});

type SaleFields = Extract<ListingFields, { individuals: number[] }>;
type WantedFields = Extract<ListingFields, { kind: "sok" }>;

export const fields = (over: Partial<SaleFields> = {}): ListingFields =>
  ({
    individuals: [1],
    body: "Lugn hona.",
    town: "Testby",
    region: "Testlän",
    price: 300,
    audience: "alla",
    show_phone: false,
    show_email: false,
    show_number: false,
    koharen: false,
    ...over,
  }) as ListingFields;

export const preview = (over: Partial<Listing> = {}): Preview => ({
  utan_konto: { ...listing(over), viewer: viewer() },
  medlem: {
    ...listing(over),
    viewer: viewer({ signed_in: true, is_member: true }),
  },
  besattning: {
    ...listing(over),
    viewer: viewer({ signed_in: true, is_member: true }),
  },
});

/** A wanted ad as the public views give it. */
export const wanted = (over: Partial<Listing> = {}): Listing =>
  listing({
    kind: "sok",
    breed: "bada",
    title: "Hona till min besättning",
    body: "Gärna viltgrå.",
    price: null,
    audience: "medlem",
    rabbits: [],
    ...over,
  });

export const wantedFields = (
  over: Partial<WantedFields> = {},
): ListingFields => ({
  kind: "sok",
  title: "Hona till min besättning",
  breed: "bada",
  body: "Gärna viltgrå.",
  town: "Testby",
  region: "Testlän",
  show_phone: false,
  show_email: true,
  koharen: false,
  ...over,
});

export const litter = (over: Partial<ListingLitter> = {}): ListingLitter => ({
  born: "2026-11-02",
  size: 7,
  kits: [
    { position: 1, label: "Busen", sex: "female", color: "viltgrå" },
    { position: 3, label: null, sex: null, color: null },
  ],
  mother: { name: "Alva", color: null, photo: null },
  father: { name: "Bertil", color: null, photo: null },
  photos: [{ id: "l1", photographer: null }],
  ...over,
});

/** An ad of a litter as its reader gets it: no rabbits. */
export const litterAd = (over: Partial<Listing> = {}): Listing =>
  listing({
    title: "Kull efter Alva och Bertil",
    rabbits: [],
    litter: litter(),
    price: 400,
    ...over,
  });

export const formKit = (id: number, over: Partial<FormKit> = {}): FormKit => ({
  id,
  position: id,
  label: null,
  sex: "female",
  color: "viltgrå",
  fate: "undecided",
  selectable: true,
  preselected: true,
  ...over,
});

export const litterUnderlag = (kits: FormKit[] = [formKit(3), formKit(4)]) =>
  underlag({
    rabbits: [],
    litter: {
      id: 12,
      born: "2026-11-02",
      size: 7,
      mother: "Alva",
      father: "Bertil",
      kits,
    },
  });
