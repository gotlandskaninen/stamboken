"use client";

import React, { useState } from "react";
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  DialogActions,
  DialogContent,
  DialogTitle,
  TextField,
  Typography,
  useMediaQuery,
  useTheme,
} from "@mui/material";
import { useTranslation } from "react-i18next";
import Link from "next/link";
import type {
  NumberCheck,
  RenumberLitterRef,
} from "@/app/(app)/stamboken/(dashboard)/min-besattning/actions";
import { RenumberExplanation } from "@/components/herd/RenumberExplanation";
import { BackDialog } from "@/components/BackDialog";

// The form of an individual number (G1274-2512): checked against Stamboken once typed
// the server also reads year, litter and kit in pairs: 26 01 01 (#927)
export const PAPER_NUMBER = /^[A-Za-z]+\d+-(\d{4,}|\d{2} ?\d{2} ?0\d)$/;
/** A server text that sends the reader to a page behind the login (#937). */
export const needsLogin = (text: string) =>
  text.includes("Kullar och parningar");
// An empty number field shows the form, never a number that looks saved (#444); the genebank from a herd's code
export const numberForm = (herd?: string | null) =>
  `${herd?.match(/^[GM]/)?.[0] ?? "G/M"}XXXX-XXXX`;

interface NumberConflictDialogProps {
  check: NumberCheck;
  /** "Pappret rättas": register again with Stamboken's number. */
  onUseStambokenNumber?: () => void;
  onClose: () => void;
  isSaving: boolean;
  /** The litter being registered: with it a litter number conflict shows the renumber explanation (#484) */
  litter?: RenumberLitterRef;
  /** A genebank helper registering through an inbox item */
  inbox?: boolean;
  /** The report's personal link: the links here ask for a login, so they are left out. */
  linked?: boolean;
  /** Opened with "Pappret stämmer" already chosen (#787: on the inbox's row) */
  paperRight?: boolean;
  /** Where Kullar och parningar returns to (individ:<id>, or a /stamboken/ path); this page when absent */
  tillbaka?: string;
}

/**
 * The paper certificate's individual number differs from Stamboken's (spec
 * 2026-10-30): what the paper says, what Stamboken says and why, then the two
 * choices with none preselected. Nothing is saved until the breeder chooses;
 * "Pappret stämmer" saves nothing and shows what the breeder must do.
 */
