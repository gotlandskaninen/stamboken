// Shared shapes for the matrikel pages. Mirrors the v2 backend serialization
// of GET /api/v2/members (flat membership rows) and GET /api/v2/members/<id>
// (membership detail). Field names must stay in sync with
// app/blueprints/members.py.

import type { MembershipStatus } from "@/lib/membershipStatus";

export type MembershipListPerson = {
  id: number;
  first_name: string;
  last_name: string;
  role: string;
  end_date: string | null;
};

export type Organization = {
  organization_name: string | null;
  /** Only admins and matrikel_admins receive the number. */
  organization_number?: string | null;
};

export type MembershipRow = Organization & {
  id: number; // membership id
  member_number: number | null;
  membership_status: MembershipStatus;
  main_first_name: string | null;
  main_last_name: string | null;
  main_email: string | null;
  main_phone: string | null;
  address: string | null;
  postal_code: string | null;
  city: string | null;
  postal_address: string | null;
  persons: MembershipListPerson[];
  /** The membership's active herds; `letter` is the initial of each one's genebank (G/M), decided server-side.
   *  Missing from an older API during a rolling deploy: the columns show it as unknown. */
  active_herds?: { herd: string; letter: string }[];
};

export type Grant = {
  id: number;
  herd_id: number;
  herd: string; // herd code, e.g. "G6"
  valid_until: string | null;
  revoked_at: string | null;
};

export type Person = {
  id: number;
  first_name: string;
  last_name: string;
  email: string | null;
  phone: string | null;
  role: string;
  end_date: string | null;
  user_id: number | null;
  /** Linked account summary (Phase 19 T5a) — the Konto column renders from it. */
  user: { id: number; username: string | null; email: string } | null;
  grants: Grant[];
};

export function personName(person: Person) {
  return `${person.first_name} ${person.last_name}`.trim();
}

export type MembershipHerd = {
  id: number;
  herd: string;
  herd_name: string | null;
};

export type HerdCandidate = MembershipHerd & {
  is_active: boolean;
  link: "ingen" | "detta" | "annat";
  unavailable_reason: string | null;
  member_number: number | null;
};

export type HerdAccount = { id: number; username: string | null };

export type HerdLinkPreview = {
  // id null: a new herd, saved only when the link is confirmed
  herd: Omit<MembershipHerd, "id"> & {
    id: number | null;
    start_date?: string | null; // a new herd's, bound by the token
    is_active: boolean;
    genebank_id: number;
    genebank_name: string;
  };
  membership: Pick<
    MembershipDetail,
    "id" | "member_number" | "membership_status"
  >;
  new_access:
    | (HerdAccount & { already_edits: boolean; already_manages: boolean })
    | null;
  inactive_main_account: HerdAccount | null;
  new_readers: HerdAccount[];
  grant_holders: HerdAccount[];
  legacy_owners: (HerdAccount & {
    in_membership: boolean;
    gains_household_grants: boolean;
  })[];
  contact_rows:
    | { field: string; label: string; case: string; effect: string }[]
    | null;
};

export type HerdLinkConfirmation = {
  preview: HerdLinkPreview;
  confirm_token: string;
};

/** Optional invoice destination; all null means the postal address. */
export type BillingAddress = {
  billing_name: string | null;
  billing_address: string | null;
  billing_postal_code: string | null;
  billing_city: string | null;
  billing_email: string | null;
  billing_reference: string | null;
};

export const BILLING_KEYS = [
  "billing_name",
  "billing_address",
  "billing_postal_code",
  "billing_city",
  "billing_email",
  "billing_reference",
] as const satisfies readonly (keyof BillingAddress)[];

export function hasBillingAddress(b: BillingAddress): boolean {
  return BILLING_KEYS.some((key) => Boolean(b[key]));
}

export type MembershipDetail = BillingAddress &
  Organization & {
    id: number;
    member_number: number | null;
    membership_status: MembershipStatus;
    address: string | null;
    postal_code: string | null;
    city: string | null;
    postal_address: string | null;
    publication_consent: Record<string, boolean>;
    payment_note: string | null;
    joined_date: string | null;
    notes: string | null;
    persons: Person[];
    herds: (MembershipHerd & {
      genebank_id: number;
      is_active: boolean | null;
    })[];
  };

// Default page size for the matrikel list — the RSC page uses it whenever the
// URL carries no (valid) per_page.
export const MEMBERS_PAGE_SIZE = 25;

export const ROLE_LABELS: Record<string, string> = {
  huvudmedlem: "Huvudmedlem",
  familjemedlem: "Familjemedlem",
  skotare: "Skötare",
};

export function roleLabel(role: string, organizationName?: string | null) {
  return organizationName && role === "huvudmedlem"
    ? "Kontaktperson"
    : (ROLE_LABELS[role] ?? role);
}

/** One row of GET /v2/members/audit (#244, app/utils/matrikel.py query_matrikel_audit). */
export type MatrikelAuditRow = {
  id: number;
  action: string;
  created_at: string; // ISO 8601 with offset
  // null: the nightly anonymisation. id null: an anonymised person's former account, name "[borttagen]".
  actor: { id: number | null; name: string } | null;
  membership: { id: number; member_number: number | null };
  person: { id: number; name: string } | null;
  payload: Record<string, unknown>;
};

export type MatrikelAuditPage = {
  rows: MatrikelAuditRow[];
  /** What the numbers in the payloads point at, for this reader (AuditRefs, admin/_lib/auditValues.ts). */
  refs?: Record<string, Record<string, string>>;
  total: number;
  page: number;
  per_page: number;
};

/** What Nytt medlemskap needs of a waiting application to warn about it. */
export type PendingApplication = {
  id: number;
  first_name: string;
  last_name: string;
  email: string;
  created_at: string;
};
