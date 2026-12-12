"use client";

import React, { useEffect, useId, useState } from "react";
import {
  Alert,
  Box,
  Button,
  FormControl,
  FormControlLabel,
  FormHelperText,
  FormLabel,
  Radio,
  RadioGroup,
  TextField,
  Typography,
} from "@mui/material";
import { useTranslation } from "react-i18next";
import {
  askFirstLitter,
  type FirstLitterOf,
} from "@/app/(app)/stamboken/(dashboard)/min-besattning/actions";

const MAX_LITTER_NUMBER = 32767; // the server's

interface FirstLitter {
  /** The question, where it is asked: below the birth date. */
  field: React.ReactNode;
  /** Not answered, or not known yet whether to ask: the litter is not saved until it is. */
  waiting: boolean;
  /** The number to save with the litter; undefined: the server gives the lowest that fits. */
  litterNumber?: number;
}

/**
 * "Är det årets första kull?" (#513): asked before a litter without a paper gets its number, when the server says the
 * lowest one could take the number of a litter not registered yet. `litter` null: nothing to ask (no parents yet, a
 * paper certificate, a litter that has its number). `version`: raised to ask the server again.
 */
export function useFirstLitter(
  herd: string,
  birthDate: string | null,
  litter: FirstLitterOf | null,
  version = 0,
): FirstLitter {
  const { t } = useTranslation();
  const labelId = useId();
  const helpId = useId();
  const [attempt, setAttempt] = useState(0);
  // a date typed digit by digit passes years like 0002
  const key =
    litter && birthDate && /^(19|20)\d\d-/.test(birthDate)
      ? JSON.stringify([herd, birthDate, litter, version, attempt])
      : null;
  const [found, setFound] = useState<{
    key: string;
    ask: boolean;
    high: number | null;
    failed: boolean;
  } | null>(null);
  const [answer, setAnswer] = useState({ scope: "", choice: "", text: "" });

  useEffect(() => {
    if (!key) return;
    let live = true;
    const [forHerd, born, of] = JSON.parse(key) as [
      string,
      string,
      FirstLitterOf,
    ];
    askFirstLitter(forHerd, born, of)
      .catch(() => ({ success: false as const, status: undefined }))
      .then((r) => {
        if (!live) return;
        if (r.success) setFound({ key, ...r.data, failed: false });
        // no right to the herd: the save says so itself
        else
          setFound({
            key,
            ask: false,
            high: null,
            failed: r.status !== 403 && r.status !== 404,
          });
      });
    return () => {
      live = false;
    };
  }, [key]);

  if (!key) return { field: null, waiting: false };
  if (found?.key !== key) return { field: null, waiting: true };
  if (found.failed)
    return {
      field: (
        <Alert
          severity="error"
          action={
            <Button
              color="inherit"
              size="small"
              onClick={() => setAttempt((n) => n + 1)}
            >
              {t("firstLitter.retry")}
            </Button>
          }
        >
          {t("firstLitter.failed")}
        </Alert>
      ),
      waiting: true,
    };
  if (!found.ask) return { field: null, waiting: false };

  const { high } = found;
  const year = birthDate!.slice(0, 4);
  // The answer is this litter's, under this limit: never taken for another one, as "Nej" would say kull 2
  const scope = JSON.stringify([herd, birthDate, litter, high]);
  const { choice, text } =
    answer.scope === scope ? answer : { choice: "", text: "" };
  const typed = /^\d+$/.test(text) ? Number(text) : null;
  const fits =
    typed != null && typed >= 2 && typed <= (high ?? MAX_LITTER_NUMBER);
  const number =
    choice === "yes"
      ? 1
      : choice !== "no"
        ? null
        : high === 2
          ? 2
          : fits
            ? typed
            : null;

  const field = (
    <FormControl component="fieldset" fullWidth required>
      <FormLabel id={labelId}>{t("firstLitter.question")}</FormLabel>
      <FormHelperText id={helpId} sx={{ mx: 0 }}>
        {t("firstLitter.help", { year })}
      </FormHelperText>
      <RadioGroup
        aria-labelledby={labelId}
        aria-describedby={helpId}
        value={choice}
        onChange={(e) => setAnswer({ scope, choice: e.target.value, text })}
      >
        <FormControlLabel
          value="yes"
          control={<Radio size="small" />}
          label={t("firstLitter.yes")}
        />
        <FormControlLabel
          value="no"
          control={<Radio size="small" />}
          label={t("firstLitter.no")}
        />
      </RadioGroup>
      {/* there before its text, so that a screen reader says it */}
      <Typography variant="body2" role="status">
        {choice === "no" && high === 2 && t("firstLitter.onlyTwo")}
      </Typography>
      {choice === "no" && high !== 2 && (
        <Box sx={{ mt: 1 }}>
          <TextField
            label={t("firstLitter.which")}
            value={text}
            onChange={(e) =>
              setAnswer({ scope, choice, text: e.target.value.trim() })
            }
            error={text !== "" && !fits}
            helperText={
              fits
                ? t("firstLitter.leaves", { number: typed, count: typed! - 1 })
                : high == null
                  ? t("firstLitter.from")
                  : t("firstLitter.range", { high })
            }
            size="small"
            fullWidth
            required
            slotProps={{ htmlInput: { inputMode: "numeric" } }}
            sx={{ maxWidth: 360 }}
          />
        </Box>
      )}
    </FormControl>
  );
  return { field, waiting: number == null, litterNumber: number ?? undefined };
}
