"use client";

import React from "react";
import { DialogActions, DialogContent, DialogTitle } from "@mui/material";
import {
  KIND_LABELS,
  isBeforeLatestSnapshot,
  newOperationId,
  type HerdTrackingRow,
} from "@/lib/herdTracking";
import styles from "./VoidHerdTrackingDialog.module.css";
import { BackDialog } from "@/components/BackDialog";

export type VoidMode = "void" | "undoSale" | "undoOperation";

export const BUYER_PRIVACY_HELP =
  "Skriv inte köparens namn eller kontaktuppgifter.";
export const GENETICS_INFO =
  "Historisk genetikstatistik räknas inte om när en äldre händelse ångras.";
// The server's UNDO_REASON: what a void stores for a seller when the rabbit
// holds a buyer outside the genebank (row.reason_replaced), so none is asked.
export const SYSTEM_REASON = "Ångrad av den som registrerade den";

// The server rejects e-mail/phone with the help text; do not repeat it verbatim.
const PRIVACY_REJECTED =
  "Texten innehåller en e-postadress eller ett telefonnummer. Ta bort den och försök igen.";

/** Inline text for a herd-tracking server error (shared by the void and correction dialogs). */
export function htErrorMessage(error: string): string {
  return error === BUYER_PRIVACY_HELP ? PRIVACY_REJECTED : error;
}

/** Focus goes back to what opened the dialog; call it where the dialog mounts, as it opens. */
export function useReturnFocus(fallbackId?: string) {
  const [opener] = React.useState(() =>
    typeof document === "undefined" ? null : document.activeElement,
  );
  // MUI restores focus itself; only step in when it was lost.
  return () => {
    const a = document.activeElement;
    const lost = !a || a === document.body || !a.isConnected;
    if (!lost) return;
    // The opener can be gone by now (a button that vanishes with the action): use the fallback.
    const target =
      opener instanceof HTMLElement && opener.isConnected
        ? opener
        : fallbackId
          ? document.getElementById(fallbackId)
          : null;
    target?.focus();
  };
}

const TITLES: Record<VoidMode, string> = {
  void: "Ångra",
  undoSale: "Ångra försäljning",
  undoOperation: "Ångra hela åtgärden",
};

interface VoidHerdTrackingDialogProps {
  open: boolean;
  row: HerdTrackingRow | null;
  mode: VoidMode;
  busy: boolean;
  error: string | null;
  // The yearly report's Ångra: what the undo does, in the member's words, instead of the history row
  summary?: React.ReactNode;
  /** Element id that gets focus when the opener is gone after closing. */
  returnFocusId?: string;
  onClose: () => void;
  onConfirm: (reason: string, operationId: string) => void;
}

/**
 * Remounted per opening: the reason and the operation id never survive a close.
 * (Same wrapper as HerdTrackingCorrectionDialog — duplicated on purpose, a hook is not worth it.)
 */
export function VoidHerdTrackingDialog(props: VoidHerdTrackingDialogProps) {
  const [openings, setOpenings] = React.useState(0);
  const [wasOpen, setWasOpen] = React.useState(props.open);
  if (props.open !== wasOpen) {
    setWasOpen(props.open);
    if (props.open) setOpenings((n) => n + 1);
  }
  // MUI keeps the dialog mounted for its exit animation, but the parent clears
  // row/mode on close: keep the last target so the title does not flip.
  const [last, setLast] = React.useState({ row: props.row, mode: props.mode });
  if (props.row && (props.row !== last.row || props.mode !== last.mode)) {
    setLast({ row: props.row, mode: props.mode });
  }
  const row = props.row ?? last.row;
  const mode = props.row ? props.mode : last.mode;
  return <VoidDialogContent key={openings} {...props} row={row} mode={mode} />;
}

function VoidDialogContent({
  open,
  row,
  mode,
  busy,
  error,
  summary,
  returnFocusId,
  onClose,
  onConfirm,
}: VoidHerdTrackingDialogProps) {
  const onExited = useReturnFocus(returnFocusId);
  const [reason, setReason] = React.useState("");
  // One operation per dialog opening: retries and double clicks are idempotent.
  const [operationId] = React.useState(newOperationId);
  const replaced = !!row?.reason_replaced;
  const trimmed = replaced ? SYSTEM_REASON : reason.trim();
  return (
    <BackDialog
      open={open}
      busy={busy}
      dirty={reason.trim() !== ""}
      onClose={onClose}
      fullWidth
      maxWidth="sm"
      slotProps={{ transition: { onExited } }}
    >
      <DialogTitle>{TITLES[mode]}</DialogTitle>
      <DialogContent>
        {summary ? (
          <p style={{ marginTop: 0 }}>{summary}</p>
        ) : (
          row && (
            <p className="sb-meta">
              {row.date} · {KIND_LABELS[row.kind]} ·{" "}
              <span data-tyck-till="dolj">{row.herd.label}</span>
            </p>
          )
        )}
        {!replaced && (
          <>
            <label className="sb-label" htmlFor="ht-void-reason">
              Anledning
            </label>
            <textarea
              id="ht-void-reason"
              className="sb-input"
              rows={3}
              value={reason}
              disabled={busy}
              aria-describedby="ht-void-help"
              onChange={(e) => setReason(e.target.value)}
            />
            <p id="ht-void-help" className="sb-meta">
              {BUYER_PRIVACY_HELP}
            </p>
          </>
        )}
        {!summary && row && isBeforeLatestSnapshot(row.date) && (
          <p className="sb-meta" role="note">
            {GENETICS_INFO}
          </p>
        )}
        {error && (
          <p
            role="alert"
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
          onClick={onClose}
          disabled={busy}
        >
          Avbryt
        </button>
        <button
          type="button"
          className={`sb-btn sb-btn-sm ${styles.btn}`}
          disabled={busy || !trimmed}
          onClick={() => onConfirm(trimmed, operationId)}
        >
          {TITLES[mode]}
        </button>
      </DialogActions>
    </BackDialog>
  );
}
