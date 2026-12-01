"use client";

import React from "react";
import {
  Alert,
  FormControl,
  FormControlLabel,
  FormHelperText,
  FormLabel,
  Radio,
  RadioGroup,
} from "@mui/material";
import type { MatingAnswer } from "@/utils/saleRules";

const ANSWERS: { value: MatingAnswer; label: string; effect: string }[] = [
  {
    value: "draktig",
    label: "Ja, hon är dräktig",
    effect: "Parningen följer med till köparen, som registrerar födseln.",
  },
  {
    value: "har_fott",
    label: "Nej, hon har fött",
    effect: "Ungarna är högst 12 dagar gamla och stannar hos säljaren.",
  },
  {
    value: "ingen_kull",
    label: "Nej, parningen blev ingen kull",
    effect: 'Parningen får anteckningen "Ingen kull" och stannar hos säljaren.',
  },
];

/** "Har fött" stops the sale: the birth is registered on the mating first (#355). */
export const HAS_BORN =
  "Registrera först födseln på parningen, i Min besättning under fliken Kullar och parningar. Sälj honan sedan.";

/**
 * #355: the doe's open mating, 26–38 days before the sale (or in a month whose day is unknown): is she still
 * pregnant? Each answer says what it does.
 */
export function MatingQuestion({
  breedDate,
  value,
  onChange,
  error,
  hint,
}: {
  breedDate: string;
  value: MatingAnswer | null;
  onChange: (answer: MatingAnswer) => void;
  error?: string | null;
  hint?: string; // the inbox: what an unanswered question does
}) {
  const id = React.useId();
  return (
    <FormControl error={!!error} data-testid="mating-question">
      <FormLabel id={id}>
        Honan parades {breedDate}. Är hon fortfarande dräktig?
      </FormLabel>
      <RadioGroup
        aria-labelledby={id}
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value as MatingAnswer)}
      >
        {ANSWERS.map((answer) => (
          <FormControlLabel
            key={answer.value}
            value={answer.value}
            control={
              <Radio
                slotProps={{
                  input: { "aria-invalid": error ? true : undefined },
                }}
              />
            }
            label={`${answer.label}. ${answer.effect}`}
          />
        ))}
      </RadioGroup>
      {error && <FormHelperText>{error}</FormHelperText>}
      {hint && !value && <FormHelperText>{hint}</FormHelperText>}
      {value === "har_fott" && (
        <Alert severity="warning" sx={{ mt: 1 }} role="alert">
          {HAS_BORN}
        </Alert>
      )}
    </FormControl>
  );
}
