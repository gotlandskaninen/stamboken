"use client";

import React from "react";
import { isOutsideGenebankHerd } from "@/utils/saleRules";
import {
  EJ_VAGD_REASONS,
  EMPTY_ENTRY,
  HULL_LABELS,
  MONTHS,
  PENDING_SALE_TEXT,
  REFUSAL_TEXT,
  REASON_MISSING_TEXT,
  ageText,
  dayError,
  fmtDate,
  fmtDayOrMonth,
  fmtDay,
  kgText,
  parseWeight,
  unreadableWeight,
  withoutKg,
  WEIGHT_UNREADABLE,
  sexText,
  type Entry,
  type Hull,
  type RabbitView,
  type Val,
} from "./lib";
import styles from "./arsrapport.module.css";

export interface RabbitRowProps {
  r: Pick<RabbitView, "id" | "number" | "name" | "sex" | "state"> &
    Partial<Omit<RabbitView, "svar">>;
  waitingFrom?: string;
  entry: Entry | undefined;
  ending: boolean;
  year: number;
  canSell: boolean;
  // The row's sale is, or becomes on Skicka, a proposal for the genebank manager (5.9).
  proposal?: boolean;
  done: boolean;
  error?: string;
  // a sale outside the genebank whose buyer Skicka still needs: a reload keeps no buyer (fynd G)
  needsBuyer?: boolean;
  onChange: (id: number, patch: Partial<Entry>) => void;
  onSell?: (id: number) => void;
  onUndo?: (herdTrackingId: number) => void; // Ångra a sale after 31 December (r.undo)
  onNextWeight: (id: number) => void;
  onClear?: (id: number) => void; // #541: takes an optional or moved row's answer back
  // Paper entry: a fourth choice for a rabbit the form does not mention.
  paper?: boolean;
}

const CHOICES: { val: Val; label: string }[] = [
  { val: "kvar", label: "Finns kvar" },
  { val: "dod", label: "Död" },
  { val: "sald", label: "Såld" },
];

function saleText(e: Entry): string {
  const s = e.sald!;
  const to = s.till === "utanfor" ? "utanför genbanken" : s.till;
  const when =
    s.manad === null
      ? String(s.ar)
      : `${s.dag ? s.dag + " " : ""}${MONTHS[s.manad - 1]} ${s.ar}`;
  return `Såld till ${to}, ${when}`;
}

// "Köpt 14 maj", the seller in its title: a mark, not a second list (4a Task 5).
function BoughtBadge({ kopt }: { kopt: NonNullable<RabbitView["kopt"]> }) {
  const from = !kopt.fran
    ? undefined
    : isOutsideGenebankHerd(kopt.fran)
      ? "Köpt tillbaka från någon utanför genbanken"
      : `Köpt från besättning ${kopt.fran}`;
  return (
    <span className="sb-badge" title={from} style={{ marginLeft: 8 }}>
      Köpt {fmtDay(kopt.datum)}
    </span>
  );
}

// The death's years: from the birth to the year after the report's, and the entry's own first when it is not
// among them (a draft's). Without a birth date, from the last report's year or the year before, the earlier.
export function deathYears(
  r: RabbitRowProps["r"],
  year: number,
  chosen: number | null,
): number[] {
  const yearOf = (iso: string) => Number(iso.slice(0, 4));
  const first = r.birth_date
    ? yearOf(r.birth_date)
    : Math.min(r.last_reported ? yearOf(r.last_reported) : year, year - 1);
  const years = Array.from({ length: year + 2 - first }, (_, i) => first + i);
  return chosen === null || years.includes(chosen) ? years : [chosen, ...years];
}

