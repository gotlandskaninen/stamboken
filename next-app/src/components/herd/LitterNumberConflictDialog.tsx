"use client";

import React, { useState } from "react";
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Typography,
  useMediaQuery,
  useTheme,
} from "@mui/material";
import { useTranslation } from "react-i18next";
import type { LitterOrderConflict } from "@/app/(app)/stamboken/(dashboard)/min-besattning/actions";

interface LitterNumberConflictDialogProps {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  conflicts: LitterOrderConflict[];
  isRenumbering: boolean;
  error?: string | null;
  /** register: before a registration (default); delete: after a litter was deleted; year: asked for from the year heading */
  mode?: "register" | "delete" | "year";
  year?: number;
  herd?: string;
  deletedNumber?: number;
  /** false: this user may not confirm, only ask the genebank manager */
  mayRenumber?: boolean;
}

const FLOW = "addRabbit.conflict.flow.";

export function LitterNumberConflictDialog({
  open,
  onClose,
  onConfirm,
  conflicts,
  isRenumbering,
  error,
  mode = "register",
  year,
  herd = "",
  deletedNumber,
  mayRenumber = true,
}: LitterNumberConflictDialogProps) {
  const { t, i18n } = useTranslation();
  const [copied, setCopied] = useState(false);
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down("sm"));

  const totalAffected = conflicts.reduce(
    (sum, c) => sum + (c.affected_individuals?.length || 0),
    0,
  );

  const isRegister = mode === "register";
  const shownYear = year ?? (conflicts[0]?.birth_date?.substring(0, 4) || "?");
  const yy = String(shownYear).slice(-2);
  const list = (items: (string | number)[]) =>
    new Intl.ListFormat(i18n?.language ?? "sv", {
      style: "long",
      type: "conjunction",
    }).format(items.map(String));
  const numbered = conflicts.filter((c) => c.current_litter_number != null);
  const from = numbered.map((c) => c.current_litter_number as number);
  const to = numbered.map((c) => c.suggested_litter_number);
  const summary = numbered.length
    ? t(`${FLOW}${numbered.length === 1 ? "summaryOne" : "summaryMany"}`, {
        from: list(from),
        to: list(to),
      })
    : "";
  const rabbits = conflicts.flatMap((c) => c.rabbits ?? []);
  const withKits = conflicts.filter((c) => (c.open_kits ?? 0) > 0);
  const managerMessage = t(`${FLOW}managerMessage`, {
    year: shownYear,
    herd,
    changes:
      numbered
        .map((c, i) =>
          t(`${FLOW}${i === 0 ? "changeFirst" : "changeNext"}`, {
            from: c.current_litter_number,
            to: c.suggested_litter_number,
          }),
        )
        .join(", ") + ".",
    rabbits: rabbits.map((r) => r.number).join(", "),
  });
  const copyMessage = async () => {
    try {
      await navigator.clipboard.writeText(managerMessage);
      setCopied(true);
    } catch {
      setCopied(false); // the text stays selectable in the field
    }
  };
  // A year already in order: nothing to confirm
  const consistent = conflicts.length === 0;

  return (
    <Dialog
      open={open}
      onClose={isRenumbering ? undefined : onClose}
      maxWidth="md"
      fullWidth
      fullScreen={isMobile}
      aria-labelledby="conflict-dialog-title"
    >
      <DialogTitle id="conflict-dialog-title">
        {isRegister
          ? t("addRabbit.conflict.title")
          : t(`${FLOW}${mode === "delete" ? "titleDelete" : "titleYear"}`, {
              year: shownYear,
            })}
      </DialogTitle>
      <DialogContent>
        {error && (
          <Alert severity="error" sx={{ mb: 2 }}>
            {error}
          </Alert>
        )}
        {consistent ? (
          <Typography variant="body2">
            {t(`${FLOW}consistent`, { year: shownYear })}
          </Typography>
        ) : (
          <>
            <Alert severity="warning" sx={{ mb: 2 }}>
              <Typography variant="body2">
                {isRegister
                  ? t("addRabbit.conflict.message", { year: shownYear })
                  : t(
                      `${FLOW}${mode === "delete" ? "leadDelete" : "leadYear"}`,
                      {
                        deleted: deletedNumber,
                        summary,
                      },
                    )}
              </Typography>
            </Alert>

            <Box sx={{ overflowX: "auto" }}>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>{t(`${FLOW}colNow`)}</TableCell>
                    <TableCell>{t(`${FLOW}colNew`)}</TableCell>
                    <TableCell>{t(`${FLOW}colBorn`)}</TableCell>
                    <TableCell>{t(`${FLOW}colParents`)}</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {conflicts.map((c) => (
                    <TableRow key={c.breeding_id}>
                      <TableCell>{c.current_litter_number ?? "–"}</TableCell>
                      <TableCell>{c.suggested_litter_number}</TableCell>
                      <TableCell sx={{ whiteSpace: "nowrap" }}>
                        {c.birth_date}
                      </TableCell>
                      <TableCell>
                        {c.mother || "?"} × {c.father || "?"}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Box>

            {withKits.length > 0 && (
              <Box sx={{ mt: 2 }}>
                {withKits.map((c) => (
                  <Typography key={c.breeding_id} variant="body2">
                    {t(`${FLOW}kits`, {
                      count: c.open_kits,
                      old: c.current_litter_number,
                      new: c.suggested_litter_number,
                      herd,
                      yy,
                    })}
                  </Typography>
                ))}
                {mayRenumber && (
                  <Typography variant="body2">
                    {t(
                      `${FLOW}${isRegister ? "kitsNoteRegister" : "kitsNote"}`,
                    )}
                  </Typography>
                )}
              </Box>
            )}

            {rabbits.length > 0 && (
              <Box sx={{ mt: 2 }}>
                <Typography variant="body2">
                  {t(`${FLOW}rabbitsHeading`)}
                </Typography>
                {rabbits.map((r) => (
                  <Typography
                    key={r.number}
                    variant="body2"
                    sx={{ overflowWrap: "anywhere" }}
                  >
                    {t(`${FLOW}rabbitLine`, {
                      number: r.number,
                      newNumber: r.new_number,
                    })}
                    {r.digital && t(`${FLOW}rabbitDigital`)}
                    {r.paper && t(`${FLOW}rabbitPaper`)}
                    {r.sold && t(`${FLOW}rabbitSold`)}
                  </Typography>
                ))}
              </Box>
            )}

            {!mayRenumber && (
              <Box
                sx={{ mt: 2, display: "flex", flexDirection: "column", gap: 1 }}
              >
                <Alert severity="info">{t(`${FLOW}managerInfo`)}</Alert>
                <TextField
                  label={t("numberConflict.managerMessage")}
                  value={managerMessage}
                  multiline
                  minRows={3}
                  fullWidth
                  slotProps={{ htmlInput: { readOnly: true } }}
                />
                <Button
                  variant="outlined"
                  onClick={copyMessage}
                  sx={{ alignSelf: "flex-start" }}
                >
                  {copied
                    ? t("numberConflict.copied")
                    : t("numberConflict.copy")}
                </Button>
              </Box>
            )}

            {totalAffected > 0 && isRegister && (
              <Box sx={{ mt: 2 }}>
                <Typography
                  variant="body2"
                  sx={{
                    color: "text.secondary",
                  }}
                >
                  {t("addRabbit.conflict.affected", { count: totalAffected })}
                </Typography>
              </Box>
            )}
          </>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={isRenumbering}>
          {consistent || !mayRenumber
            ? t("common.close")
            : isRegister
              ? t("common.cancel")
              : t(`${FLOW}keep`)}
        </Button>
        {!consistent && mayRenumber && (
          <Button
            onClick={onConfirm}
            variant="contained"
            disabled={isRenumbering}
            startIcon={
              isRenumbering ? (
                <CircularProgress size={16} color="inherit" />
              ) : null
            }
          >
            {isRegister
              ? t("addRabbit.conflict.renumber")
              : t(`${FLOW}confirm`)}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
