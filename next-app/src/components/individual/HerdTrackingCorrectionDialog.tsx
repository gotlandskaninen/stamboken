"use client";

import React from "react";
import {
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  useMediaQuery,
  useTheme,
} from "@mui/material";
import { isOutsideGenebankHerd, type GenebankHerd } from "@/utils/saleRules";
import {
  KIND_LABELS,
  newOperationId,
  type HerdTrackingHistory,
  type HerdTrackingKind,
} from "@/lib/herdTracking";
import {
  BUYER_PRIVACY_HELP,
  htErrorMessage,
  useReturnFocus,
} from "./VoidHerdTrackingDialog";
import {
  BuyerFields,
  EMPTY_BUYER,
  buyerComplete,
  buyerPayload,
  saleYear,
  type BuyerDraft,
  type MemberLookupAccess,
  type SaleBuyer,
} from "./BuyerFields";
import styles from "./HerdTrackingCorrectionDialog.module.css";

export interface CorrectionEvent {
  date: string;
  herd: string;
  kind: HerdTrackingKind;
  notes: string | null;
  /** A new sale out of the genebank (TRANSFER into GX1/MX1) that replaces no voided sale there. */
  buyer?: SaleBuyer;
}

export interface CorrectionPayload {
  operation_id: string;
  void_ids: number[];
  events: CorrectionEvent[];
  reason: string;
}

type LoadHerdsResult =
  | { success: true; herds: GenebankHerd[] }
  | { success: false; error: string };

interface Props {
  open: boolean;
  history: HerdTrackingHistory;
  /** The rabbit's name, for the title. */
  rabbitName?: string | null;
  loadHerds: () => Promise<LoadHerdsResult>;
  busy: boolean;
  error: string | null;
  /** Row ids a 409 named: pre-checked for voiding so the manager can resave in one step. */
  conflictRowIds?: number[];
  /** The buyer of a new sale out of the genebank may be a member without a herd (#507). */
  memberLookup?: MemberLookupAccess;
  onClose: () => void;
  onConfirm: (payload: CorrectionPayload) => void;
}

const EVENT_KINDS: HerdTrackingKind[] = [
  "TRANSFER",
  "CORRECTION",
  "ATTESTATION",
  "BIRTH",
];

export function isChronological(events: CorrectionEvent[]): boolean {
  return events.every((e, i) => i === 0 || events[i - 1].date <= e.date);
}

/**
 * Remounted per opening (fresh operation id, no stale rows).
 * (Twin of the wrapper in VoidHerdTrackingDialog — duplicated on purpose, a hook is not worth it.)
 */
export function HerdTrackingCorrectionDialog(props: Props) {
  const [openings, setOpenings] = React.useState(0);
  const [wasOpen, setWasOpen] = React.useState(props.open);
  if (props.open !== wasOpen) {
    setWasOpen(props.open);
    if (props.open) setOpenings((n) => n + 1);
  }
  return <CorrectionContent key={openings} {...props} />;
}

