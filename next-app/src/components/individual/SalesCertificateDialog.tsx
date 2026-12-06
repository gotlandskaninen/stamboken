"use client";

import React from "react";
import {
  Alert,
  Box,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  FormControlLabel,
  useMediaQuery,
} from "@mui/material";
import { useTheme } from "@mui/material/styles";
import { useTranslation } from "react-i18next";
import { useMode } from "@/lib/mode-context";
import { useFetchHerdQuery } from "@/redux/api/apiSlice";

interface SalesCertificateDialogProps {
  open: boolean;
  onClose: () => void;
  /** The seller's herd: every rabbit on one certificate stands in it. */
  herd: string;
  /** The rabbit the dialog was opened from, chosen from the start. */
  individualNumber: string;
}

type HerdRabbit = { number: string; name?: string | null; alive?: boolean };

/**
 * The pre-filled sales certificate (#340): the seller picks the rabbits one buyer takes, and downloads a PDF with
 * them and the seller filled in. Printed before the sale; the buyer fills in the rest by hand.
 */
export function SalesCertificateDialog({
  open,
  onClose,
  herd,
  individualNumber,
}: SalesCertificateDialogProps) {
  const { t } = useTranslation();
  const theme = useTheme();
  const fullScreen = useMediaQuery(theme.breakpoints.down("sm"));
  // The PDF is production's: the test environment writes no audit row that lasts (as the blank forms).
  const demo = useMode() === "demo";
  const { data, isLoading, isError, refetch } = useFetchHerdQuery(herd, {
    skip: !open || demo,
  });
  const rabbits: HerdRabbit[] = React.useMemo(
    () =>
      ((data?.individuals ?? []) as HerdRabbit[])
        .filter((r) => r.alive)
        .sort((a, b) =>
          a.number.localeCompare(b.number, "sv", { numeric: true }),
        ),
    [data],
  );
  // The caller mounts the dialog per opening, so each starts from the rabbit it was opened from.
  const [chosen, setChosen] = React.useState<string[]>([individualNumber]);

  const toggle = (number: string) =>
    setChosen((now) =>
      now.includes(number) ? now.filter((n) => n !== number) : [...now, number],
    );
  // In the list's order, so the sheet lists them as the dialog does.
  const ordered = rabbits
    .map((r) => r.number)
    .filter((n) => chosen.includes(n));
  const href = `/api/v2/forsaljningsbevis.pdf?${new URLSearchParams(
    ordered.map((n) => ["nummer", n]),
  )}`;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      maxWidth="sm"
      fullWidth
      fullScreen={fullScreen}
      aria-labelledby="sales-certificate-title"
    >
      <DialogContent sx={{ pt: 3 }}>
        <Box
          component="h2"
          id="sales-certificate-title"
          sx={{
            fontFamily: "var(--sb-display)",
            fontWeight: 400,
            fontSize: 27,
            lineHeight: 1.12,
            m: "0 0 8px",
          }}
        >
          {t("individual.bevis.title")}
        </Box>
        <Box
          component="p"
          sx={{ fontSize: 14.5, lineHeight: 1.5, color: "var(--sb-ink-2)" }}
        >
          {t("individual.bevis.intro")}
        </Box>
        <Alert severity="info" sx={{ mb: 2 }}>
          {t("individual.bevis.buyerInStamboken")}
        </Alert>
        {demo ? (
          <Box component="p" sx={{ fontSize: 14.5 }}>
            {t("individual.bevis.notInDemo")}
          </Box>
        ) : isError ? (
          <Alert
            severity="error"
            action={
              <button
                type="button"
                className="sb-btn sb-btn-secondary sb-btn-sm"
                onClick={() => refetch()}
              >
                {t("common.retry")}
              </button>
            }
          >
            {t("individual.bevis.loadError")}
          </Alert>
        ) : isLoading ? (
          <Box component="p">{t("common.loading")}</Box>
        ) : (
          <fieldset style={{ border: 0, margin: 0, padding: 0 }}>
            <Box
              component="legend"
              sx={{ fontSize: 14.5, fontWeight: 600, mb: 0.5 }}
            >
              {t("individual.bevis.choose")}
            </Box>
            <Box sx={{ fontSize: 13, color: "var(--sb-ink-3)", mb: 1 }}>
              {t("individual.bevis.perSheet")}
            </Box>
            {rabbits.map((r) => (
              <FormControlLabel
                key={r.number}
                sx={{ display: "flex", ml: 0 }}
                control={
                  <Checkbox
                    checked={chosen.includes(r.number)}
                    onChange={() => toggle(r.number)}
                  />
                }
                label={r.name ? `${r.number} ${r.name}` : r.number}
              />
            ))}
          </fieldset>
        )}
      </DialogContent>
      <DialogActions
        sx={{
          px: 3,
          pb: 2.5,
          flexDirection: { xs: "column-reverse", sm: "row" },
          alignItems: "stretch",
          gap: 1.25,
          "& > :not(style) ~ :not(style)": { ml: 0 },
        }}
      >
        <button
          type="button"
          className="sb-btn sb-btn-secondary"
          style={{ justifyContent: "center" }}
          onClick={onClose}
        >
          {t("common.close")}
        </button>
        {!demo &&
          (ordered.length ? (
            <a
              className="sb-btn"
              style={{ justifyContent: "center" }}
              href={href}
              download
            >
              {t("individual.bevis.download")}
            </a>
          ) : (
            <button
              type="button"
              className="sb-btn"
              style={{ justifyContent: "center" }}
              disabled
            >
              {t("individual.bevis.download")}
            </button>
          ))}
      </DialogActions>
    </Dialog>
  );
}
