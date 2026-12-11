import { fetchApi } from "@/lib/api";
import { requireHerdAdmin } from "../_lib/requireAdmin";
import { requireAdminProdMode } from "../_lib/requireAdminProdMode";
import ds from "@/styles/ds-admin.module.css";
import { BuyerList, type Buyer } from "./BuyerList";

export const dynamic = "force-dynamic";

const FIELDS = [
  ["q", "Namn eller ort"],
  ["number", "Kanin (nummer)"],
  ["herd", "Säljarens besättning"],
] as const;

export default async function BuyersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireHerdAdmin();
  await requireAdminProdMode(); // in demo the layout asks to switch; no read may be logged in prod meanwhile
  const sp = await searchParams;
  const qs = new URLSearchParams();
  for (const k of ["q", "number", "herd", "date_from", "date_to"]) {
    const raw = sp[k];
    const v = (Array.isArray(raw) ? raw[0] : raw)?.trim();
    if (v) qs.set(k, v);
  }
  // Utan sökvillkor visas inget: varje visad köpare loggas som en läsning.
  const searched = qs.size > 0;
  const result = searched
    ? await fetchApi<{ buyers: Buyer[]; truncated: boolean }>(
        `/v2/buyer-contacts?${qs.toString()}`,
        { forceProd: true },
      )
    : null;

  return (
    <>
      <div className={ds["ad-page-head"]}>
        <h2 className={ds["ad-page-title"]}>Köpare</h2>
      </div>
      <p className={ds["ad-hint"]}>
        Köpare utanför föreningen och kaninerna de har köpt. Varje försäljning
        har sin egen köpare, också när samma person köpt flera. Varje köpare du
        ser loggas. Namn och ort sparas tills kaninen är åtta år och minst fem
        år efter försäljningen, för äldre registreringar i fem år. E-post och
        telefon finns bara om köparen har samtyckt.
      </p>
      <form
        method="get"
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: 12,
          alignItems: "flex-end",
        }}
      >
        {FIELDS.map(([name, label]) => (
          <label key={name}>
            {label}
            <input name={name} defaultValue={String(sp[name] ?? "")} />
          </label>
        ))}
        <label>
          Såld från
          <input
            type="date"
            name="date_from"
            defaultValue={String(sp.date_from ?? "")}
          />
        </label>
        <label>
          Såld till
          <input
            type="date"
            name="date_to"
            defaultValue={String(sp.date_to ?? "")}
          />
        </label>
        <button type="submit" className="sb-btn sb-btn-sm">
          Sök
        </button>
      </form>
      {result === null ? (
        <p className={ds["ad-hint"]}>
          Sök på ett namn, en ort, en kanin eller en besättning.
        </p>
      ) : (
        <BuyerList buyers={result.buyers} truncated={result.truncated} />
      )}
    </>
  );
}
