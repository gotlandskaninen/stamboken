"use client";

import React, { useEffect, useRef, useState, useTransition } from "react";
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Collapse,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  MenuItem,
  TextField,
} from "@mui/material";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutlined";
import ExpandLessIcon from "@mui/icons-material/ExpandLess";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import HistoryIcon from "@mui/icons-material/History";
import { useTranslation } from "react-i18next";
import { useMode } from "@/lib/mode-context";
import { kitName, swapRows } from "@/components/herd/rosterRows";
import AuditTimeline from "@/components/audit/AuditTimeline";
import { ColorPicker, optionLabel } from "@/components/herd/ColorPicker";
import { useBackStep } from "@/hooks/useBackStep";
import type { AuditLogResponse } from "@/app/(app)/stamboken/(dashboard)/individ/[number]/audit-types";
import {
  patchBunny,
  deleteBunny,
  getAuditHistory,
  reorderRoster,
  type ColorOption,
  type RosterBunny,
} from "@/app/(app)/stamboken/(dashboard)/min-besattning/actions";

interface BunnyEditDialogProps {
  open: boolean;
  bunny: RosterBunny;
  onClose: () => void;
  /** The fate the row was saved with, so the roster can ask about moving the rows below up */
  onSaved: (fate: RosterBunny["fate"]) => void;
  /** The server's registered rows differ from the ones shown: read the roster again */
  onRosterChanged?: () => void;
  /** Called after a successful delete (instead of onSaved) so the roster can offer undo. */
  onDeleted: (bunny: RosterBunny) => void;
  /** The litter's rows and the Nr of the first one, for "Byt nummer med" */
  roster?: RosterBunny[];
  firstPosition?: number;
  /** The litter's herd and its genebank's colour list */
  herdId: string;
  colorOptions: ColorOption[];
  colorsLoading?: boolean;
  /** The name is shown in the litter's ad: say so */
  ads?: boolean;
}

const FATES = [
  "undecided",
  "kept_unregistered",
  "sold_unregistered",
  "culled",
  "died",
] as const;

