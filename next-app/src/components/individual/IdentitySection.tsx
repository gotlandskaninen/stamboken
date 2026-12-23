"use client";

import React, { useEffect, useState } from "react";
import {
  Card,
  CardContent,
  Typography,
  TextField,
  Grid,
  MenuItem,
} from "@mui/material";
import { useTranslation } from "react-i18next";
import { CoatChoice } from "@/components/herd/CoatChoice";
import type { Individual } from "@/redux/api/apiSlice";
import { ColorPicker, colorsFor } from "@/components/herd/ColorPicker";
import {
  getColors,
  type ColorOption,
} from "@/app/(app)/stamboken/(dashboard)/min-besattning/actions";

const SEX_REASON_MAX = 1000; // the server's REASON_MAX

interface IdentitySectionProps {
  individual: Individual;
  formData: Partial<Individual>;
  onFieldChange: (field: string, value: string | boolean | null) => void;
  /** Why the sex should change, for the genebank manager who decides (#682); optional */
  sexReason: string;
  onSexReasonChange: (reason: string) => void;
  /** As ColorPicker's: Back closes the colour guide, not the form */
  onDialogOpen?: (close: (() => void) | null) => void;
}

type TextKey =
  | "eye_color"
  | "claw_color"
  | "belly_color"
  | "hair_notes"
  | "color_note";

/** The form's fields (#676); what the page shows of the rabbit is in RabbitHeader and RabbitFacts. */
export function IdentitySection({
  individual,
  formData,
  onFieldChange,
  sexReason,
  onSexReasonChange,
  onDialogOpen,
}: IdentitySectionProps) {
  const { t } = useTranslation();
  const [colorOptions, setColorOptions] = useState<ColorOption[]>([]);
  const [colorsLoading, setColorsLoading] = useState(true);
  useEffect(() => {
    getColors()
      .then((all) =>
        setColorOptions(
          colorsFor(
            all,
            individual.genebank,
            typeof individual.herd === "string"
              ? individual.herd
              : individual.herd.herd,
          ),
        ),
      )
      .catch(() => setColorOptions([]))
      .finally(() => setColorsLoading(false));
  }, [individual.genebank, individual.herd]);

  const rex = "rex" in formData ? !!formData.rex : !!individual.rex;
  // Only Hona and Hane: the save ignores a null, and the legacy values (eunuch, unknown) are not offered.
  const sex = "sex" in formData ? formData.sex : individual.sex;
  // A buyer's request waits; the breeder and the genebank manager change it directly (#368).
  const sexWaits = !!individual.sex_request && !!individual.sex_by_request;
  const sexHint = sexWaits
    ? t("individual.edit.sexRequestWaiting", {
        sex: t(
          individual.sex_request?.after === "male"
            ? "individual.sexRequest.male"
            : "individual.sexRequest.female",
        ),
      })
    : individual.sex_by_request
      ? t("individual.edit.sexByRequest")
      : undefined;
  const colorName = "color" in formData ? formData.color : individual.color;
  const asksForSex =
    !!individual.sex_by_request &&
    !sexWaits &&
    (sex === "female" || sex === "male") &&
    sex !== individual.sex;
  const textField = (field: TextKey, label: string) => (
    <Grid size={{ xs: 6, sm: 4 }}>
      <TextField
        id={`identity-${field}`}
        label={label}
        value={(field in formData ? formData[field] : individual[field]) || ""}
        onChange={(e) => onFieldChange(field, e.target.value)}
        fullWidth
        size="small"
      />
    </Grid>
  );

  return (
    // Editing opens here (individual-detail); the margin keeps the sticky top bar off the fields.
    <Card id="identity" tabIndex={-1} sx={{ scrollMarginTop: "72px" }}>
      <CardContent sx={{ "&:last-child": { pb: 2 } }}>
        <Typography variant="h6" component="h2" gutterBottom>
          {t("individual.edit.identity")}
        </Typography>

        <Grid container spacing={2}>
          <Grid size={{ xs: 12, sm: 8 }}>
            <TextField
              id="identity-name"
              label={t("individual.edit.name")}
              value={
                ("name" in formData ? formData.name : individual.name) ?? ""
              }
              onChange={(e) => onFieldChange("name", e.target.value)}
              fullWidth
              size="small"
              slotProps={{ htmlInput: { maxLength: 50 } }}
            />
          </Grid>
          {/* Kön on a certificate is requested from the genebank manager, who changes it directly (#368) */}
          <Grid size={{ xs: 12, sm: 4 }}>
            <TextField
              label={t("individual.edit.sex")}
              select
              value={sex === "female" || sex === "male" ? sex : ""}
              onChange={(e) => onFieldChange("sex", e.target.value)}
              disabled={sexWaits}
              helperText={sexHint}
              fullWidth
              size="small"
            >
              <MenuItem value="female">{t("individual.edit.female")}</MenuItem>
              <MenuItem value="male">{t("individual.edit.male")}</MenuItem>
            </TextField>
          </Grid>
          {asksForSex && (
            <Grid size={12}>
              <TextField
                id="identity-sex-reason"
                label={t("individual.edit.sexReason")}
                value={sexReason}
                onChange={(e) => onSexReasonChange(e.target.value)}
                fullWidth
                multiline
                minRows={2}
                size="small"
                slotProps={{ htmlInput: { maxLength: SEX_REASON_MAX } }}
              />
            </Grid>
          )}
          <Grid size={{ xs: 12, sm: 4 }}>
            <ColorPicker
              options={colorOptions}
              loading={colorsLoading}
              value={colorName ?? ""}
              valueId={
                colorName === individual.color ? individual.color_id : null
              }
              onChange={(name) => onFieldChange("color", name)}
              genebank={individual.genebank ?? ""}
              onDialogOpen={onDialogOpen}
            />
          </Grid>
          {textField("eye_color", t("individual.edit.eyeColor"))}
          {textField("claw_color", t("individual.edit.clawColor"))}
          {textField("belly_color", t("individual.edit.bellyColor"))}
          <Grid size={{ xs: 12, sm: 4 }}>
            <CoatChoice rex={rex} onChange={(v) => onFieldChange("rex", v)} />
          </Grid>
          {textField("hair_notes", t("individual.edit.hairNotes"))}
          {textField("color_note", t("individual.edit.colorNote"))}
        </Grid>
      </CardContent>
    </Card>
  );
}
