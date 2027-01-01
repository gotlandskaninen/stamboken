"use client";

import React from "react";
import Link from "next/link";
import { DialogActions, DialogContent, DialogTitle } from "@mui/material";
import {
  MATRIKEL_LABEL,
  PENDING_SALE_TEXT,
  fmtDate,
  fmtTime,
  refusalText,
  wordForm,
  type Receipt as ReceiptData,
  type ReportView,
  type Summary,
  pastLastDay,
  todayStockholm,
} from "./lib";
import { ReportStatus } from "./ReportStatus";
import { DETAIL_ID, SubmittedDetails } from "./SubmittedDetails";
import styles from "./arsrapport.module.css";
import { BackDialog } from "@/components/BackDialog";

const WITHDRAW_TEXT =
  "Rapporten dras tillbaka. Kaninerna räknas inte som levande 31 december förrän du skickar igen. Försäljningar som väntar tas bort.";
// A role that may sell also undoes the sales Skicka registered (withdraw: keep_sales is false); an approved proposal
// is the manager's and stays. Jonas 2026-11-29, #329.
const WITHDRAW_SELLER_TEXT =
  "Rapporten dras tillbaka. Kaninerna räknas inte som levande 31 december förrän du skickar igen. Försäljningar som registrerades när rapporten skickades ångras, och de som väntar tas bort.";

// Once the round has closed no draft is made of the report, and one from before it is deleted (#304).
const KEPT_TEXT = " Det du fyllt i finns kvar.";
const CLOSED_TEXT = " Rundan är stängd, så svaren sparas inte.";

function summaryOf(view: ReportView): Summary {
  const s: Summary = { kvar: 0, doda: 0, salda: 0, ej_angivna: 0 };
  for (const e of Object.values(view.report?.submitted?.rabbits ?? {})) {
    if (e.val === "kvar") s.kvar++;
    else if (e.val === "dod") s.doda++;
    else if (e.val === "sald") s.salda++;
    else if (e.val === "ej_angiven") s.ej_angivna++;
  }
  // the year's sales the report did not write (the sale dialog's, or Sälj), as the receipt counts them
  s.salda += view.report?.submitted?.salda_direkt?.length ?? 0;
  return s;
}

