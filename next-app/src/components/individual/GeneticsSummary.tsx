"use client";

import React from "react";
import {
  BAND_LABELS,
  BAND_REASON_TEXT,
  percent,
  type Band,
  type IndividualGeneticsData,
} from "@/lib/genetics";
import styles from "./GeneticsSummary.module.css";

const LOW_MK =
  "Kaninen bär ovanliga gener som är viktiga att föra vidare till nästa generation.";
const HIGH_MK = "Många i avelsstammen har redan liknande gener.";
const CHECK_PAIR =
  "Prova paret i Provparning innan du parar, så ser du ungarnas inavelskoefficient.";
const BREED_ON = `Kaninen är värd att avla på. ${CHECK_PAIR}`;

// What the band means for the rabbit, and what to do with it.
const BAND_ADVICE: Record<Band, [string, string]> = {
  A: [LOW_MK, BREED_ON],
  B: [LOW_MK, BREED_ON],
  C: [
    "Kaninens medelsläktskap ligger mitt i avelsstammen, varken bland de minst eller de mest släkta.",
    CHECK_PAIR,
  ],
  D: [HIGH_MK, CHECK_PAIR],
  E: [HIGH_MK, CHECK_PAIR],
};

const BAND_CLASS: Record<Band, string> = {
  A: "sb-badge sb-badge-skog",
  B: "sb-badge sb-badge-mossa",
  C: "sb-badge",
  D: `sb-badge ${styles.bandD}`,
  E: "sb-badge sb-badge-lera",
};

export function GeneticsSummary({
  data,
  castrated = false,
}: {
  data: IndividualGeneticsData;
  castrated?: boolean;
}) {
  const [open, setOpen] = React.useState(false);
  const panelId = React.useId();
  const reasonText =
    data.band_reason && data.band_reason !== "dead"
      ? BAND_REASON_TEXT[data.band_reason]
      : null;
  // Not for an animal sold outside the genebank: its reason already says why it has no band.
  const showNonMember =
    data.alive &&
    !data.in_reference &&
    data.mean_kinship != null &&
    (data.band_reason == null ||
      data.band_reason === "incomplete_pedigree" ||
      data.band_reason === "small_reference");
  // A band being recalculated may change; a castrated rabbit has no kits.
  const judgeBand = !data.stale && !castrated;
  return (
    <div className={styles.root}>
      <div className={styles.row}>
        {data.band && (
          <span className={judgeBand ? BAND_CLASS[data.band] : "sb-badge"}>
            {judgeBand
              ? `${data.band} · ${BAND_LABELS[data.band]}`
              : `Band ${data.band}`}
          </span>
        )}
        {reasonText && <span className="sb-meta">{reasonText}</span>}
        <span className="sb-meta">F {percent(data.inbreeding)}</span>
        {data.stale && <span className="sb-meta">Uppdateras…</span>}
        {data.alive && (
          <button
            type="button"
            className="sb-btn sb-btn-ghost sb-btn-sm"
            aria-controls={panelId}
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
          >
            Om genetiken
          </button>
        )}
      </div>
      {showNonMember && (
        <p className="sb-meta">
          Ingår inte i avelsstammen just nu – jämfört som om den gjorde det
        </p>
      )}
      {open && data.alive && (
        <div id={panelId} className={styles.panel}>
          {data.band && (
            <>
              <p>
                <strong>Bandet {data.band}</strong>
              </p>
              <p>
                Bandet A–E delar in avelsstammen i fem lika stora grupper efter
                medelsläktskapet. A är minst släkt med de andra, E mest.
              </p>
              {judgeBand && (
                <>
                  <p>För kaninen: {BAND_ADVICE[data.band][0]}</p>
                  <p>Det här kan du göra: {BAND_ADVICE[data.band][1]}</p>
                </>
              )}
            </>
          )}
          {data.mean_kinship != null && (
            <>
              <p>
                <strong>
                  Medelsläktskap (MK) {percent(data.mean_kinship)}
                </strong>
              </p>
              <p>
                Hur nära släkt kaninen i genomsnitt är med kaninerna i
                avelsstammen.
                {/* Without a band the pedigree may be incomplete, which also lowers MK. */}
                {data.band &&
                  !data.stale &&
                  " Ju lägre tal, desto ovanligare gener."}
              </p>
            </>
          )}
          <p>
            <strong>Inavelskoefficient (F) {percent(data.inbreeding)}</strong>
          </p>
          <p>
            Hur inavlad kaninen är. Talet blir högre ju närmare släkt
            föräldrarna är.
          </p>
          <p>
            Det går inte att ändra för kaninen.
            {!castrated && " För ungarna beror det på vem du parar den med."}
          </p>
          <p>
            <strong>
              {Math.round(data.pedigree_completeness * 100)} % känd stamtavla (5
              generationer)
            </strong>
          </p>
          <p>
            Så stor del av förfäderna finns i stamboken. Saknas många kan
            medelsläktskapet och inavelskoefficienten vara högre än talen visar.
          </p>
          <p>
            Avelsstammen just nu: {data.reference_size} djur. Medelsläktskapet
            och bandet jämför med dem.
          </p>
          {data.preliminary && (
            <p>Avelsstammen bestäms av en preliminär regel.</p>
          )}
        </div>
      )}
    </div>
  );
}
