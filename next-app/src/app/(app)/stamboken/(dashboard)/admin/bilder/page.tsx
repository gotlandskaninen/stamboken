import Link from "next/link";
import { redirect } from "next/navigation";
import { fetchApi } from "@/lib/api";
import { requireHerdAdmin } from "../_lib/requireAdmin";
import { requireAdminProdMode } from "../_lib/requireAdminProdMode";
import ds from "@/styles/ds-admin.module.css";
import { PhotoList, type Photo } from "./PhotoList";

export const dynamic = "force-dynamic";

const TOUCH = { display: "inline-flex", alignItems: "center", minHeight: 44 };

export default async function BilderPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireHerdAdmin();
  await requireAdminProdMode(); // the photos and their downloads are production's
  const sp = await searchParams;

  // /api/genebanks scopes by access (viewer included); the photos are for who manages the genebank.
  const genebanks = (
    await fetchApi<{ genebanks: { id: number; name: string }[] }>(
      "/genebanks",
      { forceProd: true },
    )
  ).genebanks.filter((gb) => user.is_admin || user.is_manager?.includes(gb.id));
  // A genebank the user cannot choose is dropped, not sent: the API says 403.
  const genebank =
    genebanks.find((gb) => String(gb.id) === sp.genebank) ?? genebanks[0];
  if (!genebank)
    return <p className={ds["ad-hint"]}>Ingen genbank att visa.</p>;

  const page = Math.max(1, Math.trunc(Number(sp.sida ?? "1")) || 1);
  const { photos, total, per_page } = await fetchApi<{
    photos: Photo[];
    total: number;
    per_page: number;
  }>(`/v2/foton/tillatna?genebank=${genebank.id}&sida=${page}`, {
    forceProd: true,
  });
  const pages = Math.max(1, Math.ceil(total / per_page));
  const href = (id: number, p: number) =>
    `/stamboken/admin/bilder?genebank=${id}&sida=${p}`;
  // A withdrawn permission can empty the last page.
  if (page > pages) redirect(href(genebank.id, pages));

  return (
    <>
      <div className={ds["ad-page-head"]}>
        <h2 className={ds["ad-page-title"]}>
          Bilder <span className={ds["ad-count"]}>{total}</span>
        </h2>
      </div>
      <p className={ds["ad-hint"]}>
        Här finns bilderna på kaniner och kullar som föreningen får använda.
        Tryck på Ladda ned för att spara en bild.
      </p>
      <p className={ds["ad-hint"]}>
        Bilderna får användas till exempel på hemsidan, i Koharen, i kalendern
        och i sociala medier.
      </p>
      {genebanks.length > 1 && (
        <nav aria-label="Genbank" style={{ display: "flex", gap: 24 }}>
          {genebanks.map((gb) => (
            <Link
              key={gb.id}
              href={href(gb.id, 1)}
              aria-current={gb.id === genebank.id ? "page" : undefined}
              style={{
                ...TOUCH,
                textDecoration: gb.id === genebank.id ? "none" : "underline",
                fontWeight: gb.id === genebank.id ? 700 : 400,
              }}
            >
              {gb.name}
            </Link>
          ))}
        </nav>
      )}
      <PhotoList key={`${genebank.id}-${page}`} photos={photos} />
      {pages > 1 && (
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          {page > 1 && (
            <Link
              href={href(genebank.id, page - 1)}
              className="sb-btn sb-btn-secondary"
            >
              Föregående
            </Link>
          )}
          <span className="sb-meta">
            Sida {page} av {pages}
          </span>
          {page < pages && (
            <Link
              href={href(genebank.id, page + 1)}
              className="sb-btn sb-btn-secondary"
            >
              Nästa
            </Link>
          )}
        </div>
      )}
    </>
  );
}