/** Edit a roster bunny's observed details before promotion (Phase 15). */
export function BunnyEditDialog({
  open,
  bunny,
  onClose,
  onSaved,
  onRosterChanged,
  onDeleted,
  roster = [],
  firstPosition = 1,
  ads,
  herdId,
  colorOptions,
  colorsLoading,
}: BunnyEditDialogProps) {
  const { t } = useTranslation();
  const env = useMode();
  const [isPending, startTransition] = useTransition();

  const [label, setLabel] = useState(bunny.label || "");
  const [observedSex, setObservedSex] = useState(bunny.observed_sex || "");
  const [observedColor, setObservedColor] = useState(
    bunny.observed_color || "",
  );
  const [colorNote, setColorNote] = useState(bunny.color_note || "");
  // What is typed in the colour field; null when it shows the chosen colour
  const [colorText, setColorText] = useState<string | null>(null);
  const [notes, setNotes] = useState(bunny.notes || "");
  const [fate, setFate] = useState<string>(bunny.fate);
  // The id of the row to swap numbers with ("" none)
  const [swapWith, setSwapWith] = useState("");
  const [error, setError] = useState<string | null>(null);
  // Destructive action gets its own confirmation dialog — never a morphing
  // button next to Spara (confuses non-technical users about what happens).
  const [confirmOpen, setConfirmOpen] = useState(false);
  // Change history: the audit endpoint is manager-only; non-managers get an
  // empty list back and the section stays hidden — no role plumbing needed.
  const [audit, setAudit] = useState<Pick<AuditLogResponse, "data" | "refs">>({
    data: [],
  });
  const [showHistory, setShowHistory] = useState(false);

  // Re-init when the dialog is reused for another bunny
  useEffect(() => {
    setLabel(bunny.label || "");
    setObservedSex(bunny.observed_sex || "");
    setObservedColor(bunny.observed_color || "");
    setColorNote(bunny.color_note || "");
    setColorText(null);
    setNotes(bunny.notes || "");
    setFate(bunny.fate);
    setSwapWith("");
    setError(null);
    setConfirmOpen(false);
    setShowHistory(false);
    setAudit({ data: [] });
    getAuditHistory("bunny", bunny.id).then(setAudit);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bunny.id]);

  // The colour guide or card, while one is open over the form
  const colorOpen = useRef<(() => void) | null>(null);
  // Back on a phone: from the colour guide or a question to the form, from the form out (as Registrera kanin)
  const leave = useBackStep(() => {
    if (isPending) return true;
    if (confirmOpen) setConfirmOpen(false);
    else if (colorOpen.current) colorOpen.current();
    else {
      onClose();
      return false;
    }
    return true;
  });
  const handleClose = () => {
    leave();
    onClose();
  };
  const saved = (savedFate: RosterBunny["fate"]) => {
    leave();
    onSaved(savedFate);
  };

  const handleSave = () => {
    setError(null);
    // Typed text is a whole name, the stored text, or nothing: anything else would be dropped unsaid. Not when
    // the list failed to load: the field is then plain text, which the server checks.
    let color = observedColor;
    const typed = colorText?.trim().toLowerCase();
    if (typed != null && (colorsLoading || colorOptions.length > 0)) {
      const match =
        colorOptions.find((c) =>
          [c.name, optionLabel(c)].some((s) => s.toLowerCase() === typed),
        )?.name ??
        [bunny.observed_color].find((s) => s?.toLowerCase() === typed);
      if (typed && !match) {
        setError(t("bunnyEdit.errorColor"));
        return;
      }
      color = match ?? "";
    }
    startTransition(async () => {
      const result = await patchBunny(
        bunny.id,
        {
          label: label || null,
          observed_sex: observedSex || null,
          observed_color: color || null,
          color_note: colorNote || null,
          notes: notes || null,
          fate: fate as RosterBunny["fate"],
        },
        env,
      );
      if (!result.success) {
        setError(
          result.errorTitle === "unknown_color"
            ? result.error
            : t("bunnyEdit.errorSave"),
        );
      } else if (swapWith) {
        // Registered rows stay where they are: the server pins them
        const swapped = swapRows(roster, bunny.id, Number(swapWith));
        const res = await reorderRoster(
          bunny.breeding_id,
          swapped.map((b) => b.id),
          env,
          roster.filter((b) => b.individual).map((b) => b.id),
        );
        if (res.success) saved(bunny.fate);
        else if (res.errorTitle === "roster_changed") {
          setSwapWith(""); // the kit meant may be registered by now
          setError(res.error);
          onRosterChanged?.();
        } else setError(t("litterRoster.errorReorder"));
      } else {
        saved(fate as RosterBunny["fate"]);
      }
    });
  };

  const swapOptions = bunny.individual
    ? []
    : roster.flatMap((b, i) =>
        b.individual || b.id === bunny.id
          ? []
          : [{ b, name: kitName(b, firstPosition + i, t) }],
      );

  const handleDelete = () => {
    setError(null);
    startTransition(async () => {
      const result = await deleteBunny(bunny.id, env);
      setConfirmOpen(false);
      if (result.success) {
        leave();
        onDeleted(bunny);
      } else {
        setError(t("bunnyEdit.errorDelete"));
      }
    });
  };

  return (
    <Dialog open={open} onClose={handleClose} maxWidth="xs" fullWidth>
      <DialogTitle>
        {t("bunnyEdit.title")}
        {bunny.provisional_number ? ` — ${bunny.provisional_number}` : ""}
      </DialogTitle>
      <DialogContent>
        {/* pt gives the first field's floating label headroom — otherwise it
            clips against the DialogTitle (MUI zeroes DialogContent's top pad) */}
        <Box
          sx={{
            display: "flex",
            flexDirection: "column",
            gap: 2,
            pt: 1.5,
          }}
        >
          {error && (
            <Alert severity="error" onClose={() => setError(null)}>
              {error}
            </Alert>
          )}
          <TextField
            label={t("bunnyEdit.label")}
            size="small"
            fullWidth
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            helperText={ads ? t("bunnyEdit.labelInAd") : undefined}
            slotProps={{
              htmlInput: { maxLength: 40 },
            }}
          />
          <TextField
            label={t("bunnyEdit.sex")}
            size="small"
            select
            fullWidth
            value={observedSex}
            onChange={(e) => setObservedSex(e.target.value)}
          >
            <MenuItem value="">{t("bunnyEdit.sexUnknown")}</MenuItem>
            <MenuItem value="female">{t("bunnyEdit.sexFemale")}</MenuItem>
            <MenuItem value="male">{t("bunnyEdit.sexMale")}</MenuItem>
          </TextField>
          <ColorPicker
            options={colorOptions}
            loading={colorsLoading}
            value={observedColor}
            onChange={(name) => {
              setObservedColor(name);
              setColorText(null);
            }}
            typed={colorText}
            onTyped={setColorText}
            genebank={
              herdId.startsWith("M") ? "Mellerudskanin" : "Gotlandskanin"
            }
            label={t("bunnyEdit.color")}
            clearable
            onDialogOpen={(close) => {
              colorOpen.current = close;
            }}
          />
          <TextField
            label={t("bunnyEdit.colorNote")}
            size="small"
            fullWidth
            value={colorNote}
            onChange={(e) => setColorNote(e.target.value)}
          />
          <TextField
            label={t("bunnyEdit.notes")}
            size="small"
            fullWidth
            multiline
            minRows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
          {swapOptions.length > 0 && (
            <TextField
              label={t("bunnyEdit.swapWith")}
              size="small"
              select
              fullWidth
              value={swapWith}
              onChange={(e) => setSwapWith(e.target.value)}
            >
              <MenuItem value="">{t("bunnyEdit.swapNone")}</MenuItem>
              {swapOptions.map(({ b, name }) => (
                <MenuItem key={b.id} value={String(b.id)}>
                  {name}, {b.provisional_number ?? "–"}
                </MenuItem>
              ))}
            </TextField>
          )}
          <TextField
            label={t("bunnyEdit.fate")}
            size="small"
            select
            fullWidth
            value={fate}
            onChange={(e) => setFate(e.target.value)}
          >
            {FATES.map((f) => (
              <MenuItem key={f} value={f}>
                {t(`bunny.fate.${f}`)}
              </MenuItem>
            ))}
          </TextField>

          {/* Ändringshistorik — only rendered when the audit API returned
              entries (i.e. the user is a manager/admin) */}
          {audit.data.length > 0 && (
            <Box>
              <Button
                size="small"
                startIcon={<HistoryIcon />}
                endIcon={showHistory ? <ExpandLessIcon /> : <ExpandMoreIcon />}
                onClick={() => setShowHistory((v) => !v)}
              >
                {t("bunnyEdit.history")} ({audit.data.length})
              </Button>
              <Collapse in={showHistory}>
                <Box sx={{ mt: 1 }}>
                  <AuditTimeline
                    tableName="bunny"
                    recordId={bunny.id}
                    entries={audit.data}
                    refs={audit.refs}
                    revalidatePath="/stamboken/min-besattning"
                  />
                </Box>
              </Collapse>
            </Box>
          )}
        </Box>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2, justifyContent: "space-between" }}>
        <Button
          color="error"
          startIcon={<DeleteOutlineIcon />}
          disabled={isPending}
          onClick={() => setConfirmOpen(true)}
          sx={{ minHeight: 44 }}
        >
          {t("bunnyEdit.delete")}
        </Button>
        <Box
          sx={{
            display: "flex",
            gap: 1,
          }}
        >
          <Button
            variant="outlined"
            onClick={handleClose}
            disabled={isPending}
            sx={{ minHeight: 44 }}
          >
            {t("bunnyEdit.cancel")}
          </Button>
          <Button
            variant="contained"
            onClick={handleSave}
            disabled={isPending}
            sx={{ minHeight: 44 }}
            startIcon={
              isPending ? (
                <CircularProgress size={14} color="inherit" />
              ) : undefined
            }
          >
            {isPending ? t("bunnyEdit.saving") : t("bunnyEdit.save")}
          </Button>
        </Box>
      </DialogActions>

      {/* Delete confirmation — its own dialog with exactly two choices */}
      <Dialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle>{t("bunnyEdit.deleteConfirmTitle")}</DialogTitle>
        <DialogContent>
          <DialogContentText>{t("bunnyEdit.deleteConfirm")}</DialogContentText>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button
            variant="outlined"
            onClick={() => setConfirmOpen(false)}
            disabled={isPending}
            sx={{ minHeight: 44 }}
          >
            {t("bunnyEdit.cancel")}
          </Button>
          <Button
            variant="contained"
            color="error"
            onClick={handleDelete}
            disabled={isPending}
            sx={{ minHeight: 44 }}
            startIcon={
              isPending ? (
                <CircularProgress size={14} color="inherit" />
              ) : (
                <DeleteOutlineIcon />
              )
            }
          >
            {t("bunnyEdit.deleteConfirmButton")}
          </Button>
        </DialogActions>
      </Dialog>
    </Dialog>
  );
}
