"use client";

import React, { useEffect, useState } from "react";
import {
  Card,
  CardContent,
  Typography,
  Box,
  TextField,
  Grid,
  MenuItem,
} from "@mui/material";
import NextLink from "next/link";
import { useTranslation } from "react-i18next";
import { CoatChoice } from "@/components/herd/CoatChoice";
import type { FormerNumber, Individual } from "@/redux/api/apiSlice";
import { ColorPicker, colorsFor } from "@/components/herd/ColorPicker";
import {
  getColors,
  type ColorOption,
} from "@/app/(app)/stamboken/(dashboard)/min-besattning/actions";

interface IdentitySectionProps {
  individual: Individual;
  isEditing: boolean;
  formData: Partial<Individual>;
  onFieldChange: (field: string, value: string | boolean | null) => void;
}

interface FieldRowProps {
  label: string;
  value: string | null | undefined;
  field?: string;
  isEditing: boolean;
  formData: Partial<Individual>;
  onFieldChange: (field: string, value: string | null) => void;
  disabled?: boolean;
}

function FieldRow({
  label,
  value,
  field,
  isEditing,
  formData,
  onFieldChange,
  disabled,
}: FieldRowProps) {
  const displayValue =
    field && field in formData
      ? (formData as Record<string, any>)[field]
      : value;

  if (isEditing && field && !disabled) {
    return (
      <TextField
        label={label}
        value={displayValue || ""}
        onChange={(e) => onFieldChange(field, e.target.value)}
        fullWidth
        size="small"
        margin="none"
      />
    );
  }

  return (
    <Box>
      <Typography
        variant="caption"
        component="span"
        sx={{
          color: "text.secondary",
          mr: 0.5,
        }}
      >
        {label}:
      </Typography>
      <Typography variant="body2" component="span">
        {displayValue || "—"}
      </Typography>
    </Box>
  );
}

/** "Tidigare nummer" (#484): an old certificate may show one of them. A number another rabbit has or had says so,
 * with a link only when the reader may see that rabbit. */
function FormerNumbers({ numbers }: { numbers: FormerNumber[] }) {
  return (
    <Box>
      <Typography
        variant="caption"
        component="span"
        sx={{ color: "text.secondary", mr: 0.5 }}
      >
        Tidigare nummer:
      </Typography>
      {numbers.map((former, i) => (
        <Typography key={former.number} variant="body2" component="span">
          {i > 0 && ", "}
          {former.number}
          {former.other_rabbit && (
            <>
              {" "}
              (numret har också använts för en annan kanin
              {former.other_number && (
                <>
                  , som i dag har nummer{" "}
                  <NextLink
                    className="sb-link sb-link-tap"
                    href={`/stamboken/individ/${encodeURIComponent(former.other_number)}`}
                  >
                    {former.other_number}
                  </NextLink>
                </>
              )}
              )
            </>
          )}
        </Typography>
      ))}
    </Box>
  );
}

export function IdentitySection({
  individual,
  isEditing,
  formData,
  onFieldChange,
}: IdentitySectionProps) {
  const { t } = useTranslation();
  const [colorOptions, setColorOptions] = useState<ColorOption[]>([]);
  const [colorsLoading, setColorsLoading] = useState(true);
  useEffect(() => {
    if (!isEditing) return;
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
  }, [isEditing, individual.genebank, individual.herd]);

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
  const colorDisplay =
    colorName && individual.color_id && colorName === individual.color
      ? `${individual.color_id} ${colorName}`
      : colorName;

  return (
    // Editing opens here (individual-detail); the margin keeps the sticky top bar off the fields.
    <Card id="identity" tabIndex={-1} sx={{ scrollMarginTop: "72px" }}>
      <CardContent sx={{ "&:last-child": { pb: 2 } }}>
        <Typography variant="h6" component="h2" gutterBottom>
          Identitet
        </Typography>

        <Grid container spacing={isEditing ? 2 : 1}>
          {isEditing && (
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
          )}
          {/* Kön on a certificate is requested from the genebank manager, who changes it directly (#368) */}
          {isEditing && (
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
                <MenuItem value="female">
                  {t("individual.edit.female")}
                </MenuItem>
                <MenuItem value="male">{t("individual.edit.male")}</MenuItem>
              </TextField>
            </Grid>
          )}
          <Grid size={{ xs: isEditing ? 12 : 6, sm: 4 }}>
            {isEditing ? (
              <ColorPicker
                options={colorOptions}
                loading={colorsLoading}
                value={colorName ?? ""}
                valueId={
                  colorName === individual.color ? individual.color_id : null
                }
                onChange={(name) => onFieldChange("color", name)}
                genebank={individual.genebank ?? ""}
              />
            ) : (
              <FieldRow
                label="Färg"
                value={colorDisplay}
                isEditing={false}
                formData={formData}
                onFieldChange={onFieldChange}
              />
            )}
          </Grid>
          <Grid size={{ xs: 6, sm: 4 }}>
            <FieldRow
              label="Ögonfärg"
              value={individual.eye_color}
              field="eye_color"
              isEditing={isEditing}
              formData={formData}
              onFieldChange={onFieldChange}
            />
          </Grid>
          <Grid size={{ xs: 6, sm: 4 }}>
            <FieldRow
              label="Klofärg"
              value={individual.claw_color}
              field="claw_color"
              isEditing={isEditing}
              formData={formData}
              onFieldChange={onFieldChange}
            />
          </Grid>
          <Grid size={{ xs: 6, sm: 4 }}>
            <FieldRow
              label="Bukfärg"
              value={individual.belly_color}
              field="belly_color"
              isEditing={isEditing}
              formData={formData}
              onFieldChange={onFieldChange}
            />
          </Grid>
          <Grid size={{ xs: isEditing ? 12 : 6, sm: 4 }}>
            {isEditing ? (
              <CoatChoice rex={rex} onChange={(v) => onFieldChange("rex", v)} />
            ) : (
              <FieldRow
                label={t("coat.label")}
                value={rex ? t("coat.rex") : t("coat.normal")}
                isEditing={false}
                formData={formData}
                onFieldChange={onFieldChange}
              />
            )}
          </Grid>
          <Grid size={{ xs: 6, sm: 4 }}>
            <FieldRow
              label="Hårlag"
              value={individual.hair_notes}
              field="hair_notes"
              isEditing={isEditing}
              formData={formData}
              onFieldChange={onFieldChange}
            />
          </Grid>
          <Grid size={{ xs: 6, sm: 4 }}>
            <FieldRow
              label="Färganteckning"
              value={individual.color_note}
              field="color_note"
              isEditing={isEditing}
              formData={formData}
              onFieldChange={onFieldChange}
            />
          </Grid>
          {!isEditing && !!individual.former_numbers?.length && (
            <Grid size={12}>
              <FormerNumbers numbers={individual.former_numbers} />
            </Grid>
          )}
        </Grid>
      </CardContent>
    </Card>
  );
}
