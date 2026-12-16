"use client";

import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
} from "@mui/material";
import type { RegistrationStatus } from "./RegistrationBox";

interface Props {
  open: boolean;
  number: string;
  status: RegistrationStatus & { currentCertificateNumber?: string | null };
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onConfirm: (reason?: string) => void;
}

export function UndoRegistrationDialog({
  open,
  number,
  status,
  busy,
  error,
  onClose,
  onConfirm,
}: Props) {
  const { t } = useTranslation();
  const [reason, setReason] = useState("");
  const row = status.values?.bunny_id != null;

  return (
    <Dialog
      open={open}
      onClose={busy ? undefined : onClose}
      fullWidth
      maxWidth="sm"
      aria-labelledby="registration-undo-title"
    >
      <DialogTitle id="registration-undo-title">
        {t("individual.registration.confirmTitle")}
      </DialogTitle>
      <DialogContent sx={{ overflowWrap: "anywhere" }}>
        <ul style={{ paddingInlineStart: "var(--sb-s-5)" }}>
          <li>{t("individual.registration.removeRabbit", { number })}</li>
          {status.currentCertificateNumber != null && (
            <li>
              {t("individual.registration.revokeDigital", {
                number: status.currentCertificateNumber,
              })}
            </li>
          )}
          {status.values?.paper_certificate && (
            <li>{t("individual.registration.releasePaper")}</li>
          )}
          <li>
            {t(
              row
                ? "individual.registration.keepRoster"
                : "individual.registration.litterOutcome",
            )}
          </li>
        </ul>
        {status.needs_reason && (
          <>
            <label className="sb-label" htmlFor="registration-undo-reason">
              {t("individual.registration.reason")}
            </label>
            <textarea
              id="registration-undo-reason"
              className="sb-input"
              rows={3}
              required
              value={reason}
              disabled={busy}
              onChange={(event) => setReason(event.target.value)}
            />
          </>
        )}
        {error && (
          <p role="alert" style={{ color: "var(--sb-danger)" }}>
            {error}
          </p>
        )}
      </DialogContent>
      <DialogActions
        disableSpacing
        sx={{ flexWrap: "wrap", gap: "var(--sb-s-2)" }}
      >
        <button
          type="button"
          className="sb-btn sb-btn-secondary"
          disabled={busy}
          onClick={onClose}
        >
          {t("common.cancel")}
        </button>
        <button
          type="button"
          className="sb-btn"
          disabled={busy || (status.needs_reason && !reason.trim())}
          onClick={() =>
            onConfirm(status.needs_reason ? reason.trim() : undefined)
          }
        >
          {t("individual.registration.undo")}
        </button>
      </DialogActions>
    </Dialog>
  );
}
