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
import { BackDialog } from "@/components/BackDialog";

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
  /** The server's why, when it is not that a genebank manager is needed */
  renumberInfo?: string;
  /** renumbered: the dialog lists what to do now with the rabbits that moved */
  done?: boolean;
  /** Shown when renumbered: the way back to what the user came from (#484) */
  backLink?: React.ReactNode;
}

// The association's shared inbox, where the genebank managers read the renumber requests
const INBOX = "stamboken@gotlandskaninen.se";

type Rabbit = NonNullable<LitterOrderConflict["rabbits"]>[number];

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
  renumberInfo,
  done = false,
  backLink,
}: LitterNumberConflictDialogProps) {
  const { t, i18n } = useTranslation();
  const [copied, setCopied] = useState<"no" | "yes" | "failed">("no");
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down("sm"));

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
  // Names first, the numbers under them; a parent without a name by its number (#490)
  const parents = (c: (typeof conflicts)[number]) => {
    if (!c.mother && !c.father) return t(`${FLOW}parentsUnknown`);
    const unknown = t(`${FLOW}parentUnknown`);
    const names = [
      c.mother_name || c.mother || unknown,
      c.father_name || c.father || unknown,
    ];
    const numbers = [c.mother, c.father].filter((n): n is string => !!n);
    // a line breaks at the ×, never inside a name or a number (375 px)
    const pair = (parts: string[]) =>
      parts.map((part, i) => (
        <React.Fragment key={i}>
          {i > 0 && " × "}
          <span style={{ whiteSpace: "nowrap" }}>{part}</span>
        </React.Fragment>
      ));
    return (
      <>
        {pair(names)}
        {numbers.join() !== names.join() && (
          <Typography
            variant="caption"
            component="div"
            sx={{ color: "text.secondary" }}
          >
            {pair(numbers)}
          </Typography>
        )}
      </>
    );
  };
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
  const mailHref = `mailto:${INBOX}?subject=${encodeURIComponent(
    t(`${FLOW}mailSubject`, { year: shownYear, herd }),
  )}&body=${encodeURIComponent(managerMessage)}`;
  // each rabbit on one line with its certificates; what to do is said once, under the list
  const rabbitText = (r: Rabbit) => {
    const line = t(`${FLOW}rabbitLine`, {
      number: r.number,
      newNumber: r.new_number,
    });
    const tags = [
      r.digital && t(`${FLOW}tagDigital`),
      r.paper && t(`${FLOW}tagPaper`),
      r.sold && t(`${FLOW}tagSold`),
    ].filter(Boolean);
    return tags.length ? `${line} (${tags.join(", ")})` : line;
  };
  const steps = [
    rabbits.some((r) => r.digital) && t(`${FLOW}afterDigital`),
    rabbits.some((r) => r.paper) && t(`${FLOW}afterPaper`),
    rabbits.some((r) => r.sold) && t(`${FLOW}afterSold`),
  ].filter((step): step is string => Boolean(step));
  const listText = [
    t(`${FLOW}listTitle`, { year: shownYear, herd }),
    ...rabbits.map(rabbitText),
    "",
    t(`${FLOW}doneHeading`),
    ...steps.map((step) => `- ${step}`),
  ].join("\n");
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied("yes");
    } catch {
      setCopied("failed"); // the text stays selectable on screen
    }
  };
  const rabbitList = (heading: string, stepsHeading: string) => (
    <Box sx={{ mt: 2 }}>
      <Typography variant="body2">{heading}</Typography>
      {rabbits.map((r) => (
        <Typography
          key={r.number}
          variant="body2"
          sx={{ overflowWrap: "anywhere" }}
        >
          {rabbitText(r)}
        </Typography>
      ))}
      {steps.length > 0 && (
        <>
          <Typography variant="body2" sx={{ mt: 1.5, fontWeight: 600 }}>
            {stepsHeading}
          </Typography>
          <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
            {steps.map((step) => (
              <Typography component="li" variant="body2" key={step}>
                {step}
              </Typography>
            ))}
          </Box>
        </>
      )}
    </Box>
  );
  // A year already in order: nothing to confirm
  const consistent = conflicts.length === 0;

  return (
    <BackDialog
      open={open}
      onClose={isRenumbering ? undefined : onClose}
      maxWidth="md"
      fullWidth
      fullScreen={isMobile}
      aria-labelledby="conflict-dialog-title"
      // above the snackbar: after a delete it would cover the line that says the litter is gone
      sx={{ zIndex: (th) => th.zIndex.snackbar + 1 }}
    >
      <DialogTitle id="conflict-dialog-title">
        {done
          ? t(`${FLOW}doneTitle`, { year: shownYear })
          : isRegister && mayRenumber
            ? t("addRabbit.conflict.title", { year: shownYear })
            : // a question only to the one who may answer it
              t(
                `${FLOW}${mode === "delete" && mayRenumber ? "titleDelete" : "titleYear"}`,
                {
                  year: shownYear,
                },
              )}
      </DialogTitle>
      <DialogContent>
        {error && (
          <Alert severity="error" sx={{ mb: 2 }}>
            {error}
          </Alert>
        )}
        {done ? (
          <>
            {rabbitList(t(`${FLOW}doneLead`), t(`${FLOW}doneHeading`))}
            {copied === "failed" && (
              <Typography variant="body2" color="error" sx={{ mt: 1 }}>
                {t(`${FLOW}copyFailed`)}
              </Typography>
            )}
            {backLink && <Box sx={{ mt: 2 }}>{backLink}</Box>}
          </>
        ) : consistent ? (
          <Typography variant="body2">
            {t(`${FLOW}consistent`, { year: shownYear })}
          </Typography>
        ) : (
          <>
            <Alert severity="warning" sx={{ mb: 2 }}>
              <Typography variant="body2">
                {isRegister
                  ? t("addRabbit.conflict.message", { summary })
                  : t(
                      `${FLOW}${mode === "delete" ? "leadDelete" : "leadYear"}`,
                      {
                        deleted: deletedNumber,
                        summary,
                      },
                    )}
              </Typography>
            </Alert>
            {!mayRenumber && (
              <Alert severity="info" sx={{ mb: 2 }}>
                {renumberInfo ?? t(`${FLOW}managerInfo`)}
              </Alert>
            )}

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
                      <TableCell>{parents(c)}</TableCell>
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
                    {t(`${FLOW}kitsNote`)}
                  </Typography>
                )}
              </Box>
            )}

            {rabbits.length > 0 &&
              rabbitList(t(`${FLOW}rabbitsHeading`), t(`${FLOW}afterHeading`))}

            {!mayRenumber && (
              <Box
                sx={{ mt: 2, display: "flex", flexDirection: "column", gap: 1 }}
              >
                <TextField
                  label={t("numberConflict.managerMessage")}
                  value={managerMessage}
                  multiline
                  minRows={3}
                  fullWidth
                  helperText={
                    copied === "failed" ? t(`${FLOW}copyFailed`) : undefined
                  }
                  error={copied === "failed"}
                  slotProps={{ htmlInput: { readOnly: true } }}
                />
                <Button
                  variant="outlined"
                  onClick={() => copy(managerMessage)}
                  sx={{ alignSelf: "flex-start" }}
                >
                  {copied === "yes"
                    ? t("numberConflict.copied")
                    : t("numberConflict.copy")}
                </Button>
              </Box>
            )}
          </>
        )}
      </DialogContent>
      <DialogActions>
        {done ? (
          <>
            <Button variant="outlined" onClick={() => copy(listText)}>
              {copied === "yes" ? t(`${FLOW}copiedList`) : t(`${FLOW}copyList`)}
            </Button>
            <Button variant="contained" onClick={onClose}>
              {t(`${FLOW}done`)}
            </Button>
          </>
        ) : (
          <>
            <Button
              onClick={onClose}
              disabled={isRenumbering}
              sx={{ whiteSpace: "nowrap" }}
            >
              {consistent || !mayRenumber
                ? t("common.close")
                : isRegister
                  ? t("addRabbit.conflict.cancel")
                  : t(`${FLOW}keep`)}
            </Button>
            {!consistent && !mayRenumber && (
              <Button variant="contained" component="a" href={mailHref}>
                {t(`${FLOW}mailManager`)}
              </Button>
            )}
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
          </>
        )}
      </DialogActions>
    </BackDialog>
  );
}
