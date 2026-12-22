import Link from "next/link";
import { redirect } from "next/navigation";
import { fetchApi } from "@/lib/api";
import { getUser } from "@/lib/auth";
import { MEMBERSHIP_STATUS, MEMBERSHIP_STATUSES } from "@/lib/membershipStatus";
import { Masthead } from "@/components/shell/Masthead";
import { firstParam, offered } from "@/lib/listParams";
import {
  ListFilters,
  ListResults,
  ListSearch,
  ListSelect,
  ListToolbar,
} from "@/components/admin/ListFilters";
import ds from "@/styles/ds-admin.module.css";
import styles from "../medlem.module.css";
import { NoAccess, nullOn403 } from "../NoAccess";
import { MembershipsGridClient } from "./MembershipsGridClient";
import { positiveInt } from "./query";
import { NewMembershipButton } from "./NewMembershipDialog";
import { GuideLink } from "../guide/GuideLink";
import { ExportButtons } from "./ExportButtons";
import type { MembershipRow, PendingApplication } from "./types";
import { MEMBERS_PAGE_SIZE } from "./types";

export const dynamic = "force-dynamic";

type ListResponse = {
  items: MembershipRow[];
  total: number;
  page: number;
  per_page: number;
};
const LIST_PATH = "/medlem/matrikel";
const STATUS_OPTIONS = MEMBERSHIP_STATUSES.map((s) => ({
  value: s,
  label: MEMBERSHIP_STATUS[s].label,
}));
const SORT_OPTIONS = [{ value: "newest", label: "Nyaste först" }];

export default async function MembershipsListPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const sp = await searchParams;
  // Only positive integers reach the API — `?page=1.5` would otherwise be
  // forwarded and answered 400.
  const perPage = Math.min(100, positiveInt(sp.per_page) ?? MEMBERS_PAGE_SIZE);
  const requestedPage = positiveInt(sp.page) ?? 1;
  const qs = new URLSearchParams();
  // A repeated key counts with its first value, here and in the filter fields.
  const search = firstParam(sp.search);
  const status = offered(firstParam(sp.status), STATUS_OPTIONS);
  if (search) qs.set("search", search);
  if (status) qs.set("status", status);
  // Only a single G or M reaches the API and the select; a repeated key counts with its first.
  const herdParam = firstParam(sp.active_herd);
  const activeHerd = herdParam === "G" || herdParam === "M" ? herdParam : "";
  if (activeHerd) qs.set("active_herd", activeHerd);
  const sort = offered(firstParam(sp.sort), SORT_OPTIONS);
  if (sort) qs.set("sort", sort);
  qs.set("per_page", String(perPage));
  qs.set("page", String(requestedPage));
  const body = await fetchApi<ListResponse>(
    `/v2/members?${qs.toString()}`,
  ).catch(nullOn403);
  if (!body) return <NoAccess />;
  const lastPage = Math.max(1, Math.ceil(body.total / perPage));
  if (requestedPage > lastPage) {
    // Clamp out-of-range pages — a shareable URL never renders an
    // empty grid.
    qs.set("page", String(lastPage));
    redirect(`${LIST_PATH}?${qs.toString()}`);
  }
  const user = await getUser();
  const canEdit = Boolean(user?.is_admin) || Boolean(user?.is_matrikel_admin);
  // For the warning in Nytt medlemskap (#362); null if it fails: the list shows, and the dialog says so.
  const pending = canEdit
    ? await fetchApi<{ items: PendingApplication[] }>(
        "/v2/member-applications?status=pending",
      )
        .then((r) =>
          r.items.map(({ id, first_name, last_name, email, created_at }) => ({
            id,
            first_name,
            last_name,
            email,
            created_at,
          })),
        )
        .catch(() => null)
    : [];
  const pageHref = (p: number) => {
    const next = new URLSearchParams(qs);
    next.set("page", String(p));
    return `${LIST_PATH}?${next.toString()}`;
  };

  return (
    <>
      <Masthead
        eyebrow="Matrikel"
        title="Medlemsmatrikel"
        meta={`${body.total.toLocaleString("sv-SE")} medlemskap`}
        actions={
          canEdit ? (
            <>
              <GuideLink />
              <NewMembershipButton pendingApplications={pending} />
            </>
          ) : undefined
        }
      />
      <div className={styles.container}>
        <section className={`sb-card ${ds["ad-grid"]}`} data-tour="matrikel">
          {/* The URL holds the filters; the server renders the result. */}
          <ListFilters>
            <ListToolbar>
              <ListSearch
                param="search"
                value={search}
                placeholder="Sök namn, e-post, ort, nr"
                label="Sök namn, e-post, ort eller medlemsnummer"
              />
              <ListSelect
                param="status"
                value={status}
                label="Status"
                width={150}
                options={STATUS_OPTIONS}
              />
              <ListSelect
                param="active_herd"
                value={activeHerd}
                label="Aktiv besättning"
                width={190}
                options={[
                  { value: "G", label: "G – Gotlandskanin" },
                  { value: "M", label: "M – Mellerudskanin" },
                ]}
              />
              <ListSelect
                param="sort"
                value={sort}
                label="Sortering"
                width={170}
                allLabel="Lägsta nummer först"
                options={SORT_OPTIONS}
              />
              {canEdit && <ExportButtons />}
            </ListToolbar>
            <ListResults>
              <MembershipsGridClient rows={body.items} total={body.total} />
              <div className={ds["ad-grid-foot"]}>
                <span className="sb-meta">{body.total} medlemskap</span>
                <span className={ds["ad-grid-spacer"]} />
                <span className="sb-meta">
                  Sida {body.page} av {lastPage}
                </span>
                {body.page > 1 ? (
                  <Link
                    href={pageHref(body.page - 1)}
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
                {body.page < lastPage ? (
                  <Link
                    href={pageHref(body.page + 1)}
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
      </div>
    </>
  );
}
