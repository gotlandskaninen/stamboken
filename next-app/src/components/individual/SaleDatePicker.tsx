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
}: {
  value: string;
  onChange: (value: string) => void;
  label?: string;
  error?: boolean;
  helperText?: string;
}) {
  // The picker's own date, half typed too; a new `value` from outside replaces it.
  const [date, setDate] = useState<Date | null>(() =>
    value ? parseISO(value) : null,
  );
  const [shown, setShown] = useState(value);
  if (value !== shown) {
    setShown(value);
    if (value !== iso(date)) setDate(value ? parseISO(value) : null);
  }
  return (
    <DatePicker
      label={label}
      value={date}
      onChange={(next) => {
        setDate(next);
        onChange(iso(next));
      }}
      maxDate={stockholmToday()}
      format="yyyy-MM-dd"
      closeOnSelect // on a phone too: the action bar has only Idag, no OK
      slotProps={{
        textField: {
          fullWidth: true,
          size: "small",
          margin: "dense",
          required: true,
          error: error || undefined, // false would hide the picker's own errors
          helperText,
        },
      }}
      slots={{ actionBar: StockholmTodayActionBar }}
    />
  );
}