function RabbitRowImpl({
  r,
  waitingFrom,
  entry,
  ending,
  year,
  canSell,
  proposal = false,
  done,
  error,
  needsBuyer = false,
  onChange,
  onSell,
  onUndo,
  onNextWeight,
  onClear,
  paper = false,
}: RabbitRowProps) {
  const e = entry ?? EMPTY_ENTRY;
  const [viktOk, setViktOk] = React.useState<string | null>(null);
  const custom =
    !!e.ej_vagd && !(EJ_VAGD_REASONS as readonly string[]).includes(e.ej_vagd);
  // The text this row last wrote through Annat: the field stays while the entry still has it, also when it is
  // emptied or typed into a preset's words. An entry from elsewhere (a local copy, a 409's draft) decides by itself.
  const [ownText, setOwnText] = React.useState<string | null>(
    custom ? e.ej_vagd : null,
  );
  const annat = custom || (e.ej_vagd !== null && ownText === e.ej_vagd);
  const [prevVikt, setPrevVikt] = React.useState(""); // the weight Ej vägd cleared: back when it is turned off
  const errId = `err-${r.id}`;
  const noReason = error === REASON_MISSING_TEXT;
  const badDay = dayError(e.dod);
  const set = (patch: Partial<Entry>) => onChange(r.id, patch);

  const choose = (val: Val) => {
    if (val === "sald") return onSell?.(r.id); // a dialog; the choice is made when it is saved
    set({
      val,
      dod:
        val === "dod" && !e.dod
          ? { ar: null, manad: null, dag: null, slaktad: false, anteckning: "" }
          : e.dod,
    });
  };

  const w = parseWeight(e.vikt);
  const kvarOpen = e.val === "kvar";
  const unreadable = unreadableWeight(e);
  const [typing, setTyping] = React.useState(false);
  // not while "2," waits for its decimal, nor beside the row's own error that says the same
  const weightNote =
    unreadable &&
    !(typing && /^\s*\d+[.,]$/.test(e.vikt)) &&
    error !== WEIGHT_UNREADABLE;
  const quiet = r.state !== "att_valja" && !e.val;
  // #627: an answer that a move has overtaken: the row says so beside Ta bort svaret
  const showState = !e.val || (!!onClear && !done);
  const meta = [
    paper ? null : sexText(r),
    r.castrated ? "kastrerad" : null,
    paper ? null : r.color,
    ageText(r, year),
    r.last_reported
      ? `senast rapporterad ${r.last_reported.slice(0, 4)}`
      : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <fieldset
      id={`rabbit-${r.id}`}
      tabIndex={-1}
      className={`${styles.row} ${quiet ? styles.quiet : ""} ${error ? styles.rowError : ""}`}
      aria-labelledby={`namn-${r.id}`}
      aria-describedby={error ? errId : undefined}
    >
      {/* not a <legend>: WebKit keeps that out of the wide row's grid */}
      <div id={`namn-${r.id}`} className={styles.head}>
        {paper && <span className={styles.meta}>{sexText(r)} </span>}
        <span className={styles.num}>{r.number}</span>{" "}
        <span className={styles.name}>{r.name}</span>
        {waitingFrom && <span> från {waitingFrom}</span>}
        {r.kopt && <BoughtBadge kopt={r.kopt} />}
        {paper && r.color && <span className={styles.meta}> {r.color}</span>}
        {done && <span className={styles.klar}>✓ Klar</span>}
      </div>
      <p className={styles.meta}>{meta}</p>
      {r.death_date && (
        <p className={styles.meta}>
          Dödsfall registrerat{" "}
          {fmtDayOrMonth(
            r.death_date,
            r.death_day_known ?? true,
            r.death_month_known,
          )}
        </p>
      )}

      {r.state === "redan_rapporterad" && showState && (
        <p>Redan rapporterad 31 december {year}</p>
      )}
      {r.state === "via_flytt" && showState && (
        <p>
          {/* #420: an attestation after 31 December, "Lever" in Min besättning or a later report, is no move */}
          {r.later?.kind === "ATTESTATION"
            ? "Rapporterad som levande"
            : "Flyttad"}{" "}
          {r.later
            ? fmtDayOrMonth(r.later.date, r.later.day_known ?? true)
            : ""}
          {r.later?.kind === "ATTESTATION"
            ? ", räknas som kvar"
            : ", räknas via flytten"}
          {r.undo && onUndo && (
            <>
              {" "}
              <button
                type="button"
                className="sb-btn sb-btn-secondary sb-btn-sm"
                onClick={() => onUndo(r.undo!)}
              >
                Ångra
              </button>
            </>
          )}
        </p>
      )}

      {(r.state === "att_valja" || e.val) && (
        <>
          {e.val === "ej_angiven" && !paper && <p>Ej angiven på blanketten</p>}
          <div className={styles.choices}>
            {(paper && !r.frivillig
              ? [
                  ...CHOICES,
                  {
                    val: "ej_angiven" as Val,
                    label: "Ej angiven på blanketten",
                  },
                ]
              : waitingFrom
                ? CHOICES.filter(({ val }) => val !== "sald")
                : CHOICES
            ).map(({ val, label }) => {
              return (
                <label key={val} className={styles.choice}>
                  <input
                    type="radio"
                    name={`val-${r.id}`}
                    id={`val-${r.id}-${val}`}
                    data-paper-field="val"
                    value={val}
                    checked={e.val === val}
                    data-need={!e.val || undefined}
                    onChange={() => choose(val)}
                  />
                  <span>{label}</span>
                </label>
              );
            })}
            {waitingFrom && e.val && (
              <button
                type="button"
                className={`sb-btn sb-btn-ghost ${styles.btn}`}
                onClick={() => set(EMPTY_ENTRY)}
              >
                Rensa svar
              </button>
            )}
          </div>
          {onClear && e.val && (
            <p>
              <button
                type="button"
                className="sb-btn sb-btn-secondary sb-btn-sm"
                onClick={() => onClear(r.id)}
              >
                Ta bort svaret
              </button>
            </p>
          )}
        </>
      )}

      {kvarOpen && (
        <div className={styles.detail}>
          <div className={styles.line}>
            <label className={styles.label} htmlFor={`vikt-${r.id}`}>
              Vikt
            </label>
            <input
              id={`vikt-${r.id}`}
              data-paper-field="vikt"
              className={`${styles.field} ${styles.weight}`}
              inputMode="decimal"
              data-need={
                // a waiting rabbit comes without `adult`: the row's error says it needs a weight
                ((r.adult || error === REFUSAL_TEXT.vikt_saknas) &&
                  !e.vikt.trim() &&
                  e.ej_vagd === null) ||
                undefined
              }
              enterKeyHint="next"
              autoComplete="off"
              aria-invalid={unreadable || undefined}
              aria-describedby={weightNote ? `vikt-fel-${r.id}` : undefined}
              value={e.vikt}
              onChange={(ev) => {
                setOwnText(null);
                set({ vikt: ev.target.value, ej_vagd: null });
              }}
              onFocus={() => setTyping(true)}
              onBlur={() => {
                setTyping(false);
                // the field has its own "kg" beside it
                if (w.kg !== null && /kg\s*$/i.test(e.vikt))
                  set({ vikt: withoutKg(e.vikt) });
              }}
              onKeyDown={(ev) => {
                if (ev.key === "Enter") {
                  ev.preventDefault();
                  onNextWeight(r.id);
                }
              }}
            />
            <span aria-hidden="true">kg</span>
            <button
              type="button"
              id={`ejvagd-${r.id}`}
              data-paper-field="ej_vagd"
              className={`sb-btn sb-btn-secondary ${styles.btn} ${styles.secondary}`}
              aria-pressed={e.ej_vagd !== null}
              onClick={() => {
                setOwnText(null);
                if (e.ej_vagd === null) {
                  setPrevVikt(e.vikt);
                  set({ ej_vagd: "", vikt: "" });
                } else set({ ej_vagd: null, vikt: prevVikt });
              }}
            >
              Ej vägd
            </button>
          </div>
          {weightNote && (
            <p id={`vikt-fel-${r.id}`} className={styles.note}>
              {WEIGHT_UNREADABLE}
            </p>
          )}
          {w.gramsHint !== null && (
            <p className={styles.note}>
              Menade du {kgText(w.gramsHint)} kg?
              <button
                type="button"
                className={`sb-btn sb-btn-secondary ${styles.btn} ${styles.secondary}`}
                onClick={() => set({ vikt: kgText(w.gramsHint!) })}
              >
                Ja, {kgText(w.gramsHint)} kg
              </button>
            </p>
          )}
          {w.kg !== null && w.unusual && viktOk !== e.vikt && (
            <p className={styles.note}>
              Stämmer {kgText(w.kg)} kg?
              <button
                type="button"
                className={`sb-btn sb-btn-secondary ${styles.btn} ${styles.secondary}`}
                onClick={() => setViktOk(e.vikt)}
              >
                Ja, det stämmer
              </button>
            </p>
          )}
          {e.ej_vagd !== null && (
            <div
              className={`${styles.grid2} ${noReason ? styles.reasonMissing : ""}`}
              role="group"
              aria-label="Varför vägdes den inte?"
              aria-describedby={noReason ? errId : undefined}
            >
              {EJ_VAGD_REASONS.map((reason, i) => (
                <button
                  key={reason}
                  type="button"
                  id={i === 0 ? `ejvagd-reason-${r.id}` : undefined}
                  data-paper-field="reason"
                  data-need={
                    (i === 0 &&
                      (r.adult || noReason) &&
                      !annat &&
                      e.ej_vagd === "") ||
                    undefined
                  }
                  className={`sb-btn sb-btn-secondary ${styles.btn} ${styles.secondary}`}
                  aria-pressed={!annat && e.ej_vagd === reason}
                  onClick={() => {
                    setOwnText(null);
                    set({ ej_vagd: reason });
                  }}
                >
                  {reason}
                </button>
              ))}
              <button
                type="button"
                data-paper-field={
                  annat && e.ej_vagd?.trim() ? "reason_text" : "other_reason"
                }
                className={`sb-btn sb-btn-secondary ${styles.btn} ${styles.secondary}`}
                aria-pressed={annat}
                onClick={() => {
                  setOwnText("");
                  set({ ej_vagd: "" });
                }}
              >
                Annat …
              </button>
              {annat && (
                <input
                  id={`ejvagd-text-${r.id}`}
                  data-paper-field="reason_text"
                  className={styles.field}
                  aria-label="Annat skäl"
                  aria-invalid={noReason || undefined}
                  data-need={
                    ((r.adult || noReason) && !e.ej_vagd?.trim()) || undefined
                  }
                  maxLength={200}
                  value={e.ej_vagd ?? ""}
                  onChange={(ev) => {
                    setOwnText(ev.target.value);
                    set({ ej_vagd: ev.target.value });
                  }}
                />
              )}
            </div>
          )}
          <div className={styles.line}>
            <label className={styles.label} htmlFor={`hull-${r.id}`}>
              Hull<span className={styles.optional}> (frivilligt)</span>
            </label>
            <select
              id={`hull-${r.id}`}
              data-paper-field="hull"
              className={`${styles.field} ${styles.hull}`}
              value={e.hull ?? ""}
              onChange={(ev) =>
                set({ hull: (ev.target.value || null) as Hull | null })
              }
            >
              <option value="">Ingen uppgift</option>
              {(Object.keys(HULL_LABELS) as Hull[]).map((h) => (
                <option key={h} value={h}>
                  {HULL_LABELS[h]}
                </option>
              ))}
            </select>
          </div>
        </div>
      )}

      {e.val === "dod" && e.dod && (
        <div className={styles.detail}>
          <div className={styles.grid2}>
            <label className={styles.label}>
              År
              <select
                id={`year-${r.id}`}
                data-paper-field="year"
                className={`${styles.field} ${styles.btn}`}
                style={{ width: "100%" }}
                data-need={e.dod.ar === null || undefined}
                value={e.dod.ar ?? ""}
                onChange={(ev) =>
                  set({
                    dod: {
                      ...e.dod!,
                      ar: ev.target.value ? Number(ev.target.value) : null,
                    },
                  })
                }
              >
                <option value="">Välj år</option>
                {/* #167 (Jonas 2026-12-05): any year from the birth; the server refuses one before the rabbit
                    was last known alive, and names that day */}
                {deathYears(r, year, e.dod.ar).map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </label>
            <label className={styles.label}>
              Månad (frivillig)
              <select
                id={`month-${r.id}`}
                data-paper-field="month"
                className={styles.field}
                style={{ width: "100%" }}
                value={e.dod.manad ?? ""}
                onChange={(ev) =>
                  set({
                    dod: {
                      ...e.dod!,
                      manad: ev.target.value ? Number(ev.target.value) : null,
                      dag: ev.target.value ? e.dod!.dag : null,
                    },
                  })
                }
              >
                <option value="">Ingen uppgift</option>
                {MONTHS.map((m, i) => (
                  <option key={m} value={i + 1}>
                    {m}
                  </option>
                ))}
              </select>
            </label>
            <div>
              <label className={styles.label}>
                Dag (frivillig)
                <input
                  id={`dag-${r.id}`}
                  data-paper-field="day"
                  className={styles.field}
                  style={{ width: "100%", boxSizing: "border-box" }}
                  inputMode="numeric"
                  maxLength={2}
                  // a day goes with its month; an older draft's day without one stays editable (Opus #167)
                  disabled={e.dod.manad === null && e.dod.dag === null}
                  aria-invalid={!!badDay}
                  aria-describedby={
                    badDay
                      ? badDay === error
                        ? errId
                        : `dag-${r.id}-fel`
                      : undefined
                  }
                  value={e.dod.dag ?? ""}
                  onChange={(ev) => {
                    const d = ev.target.value.replace(/\D/g, "");
                    set({ dod: { ...e.dod!, dag: d ? Number(d) : null } });
                  }}
                />
              </label>
              {/* said as it is typed; once Skicka says it as the row's error, only there */}
              {badDay && badDay !== error && (
                <p
                  id={`dag-${r.id}-fel`}
                  className={styles.errorText}
                  role="alert"
                >
                  {badDay}
                </p>
              )}
            </div>
            <div role="group" aria-label="Slaktad">
              <span className={styles.label}>Slaktad</span>
              <div className={styles.choices}>
                {[true, false].map((v) => (
                  <label
                    key={String(v)}
                    className={`${styles.choice} ${styles.small}`}
                  >
                    <input
                      type="radio"
                      id={`slaktad-${r.id}-${v ? "ja" : "nej"}`}
                      data-paper-field="slaktad"
                      name={`slaktad-${r.id}`}
                      checked={e.dod!.slaktad === v}
                      onChange={() => set({ dod: { ...e.dod!, slaktad: v } })}
                    />
                    <span style={{ minHeight: 48 }}>{v ? "Ja" : "Nej"}</span>
                  </label>
                ))}
              </div>
            </div>
          </div>
          <label className={styles.label}>
            Anteckning
            <textarea
              id={`note-${r.id}`}
              data-paper-field="note"
              className={styles.field}
              maxLength={500}
              rows={2}
              value={e.dod.anteckning}
              onChange={(ev) =>
                set({ dod: { ...e.dod!, anteckning: ev.target.value } })
              }
            />
          </label>
        </div>
      )}

      {e.val === "sald" && e.sald && (
        <p className={styles.line} style={{ marginTop: 12 }}>
          <span>{saleText(e)}</span>
          {(canSell || proposal) && (
            <button
              type="button"
              className={`sb-btn sb-btn-ghost ${styles.btn}`}
              onClick={() => onSell?.(r.id)}
            >
              Ändra
            </button>
          )}
        </p>
      )}
      {e.val === "sald" && proposal && (
        <p className={styles.meta}>{PENDING_SALE_TEXT}</p>
      )}
      {e.val === "sald" &&
        needsBuyer &&
        (canSell || proposal) && // only where Ändra reaches the buyer
        error !== REFUSAL_TEXT.kopare_saknas && (
          <p className={styles.meta}>{REFUSAL_TEXT.kopare_saknas}</p>
        )}

      {error && (
        <p id={errId} className={styles.errorText}>
          {error}
        </p>
      )}
    </fieldset>
  );
}

export const RabbitRow = React.memo(RabbitRowImpl);
