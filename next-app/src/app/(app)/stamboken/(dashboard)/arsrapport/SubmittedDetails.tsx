import React from "react";
import { isOutsideGenebankHerd } from "@/utils/saleRules";
import {
  DISEASES,
  HULL_LABELS,
  MONTHS,
  fmtDate,
  sexText,
  type BodyEntry,
  type RabbitView,
  type ReportView,
} from "./lib";
import { LitterStatus } from "./LitterStatus";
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

// what the report said of the weight and hull, also of a rabbit that died or was sold after 31 December
const measured = (e: BodyEntry) =>
  [
    e.vikt != null && e.vikt !== "" ? kg(e.vikt) : null,
    e.ej_vagd ? `Ej vägd: ${e.ej_vagd}` : null,
    e.hull ? `Hull ${HULL_LABELS[e.hull].toLowerCase()}` : null,
  ].filter(Boolean);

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
  // a rabbit sold in the year has left the list: its number is in the sales
  const numberOf = (id: number) =>
    byId.get(id)?.number ??
    view.sales.find((s) => s.individual_id === id)?.number ??
    "–";
  const rabbitCells = (id: number) => (
    <>
      <td data-label="Nummer" className={styles.num}>
        {numberOf(id)}
      </td>
      <td data-label="Namn">{byId.get(id)?.name ?? ""}</td>
    </>
  );
  // by number, as the form, the extract and the paper form
  const byNumber = (a: { id: number }, b: { id: number }) =>
    numberOf(a.id).localeCompare(numberOf(b.id), "sv", { numeric: true });
  const rows: Row[] = Object.entries(sub.rabbits ?? {})
    .map(([id, e]) => ({ id: Number(id), r: byId.get(Number(id)), e }))
    .sort(byNumber);
  const of = (val: BodyEntry["val"]) => rows.filter((x) => x.e.val === val);
  const defects = new Map(
    (sub.defects ?? []).map((d) => [d.individual_id, d.beskrivning]),
  );
  // A sale sent as a proposal (sald.forslag) has the proposal's state, the latest for the rabbit; the others were
  // written at Skicka. The year's sales end on 31 December, so a later one is named as such.
  const saleState = (x: Row) => {
    if (x.e.sald?.forslag != null) {
      const p = view.forslag.filter((f) => f.individual_id === x.id).at(-1);
      if (p?.state === "foreslagen") return "Väntar på genbanksansvarig";
      if (p?.state === "avvisad") return "Avvisad";
      if (p?.state === "godkand") return "Registrerad";
      return "";
    }
    if (view.sales.some((s) => s.individual_id === x.id)) return "Registrerad";
    return (x.e.sald?.ar ?? 0) > view.year ? "Efter 31 december" : "";
  };
  // The year's sales the report did not write (the sale dialog's, or Sälj), as the receipt has them. Still in the
  // register when a sale of the rabbit to the same herd in the same month is: one undone and made again elsewhere is not.
  const direct = sub.salda_direkt ?? [];
  const stillSold = (d: (typeof direct)[number]) =>
    view.sales.some(
      (s) =>
        s.individual_id === d.individual_id &&
        (d.till === "utanfor"
          ? isOutsideGenebankHerd(s.to_herd)
          : s.to_herd === d.till) &&
        s.date.startsWith(`${d.ar}-${String(d.manad).padStart(2, "0")}`),
    );
  const kvar = of("kvar");
  const doda = of("dod");
  const salda = [
    ...of("sald").map((x) => ({
      key: `r${x.id}`,
      id: x.id,
      date: x.e.sald ? when(x.e.sald.ar, x.e.sald.manad, x.e.sald.dag) : "–",
      till: x.e.sald ? herdText(x.e.sald.till) : "–",
      state: saleState(x),
      note: measured(x.e).join(". "),
    })),
    ...direct.map((d, i) => ({
      key: `d${i}`,
      id: d.individual_id,
      date: when(d.ar, d.manad, d.dag),
      till: herdText(d.till),
      state: stillSold(d) ? "Registrerad under året" : "Ångrad efter inskick",
      note: "",
    })),
  ].sort(byNumber);
  const ejAngivna = of("ej_angiven");
  const bought = view.kopta ?? [];
  const litterCount = view.litters.length + view.vantande_kullar.length;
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
              {rabbitCells(x.id)}
              <td data-label="Kön och färg">
                {x.r ? sexText(x.r) : ""}
                {x.r?.color ? ` · ${x.r.color}` : ""}
              </td>
              <td data-label="Vikt" className={styles.right}>
                {x.e.vikt != null && x.e.vikt !== ""
                  ? kg(x.e.vikt)
                  : x.e.ej_vagd
                    ? "Ej vägd"
                    : "–"}
              </td>
              <td data-label="Hull">
                {x.e.hull ? HULL_LABELS[x.e.hull] : "–"}
              </td>
              <td data-label="Anmärkning">
                {[
                  x.e.ej_vagd,
                  x.r?.castrated ? "Kastrerad" : null,
                  defects.has(x.id)
                    ? `Defekt: ${defects.get(x.id) || "ingen beskrivning"}`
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
              {rabbitCells(x.id)}
              <td data-label="Datum">
                {x.e.dod ? when(x.e.dod.ar, x.e.dod.manad, x.e.dod.dag) : "–"}
              </td>
              <td data-label="Anmärkning">
                {[
                  x.e.dod?.slaktad ? "Slaktad" : null,
                  x.e.dod?.anteckning,
                  ...measured(x.e),
                ]
                  .filter(Boolean)
                  .join(". ")}
              </td>
            </tr>
          ))}
        </Table>
      )}
      {salda.length > 0 && (
        <Table
          id={DETAIL_ID.salda}
          title={`Sålda (${salda.length})`}
          head={["Nummer", "Namn", "Datum", "Till", "Läge", "Anmärkning"]}
        >
          {salda.map((x) => (
            <tr key={x.key}>
              {rabbitCells(x.id)}
              <td data-label="Datum">{x.date}</td>
              <td data-label="Till">{x.till}</td>
              <td data-label="Läge">{x.state}</td>
              <td data-label="Anmärkning">{x.note}</td>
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
            <tr key={x.id}>{rabbitCells(x.id)}</tr>
          ))}
        </Table>
      )}
      {(!!sub.health || !!sub.defects?.length) && (
        <section className={styles.detailSection}>
          <h3 className={styles.detailHead}>Hälsa</h3>
          {sub.health === "inga" && <p>Inga sjukdomsfall eller defekter.</p>}
          {sub.health === "ja" && (
            <p>
              {diseases.length || sub.defects?.length
                ? "Sjukdomsfall eller defekter:"
                : "Sjukdomsfall eller defekter, men inga är ifyllda."}
            </p>
          )}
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
              Defekt, {numberOf(d.individual_id)}:{" "}
              {d.beskrivning || "ingen beskrivning"}.
            </p>
          ))}
        </section>
      )}
      {sub.ending_genbank && (
        <section className={styles.detailSection}>
          <h3 className={styles.detailHead}>Avslutar besättningen</h3>
          {sub.membership_after_end && (
            <p>
              {sub.membership_after_end === "avsluta_medlemskap"
                ? "Avslutar också medlemskapet."
                : "Är kvar i föreningen som medlem utan besättning."}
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
      {(litterCount > 0 || bought.length > 0) && (
        <>
          <h2 className={styles.detailTitle}>I Stamboken för {view.year}</h2>
          <p className={styles.meta}>
            Kullar och köp som de står i Stamboken nu. Ändras de efter att
            rapporten skickades, syns ändringen här.
          </p>
        </>
      )}
      {litterCount > 0 && (
        <Table
          title={`Kullar under ${view.year} (${litterCount})`}
          head={["Född", "Mor", "Far", "Födda", "Vid 6 veckor"]}
        >
          {view.litters.map((l) => (
            <tr key={l.id}>
              <td data-label="Född">{fmtDate(l.birth_date)}</td>
              <td data-label="Mor">
                <span className={styles.num}>{l.mother ?? "–"}</span>
                {l.mother_name && (
                  <span className={styles.parentName}>{l.mother_name}</span>
                )}
              </td>
              <td data-label="Far">
                <span className={styles.num}>{l.father ?? "–"}</span>
                {l.father_name && (
                  <span className={styles.parentName}>{l.father_name}</span>
                )}
              </td>
              <td data-label="Födda" className={styles.right}>
                {l.litter_size ?? "–"}
              </td>
              <td data-label="Vid 6 veckor" className={styles.right}>
                {l.litter_size6w ?? "–"}
                {l.preliminary ? " (preliminärt)" : ""}
              </td>
            </tr>
          ))}
          {view.vantande_kullar.map((l) => (
            <tr key={`vantande-${l.id}`}>
              <td data-label="Född" style={{ minWidth: "24ch" }}>
                {fmtDate(l.birth_date)}
                <div>
                  <LitterStatus litter={l} closed={!view.round.open} />
                </div>
              </td>
              {[l.mother, l.father].map((parent, i) => (
                <td data-label={i ? "Far" : "Mor"} key={i}>
                  <span className={styles.num}>{parent.number ?? "–"}</span>
                  {parent.name && (
                    <span className={styles.parentName}>{parent.name}</span>
                  )}
                </td>
              ))}
              <td data-label="Födda" className={styles.right}>
                {l.litter_size ?? "–"}
              </td>
              <td data-label="Vid 6 veckor" className={styles.right}>
                {l.litter_size6w ?? l.litter_size ?? "–"}
                {l.litter_size6w == null ? " (preliminärt)" : ""}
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
          {bought.map((k, i) => (
            <tr key={i}>
              <td data-label="Nummer" className={styles.num}>
                {k.number}
              </td>
              <td data-label="Namn" className={styles.name}>
                {k.name ?? ""}
              </td>
              <td data-label="Datum">{fmtDate(k.datum)}</td>
              <td data-label="Från">
                {k.fran == null
                  ? "–"
                  : isOutsideGenebankHerd(k.fran)
                    ? "utanför genbanken"
                    : k.fran}
              </td>
            </tr>
          ))}
        </Table>
      )}
    </div>
  );
}
