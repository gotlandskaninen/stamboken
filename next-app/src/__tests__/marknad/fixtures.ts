import type {
  FormRabbit,
  Listing,
  ListingFields,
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
  expires_at: "2027-03-01T10:00:00",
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

export const fields = (over: Partial<ListingFields> = {}): ListingFields => ({
  individuals: [1],
  body: "Lugn hona.",
  town: "Testby",
  region: "Testlän",
  price: 300,
  audience: "alla",
  show_phone: false,
  show_email: false,
  show_number: false,
  ...over,
});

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