export function Receipt({
  view,
  receipt,
  receivedOn,
  hasDraft,
  busy,
  onChange,
  onWithdraw,
  focusOnMount = false,
  accountOffer = false,
  others = [],
  contact,
}: {
  view: ReportView;
  receipt: ReceiptData | null;
  receivedOn?: string;
  // none of the four for a closed link (view.read_only), which offers neither Ändra nor Dra tillbaka
  hasDraft?: boolean;
  busy?: boolean;
  onChange?: () => void;
  onWithdraw?: (reason?: string) => Promise<React.ReactNode>;
  focusOnMount?: boolean; // right after a Skicka: show the receipt and read it out
  // the view has been fetched again since the receipt came: it alone says what waits
  // the personal link where code login is on (5.1, fråga 9): offer an account, last
  accountOffer?: boolean;
  others?: string[]; // the member's other herds with this year's report still to send (#565)
  contact?: React.ReactNode; // whom to call, under a closed link's text
}) {
  const report = view.report; // null until the refreshed view arrives after the first Skicka
  const editor = view.access === "manager" || view.access === "admin";
  const [asking, setAsking] = React.useState(false);
  const [reason, setReason] = React.useState("");
  const [error, setError] = React.useState<React.ReactNode>(null);
  const headRef = React.useRef<HTMLHeadingElement>(null);
  React.useEffect(() => {
    if (!focusOnMount) return;
    window.scrollTo({ top: 0 });
    headRef.current?.focus();
  }, [focusOnMount]);
  // The view's numbers and lists once it has this submission or a later one (a manager's rejection writes one); the
  // receipt's until then, also when a fetch that began before Skicka brings the one before it.
  const fresh =
    !receipt || (report?.submission_id ?? 0) >= receipt.submission_id;
  const sum = fresh ? summaryOf(view) : receipt.summary;
  const showDetails = fresh && !!report?.submitted;
  const unstatedLabel = wordForm(sum.ej_angivna, "Ej angiven", "Ej angivna");
  // The link's withdrawal leaves the owner's sales standing (FB5), so it is always offered.
  const canWithdraw = !!report?.can_withdraw;
  // the receipt says what waits until the view has this submission; then the view alone, since a retry's receipt is
  // the first one and a proposal may have been decided meanwhile
  const pendingSale = !fresh
    ? !!receipt.summary.vantar
    : view.forslag.some((p) => p.state === "foreslagen");
  const at = report?.received_at ?? receipt?.created_at ?? "";
  const source = !fresh ? receipt.source : report?.source;
  const when =
    source === "paper" || report?.from_paper
      ? fmtDate(receivedOn ?? report?.submitted?.received_on ?? at)
      : `${fmtDate(at)} kl. ${fmtTime(at)}`;
  const changed =
    report &&
    report.report_date.slice(0, 10) !== report.received_at.slice(0, 10)
      ? ` · ändrad ${fmtDate(report.report_date)}`
      : "";
  const v = fresh ? report?.villkor : undefined; // an older view would explain what this submission put right
  const changeLabel = hasDraft ? "Fortsätt ändra" : "Ändra";
  const addRabbitHint = report?.can_change
    ? ` Har du en? Tryck ${changeLabel} och lägg till den.`
    : "";
  // 5.11: the link's changes that wait for the receipt mail, and those that expired
  const details = view.member_details;
  const changes = details?.mode === "link" ? details.changes : [];
  const waiting = changes.filter((c) => c.state === "vantar");
  const expired = changes.filter((c) => c.state === "forfallen");
  const labels = (list: typeof changes) =>
    [...new Set(list.map((c) => MATRIKEL_LABEL[c.falt] ?? c.falt))].join(", ");
  const mark = (ok: boolean, label: string) => (
    <span key={label} className={ok ? styles.yes : styles.no}>
      {ok ? "✓" : "✗"} {label}
    </span>
  );

  const withdraw = async () => {
    setError(null);
    const e = await onWithdraw?.(editor ? reason.trim() : undefined);
    if (e) setError(e);
    else setAsking(false);
  };

  return (
    <>
      <ReportStatus
        status={{ kind: "submitted", text: `Inskickad${changed}` }}
      />
      <h2 ref={headRef} tabIndex={-1} className={styles.headline}>
        Klart. Årsrapporten för {view.herd.herd} kom in {when}.
      </h2>
      <div className={styles.stats}>
        {(
          [
            ["Finns kvar", sum.kvar, DETAIL_ID.kvar],
            [wordForm(sum.doda, "Död", "Döda"), sum.doda, DETAIL_ID.doda],
            [wordForm(sum.salda, "Såld", "Sålda"), sum.salda, DETAIL_ID.salda],
            ...(sum.ej_angivna
              ? [[unstatedLabel, sum.ej_angivna, DETAIL_ID.ej_angivna]]
              : []),
          ] as [string, number, string][]
        ).map(([label, n, id]) => {
          const stat = (
            <>
              <div className={styles.statNum}>{n}</div>
              <div className={styles.statLabel}>{label}</div>
            </>
          );
          // a link to its list below, once the view has this submission
          return n > 0 && showDetails ? (
            <a key={label} href={`#${id}`} className={styles.statLink}>
              {stat}
            </a>
          ) : (
            <div key={label}>{stat}</div>
          );
        })}
      </div>
      {pendingSale && <p className={styles.meta}>{PENDING_SALE_TEXT}</p>}
      {receipt && receipt.source !== "paper" && receipt.matrikel.length > 0 && (
        <p className={styles.meta}>
          Sparat i matrikeln:{" "}
          {receipt.matrikel.map((f) => MATRIKEL_LABEL[f] ?? f).join(", ")}.
        </p>
      )}
      {waiting.length > 0 && (
        <p className={styles.meta}>
          Du har ändringar att bekräfta i mejlet ({labels(waiting)}). Bekräfta
          senast {fmtDate(waiting.map((c) => c.expires_at).sort()[0])}.
        </p>
      )}
      {expired.length > 0 && (
        <p className={styles.meta}>
          Ändringen av {labels(expired)} gällde till{" "}
          {fmtDate(expired.map((c) => c.expires_at).sort()[0])}.
          {report?.can_change &&
            ` Vill du ändå ändra? Tryck ${changeLabel} och fyll i den igen.`}
        </p>
      )}
      {v && (
        <>
          <p className={styles.line}>
            Villkor för stödet: {mark(v.hane, "Hane")} {mark(v.hona, "Hona")}{" "}
            {mark(v.kull, "Kull")} {mark(v.i_tid, "I tid")}
          </p>
          {!v.hane && (
            <p className={styles.line} style={{ margin: "4px 0" }}>
              Stamboken räknar ingen okastrerad hane i {view.herd.herd} den 31
              december {view.year}.{addRabbitHint}
            </p>
          )}
          {!v.hona && (
            <p className={styles.line} style={{ margin: "4px 0" }}>
              Stamboken räknar ingen okastrerad hona i {view.herd.herd} den 31
              december {view.year}.{addRabbitHint}
            </p>
          )}
          {!v.kull && (
            <p className={styles.line} style={{ margin: "4px 0" }}>
              Ingen kull med minst en unge född {view.year} är registrerad i{" "}
              {view.herd.herd}.
              {view.round.open && view.vantande_kullar.length > 0
                ? ` En kull som väntar på köpet räknas för stödet först när du har slutfört den.`
                : report?.can_change &&
                  ` Har du fått en kull? Tryck ${changeLabel} och lägg till kullen.`}
            </p>
          )}
          {!v.i_tid && (
            <p className={styles.line} style={{ margin: "4px 0" }}>
              Rapporten räknas inte som inkommen i tid för stödet.
              {view.round.deadline &&
                ` Sista dag ${view.round.deadline < todayStockholm() ? "var" : "är"} ${fmtDate(view.round.deadline)}.`}
            </p>
          )}
        </>
      )}
      {receipt && receipt.warnings.length > 0 && (
        <div className={`${styles.status} ${styles.warning}`}>
          {receipt.warnings.map((w, i) => {
            const r = view.rabbits.find((x) => x.id === w.individual_id);
            return (
              <p key={i}>
                {r ? `${r.number} ${r.name ?? ""}`.trim() + ": " : ""}
                {refusalText(w)}
              </p>
            );
          })}
        </div>
      )}
      {others.length > 0 && (
        <p>
          Du har också{" "}
          {others.map((herd, i) => (
            <React.Fragment key={herd}>
              {i > 0 && (i === others.length - 1 ? " och " : ", ")}
              <Link
                className="sb-link sb-link-tap"
                href={`/stamboken/arsrapport/${herd}/${view.year}`}
              >
                {herd}
              </Link>
            </React.Fragment>
          ))}{" "}
          kvar att rapportera.
        </p>
      )}
      {hasDraft && (
        <ReportStatus status={{ kind: "saved", at: null, changing: true }} />
      )}
      {report?.can_change &&
        view.round.open &&
        view.vantande_kullar.some((l) => l.state === "klar") && (
          <p>
            En kull kan slutföras. Tryck på <b>{changeLabel}</b> och sedan på{" "}
            <b>Slutför kullen</b>.
          </p>
        )}
      {!report ? null : report.can_change ? (
        <div className={styles.actions}>
          <button
            type="button"
            className={`sb-btn sb-btn-secondary ${styles.btn} ${styles.secondary}`}
            onClick={onChange}
            disabled={busy}
          >
            {changeLabel}
          </button>
          <span
            className={styles.meta}
            style={{ alignSelf: "center", margin: 0 }}
          >
            {/* an editor changes it after the last day too */}
            {view.round.end_date && view.round.end_date >= todayStockholm()
              ? `till och med ${fmtDate(view.round.end_date)}`
              : ""}
          </span>
        </div>
      ) : view.read_only ? (
        <>
          <ReportStatus status={{ kind: "readonly", submitted: true }} />
          {contact}
        </>
      ) : (
        <ReportStatus status={{ kind: "closed" }} />
      )}
      {canWithdraw && (
        <div className={styles.actions}>
          <button
            type="button"
            className={`sb-btn sb-btn-ghost ${styles.btn} ${styles.danger}`}
            onClick={() => setAsking(true)}
            disabled={busy}
          >
            Dra tillbaka
          </button>
          <span
            className={styles.meta}
            style={{ alignSelf: "center", margin: 0 }}
          >
            {report?.withdraw_until
              ? `till och med ${fmtDate(report?.withdraw_until)}`
              : ""}
          </span>
        </div>
      )}
      {showDetails && <SubmittedDetails view={view} />}
      {accountOffer && (
        <div className={styles.detail}>
          <p style={{ margin: 0 }}>
            Gör det löpande nästa år: skapa ett konto i Stamboken. Du loggar in
            med en kod som vi mejlar till din e-postadress hos föreningen.
          </p>
          <Link
            href="/auth/sign-in"
            className={`sb-btn sb-btn-secondary ${styles.btn} ${styles.secondary}`}
          >
            Skapa konto
          </Link>
        </div>
      )}
      <BackDialog
        open={asking}
        busy={busy}
        onClose={() => setAsking(false)}
        aria-labelledby="wd-title"
      >
        <DialogTitle id="wd-title">Dra tillbaka rapporten</DialogTitle>
        <DialogContent className={styles.detail}>
          <p style={{ margin: 0 }}>
            {view.can_sell ? WITHDRAW_SELLER_TEXT : WITHDRAW_TEXT}
            {pastLastDay(view) ? !view.draft && CLOSED_TEXT : KEPT_TEXT}
          </p>
          <p style={{ margin: 0 }}>
            Vill du bara rätta något? Använd Ändra i stället.
          </p>
          {editor && (
            <label className={styles.label}>
              Varför dras rapporten tillbaka?
              <textarea
                className={styles.field}
                rows={2}
                maxLength={500}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
          )}
          {error && (
            <p className={styles.errorText} role="alert">
              {error}
            </p>
          )}
        </DialogContent>
        <DialogActions>
          <button
            type="button"
            className={`sb-btn sb-btn-secondary ${styles.btn} ${styles.secondary}`}
            onClick={() => setAsking(false)}
            disabled={busy}
          >
            Avbryt
          </button>
          <button
            type="button"
            className={`sb-btn ${styles.btn} ${styles.confirmDanger}`}
            disabled={busy || (editor && !reason.trim())}
            onClick={withdraw}
          >
            Dra tillbaka rapporten
          </button>
        </DialogActions>
      </BackDialog>
    </>
  );
}
