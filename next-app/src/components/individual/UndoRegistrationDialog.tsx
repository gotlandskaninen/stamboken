"use client";

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { DialogActions, DialogContent, DialogTitle } from "@mui/material";
import { useMode } from "@/lib/mode-context";
import { countPhotos } from "./photoText";
import type { RegistrationStatus } from "./RegistrationBox";
import { BackDialog } from "@/components/BackDialog";

interface Props {
  open: boolean;
  number: string;
  individualId: number;
  status: RegistrationStatus & { currentCertificateNumber?: string | null };
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onConfirm: (reason?: string) => void;
}

export function UndoRegistrationDialog({
  open,
  number,
  individualId,
  status,
  busy,
  error,
  onClose,
  onConfirm,
}: Props) {
  const { t } = useTranslation();
  const [reason, setReason] = useState("");
  const row = status.values?.bunny_id != null;
  const env = useMode();
  // null until read, and when it cannot be: the dialog then says that any photos go
  const [photos, setPhotos] = useState<number | null>(null);
  useEffect(() => {
    if (!open) return;
    let gone = false;
    void countPhotos(number, individualId, env).then((count) => {
      if (!gone) setPhotos(count);
    });
    return () => {
      gone = true;
    };
  }, [open, number, individualId, env]);

  return (
    <BackDialog
      open={open}
      busy={busy}
      dirty={reason.trim() !== ""}
      onClose={onClose}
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
          {!!status.kits_back && (
            <li>
              {t("individual.registration.kitsBack", {
                count: status.kits_back,
              })}
            </li>
          )}
        </ul>
        {/* the longest sentence keeps the line's place, so the buttons stay when the count comes */}
        <p style={{ display: "grid" }}>
          <span aria-hidden style={{ gridArea: "1 / 1", visibility: "hidden" }}>
            {t("individual.registration.photosUnknown")}
          </span>
          {photos !== 0 && (
            <span style={{ gridArea: "1 / 1" }}>
              {photos === null
                ? t("individual.registration.photosUnknown")
                : t("individual.registration.photos", { count: photos })}
            </span>
          )}
        </p>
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
    </BackDialog>
  );
}
