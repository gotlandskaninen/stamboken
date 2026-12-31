"use client";

import { netFailed } from "@/lib/net-failed";
import React, { useState, useTransition } from "react";
import {
  Box,
  Typography,
  Chip,
  Button,
  Collapse,
  DialogTitle,
  DialogContent,
  DialogActions,
  Paper,
} from "@mui/material";
import {
  Undo as UndoIcon,
  Restore as RestoreIcon,
  ExpandMore as ExpandIcon,
  ExpandLess as CollapseIcon,
} from "@mui/icons-material";
import { useSnackbar } from "@/components/SnackbarProvider";
import { useMode } from "@/lib/mode-context";
import {
  revertAuditEntry,
  restoreRecord,
} from "@/app/(app)/stamboken/(dashboard)/individ/[number]/audit-actions";
import type {
  AuditLogEntry,
  WithoutPhotoNote,
} from "@/app/(app)/stamboken/(dashboard)/individ/[number]/audit-types";
import {
  fieldLabel as auditFieldLabel,
  formatAuditTime,
} from "@/app/(app)/stamboken/(dashboard)/admin/_lib/auditLabels";
import type { AuditRefs } from "@/app/(app)/stamboken/(dashboard)/admin/_lib/auditValues";
import { AuditDiff } from "./AuditDiff";
import { BackDialog } from "@/components/BackDialog";

interface AuditTimelineProps {
  tableName: string;
  recordId: string | number;
  entries: AuditLogEntry[];
  /** What the numbers in the entries point at, as the API returned it with them. */
  refs?: AuditRefs;
  /** An individual registered without a photo of its certificate (#334): shown last, with the registration. */
  withoutPhoto?: WithoutPhotoNote | null;
  revalidatePath?: string;
}

const operationColors: Record<string, "success" | "warning" | "error"> = {
  INSERT: "success",
  UPDATE: "warning",
  DELETE: "error",
};

const operationLabels: Record<string, string> = {
  INSERT: "Skapad",
  UPDATE: "Ändrad",
  DELETE: "Borttagen",
};

// History imported from the old Stamboken: shown, never reverted (the API refuses too).
const isImported = (entry: AuditLogEntry) =>
  (entry.schema_name ?? "public") !== "public";

// A litter's change shown on its rabbit's page (#484): the rabbit's own revert and restore do not apply to it.
const isLitter = (entry: AuditLogEntry) => entry.table_name === "breeding";

// The words of the pages the history stands on, where the admin log has its own (#484)
const pageFieldLabels: Record<string, string> = {
  breeding_herd_id: "Besättning",
  breeding_id: "Kull",
  number: "Nummer",
};

const fieldLabel = (entry: AuditLogEntry, field: string) =>
  pageFieldLabels[field] ?? auditFieldLabel(field, entry.table_name);

