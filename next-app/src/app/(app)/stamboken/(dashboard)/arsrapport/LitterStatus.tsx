import React from "react";
import inkorgStyles from "../inkorg/inkorg.module.css";
import type { Litter, PendingLitter } from "./lib";
import styles from "./arsrapport.module.css";

export function LitterStatus({
  litter,
  closed,
}: {
  litter: Litter | PendingLitter;
  closed?: boolean; // the round is not open (#303): nobody can finish or remove a waiting litter
}) {
  if (!("state" in litter)) {
    return (
      litter.litter_number ?? (
        <>
          –{" "}
          <span className={styles.litterNote}>
            Får nummer när ett intyg skrivs
          </span>
        </>
      )
    );
  }
  const name = litter.mother.name || litter.mother.number;
  const [label, className, message] = closed
    ? ["Inte slutförd", styles.badgeInfo, null]
    : {
        vantar: [
          "Väntar på köpet",
          styles.badgeInfo,
          `Du kan slutföra kullen när ${name} står i din besättning.`,
        ],
        klar: [
          "Kan slutföras",
          styles.badgeDone,
          `Nu finns ${name} i din besättning.`,
        ],
        inaktuell: [
          "Köpet är inte registrerat",
          inkorgStyles.badgeWarn,
          "Ta bort kullen eller skriv till genbanksansvarig.",
        ],
      }[litter.state];
  return (
    <>
      <span className={`sb-badge ${className}`}>{label}</span>
      {message && <span className={styles.pendingMessage}>{message}</span>}
      {litter.ungar?.map((kit) => (
        <span key={kit.number} className={styles.pendingMessage}>
          {kit.number} · intyg inskickat ·{" "}
          {kit.answer === "kvar" ? "finns kvar" : "såld"}
        </span>
      ))}
    </>
  );
}
