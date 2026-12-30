import React from "react";
import { TyckTillLink } from "@/components/tyck-till/TyckTillDialog.client";
import tyckTill from "@/components/tyck-till/tyck-till.module.css";

type Failure = { status?: number; detail?: string };

// On the link page the errors point to "Få hjälp" (#473): ReportForm gives how to open it there, and null elsewhere.
export const ReportHelp = React.createContext<(() => void) | null>(null);

/** Every answer to a write passes here: on the link page the first one that meets the closed round reads it again (#303). */
export const ReportWatch = React.createContext<<T>(answer: T) => T>((a) => a);

// The server's own words, or null when it gave none: fetchApi can supply an HTTP status line in place of a missing
// server detail.
export function serverReason({ detail = "" }: Failure): string | null {
  const reason = detail.trim().replace(/^HTTP \d{3}(?: |$)/, "");
  return reason &&
    !/^(Internal Server Error|Bad Gateway|Service Unavailable|Gateway Timeout|Bad Request|Unprocessable (Entity|Content)|Not Found|Forbidden|Conflict|Too Many Requests)$/i.test(
      reason,
    )
    ? detail
    : null;
}

function WhereToTurn() {
  const openHelp = React.useContext(ReportHelp);
  if (!openHelp)
    return (
      <>
        rapportera felet via <TyckTillLink />
      </>
    );
  return (
    <>
      fråga genbanksansvarig via{" "}
      {/* the look of the Tyck till link it stands for */}
      <button type="button" className={tyckTill.link} onClick={openHelp}>
        Få hjälp
      </button>
    </>
  );
}

export function reportError(
  what: string,
  action: string,
  problem: Failure = {},
) {
  const reason = serverReason(problem);
  if (reason !== null) return reason;
  return (
    <>
      {what} kunde inte {action} på grund av ett fel hos oss. Det du skrev finns
      kvar. Försök igen om en stund, eller <WhereToTurn /> (felkod{" "}
      {problem.status ?? "ÅR-01"}).
    </>
  );
}
