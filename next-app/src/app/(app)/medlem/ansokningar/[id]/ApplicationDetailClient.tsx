"use client";

import { netFailed } from "@/lib/net-failed";
import { useState, useTransition } from "react";
import { useMode } from "@/lib/mode-context";
import { useRouter } from "next/navigation";
import {
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  TextField,
} from "@mui/material";
import { approveApplication, rejectApplication } from "../actions";
import { useSnackbar } from "@/components/SnackbarProvider";
import { useNotifications } from "@/contexts/NotificationContext";
import ds from "@/styles/ds-admin.module.css";
import styles from "../../medlem.module.css";
import { BackDialog } from "@/components/BackDialog";
import { afterBackStep } from "@/hooks/useBackStep";

export function ApplicationDetailClient({
  applicationId,
  email,
  status,
}: {
  applicationId: number;
  email: string;
  status: string;
}) {
  const router = useRouter();
  const env = useMode();
  const [pending, startTransition] = useTransition();
  const { showSnackbar } = useSnackbar();
  const { addNotification } = useNotifications();
  const [approveOpen, setApproveOpen] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [reason, setReason] = useState("");
  // Approval succeeded but the contact email already belongs to an active
  // person — the reviewer stays here and sees the warning instead of being
  // redirected past it.
  const [approvedWithDuplicate, setApprovedWithDuplicate] = useState(false);

  if (approvedWithDuplicate) {
    return (
      <>
        <div className={ds["ad-banner"]} role="status">
          Ansökan godkänd — medlemskap skapat.
        </div>
        <div
          className={`${ds["ad-banner"]} ${ds["ad-banner-warning"]}`}
          role="alert"
        >
          E-postadressen används redan av en annan aktiv person i matrikeln.
          Kontrollera att ansökan inte avser en person som redan är medlem.
        </div>
        <div className={ds["ad-form-actions"]}>
          <button
            type="button"
            className="sb-btn sb-btn-secondary"
            onClick={() => router.push("/medlem/ansokningar")}
          >
            Till ansökningarna
          </button>
        </div>
      </>
    );
  }

  if (status !== "pending") {
    return (
      <div className={ds["ad-banner"]}>
        Ansökan är redan {status === "approved" ? "godkänd" : "avslagen"}.
      </div>
    );
  }

  const notifyError = (message: string, title: string) => {
    showSnackbar(message, "error");
    addNotification({ title, message, type: "error" });
  };

  const handleApprove = () => {
    startTransition(async () => {
      const result = await approveApplication(applicationId, env).catch(
        netFailed,
      );
      if (result.ok) {
        if (result.duplicateContactEmail) {
          setApproveOpen(false);
          setApprovedWithDuplicate(true);
        } else {
          showSnackbar("Ansökan godkänd", "success");
          afterBackStep(() => router.push("/medlem/ansokningar"));
          setApproveOpen(false);
        }
      } else {
        notifyError(result.error, "Kunde inte godkänna ansökan");
        setApproveOpen(false);
      }
    });
  };

  const handleReject = () => {
    if (reason.trim().length < 3) {
      showSnackbar("Motivering måste vara minst 3 tecken.", "warning");
      return;
    }
    startTransition(async () => {
      const result = await rejectApplication(applicationId, reason, env).catch(
        netFailed,
      );
      if (result.ok) {
        showSnackbar("Ansökan avslagen", "success");
        afterBackStep(() => router.push("/medlem/ansokningar"));
        setRejectOpen(false);
      } else {
        notifyError(result.error, "Kunde inte avslå ansökan");
      }
    });
  };

  return (
    <>
      <div className={ds["ad-form-actions"]}>
        <button
          type="button"
          className="sb-btn"
          onClick={() => setApproveOpen(true)}
          disabled={pending}
        >
          Godkänn
        </button>
        <button
          type="button"
          className={`sb-btn ${ds["ad-btn-danger"]}`}
          onClick={() => setRejectOpen(true)}
          disabled={pending}
        >
          Avslå
        </button>
      </div>

      <BackDialog
        open={approveOpen}
        busy={pending}
        onClose={() => setApproveOpen(false)}
      >
        <DialogTitle>Godkänna ansökan?</DialogTitle>
        <DialogContent>
          <DialogContentText sx={{ overflowWrap: "anywhere" }}>
            Godkänn skapar medlemskapet med nästa lediga medlemsnummer och
            skickar välkomstmejlet till {email}. Det går inte att ångra.
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <button
            type="button"
            className="sb-btn sb-btn-ghost"
            onClick={() => setApproveOpen(false)}
            disabled={pending}
          >
            Avbryt
          </button>
          <button
            type="button"
            className="sb-btn"
            onClick={handleApprove}
            disabled={pending}
          >
            Godkänn
          </button>
        </DialogActions>
      </BackDialog>

      <BackDialog
        open={rejectOpen}
        busy={pending}
        onClose={() => setRejectOpen(false)}
      >
        <DialogTitle>Avslå ansökan</DialogTitle>
        <DialogContent>
          <TextField
            autoFocus
            fullWidth
            multiline
            minRows={3}
            label="Motivering för avslag"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className={styles.dialogField}
          />
        </DialogContent>
        <DialogActions>
          <button
            type="button"
            className="sb-btn sb-btn-ghost"
            onClick={() => setRejectOpen(false)}
            disabled={pending}
          >
            Avbryt
          </button>
          <button
            type="button"
            className="sb-btn"
            onClick={handleReject}
            disabled={pending || reason.trim().length < 3}
          >
            Avslå
          </button>
        </DialogActions>
      </BackDialog>
    </>
  );
}
