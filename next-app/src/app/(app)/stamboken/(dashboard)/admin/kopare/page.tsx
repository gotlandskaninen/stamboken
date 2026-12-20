import { fetchApi } from "@/lib/api";
import { requireHerdAdmin } from "../_lib/requireAdmin";
import { requireAdminProdMode } from "../_lib/requireAdminProdMode";
import ds from "@/styles/ds-admin.module.css";
import { BuyerList, type Buyer } from "./BuyerList";

export const dynamic = "force-dynamic";

// #618: the label above its field, and the fields wrap on a narrow screen
const FIELD = { flex: "1 1 12rem", marginBottom: 0 } as const;
const INPUT = { display: "block", marginTop: 6 } as const;
const DATE = { flex: "1 1 0", minWidth: 0 } as const;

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
        Här söker du bland köpare som redan finns. En kanin säljer du på
        kaninens sida: ⋮ Fler åtgärder → Sälj individ. Har köparen ingen
        besättning än, väljer du Medlem utan besättning.
      </p>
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
          <label key={name} className="sb-label" style={FIELD}>
            {label}
            <input
              name={name}
              className="sb-input"
              style={INPUT}
              defaultValue={String(sp[name] ?? "")}
            />
          </label>
        ))}
        <fieldset
          style={{
            flex: "2 1 22rem",
            minWidth: 0, // a fieldset is as wide as its content otherwise
            border: 0,
            padding: 0,
            margin: 0,
          }}
        >
          <legend className="sb-label">Sålda mellan</legend>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <input
              type="date"
              name="date_from"
              aria-label="Sålda mellan, från och med"
              className="sb-input"
              style={DATE}
              defaultValue={String(sp.date_from ?? "")}
            />
            och
            <input
              type="date"
              name="date_to"
              aria-label="Sålda mellan, till och med"
              className="sb-input"
              style={DATE}
              defaultValue={String(sp.date_to ?? "")}
            />
          </div>
        </fieldset>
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
