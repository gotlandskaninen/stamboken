"use client";

import { useState } from "react";
import { Button, DialogActions } from "@mui/material";
import { DatePicker } from "@mui/x-date-pickers/DatePicker";
import type { PickersActionBarProps } from "@mui/x-date-pickers/PickersActionBar";
import {
  usePickerActionsContext,
  usePickerTranslations,
} from "@mui/x-date-pickers/hooks";
import { isValid, parseISO } from "date-fns";
import { stockholmToday, toIsoDate } from "@/utils/saleRules";

/**
 * "Idag" action: MUI's built-in `today` uses the browser's timezone, but the API
 * validates against Stockholm's calendar date, so set that explicitly.
 */
export function StockholmTodayActionBar({
  className,
  sx,
}: PickersActionBarProps) {
  const { setValue } = usePickerActionsContext();
  const translations = usePickerTranslations();
  return (
    <DialogActions className={className} sx={sx}>
      <Button onClick={() => setValue(stockholmToday(), { source: "view" })}>
        {translations.todayButtonLabel}
      </Button>
    </DialogActions>
  );
}

const iso = (date: Date | null) =>
  date && isValid(date) ? toIsoDate(date) : "";

/** Why the typed or pasted date is refused: the field never shows red without words (accessibility). */
const REFUSED = {
  maxDate: "Säljdatumet kan inte vara senare än i dag.",
};
const UNREADABLE = "Skriv datumet som ÅÅÅÅ-MM-DD.";

/**
 * A sale date as the API takes it: `value` and `onChange` are "YYYY-MM-DD", or
 * "" while empty or half typed. The house DatePicker, which also takes a pasted
 * date (#450), up to Stockholm's today.
 */
export function SaleDatePicker({
  value,
  onChange,
  label = "Säljdatum",
  error = false,
  helperText,
  required = true,
  disabled,
  tooLate = REFUSED.maxDate,
}: {
  value: string;
  onChange: (value: string) => void;
  label?: string;
  error?: boolean;
  helperText?: string;
  required?: boolean;
  disabled?: boolean;
  /** What a date after today is refused with */
  tooLate?: string;
}) {
  // The picker's own date, half typed too. A new `value` from outside replaces it, never the echo of what it sent.
  const [date, setDate] = useState<Date | null>(() =>
    value ? parseISO(value) : null,
  );
  const [sent, setSent] = useState(value);
  const [refused, setRefused] = useState<string | null>(null);
  if (value !== sent) {
    setSent(value);
    setDate(value ? parseISO(value) : null);
  }
  return (
    <DatePicker
      label={label}
      value={date}
      onChange={(next) => {
        // Never a date the server refuses: checked against today now, not the maxDate of the last render (midnight).
        const day = iso(next);
        // nor a year half typed ("0002"), which MUI's own minDate marks as wrong
        const out =
          day >= "1900" && day <= toIsoDate(stockholmToday()) ? day : "";
        setDate(next);
        setSent(out);
        onChange(out);
      }}
      onError={(reason) => setRefused(reason)} // typed, pasted or from outside alike
      maxDate={stockholmToday()}
      format="yyyy-MM-dd"
      disabled={disabled}
      closeOnSelect // on a phone too: the action bar has only Idag, no OK
      slotProps={{
        textField: {
          fullWidth: true,
          size: "small",
          margin: "dense",
          required,
          error: error || undefined, // false would hide the picker's own errors
          helperText: refused
            ? refused === "maxDate"
              ? tooLate
              : UNREADABLE
            : helperText,
        },
      }}
      slots={{ actionBar: StockholmTodayActionBar }}
    />
  );
}
