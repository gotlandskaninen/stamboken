"use client";

import { useEffect, useImperativeHandle, useState, type Ref } from "react";
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  TextField,
  Typography,
} from "@mui/material";
import { useTranslation } from "react-i18next";
import { useMode } from "@/lib/mode-context";
import { RenumberExplanation } from "@/components/herd/RenumberExplanation";
import {
  changeLitterNumber,
  getLitterNumber,
  type LitterNumberInfo,
} from "@/app/(app)/stamboken/(dashboard)/min-besattning/actions";
import { BackDialog } from "@/components/BackDialog";

export interface LitterNumberUnlockHandle {
  /** The browser's Back: as Escape */
  back: () => void;
}

interface LitterNumberUnlockDialogProps {
  ref?: Ref<LitterNumberUnlockHandle>;
  breedingId: number;
  /** The individual number up to the litter number, e.g. "G1274-25". */
  prefix: string;
  /** The position the rabbit gets, for the preview. */
  position: number | null;
  onChanged: () => void;
  onClose: () => void;
  /** When Numrera om must take the litter along: where Kullar och parningar returns to, and the step after it */
  tillbaka?: string;
  then?: string;
}

/**
 * "Lås upp kullnumret" (#490): a warning, the numbers that keep the year in birth order and a preview of the
 * rabbit's new number. The change is saved here, before the registration; with registered rabbits in the litter
 * only the genebank manager or admin may make it (the PATCH's rule, read from the server).
 */
export function LitterNumberUnlockDialog({
  ref,
  breedingId,
  prefix,
  position,
  onChanged,
  onClose,
  tillbaka,
  then,
}: LitterNumberUnlockDialogProps) {
  const { t } = useTranslation();
  const env = useMode();
  const [info, setInfo] = useState<LitterNumberInfo | null>(null);
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  useImperativeHandle(ref, () => ({
    back: () => {
      if (!saving) onClose();
    },
  }));

  useEffect(() => {
    let live = true;
    getLitterNumber(breedingId).then((r) => {
      if (!live) return;
      if (r.success) {
        setInfo(r.data);
        setValue(String(r.data.litter_number ?? ""));
      } else setError(r.error);
    });
    return () => {
      live = false;
    };
  }, [breedingId]);
  // after a refusal: the warning and the range as they are now (a rabbit registered meanwhile)
  const reload = async () => {
    const r = await getLitterNumber(breedingId);
    if (r.success) setInfo(r.data);
  };

  const wanted = /^\d+$/.test(value) ? Number(value) : null;
  const fits =
    info != null &&
    wanted != null &&
    wanted >= info.low &&
    (info.high == null || wanted <= info.high);
  const changes = fits && wanted !== info.litter_number;
  // no number fits: say why instead of a field and a button that can never be used
  const none = info != null && info.high != null && info.low > info.high;
  // born between two litters whose numbers follow each other: Numrera om takes it along (#484 step 5)
  const between =
    none &&
    info.litter_number == null &&
    info.registered > 0 &&
    info.low === (info.high ?? 0) + 1;
  const range = !info
    ? ""
    : info.high == null
      ? t("addRabbit.litterRangeFrom", { low: info.low })
      : info.low > info.high
        ? ""
        : info.low === info.high
          ? t("addRabbit.litterRangeOnly", { low: info.low })
          : t("addRabbit.litterRange", { low: info.low, high: info.high });

  const save = async () => {
    if (wanted == null) return;
    setSaving(true);
    setError(null);
    let r;
    try {
      r = await changeLitterNumber(breedingId, wanted, env, info?.renumbered);
    } catch {
      return setError("Det gick inte att nå servern. Försök igen.");
    } finally {
      setSaving(false);
    }
    if (r.success) onChanged();
    else {
      setError(r.error);
      await reload().catch(() => {}); // the refusal stays
    }
  };

  return (
    <BackDialog
      open
      busy={saving}
      onClose={onClose}
      aria-labelledby="unlock-litter-number-title"
    >
      <DialogTitle id="unlock-litter-number-title">
        {t("addRabbit.litterUnlockTitle")}
      </DialogTitle>
      <DialogContent>
        <Box sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
          <DialogContentText>
            {t("addRabbit.litterUnlockBody")}
          </DialogContentText>
          {!info && !error && <CircularProgress size={24} />}
          {info && !info.may_change && (
            <Alert severity="info">
              {info.renumber_info ?? t("addRabbit.litterUnlockManager")}
            </Alert>
          )}
          {info?.may_change && none && (
            <Alert severity="info">
              {!between
                ? t("addRabbit.litterRangeNone")
                : info.low === 1
                  ? t("addRabbit.litterRangeFirst", { after: info.low })
                  : t("addRabbit.litterRangeBetween", {
                      before: info.low - 1,
                      after: info.low,
                    })}
            </Alert>
          )}
          {info?.may_change && between && info.herd && info.birth_date && (
            // which rabbits get new numbers, and the way to Numrera om with this litter
            <RenumberExplanation
              litter={{
                herd: info.herd,
                birthDate: info.birth_date,
                breedingId,
              }}
              tillbaka={tillbaka}
              then={then}
            />
          )}
          {info?.may_change && !none && (
            <>
              <TextField
                label={t("addRabbit.litterNumberLabel")}
                value={value}
                onChange={(e) => setValue(e.target.value.trim())}
                helperText={range}
                error={value !== "" && !fits}
                size="small"
                slotProps={{ htmlInput: { inputMode: "numeric" } }}
                sx={{ maxWidth: 200 }}
              />
              {fits && position != null && (
                <Typography variant="body2">
                  {t("addRabbit.litterPreview", {
                    number: `${prefix}${wanted}${position}`,
                  })}
                </Typography>
              )}
              {changes && info.renumbered > 0 && (
                <Alert severity="warning">
                  {t("addRabbit.litterRabbitsMove", {
                    count: info.renumbered,
                  })}
                </Alert>
              )}
            </>
          )}
          {error && <Alert severity="error">{error}</Alert>}
        </Box>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving} variant="contained">
          {info?.may_change && info.litter_number != null
            ? t("addRabbit.litterKeep", { number: info.litter_number })
            : t("common.close")}
        </Button>
        {info?.may_change && !none && (
          <Button
            onClick={save}
            color="warning"
            disabled={!changes || saving}
            startIcon={
              saving ? <CircularProgress size={16} color="inherit" /> : null
            }
          >
            {t("addRabbit.litterChange")}
          </Button>
        )}
      </DialogActions>
    </BackDialog>
  );
}
