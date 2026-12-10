import Link from "next/link";
import { fetchApi } from "@/lib/api";
import { requireAdmin } from "../_lib/requireAdmin";
import { roleSummaryLabel } from "../_lib/roleSummaryLabel";
import { userListQuery } from "../_lib/userListQuery";
import type { AdminUserListItem } from "../_lib/types";
import { UsersGridClient, type UserRow } from "./UsersGridClient";
import ds from "@/styles/ds-admin.module.css";
import { offered } from "@/lib/listParams";
import {
  ListFilters,
  ListResults,
  ListSearch,
  ListSelect,
  ListToolbar,
} from "@/components/admin/ListFilters";

export const dynamic = "force-dynamic";

// Envelope from GET /api/v2/admin/users — verified at impl:
// data_access.list_admin_users returns { users, total, page, per_page }.
type UserListResponse = {
  users: AdminUserListItem[];
  total: number;
  page: number;
  per_page: number;
};

const PER_PAGE_OPTIONS = [25, 50, 100, 200];
const DEFAULT_PER_PAGE = 50;
const ROLE_OPTIONS = [
  { value: "admin", label: "Administratör" },
  { value: "matrikel_admin", label: "Matrikeladministratör" },
  { value: "manager", label: "Genbanksansvarig" },
  { value: "helper", label: "Genbankshjälpare" },
  { value: "viewer", label: "Läsrätt" },
  { value: "owner", label: "Besättningsägare" },
  { value: "none", label: "Ingen roll" },
];
const ACCOUNT_OPTIONS = [
  { value: "true", label: "Aktiv" },
  { value: "false", label: "Inaktiv" },
];
const YES_NO = [
  { value: "true", label: "Ja" },
  { value: "false", label: "Nej" },
];
const FILTERS = {
  role: ROLE_OPTIONS,
  active: ACCOUNT_OPTIONS,
  v2_prod_access: YES_NO,
  validated: YES_NO,
};

function formatLastActive(value: string | null): string {
  if (!value) return "aldrig";
  const d = new Date(value);
  return Number.isNaN(d.getTime())
    ? value
    : d.toLocaleString("sv-SE", { timeZone: "Europe/Stockholm" });
}

export default async function AdminUsersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  await requireAdmin(); // Page-level gate, layout renders concurrently
  const sp = await searchParams;
  // Without the per_page set below: the default stays out of the account links.
  const listQuery = userListQuery(sp);
  const qs = new URLSearchParams(listQuery);
  // Only choices the filters offer reach the API, so the fields show what the list applies.
  for (const [key, options] of Object.entries(FILTERS)) {
    const value = offered(qs.get(key) ?? "", options);
    if (value) qs.set(key, value);
    else qs.delete(key);
  }
  // Sidstorlek: API-default är 25 (tak 200); besättningslistan visar 50, så
  // samma här. Ogiltiga/okända värden faller tillbaka till 50.
  const requestedPerPage = Number(sp.per_page);
  const perPage = PER_PAGE_OPTIONS.includes(requestedPerPage)
    ? requestedPerPage
    : DEFAULT_PER_PAGE;
  qs.set("per_page", String(perPage));
  const body = await fetchApi<UserListResponse>(
    `/v2/admin/users?${qs.toString()}`,
    { forceProd: true },
  );
  const page = body.page || 1;
  const lastPage = Math.max(1, Math.ceil(body.total / perPage));
  const pageHref = (p: number) => {
    const next = new URLSearchParams(qs);
    next.set("page", String(p));
    return `/stamboken/admin/anvandare?${next.toString()}`;
  };
  const perPageHref = (n: number) => {
    const next = new URLSearchParams(qs);
    next.set("per_page", String(n));
    next.delete("page"); // ny sidstorlek → börja om från sida 1
    return `/stamboken/admin/anvandare?${next.toString()}`;
  };
  const sortField = sp.sort ?? "last_active";
  const sortDir = sp.dir === "asc" ? "asc" : "desc";
  const rows: UserRow[] = body.users.map((u) => ({
    id: u.id,
    username: u.username,
    fullname: u.fullname,
    email: u.email,
    roleLabel: roleSummaryLabel(u.role_summary),
    hasRole: u.role_summary !== "ingen roll", // the backend's raw value, not the label
    last_active: formatLastActive(u.last_active),
    validated: u.validated,
    v2_prod_access: u.v2_prod_access,
    is_active: u.is_active,
    google_linked: u.google_linked,
  }));

  return (
    <>
      <div className={ds["ad-page-head"]}>
        <h2 className={ds["ad-page-title"]}>
          Användare <span className={ds["ad-count"]}>{body.total}</span>
        </h2>
      </div>

      <section className={`sb-card ${ds["ad-grid"]}`}>
        {/* The URL holds the filters; the server renders the result. */}
        <ListFilters>
          <ListToolbar>
            <ListSearch
              param="search"
              value={qs.get("search") ?? ""}
              placeholder="Sök kontonummer, användarnamn, e-post eller namn…"
              label="Sök efter kontonummer, användarnamn, e-postadress eller namn"
            />
            <ListSelect
              param="role"
              value={qs.get("role") ?? ""}
              label="Roll"
              width={200}
              options={ROLE_OPTIONS}
            />
            <ListSelect
              param="active"
              value={qs.get("active") ?? ""}
              label="Konto"
              width={110}
              options={ACCOUNT_OPTIONS}
            />
            <ListSelect
              param="v2_prod_access"
              value={qs.get("v2_prod_access") ?? ""}
              label="Riktiga stamboken"
              width={90}
              options={YES_NO}
            />
            <ListSelect
              param="validated"
              value={qs.get("validated") ?? ""}
              label="Webbkurs"
              width={90}
              options={YES_NO}
            />
          </ListToolbar>

          <ListResults>
            <UsersGridClient
              rows={rows}
              total={body.total}
              query={listQuery}
              sortField={sortField}
              sortDir={sortDir}
            />

            <div className={ds["ad-grid-foot"]}>
              <span className="sb-meta">{body.total} användare</span>
              <nav className={ds["ad-per-page"]} aria-label="Rader per sida">
                <span className="sb-meta">Per sida:</span>
                {PER_PAGE_OPTIONS.map((n) =>
                  n === perPage ? (
                    <span key={n} className="sb-meta" aria-current="true">
                      <strong>{n}</strong>
                    </span>
                  ) : (
                    <Link key={n} href={perPageHref(n)} className="sb-meta">
                      {n}
                    </Link>
                  ),
                )}
              </nav>
              <span className={ds["ad-grid-spacer"]} />
              <span className="sb-meta">
                Sida {page} av {lastPage}
              </span>
              {page > 1 ? (
                <Link
                  href={pageHref(page - 1)}
                  className="sb-btn sb-btn-secondary sb-btn-sm"
                >
                  Föregående
                </Link>
              ) : (
                <span
                  className={`sb-btn sb-btn-secondary sb-btn-sm ${ds["ad-btn-disabled"]}`}
                  aria-disabled="true"
                >
                  Föregående
                </span>
              )}
              {page < lastPage ? (
                <Link
                  href={pageHref(page + 1)}
                  className="sb-btn sb-btn-secondary sb-btn-sm"
                >
                  Nästa
                </Link>
              ) : (
                <span
                  className={`sb-btn sb-btn-secondary sb-btn-sm ${ds["ad-btn-disabled"]}`}
                  aria-disabled="true"
                >
                  Nästa
                </span>
              )}
            </div>
          </ListResults>
        </ListFilters>
      </section>
    </>
  );
}
