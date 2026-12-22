"use client";

import React from "react";
import { Box, Button, Typography, Paper } from "@mui/material";
import { useTranslation } from "react-i18next";

interface EditSaveBarProps {
  isDirty: boolean;
  isSaving: boolean;
  onSave: () => void;
  onCancel: () => void;
}

export function EditSaveBar({
  isDirty,
  isSaving,
  onSave,
  onCancel,
}: EditSaveBarProps) {
  const { t } = useTranslation();
  return (
    <Paper
      elevation={3}
      sx={{
        position: "fixed",
        bottom: 0,
        left: 0,
        right: 0,
        zIndex: 1200,
        p: 2,
        pb: "calc(16px + env(safe-area-inset-bottom, 0px))",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        gap: 2,
        borderTop: 1,
        borderColor: "divider",
      }}
    >
      <Typography
        role="status"
        variant="body2"
        sx={{
          color: "text.secondary",
        }}
      >
        {t(
          isDirty
            ? "individual.edit.unsavedChanges"
            : "individual.edit.noChanges",
        )}
      </Typography>
      <Button
        variant="text"
        size="medium"
        onClick={onCancel}
        disabled={isSaving}
      >
        {t("common.cancel")}
      </Button>
      <Button
        variant="contained"
        size="medium"
        onClick={onSave}
        disabled={!isDirty || isSaving}
      >
        {t(isSaving ? "individual.edit.saving" : "common.save")}
      </Button>
    </Paper>
  );
}
