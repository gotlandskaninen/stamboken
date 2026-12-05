import React from "react";
import {
  DISEASES,
  HULL_LABELS,
  MONTHS,
  fmtDate,
  fmtDayOrMonth,
  sexText,
  type BodyEntry,
  type RabbitView,
  type ReportView,
} from "./lib";
import styles from "./arsrapport.module.css";

// The receipt's numbers link to these lists.
export const DETAIL_ID = {
  kvar: "rapport-kvar",
  doda: "rapport-doda",
  salda: "rapport-salda",
  ej_angivna: "rapport-ej-angivna",
} as const;

const kg = (v: number | string) => `${String(v).replace(".", ",")} kg`;
const when = (ar: number, manad: number | null, dag: number | null) =>
  manad == null
    ? String(ar)
    : dag == null
      ? `${MONTHS[manad - 1]} ${ar}`
      : `${dag} ${MONTHS[manad - 1]} ${ar}`;
const herdText = (h: string) => (h === "utanfor" ? "utanför genbanken" : h);

interface Row {
  id: number;
  r: RabbitView | undefined;
  e: BodyEntry;
}

function Rabbit({ row }: { row: Row }) {
  return (
    <>
      <td className={styles.num}>{row.r?.number ?? "–"}</td>
      <td>{row.r?.name ?? ""}</td>
    </>
  );
}

