"use client";

import React from "react";
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Button,
  TextField,
  Typography,
  Box,
  Alert,
  FormControlLabel,
  Checkbox,
} from "@mui/material";
import { DatePicker } from "@mui/x-date-pickers/DatePicker";
import { format, isValid } from "date-fns";
import { useTranslation } from "react-i18next";

/**
 * The note of a death without a date (#420): the member's own note, else "Död, datum okänt" or "Slaktad, datum okänt";
 * a known year goes first, where the statistics read it (ADR-0011). Never empty: an empty note and no date undo a death.
 */
export function unknownDateNote(
  year: number | null,
  note: string,
  butchered: boolean,
): string {
  const text = note.trim() || `${butchered ? "Slaktad" : "Död"}, datum okänt`;
  return year ? `${year} ${text}` : text;
}

export const yearOf = (s: string, max: number): number | null => {
  const n = Number(s.trim());
  return /^\d{4}$/.test(s.trim()) && n >= 1900 && n <= max ? n : null;
};

interface ReportDeathDialogProps {
  open: boolean;
  onClose: () => void;
  onConfirm: (
    deathDate: string | null,
    deathNote: string | null,
    butchered: boolean,
  ) => void;
  individualName: string;
  individualNumber: string;
  isSaving: boolean;
  /** Why the server refused the date, shown in the dialog: the snackbar sits behind it. */
  error?: string | null;
}

export function ReportDeathDialog({
  open,
  onClose,
  onConfirm,
  individualName,
  individualNumber,
  isSaving,
  error,
}: ReportDeathDialogProps) {
  const { t } = useTranslation();
  const today = new Date();
  const [deathDate, setDeathDate] = React.useState<Date | null>(today);
  const [deathNote, setDeathNote] = React.useState("");
  const [butchered, setButchered] = React.useState(false);
  const [unknown, setUnknown] = React.useState(false);
  const [year, setYear] = React.useState("");
  const knownYear = yearOf(year, today.getFullYear());
  const badYear = unknown && year.trim() !== "" && knownYear === null;
  // without a date or "Datum okänt" the request would be the same as "Ångra död"
  const ready = unknown ? !badYear : !!deathDate && isValid(deathDate);

  const handleConfirm = () => {
    if (unknown) {
      onConfirm(
        null,
        unknownDateNote(knownYear, deathNote, butchered),
        butchered,
      );
      return;
    }
    const dateStr =
      deathDate && isValid(deathDate) ? format(deathDate, "yyyy-MM-dd") : null;
    onConfirm(dateStr, deathNote || null, butchered);
  };

  const handleClose = () => {
    setDeathDate(new Date());
    setDeathNote("");
    setButchered(false);
    setUnknown(false);
    setYear("");
    onClose();
  };

  const displayName = individualName || individualNumber;

  return (
    <Dialog
      open={open}
      onClose={handleClose}
      maxWidth="sm"
      fullWidth
      aria-labelledby="report-death-title"
    >
      <DialogTitle id="report-death-title">
        {t("individual.death.reportTitle")}
      </DialogTitle>
      <DialogContent>
        <Alert severity="warning" sx={{ mb: 3 }}>
          <Typography variant="body2">
            {t("individual.death.warning", { name: displayName })}
          </Typography>
        </Alert>

        <Box
          sx={{
            display: "flex",
            flexDirection: "column",
            gap: 2.5,
            mt: 1,
          }}
        >
          {unknown ? (
            <TextField
              label={t("individual.death.yearIfKnown")}
              value={year}
              onChange={(e) => setYear(e.target.value)}
              inputMode="numeric"
              error={badYear}
              helperText={badYear ? t("individual.death.yearInvalid") : " "}
              size="small"
              fullWidth
            />
          ) : (
            <DatePicker
              label={t("individual.edit.deathDate")}
              value={deathDate}
              onChange={setDeathDate}
              maxDate={today}
              format="yyyy-MM-dd"
              slotProps={{
                textField: { size: "small", fullWidth: true },
                actionBar: { actions: ["today", "clear"] },
              }}
            />
          )}
          <FormControlLabel
            control={
              <Checkbox
                checked={unknown}
                onChange={(e) => setUnknown(e.target.checked)}
              />
            }
            label={t("individual.death.dateUnknown")}
          />
          <TextField
            label={t("individual.edit.deathNote")}
            value={deathNote}
            onChange={(e) => setDeathNote(e.target.value)}
            fullWidth
            multiline
            minRows={2}
            size="small"
            placeholder={t("individual.death.notePlaceholder")}
          />
          <FormControlLabel
            control={
              <Checkbox
                checked={butchered}
                onChange={(e) => setButchered(e.target.checked)}
              />
            }
            label={t("individual.death.butcheredLabel")}
          />
        </Box>
        {error && (
          <Alert severity="error" sx={{ mt: 2 }} data-testid="death-error">
            {error}
          </Alert>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={handleClose} disabled={isSaving}>
          {t("common.cancel")}
        </Button>
        <Button
          onClick={handleConfirm}
          color="error"
          variant="contained"
          disabled={isSaving || !ready}
        >
          {isSaving
            ? t("individual.edit.saving")
            : t("individual.death.confirmButton")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
