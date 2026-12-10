import Link from "next/link";
import { redirect } from "next/navigation";
import { fetchApi } from "@/lib/api";
import { requireHerdAdmin } from "../_lib/requireAdmin";
import ds from "@/styles/ds-admin.module.css";
import { firstParam, offered } from "@/lib/listParams";
import {
  ListFilters,
  ListResults,
  ListSearch,
  ListSelect,
  ListToolbar,
} from "@/components/admin/ListFilters";
import { HerdListGrid, type HerdListRow } from "./HerdListGrid";

export const dynamic = "force-dynamic";

interface HerdListResponse {
  herds: HerdListRow[];
  total: number;
  page: number;
  page_size: number;
}

const PAGE_SIZE = 50;
const ACTIVE_OPTIONS = [
  { value: "true", label: "Aktiva" },
  { value: "false", label: "Inaktiva" },
];
const OWNER_OPTIONS = [
  { value: "true", label: "Har ägare" },
  { value: "false", label: "Saknar ägare" },
];

export default async function HerdListPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const user = await requireHerdAdmin();
  const sp = { ...(await searchParams) };
  // Positivt heltal — bråktal/NaN/negativt blir sida 1; över-taket
  // omdirigeras till sista sidan nedan.
  const page = Math.max(1, Math.trunc(Number(sp.page ?? "1")) || 1);

  // /api/genebanks scopes by access (viewer included); the panel by
  // management. A manager of a single genebank has nothing to choose between.
  const genebanks = (
    await fetchApi<{ genebanks: { id: number; name: string }[] }>(
      "/genebanks",
      { forceProd: true },
    )
  ).genebanks.filter((gb) => user.is_admin || user.is_manager?.includes(gb.id));
  // A genebank the user cannot choose is dropped, not sent: the API says 403.
  // A repeated key counts with its first value, here and in the filter fields.
  sp.genebank_id = firstParam(sp.genebank_id);
  if (!genebanks.some((gb) => String(gb.id) === sp.genebank_id)) {
    delete sp.genebank_id;
  }

  const qs = new URLSearchParams({
    page: String(page),
    page_size: String(PAGE_SIZE),
  });
  if (sp.genebank_id) qs.set("genebank_id", sp.genebank_id);
  // A repeated key counts with its first value, here and in the filter fields.
  const active = offered(firstParam(sp.active), ACTIVE_OPTIONS);
  const hasOwner = offered(firstParam(sp.has_owner), OWNER_OPTIONS);
  const search = firstParam(sp.q);
  if (active) qs.set("active", active);
  if (hasOwner) qs.set("has_owner", hasOwner);
  if (search) qs.set("q", search);
  // The API scopes a manager to the genebanks they manage (#214).
  const { herds, total } = await fetchApi<HerdListResponse>(
    `/manage/herd?${qs.toString()}`,
    { forceProd: true }, // Admin reads force prod too.
  );

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const pageHref = (p: number) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries({
      genebank_id: sp.genebank_id,
      active,
      has_owner: hasOwner,
      q: search,
    })) {
      if (v) qs.set(k, v);
    }
    qs.set("page", String(p));
    return `/stamboken/admin/besattningar?${qs.toString()}`;
  };
  // Utanför sista sidan → sista sidan. Utan detta blir t.ex. ?page=2 med
  // ≤50 träffar en tom lista UTAN sidlänkar att ta sig tillbaka med
  // (fotens länkar renderas bara när totalPages > 1).
  if (page > totalPages) redirect(pageHref(totalPages));

  return (
    <>
      <div className={ds["ad-page-head"]}>
        <h2 className={ds["ad-page-title"]}>
          Besättningar <span className={ds["ad-count"]}>{total}</span>
        </h2>
        <Link
          href="/stamboken/admin/besattningar/ny"
          className="sb-btn sb-btn-sm"
        >
          <span aria-hidden="true">+</span> Ny besättning
        </Link>
      </div>
      <div className={`sb-card ${ds["ad-grid"]}`}>
        <ListFilters>
          <ListToolbar>
            <ListSearch
              param="q"
              value={search}
              placeholder="Sök besättningsnummer eller namn…"
              label="Sök besättningsnummer eller namn"
            />
            {genebanks.length > 1 && (
              <ListSelect
                param="genebank_id"
                value={sp.genebank_id ?? ""}
                label="Genbank"
                width={150}
                options={genebanks.map((gb) => ({
                  value: String(gb.id),
                  label: gb.name,
                }))}
              />
            )}
            <ListSelect
              param="active"
              value={active}
              label="Status"
              width={110}
              options={ACTIVE_OPTIONS}
            />
            <ListSelect
              param="has_owner"
              value={hasOwner}
              label="Ägare"
              width={140}
              options={OWNER_OPTIONS}
            />
          </ListToolbar>
          <ListResults>
            <HerdListGrid rows={herds} pageSize={PAGE_SIZE} rowCount={total} />
            <div className={ds["ad-grid-foot"]}>
              <span className="sb-meta">
                {total} {total === 1 ? "besättning" : "besättningar"}
              </span>
              <span className={ds["ad-grid-spacer"]} />
              {totalPages > 1 && (
                <>
                  <span className="sb-meta">
                    Sida {page} av {totalPages}
                  </span>
                  {page > 1 && (
                    <Link
                      href={pageHref(page - 1)}
                      className="sb-btn sb-btn-secondary sb-btn-sm"
                    >
                      Föregående
                    </Link>
                  )}
                  {page < totalPages && (
                    <Link
                      href={pageHref(page + 1)}
                      className="sb-btn sb-btn-secondary sb-btn-sm"
                    >
                      Nästa
                    </Link>
                  )}
                </>
              )}
            </div>
          </ListResults>
        </ListFilters>
      </div>
    </>
  );
}