export function NumberConflictDialog({
  check,
  onUseStambokenNumber,
  onClose,
  isSaving,
  litter: litterRef,
  inbox,
  linked,
  paperRight = false,
  tillbaka,
}: NumberConflictDialogProps) {
  const { t } = useTranslation();
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down("sm"));
  const [paperIsRight, setPaperIsRight] = useState(paperRight);
  const [copied, setCopied] = useState<number | null>(null);
  const canUseStamboken = check.choices.includes("use_stamboken_number");

  const copy = async (index: number, message: string) => {
    try {
      await navigator.clipboard.writeText(message);
      setCopied(index);
    } catch {
      setCopied(null); // the text stays selectable in the field
    }
  };

  return (
    <BackDialog
      open
      busy={isSaving}
      onClose={onClose}
      maxWidth="sm"
      fullWidth
      fullScreen={isMobile}
      aria-labelledby="number-conflict-title"
    >
      <DialogTitle id="number-conflict-title">
        {t("numberConflict.title")}
      </DialogTitle>
      <DialogContent>
        <Box sx={{ display: "flex", flexDirection: "column", gap: 1.5 }}>
          <Typography variant="body1">
            {t("numberConflict.paperSays", { number: check.paper_number })}
          </Typography>
          <Typography variant="body1">
            {check.stamboken_number
              ? t("numberConflict.stambokenSays", {
                  number: check.stamboken_number,
                })
              : t("numberConflict.stambokenNone")}
          </Typography>
          <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
            {check.conflicts.map((c, i) => {
              const holder = c.holder?.number
                ? `${c.holder.number} (${c.holder.herd})`
                : t("numberConflict.unknownHolder");
              const litter = c.holder?.litter
                ? c.holder.litter +
                  (c.holder.number ? ` (${c.holder.number})` : "")
                : t("numberConflict.noLitter");
              // A taken certificate number with the same parents is the same rabbit;
              // a position no rabbit has belongs to a kullista row or to nobody (#454)
              const kind = c.to_correct
                ? "certificateToCorrect"
                : c.kind === "duplicate_rabbit" && c.paper
                  ? "duplicate_rabbit_certificate"
                  : c.kind === "position" && c.holder?.row
                    ? "positionRow"
                    : c.kind === "position" && c.holder?.free
                      ? "positionFree"
                      : c.kind;
              const why = t(`numberConflict.why.${kind}`, {
                paper: c.paper,
                stamboken: c.stamboken,
                holder,
                litter,
                litterNumber: c.holder?.litter_number ?? "?",
                kit:
                  c.holder?.label ||
                  // mid-sentence: "hör till unge 4"
                  t("litterRoster.kitName", {
                    position: c.holder?.row,
                  }).toLowerCase(),
              });
              return (
                <Typography component="li" variant="body2" key={i}>
                  {litterRef &&
                  !linked &&
                  (c.kind === "litter_order" ||
                    c.kind === "litter_number_taken") ? (
                    <RenumberExplanation
                      litter={litterRef}
                      inbox={inbox}
                      tillbaka={tillbaka}
                      fallback={why}
                    />
                  ) : (
                    why
                  )}
                </Typography>
              );
            })}
          </Box>

          {!paperIsRight && (
            <>
              <Alert severity="info">{t("numberConflict.nothingSaved")}</Alert>
              {canUseStamboken && check.stamboken_number && (
                <Box>
                  <Button
                    variant="outlined"
                    fullWidth
                    onClick={onUseStambokenNumber}
                    disabled={isSaving}
                    startIcon={
                      isSaving ? (
                        <CircularProgress size={16} color="inherit" />
                      ) : null
                    }
                  >
                    {t("numberConflict.useStamboken")}
                  </Button>
                  <Typography
                    variant="caption"
                    sx={{ color: "text.secondary" }}
                  >
                    {t(
                      // #787: in the inbox a paper with the wrong number waits for a corrected one
                      inbox && check.stamboken_number !== check.paper_number
                        ? "numberConflict.useStambokenHelpInbox"
                        : "numberConflict.useStambokenHelp",
                      { number: check.stamboken_number },
                    )}
                  </Typography>
                </Box>
              )}
              <Box>
                <Button
                  variant="outlined"
                  fullWidth
                  onClick={() => setPaperIsRight(true)}
                  disabled={isSaving}
                >
                  {t("numberConflict.paperIsRight")}
                </Button>
                <Typography variant="caption" sx={{ color: "text.secondary" }}>
                  {t("numberConflict.paperIsRightHelp")}
                </Typography>
              </Box>
            </>
          )}

          {paperIsRight && (
            <Box sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
              <Alert severity="info">
                {t("numberConflict.nothingWritten")}
              </Alert>
              {check.actions.length === 0 && (
                <Typography variant="body2">
                  {t("numberConflict.contactManager")}
                </Typography>
              )}
              {check.actions.map((action, i) => (
                <Box
                  key={i}
                  sx={{ display: "flex", flexDirection: "column", gap: 1 }}
                >
                  {!(linked && needsLogin(action.text)) && (
                    <Typography variant="body2">{action.text}</Typography>
                  )}
                  {action.self_service && !linked && (
                    <Button
                      component={Link}
                      href={action.self_service}
                      variant="text"
                      sx={{ alignSelf: "flex-start" }}
                    >
                      {t("numberConflict.selfService")}
                    </Button>
                  )}
                  {action.manager_message && (
                    <>
                      <TextField
                        label={t("numberConflict.managerMessage")}
                        value={action.manager_message}
                        multiline
                        minRows={3}
                        fullWidth
                        slotProps={{ htmlInput: { readOnly: true } }}
                      />
                      <Button
                        variant="outlined"
                        onClick={() => copy(i, action.manager_message!)}
                        sx={{ alignSelf: "flex-start" }}
                      >
                        {copied === i
                          ? t("numberConflict.copied")
                          : t("numberConflict.copy")}
                      </Button>
                    </>
                  )}
                </Box>
              ))}
              {/* the personal link: an action that lost its link or its text, with no message to copy */}
              {linked &&
                check.actions.some(
                  (a) =>
                    !a.manager_message &&
                    (a.self_service || needsLogin(a.text)) &&
                    !(
                      !needsLogin(a.text) &&
                      a.text.includes("Kontakta genbanksansvarig")
                    ),
                ) && (
                  <Typography variant="body2">
                    {t("numberConflict.contactManager")}
                  </Typography>
                )}
            </Box>
          )}
        </Box>
      </DialogContent>
      <DialogActions>
        {/* Back to the form with everything typed: "Avbryt" read as dropping the registration (drift #165) */}
        <Button onClick={onClose} disabled={isSaving}>
          {paperIsRight ? t("common.close") : t("numberConflict.back")}
        </Button>
      </DialogActions>
    </BackDialog>
  );
}
