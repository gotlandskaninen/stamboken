"use client";

import {
  Button,
  DialogActions,
  DialogContent,
  DialogTitle,
} from "@mui/material";
import type { Mode } from "@/lib/mode";
import inkorg from "../../../inkorg/inkorg.module.css";
import { BackDialog } from "@/components/BackDialog";
import { SaleProposalItem, useSaleProposals } from "./SaleProposalItem";

// "Försäljningar" (5.9): the herd's pending sale proposals, each approved, or
// rejected with a reason and what happens to the rabbit.
export function SalesDialog({
  herd,
  year,
  env,
  onDecided,
  onClose,
}: {
  herd: string;
  year: number;
  env: Mode;
  onDecided: () => void;
  onClose: () => void;
}) {
  const sales = useSaleProposals(herd, year, env, onDecided);
  const { items, busy, error, rejecting, reason } = sales;

  return (
    <BackDialog
      open
      busy={busy}
      dirty={!!items?.some((p) => p.id === rejecting) && reason.trim() !== ""}
      onClose={onClose}
      fullWidth
      maxWidth="sm"
    >
      <DialogTitle>Försäljningar från {herd}</DialogTitle>
      <DialogContent>
        {error && (
          <p role="alert" className={inkorg.error}>
            {error}
          </p>
        )}
        {items === null && !error && <p className={inkorg.muted}>Hämtar …</p>}
        {items?.length === 0 && (
          <p className={inkorg.muted}>Inga försäljningar väntar.</p>
        )}
        {items?.map((p) => (
          <SaleProposalItem key={p.id} p={p} sales={sales} />
        ))}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} variant="outlined" disabled={busy}>
          Stäng
        </Button>
      </DialogActions>
    </BackDialog>
  );
}
