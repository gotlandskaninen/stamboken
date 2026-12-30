import React from "react";
import Link from "next/link";
import CalendarMonthOutlinedIcon from "@mui/icons-material/CalendarMonthOutlined";
import { CONFLICT_TEXT, TIMEOUT_TEXT } from "./lib";
import styles from "./arsrapport.module.css";

// The state card of the report page (design brief section 6). Sparat is never
// green: the "done" tone belongs to a submitted report alone.
export type StatusKind =
  | { kind: "saved"; at: string | null; changing: boolean }
  | { kind: "saving" }
  | { kind: "offline"; device: "telefonen" | "webbläsaren" }
  | { kind: "elsewhere"; device: "telefonen" | "webbläsaren" }
  | { kind: "loggedout"; href: string | null; autosave?: boolean }
  | { kind: "conflict" }
  | { kind: "sending" }
  | { kind: "syncing" }
  | { kind: "timeout" }
  | { kind: "withdrawn"; date: string; saved: boolean }
  | { kind: "closed"; opens?: string }
  | { kind: "readonly"; submitted: boolean } // the personal link after the round closed
  | { kind: "unsent"; submitted: boolean } // what the member did last met the closed round
  | { kind: "late"; deadline: string; paper?: boolean }
  | { kind: "deadline"; deadline: string; endDate?: string; paper?: boolean }
  | { kind: "editor"; herd: string }
  | { kind: "submitted"; text: string };

const TONE: Record<StatusKind["kind"], string> = {
  saved: "",
  saving: "",
  offline: styles.warning,
  elsewhere: styles.warning,
  loggedout: styles.warning,
  conflict: styles.info,
  sending: "",
  syncing: styles.info,
  timeout: styles.warning,
  withdrawn: styles.warning,
  closed: styles.info,
  readonly: styles.info,
  unsent: styles.warning,
  late: styles.info,
  deadline: `${styles.info} ${styles.notice}`,
  editor: styles.info,
  submitted: styles.done,
};

function text(s: StatusKind): React.ReactNode {
  switch (s.kind) {
    case "saved":
      return s.changing
        ? `Ändringar som inte är inskickade${s.at ? ` (sparade ${s.at})` : ""}. Den inskickade rapporten gäller tills du skickar.`
        : s.at
          ? `Inte inskickad. Det du fyllt i är sparat (senast ${s.at}).`
          : "Inte inskickad. Det du fyller i sparas medan du skriver.";
    case "saving":
      return "Sparar …";
    case "offline":
      return `Inte sparat än, ingen anslutning. Det du fyllt i finns kvar i ${s.device}.`;
    case "elsewhere":
      return `Inte sparat: du har bytt läge i en annan flik. Det du fyllt i finns kvar i ${s.device}. Byt tillbaka för att spara här.`;
    case "loggedout":
      // Through the personal link (no href) the page was closed after two hours.
      if (s.href === null)
        return (
          "Sidan stängdes efter två timmar av säkerhetsskäl. Öppna länken i mejlet igen." +
          (s.autosave === false ? "" : " Det du fyllt i är sparat.")
        );
      return (
        <>
          Du har loggats ut. <Link href={s.href}>Logga in igen</Link>.
          {s.autosave !== false && " Det du fyllt i finns kvar i webbläsaren."}
        </>
      );
    case "conflict":
      return `${CONFLICT_TEXT}. Vi har läst in den senaste.`;
    case "syncing":
      return "Hämtar senaste versionen…";
    case "sending":
      return "Skickar…";
    case "timeout":
      return TIMEOUT_TEXT;
    case "withdrawn":
      return (
        `Dragen tillbaka ${s.date}. Inte inskickad.` +
        (s.saved ? " Det du fyllt i är sparat." : "")
      );
    case "closed":
      if (s.opens) return `Rundan öppnar ${s.opens}.`;
      return "Rundan är stängd. Kontakta genbanksansvarig om något behöver ändras.";
    case "readonly":
      return s.submitted
        ? "Rundan är stängd. Du kan läsa din årsrapport här tills nästa runda öppnar. Kontakta genbanksansvarig om något behöver rättas."
        : "Rundan är stängd. Det finns ingen inskickad årsrapport för den här besättningen. Kontakta genbanksansvarig.";
    case "unsent":
      return s.submitted
        ? "Det senaste skickades inte in, för rundan hann stänga. Rapporten här nedanför är den som kom in tidigare."
        : "Det du fyllde i skickades inte in, för rundan hann stänga.";
    case "late":
      if (s.paper)
        return `Sista dag för stödet var ${s.deadline}. För den första blanketten räknas mottagningsdatumet.`;
      return `Sista dag för stödet var ${s.deadline}. Rapportera ändå, så räknas dina kaniner.`;
    case "deadline": {
      const deadline = `Sista dag för stödet är ${s.deadline}.`;
      if (!s.endDate) return deadline;
      if (s.paper)
        return `${deadline} Saknas något på blanketten? Registrera den ändå. För den första blanketten räknas mottagningsdatumet. Besättningen kan ändra rapporten till och med ${s.endDate}.`;
      return `${deadline} Saknas en kanin eller kull? Skicka in i tid ändå. Datumet räknas från första gången du skickar, och du kan ändra rapporten till och med ${s.endDate}.`;
    }
    case "editor":
      return `Du ser ${s.herd}:s rapport som genbanksansvarig.`;
    case "submitted":
      return s.text;
  }
}

export function ReportStatus({
  status,
  children,
}: {
  status: StatusKind;
  children?: React.ReactNode;
}) {
  const urgent = ["offline", "elsewhere", "timeout", "unsent"].includes(
    status.kind,
  );
  return (
    <div
      className={`${styles.status} ${TONE[status.kind]}`}
      role={urgent ? "alert" : "status"}
    >
      {status.kind === "deadline" && (
        <CalendarMonthOutlinedIcon aria-hidden="true" />
      )}
      <p>{text(status)}</p>
      {children}
    </div>
  );
}
