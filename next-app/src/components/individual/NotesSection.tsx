"use client";

import React from "react";
import { Card, CardContent, Typography, TextField } from "@mui/material";
import { useTranslation } from "react-i18next";
import type { Individual } from "@/redux/api/apiSlice";

/** The form's Anteckningar; a digital certificate prints them under Övriga upplysningar. */
export function NotesSection({
  individual,
  formData,
  onFieldChange,
}: {
  individual: Individual;
  formData: Partial<Individual>;
  onFieldChange: (field: string, value: string | null) => void;
}) {
  const { t } = useTranslation();
  const notes = "notes" in formData ? formData.notes : individual.notes;
  return (
    <Card>
      <CardContent>
        <Typography variant="h6" component="h2" gutterBottom>
          {t("individual.edit.notes")}
        </Typography>
        <TextField
          id="identity-notes"
          label={t("individual.edit.notes")}
          value={notes || ""}
          onChange={(e) => onFieldChange("notes", e.target.value)}
          helperText={t("individual.edit.notesOnCertificate")}
          fullWidth
          multiline
          minRows={3}
          size="small"
        />
      </CardContent>
    </Card>
  );
}