function Table({
  id,
  title,
  head,
  children,
}: {
  id?: string;
  title: string;
  head: string[];
  children: React.ReactNode;
}) {
  const own = React.useId();
  return (
    <section className={styles.detailSection} aria-labelledby={id ?? own}>
      <h3 id={id ?? own} className={styles.detailHead} tabIndex={-1}>
        {title}
      </h3>
      <div className={styles.detailScroll}>
        <table className={styles.detailTable}>
          <thead>
            <tr>
              {head.map((h) => (
                <th key={h} scope="col">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>{children}</tbody>
        </table>
      </div>
    </section>
  );
}

/** What a submitted report said, rabbit by rabbit, for the member and the genebank officer alike. */
export function SubmittedDetails({ view }: { view: ReportView }) {
  const sub = view.report?.submitted;
  if (!sub) return null;
  const byId = new Map(view.rabbits.map((r) => [r.id, r]));
  const rows: Row[] = Object.entries(sub.rabbits ?? {}).map(([id, e]) => ({
    id: Number(id),
    r: byId.get(Number(id)),
    e,
  }));
  const of = (val: BodyEntry["val"]) => rows.filter((x) => x.e.val === val);
  const defects = new Map(
    (sub.defects ?? []).map((d) => [d.individual_id, d.beskrivning]),
  );
  const sale = (id: number) => view.sales.find((s) => s.individual_id === id);
  const saleState = (id: number) => {
    if (sale(id)) return "Registrerad";
    const p = view.forslag.find((f) => f.individual_id === id);
    if (p?.state === "foreslagen") return "Väntar på genbanksansvarig";
    if (p?.state === "avvisad") return "Avvisad";
    return p ? "Registrerad" : "";
  };
  // the year's sales the report did not write (the sale dialog's, or Sälj), as the receipt counts them
  const direct = (sub.salda_direkt ?? []).flatMap(({ individual_id }) => {
    const s = sale(individual_id);
    return s ? [{ id: individual_id, r: byId.get(individual_id), s }] : [];
  });
  const kvar = of("kvar");
  const doda = of("dod");
  const salda = of("sald");
  const ejAngivna = of("ej_angiven");
  const bought = view.rabbits.filter(
    (r) => r.kopt && r.kopt.datum.startsWith(String(view.year)),
  );
  const diseases = DISEASES.filter(({ key }) => sub.diseases?.[key]);

  return (
    <div className={styles.details}>
      <h2 className={styles.detailTitle}>Det här rapporterades</h2>
      {kvar.length > 0 && (
        <Table
          id={DETAIL_ID.kvar}
          title={`Finns kvar 31 december (${kvar.length})`}
          head={[
            "Nummer",
            "Namn",
            "Kön och färg",
            "Vikt",
            "Hull",
            "Anmärkning",
          ]}
        >
          {kvar.map((x) => (
            <tr key={x.id}>
              <Rabbit row={x} />
              <td>
                {x.r ? sexText(x.r) : ""}
                {x.r?.color ? ` · ${x.r.color}` : ""}
              </td>
              <td className={styles.right}>
                {x.e.vikt != null && x.e.vikt !== ""
                  ? kg(x.e.vikt)
                  : x.e.ej_vagd
                    ? "Ej vägd"
                    : "–"}
              </td>
              <td>{x.e.hull ? HULL_LABELS[x.e.hull] : "–"}</td>
              <td>
                {[
                  x.e.ej_vagd,
                  x.r?.castrated ? "Kastrerad" : null,
                  defects.has(x.id)
                    ? `Defekt: ${defects.get(x.id) ?? "ingen beskrivning"}`
                    : null,
                ]
                  .filter(Boolean)
                  .join(". ")}
              </td>
            </tr>
          ))}
        </Table>
      )}
      {doda.length > 0 && (
        <Table
          id={DETAIL_ID.doda}
          title={`Döda (${doda.length})`}
          head={["Nummer", "Namn", "Datum", "Anmärkning"]}
        >
          {doda.map((x) => (
            <tr key={x.id}>
              <Rabbit row={x} />
              <td>
                {x.e.dod ? when(x.e.dod.ar, x.e.dod.manad, x.e.dod.dag) : "–"}
              </td>
              <td>
                {[x.e.dod?.slaktad ? "Slaktad" : null, x.e.dod?.anteckning]
                  .filter(Boolean)
                  .join(". ")}
              </td>
            </tr>
          ))}
        </Table>
      )}
      {salda.length + direct.length > 0 && (
        <Table
          id={DETAIL_ID.salda}
          title={`Sålda (${salda.length + direct.length})`}
          head={["Nummer", "Namn", "Datum", "Till", "Läge"]}
        >
          {salda.map((x) => (
            <tr key={x.id}>
              <Rabbit row={x} />
              <td>
                {x.e.sald
                  ? when(x.e.sald.ar, x.e.sald.manad, x.e.sald.dag)
                  : "–"}
              </td>
              <td>{x.e.sald ? herdText(x.e.sald.till) : "–"}</td>
              <td>{saleState(x.id)}</td>
            </tr>
          ))}
          {direct.map((x) => (
            <tr key={`d${x.id}`}>
              <td className={styles.num}>{x.r?.number ?? x.s.number}</td>
              <td>{x.r?.name ?? ""}</td>
              <td>{fmtDayOrMonth(x.s.date, x.s.day_known)}</td>
              <td>{herdText(x.s.to_herd)}</td>
              <td>Registrerad under året</td>
            </tr>
          ))}
        </Table>
      )}
      {ejAngivna.length > 0 && (
        <Table
          id={DETAIL_ID.ej_angivna}
          title={`Ej angivna på blanketten (${ejAngivna.length})`}
          head={["Nummer", "Namn"]}
        >
          {ejAngivna.map((x) => (
            <tr key={x.id}>
              <Rabbit row={x} />
            </tr>
          ))}
        </Table>
      )}
      {view.litters.length > 0 && (
        <Table
          title={`Kullar under ${view.year} (${view.litters.length})`}
          head={["Född", "Mor", "Far", "Födda", "Vid 6 veckor"]}
        >
          {view.litters.map((l) => (
            <tr key={l.id}>
              <td>{fmtDate(l.birth_date)}</td>
              <td>
                <span className={styles.num}>{l.mother ?? "–"}</span>
                {l.mother_name && (
                  <span className={styles.parentName}>{l.mother_name}</span>
                )}
              </td>
              <td>
                <span className={styles.num}>{l.father ?? "–"}</span>
                {l.father_name && (
                  <span className={styles.parentName}>{l.father_name}</span>
                )}
              </td>
              <td className={styles.right}>{l.litter_size ?? "–"}</td>
              <td className={styles.right}>
                {l.litter_size6w ?? "–"}
                {l.preliminary ? " (preliminärt)" : ""}
              </td>
            </tr>
          ))}
        </Table>
      )}
      {bought.length > 0 && (
        <Table
          title={`Köpta under ${view.year} (${bought.length})`}
          head={["Nummer", "Namn", "Datum", "Från"]}
        >
          {bought.map((r) => (
            <tr key={r.id}>
              <td className={styles.num}>{r.number}</td>
              <td>{r.name ?? ""}</td>
              <td>{fmtDate(r.kopt!.datum)}</td>
              <td>{r.kopt!.fran ?? "–"}</td>
            </tr>
          ))}
        </Table>
      )}
      {(!!sub.health || !!sub.defects?.length) && (
        <section className={styles.detailSection}>
          <h3 className={styles.detailHead}>Hälsa</h3>
          {sub.health === "inga" && <p>Inga sjukdomar i besättningen.</p>}
          {diseases.map(({ key, label }) => {
            const d = sub.diseases![key]!;
            return (
              <p key={key}>
                {label}
                {d.namn ? ` (${d.namn})` : ""}: {d.antal}{" "}
                {d.antal === 1 ? "kanin" : "kaniner"}
                {d.alder ? `, ålder ${d.alder}` : ""}.
              </p>
            );
          })}
          {(sub.defects ?? []).map((d) => (
            <p key={d.individual_id}>
              Defekt, {byId.get(d.individual_id)?.number ?? "kanin"}:{" "}
              {d.beskrivning ?? "ingen beskrivning"}.
            </p>
          ))}
        </section>
      )}
      {sub.ending_genbank && (
        <section className={styles.detailSection}>
          <h3 className={styles.detailHead}>Avslutar genbanken</h3>
          {sub.membership_after_end && (
            <p>
              {sub.membership_after_end === "avsluta_medlemskap"
                ? "Avslutar också medlemskapet."
                : "Är kvar som medlem utan genbank."}
            </p>
          )}
        </section>
      )}
      {sub.message?.trim() && (
        <section className={styles.detailSection}>
          <h3 className={styles.detailHead}>
            Meddelande till genbanksansvarig
          </h3>
          <p className={styles.detailMessage}>{sub.message}</p>
        </section>
      )}
    </div>
  );
}