function CorrectionContent({
  open,
  history,
  rabbitName,
  loadHerds,
  busy,
  error,
  conflictRowIds,
  memberLookup,
  onClose,
  onConfirm,
}: Props) {
  const theme = useTheme();
  const mobile = useMediaQuery(theme.breakpoints.down("sm"));
  const onExited = useReturnFocus();
  const contentRef = React.useRef<HTMLDivElement>(null);
  const [tried, setTried] = React.useState(false);
  const [focusTick, setFocusTick] = React.useState(0);
  const [discarding, setDiscarding] = React.useState(false);
  const [operationId] = React.useState(newOperationId);
  const [ticked, setTicked] = React.useState<number[]>([]);
  const activeRows = history.rows.filter((r) => r.voided_at === null);
  // A row voided while the dialog is open loses its checkbox; its id must not be sent.
  const voidIds = ticked.filter((id) => activeRows.some((r) => r.id === id));
  const [seenConflict, setSeenConflict] = React.useState(conflictRowIds);
  if (conflictRowIds !== seenConflict) {
    setSeenConflict(conflictRowIds);
    const add = activeRows
      .map((r) => r.id)
      .filter((id) => conflictRowIds?.includes(id) && !voidIds.includes(id));
    if (add.length) setTicked([...voidIds, ...add]);
  }
  const errorRef = React.useRef<HTMLParagraphElement>(null);
  React.useEffect(() => {
    // At 375 px the alert sits below the fold of the scrollable dialog.
    if (!error) return;
    errorRef.current?.scrollIntoView?.({ block: "nearest" });
    errorRef.current?.focus();
  }, [error]);
  const [events, setEvents] = React.useState<CorrectionEvent[]>([]);
  const [buyers, setBuyers] = React.useState<BuyerDraft[]>([]);
  const [reason, setReason] = React.useState("");
  const [herds, setHerds] = React.useState<GenebankHerd[]>([]);
  const [herdsError, setHerdsError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    let alive = true;
    loadHerds().then((result) => {
      if (!alive) return;
      if (result.success) setHerds(result.herds);
      else
        setHerdsError(
          result.error === "unexpected_error"
            ? "Kunde inte hämta besättningar."
            : result.error,
        );
    });
    return () => {
      alive = false;
    };
  }, [open, loadHerds]);

  const toggleVoid = (id: number) =>
    setTicked((ids) =>
      ids.includes(id) ? ids.filter((v) => v !== id) : [...ids, id],
    );
  const updateEvent = (index: number, patch: Partial<CorrectionEvent>) =>
    setEvents((list) =>
      list.map((e, i) => (i === index ? { ...e, ...patch } : e)),
    );

  // A voided sale into the same herd outside hands its buyer to the new event (the server carries it).
  const carried = (herd: string) =>
    activeRows.some(
      (r) =>
        voidIds.includes(r.id) &&
        (r.kind === "TRANSFER" || r.kind === "CORRECTION") &&
        r.herd.herd === herd,
    );
  const needsBuyer = (e: CorrectionEvent) =>
    e.kind === "TRANSFER" && isOutsideGenebankHerd(e.herd) && !carried(e.herd);
  const chronological = isChronological(events);
  const eventProblems = events.map((e, i) => ({
    date: e.date ? null : "Ange datum.",
    herd: e.herd ? null : "Välj besättning.",
    buyer:
      needsBuyer(e) && !buyerComplete(buyers[i], false, saleYear(e.date))
        ? "Fyll i köparens uppgifter."
        : null,
  }));
  const problems = {
    empty:
      voidIds.length === 0 && events.length === 0
        ? "Välj en händelse att ångra eller lägg till en ny."
        : null,
    reason: voidIds.length > 0 && !reason.trim() ? "Ange en anledning." : null,
    order: chronological ? null : "Ange händelserna i tidsordning.",
  };
  const hasProblem =
    Object.values(problems).some(Boolean) ||
    eventProblems.some((p) => p.date || p.herd || p.buyer);
  const dirty = voidIds.length > 0 || events.length > 0 || !!reason.trim();
  // Esc asks before it throws work away; a click outside the dialog does nothing.
  const handleClose = (_: unknown, why: string) => {
    if (busy || why === "backdropClick") return;
    if (dirty) setDiscarding(true);
    else onClose();
  };
  const submit = () => {
    if (busy) return;
    setTried(true);
    if (hasProblem) {
      setFocusTick((n) => n + 1);
      return;
    }
    onConfirm({
      operation_id: operationId,
      void_ids: voidIds,
      events: events.map((e, i) =>
        needsBuyer(e)
          ? { ...e, buyer: buyerPayload(buyers[i], saleYear(e.date)) }
          : e,
      ),
      reason: voidIds.length > 0 ? reason.trim() : "",
    });
  };
  React.useEffect(() => {
    if (!focusTick) return;
    const first =
      contentRef.current?.querySelector<HTMLElement>("[data-problem]");
    first?.scrollIntoView?.({ block: "nearest" });
    first?.focus();
  }, [focusTick]);
  const shown = tried ? problems : { empty: null, reason: null, order: null };
  const errorText = (id: string, text: string | null | undefined) =>
    text && (
      <p
        id={id}
        role="alert"
        tabIndex={-1}
        data-problem
        className="sb-meta"
        style={{ color: "var(--sb-danger)", flexBasis: "100%", margin: 0 }}
      >
        {text}
      </p>
    );

  return (
    <Dialog
      open={open}
      onClose={handleClose}
      fullWidth
      fullScreen={mobile}
      maxWidth="md"
      slotProps={{ transition: { onExited } }}
    >
      <DialogTitle>
        {[
          "Rätta historiken",
          [history.individual.number, rabbitName].filter(Boolean).join(" "),
        ]
          .filter(Boolean)
          .join(" – ")}
      </DialogTitle>
      <DialogContent ref={contentRef}>
        <fieldset className={styles.fieldset} disabled={busy}>
          <legend className="sb-label">Händelser att ångra</legend>
          {activeRows.map((row) => (
            <label key={row.id} className={styles.check}>
              <input
                type="checkbox"
                checked={voidIds.includes(row.id)}
                onChange={() => toggleVoid(row.id)}
              />
              {`${row.date} · ${KIND_LABELS[row.kind]} · `}
              <span data-tyck-till="dolj">{row.herd.label}</span>
            </label>
          ))}
        </fieldset>

        <fieldset
          className={`${styles.fieldset} ${styles.fieldsetSpaced}`}
          disabled={busy}
        >
          <legend className="sb-label">Nya händelser (i tidsordning)</legend>
          {events.map((event, index) => (
            <div key={index} className={styles.event}>
              <label className="sb-label">
                Datum
                <input
                  type="date"
                  className="sb-input"
                  aria-invalid={tried && !!eventProblems[index].date}
                  aria-describedby={
                    tried && eventProblems[index].date
                      ? `ht-ev-${index}-date`
                      : undefined
                  }
                  data-problem={
                    tried && eventProblems[index].date ? true : undefined
                  }
                  value={event.date}
                  onChange={(e) => updateEvent(index, { date: e.target.value })}
                />
              </label>
              <label className="sb-label">
                Besättning
                <select
                  className="sb-input"
                  data-tyck-till="ifyllt"
                  aria-invalid={tried && !!eventProblems[index].herd}
                  aria-describedby={
                    tried && eventProblems[index].herd
                      ? `ht-ev-${index}-herd`
                      : undefined
                  }
                  data-problem={
                    tried && eventProblems[index].herd ? true : undefined
                  }
                  value={event.herd}
                  onChange={(e) => updateEvent(index, { herd: e.target.value })}
                >
                  <option value="">Välj besättning</option>
                  {herds.map((h) => (
                    <option key={h.herd} value={h.herd}>
                      {h.herd_name ? `${h.herd} – ${h.herd_name}` : h.herd}
                    </option>
                  ))}
                </select>
              </label>
              <label className="sb-label">
                Typ
                <select
                  className="sb-input"
                  value={event.kind}
                  onChange={(e) =>
                    updateEvent(index, {
                      kind: e.target.value as HerdTrackingKind,
                    })
                  }
                >
                  {EVENT_KINDS.map((kind) => (
                    <option key={kind} value={kind}>
                      {KIND_LABELS[kind]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="sb-label">
                Anteckning
                <input
                  className="sb-input"
                  value={event.notes ?? ""}
                  onChange={(e) =>
                    updateEvent(index, { notes: e.target.value || null })
                  }
                />
              </label>
              <button
                type="button"
                className={`sb-btn sb-btn-ghost sb-btn-sm ${styles.btn}`}
                aria-label={`Ta bort händelse ${index + 1}`}
                disabled={busy}
                onClick={() => {
                  setEvents((list) => list.filter((_, i) => i !== index));
                  setBuyers((list) => list.filter((_, i) => i !== index));
                }}
              >
                Ta bort
              </button>
              {tried &&
                errorText(`ht-ev-${index}-date`, eventProblems[index].date)}
              {tried &&
                errorText(`ht-ev-${index}-herd`, eventProblems[index].herd)}
              {needsBuyer(event) && (
                <div style={{ flexBasis: "100%" }}>
                  {tried &&
                    errorText(
                      `ht-ev-${index}-buyer`,
                      eventProblems[index].buyer,
                    )}
                  <BuyerFields
                    value={buyers[index]}
                    year={saleYear(event.date)}
                    size="small"
                    allowUnknownReason
                    memberLookup={memberLookup}
                    onChange={(value) =>
                      setBuyers((list) =>
                        list.map((b, i) => (i === index ? value : b)),
                      )
                    }
                  />
                </div>
              )}
            </div>
          ))}
          {herdsError && (
            <p
              role="alert"
              className="sb-meta"
              style={{ color: "var(--sb-danger)" }}
            >
              {herdsError}
            </p>
          )}
          <button
            disabled={busy}
            type="button"
            className={`sb-btn sb-btn-secondary sb-btn-sm ${styles.btn}`}
            onClick={() => {
              setEvents((list) => [
                ...list,
                { date: "", herd: "", kind: "TRANSFER", notes: null },
              ]);
              setBuyers((list) => [...list, EMPTY_BUYER]);
            }}
          >
            Lägg till händelse
          </button>
          {errorText("ht-order", shown.order)}
        </fieldset>

        {/* The server stores the reason only for voided rows (and requires it then). */}
        {voidIds.length > 0 && (
          <>
            <label className="sb-label" htmlFor="ht-correction-reason">
              Anledning <span aria-hidden="true">*</span>
            </label>
            <textarea
              id="ht-correction-reason"
              className="sb-input"
              rows={2}
              required
              disabled={busy}
              value={reason}
              aria-invalid={!!shown.reason}
              aria-describedby={`ht-correction-help${shown.reason ? " ht-reason-error" : ""}`}
              data-problem={shown.reason ? true : undefined}
              onChange={(e) => setReason(e.target.value)}
            />
            <p id="ht-correction-help" className="sb-meta">
              {BUYER_PRIVACY_HELP}
            </p>
            {errorText("ht-reason-error", shown.reason)}
          </>
        )}
        {errorText("ht-empty", shown.empty)}
        {error && (
          <p
            ref={errorRef}
            role="alert"
            tabIndex={-1}
            className="sb-meta"
            style={{ color: "var(--sb-danger)" }}
          >
            {htErrorMessage(error)}
          </p>
        )}
      </DialogContent>
      <DialogActions>
        <button
          type="button"
          className={`sb-btn sb-btn-ghost sb-btn-sm ${styles.btn}`}
          onClick={() => handleClose(null, "cancel")}
          disabled={busy}
        >
          Avbryt
        </button>
        <button
          type="button"
          className={`sb-btn sb-btn-sm ${styles.btn}`}
          disabled={busy}
          onClick={submit}
        >
          Spara
        </button>
      </DialogActions>
      {/* Esc or a click outside means Fortsätt rätta. */}
      <Dialog open={discarding} onClose={() => setDiscarding(false)}>
        <DialogTitle>Släng ändringarna?</DialogTitle>
        <DialogContent>Det du har fyllt i sparas inte.</DialogContent>
        <DialogActions>
          <button
            type="button"
            className={`sb-btn sb-btn-secondary sb-btn-sm ${styles.btn}`}
            onClick={() => {
              setDiscarding(false);
              onClose();
            }}
          >
            Släng
          </button>
          <button
            type="button"
            autoFocus
            className={`sb-btn sb-btn-sm ${styles.btn}`}
            onClick={() => setDiscarding(false)}
          >
            Fortsätt rätta
          </button>
        </DialogActions>
      </Dialog>
    </Dialog>
  );
}