export default function AuditTimeline({
  tableName,
  recordId,
  entries,
  refs,
  withoutPhoto,
  revalidatePath: revalidate,
}: AuditTimelineProps) {
  const [isPending, startTransition] = useTransition();
  const { showSnackbar } = useSnackbar();
  const env = useMode();
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [confirmDialog, setConfirmDialog] = useState<{
    type: "revert" | "restore";
    entry: AuditLogEntry;
  } | null>(null);

  if (!entries.length && !withoutPhoto) {
    return (
      <Typography
        sx={{
          color: "text.secondary",
        }}
      >
        Ingen ändringshistorik
      </Typography>
    );
  }

  const handleConfirm = () => {
    if (!confirmDialog) return;
    const { type, entry } = confirmDialog;
    startTransition(async () => {
      const result = await (
        type === "revert"
          ? revertAuditEntry(entry.id, env, undefined, revalidate)
          : restoreRecord(tableName, recordId, entry.id, env, revalidate)
      ).catch(netFailed);
      if (result.success) {
        showSnackbar(result.message, "success");
      } else {
        showSnackbar(result.error || "Något gick fel", "error");
      }
      setConfirmDialog(null);
    });
  };

  return (
    <Box>
      {entries.map((entry) => (
        <Paper key={entry.id} sx={{ p: 2, mb: 1 }} variant="outlined">
          <Box
            sx={{
              display: "flex",
              flexWrap: "wrap", // 375 px: the buttons go below the line, not past the edge
              columnGap: 1,
              justifyContent: "space-between",
              alignItems: "center",
            }}
          >
            <Box
              sx={{
                display: "flex",
                flexWrap: "wrap",
                gap: 1,
                alignItems: "center",
                cursor: entry.operation === "UPDATE" ? "pointer" : "default",
              }}
              onClick={() =>
                entry.operation === "UPDATE" &&
                setExpandedId(expandedId === entry.id ? null : entry.id)
              }
            >
              <Chip
                label={operationLabels[entry.operation] || entry.operation}
                color={operationColors[entry.operation] || "default"}
                size="small"
              />
              <Typography
                variant="body2"
                sx={{
                  color: "text.secondary",
                }}
              >
                {formatAuditTime(entry.changed_at)}
              </Typography>
              {isLitter(entry) && (
                <Chip label="Kullen" size="small" variant="outlined" />
              )}
              {isImported(entry) && (
                <Chip label="Gamla Stamboken" size="small" variant="outlined" />
              )}
              {entry.changed_by && (
                <Typography
                  variant="body2"
                  sx={{
                    color: "text.secondary",
                  }}
                >
                  av {entry.changed_by}
                </Typography>
              )}
              {entry.operation === "UPDATE" &&
                (expandedId === entry.id ? (
                  <CollapseIcon fontSize="small" />
                ) : (
                  <ExpandIcon fontSize="small" />
                ))}
            </Box>
            {entry.operation === "UPDATE" &&
              !isImported(entry) &&
              !isLitter(entry) && (
                <Box sx={{ display: "flex", gap: 1 }}>
                  <Button
                    size="small"
                    startIcon={<UndoIcon />}
                    onClick={() => setConfirmDialog({ type: "revert", entry })}
                    disabled={isPending}
                  >
                    Ångra
                  </Button>
                  <Button
                    size="small"
                    startIcon={<RestoreIcon />}
                    onClick={() => setConfirmDialog({ type: "restore", entry })}
                    disabled={isPending}
                  >
                    Återställ
                  </Button>
                </Box>
              )}
          </Box>
          {entry.reason && (
            <Typography
              variant="body2"
              sx={{ mt: 1, overflowWrap: "anywhere" }}
            >
              Anledning: {entry.reason}
            </Typography>
          )}
          {entry.operation === "UPDATE" && (
            <Collapse in={expandedId === entry.id}>
              <AuditDiff
                fields={(entry.changed_fields ?? []).map((field) => ({
                  key: field,
                  label: fieldLabel(entry, field),
                }))}
                before={entry.old_data ?? {}}
                after={entry.new_data ?? {}}
                refs={refs}
              />
            </Collapse>
          )}
        </Paper>
      ))}
      {withoutPhoto && (
        <Paper sx={{ p: 2, mb: 1 }} variant="outlined">
          <Box sx={{ display: "flex", gap: 1, alignItems: "center" }}>
            <Chip label="Registrerad utan foto" size="small" />
            <Typography variant="body2" sx={{ color: "text.secondary" }}>
              {formatAuditTime(withoutPhoto.created_at)}
            </Typography>
            {withoutPhoto.changed_by && (
              <Typography variant="body2" sx={{ color: "text.secondary" }}>
                av {withoutPhoto.changed_by}
              </Typography>
            )}
          </Box>
          <Typography variant="body2" sx={{ mt: 1, overflowWrap: "anywhere" }}>
            {withoutPhoto.reason
              ? `Anledning: ${withoutPhoto.reason}`
              : "Anledningen är borttagen. Den sparas högst 13 månader."}
          </Typography>
        </Paper>
      )}

      <BackDialog
        open={!!confirmDialog}
        busy={isPending}
        onClose={() => setConfirmDialog(null)}
      >
        <DialogTitle>
          {confirmDialog?.type === "revert"
            ? "Ångra ändring?"
            : "Återställ till före denna ändring?"}
        </DialogTitle>
        <DialogContent>
          <Typography>
            {confirmDialog?.type === "revert"
              ? "Detta ångrar de ändrade fälten från denna specifika ändring."
              : "Detta återställer hela posten till tillståndet innan denna ändring gjordes."}
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmDialog(null)} disabled={isPending}>
            Avbryt
          </Button>
          <Button
            onClick={handleConfirm}
            variant="contained"
            color="primary"
            disabled={isPending}
          >
            {isPending ? "Bearbetar..." : "Bekräfta"}
          </Button>
        </DialogActions>
      </BackDialog>
    </Box>
  );
}
