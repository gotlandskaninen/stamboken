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
import { kitsAtMost, type MatingAnswer } from "@/utils/saleRules";

const NO_ANSWER = "inget_svar";

/** "Har fött" stops the sale: the birth is registered on the mating first (#355). */
export const HAS_BORN =
  "Registrera först födseln på parningen, i Min besättning under fliken Kullar och parningar. Sälj honan sedan.";

/**
 * #355: the doe's open mating, 26–38 days before the sale (or in a month whose day is unknown): is she still
 * pregnant? Each answer says what it does. `saleDay` (null for a month) gives the kits' greatest age. `optional`
 * (a paper may not say) offers "Inget svar" and says what it does.
 */
export function MatingQuestion({
  breedDate,
  saleDay,
  value,
  onChange,
  error,
  optional,
}: {
  breedDate: string;
  saleDay?: string | null;
  value: MatingAnswer | null;
  onChange: (answer: MatingAnswer | null) => void;
  error?: string | null;
  optional?: boolean;
}) {
  const id = React.useId();
  const days = saleDay ? kitsAtMost(breedDate, saleDay) : null;
  const kits = days
    ? `Ungarna är högst ${days} ${days === 1 ? "dag" : "dagar"} gamla och stannar`
    : "Ungarna stannar";
  const answers = [
    {
      value: "draktig",
      label:
        "Ja, hon är dräktig. Parningen följer med till köparen, som registrerar födseln.",
    },
    { value: "har_fott", label: `Nej, hon har fött. ${kits} hos säljaren.` },
    {
      value: "ingen_kull",
      label:
        'Nej, parningen blev ingen kull. Parningen får anteckningen "Ingen kull" och stannar hos säljaren.',
    },
    ...(optional
      ? [
          {
            value: NO_ANSWER,
            label: "Inget svar. Parningen stannar hos säljaren.",
          },
        ]
      : []),
  ];
  return (
    <FormControl error={!!error} data-testid="mating-question">
      <FormLabel id={id}>
        Honan parades {breedDate}. Är hon fortfarande dräktig?
      </FormLabel>
      <RadioGroup
        aria-labelledby={id}
        value={value ?? (optional ? NO_ANSWER : "")}
        onChange={(e) =>
          onChange(
            e.target.value === NO_ANSWER
              ? null
              : (e.target.value as MatingAnswer),
          )
        }
      >
        {answers.map((answer) => (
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
            label={answer.label}
          />
        ))}
      </RadioGroup>
      {error && <FormHelperText>{error}</FormHelperText>}
      {value === "har_fott" && (
        <Alert severity="warning" sx={{ mt: 1 }} role="alert">
          {HAS_BORN}
        </Alert>
      )}
    </FormControl>
  );
}
