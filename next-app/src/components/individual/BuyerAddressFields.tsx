"use client";

import React from "react";
import { TextField } from "@mui/material";
import { useTranslation } from "react-i18next";
import {
  addressErrors,
  type AddressDraft,
  type AddressErrors,
} from "@/lib/buyerAddress";
import { formatPostalCode } from "@/lib/postal";
import type { Town } from "@/lib/marknad";

let towns: Promise<Town[]> | null = null;

// The list is a static public file (GeoNames' postorter per postcode), the same on every host.
const loadTowns = () =>
  (towns ??= Promise.resolve()
    .then(() => fetch("/api/v2/marknad/orter", { credentials: "omit" }))
    .then(async (res) => {
      if (!res.ok) throw new Error();
      return (await res.json()).towns as Town[];
    })
    .catch(() => {
      towns = null; // no suggestion this time, asked for again at the next postcode
      return [];
    }));

/** The postort of a complete postcode, or undefined. */
function usePostort(postalCode: string) {
  const code = postalCode.replace(/\s/g, "");
  const complete = /^\d{5}$/.test(code);
  const [list, setList] = React.useState<Town[]>([]);
  React.useEffect(() => {
    if (complete) loadTowns().then(setList);
  }, [complete, code]);
  return complete ? list.find((t) => t[4]?.includes(code))?.[0] : undefined;
}

/** Gatuadress, Postnummer and Postort, named as in the matrikel. An error shows once the field has been left. */
export function BuyerAddressFields({
  value,
  onChange,
  errors,
  strict = false,
  needsLine = false,
  quiet = false,
  size,
}: {
  value: AddressDraft;
  onChange: (changes: Partial<AddressDraft>) => void;
  errors?: AddressErrors;
  strict?: boolean;
  needsLine?: boolean;
  /** The buyer may be left empty (a kept or stored one): no field turns red on its own. */
  quiet?: boolean;
  size?: "small" | "medium";
}) {
  const { t } = useTranslation();
  const [left, setLeft] = React.useState<AddressErrors>({});
  const known = usePostort(value.postal_code);
  const code = value.postal_code.replace(/\s/g, "");
  // What was filled in here goes with its postcode; what the user typed stays.
  const suggested =
    !!value.suggested_town && value.town === value.suggested_town;
  React.useEffect(() => {
    if (!known || (value.town.trim() && !suggested)) return;
    if (value.town !== known) onChange({ town: known, suggested_town: known });
    // only a new postcode suggests: a cleared Postort is not filled again
  }, [known, code]); // eslint-disable-line react-hooks/exhaustive-deps
  const own = addressErrors(value, { strict, needsLine });
  const question =
    known &&
    value.town.trim() &&
    value.town.trim().toLowerCase() !== known.toLowerCase()
      ? `Postnummer ${formatPostalCode(value.postal_code)} hör till ${known}. Stämmer orten?`
      : undefined;
  const field = (
    key: keyof AddressErrors,
    label: string,
    required: boolean,
    maxLength: number,
    inputMode?: "numeric",
  ) => {
    const error = errors?.[key] ?? (left[key] && !quiet ? own[key] : undefined);
    return (
      <TextField
        label={label}
        value={value[key]}
        onChange={(e) =>
          onChange({
            [key]: e.target.value,
            ...(key === "postal_code" &&
            suggested &&
            formatPostalCode(e.target.value) !==
              formatPostalCode(value.postal_code)
              ? { town: "", suggested_town: "" }
              : {}),
          })
        }
        onBlur={() => {
          setLeft((l) => ({ ...l, [key]: "left" }));
          // only when it changes something: a write of the old value would undo a postort just filled in
          const formatted = formatPostalCode(value.postal_code);
          if (key === "postal_code" && formatted !== value.postal_code)
            onChange({ postal_code: formatted });
        }}
        required={required}
        error={!!error}
        helperText={error ?? (key === "town" ? question : undefined)}
        fullWidth
        size={size}
        slotProps={{
          htmlInput: { maxLength, inputMode },
          // the question names the buyer's postcode and town: not in a Tyck till picture
          formHelperText: { "data-tyck-till": "dolj" } as object,
        }}
      />
    );
  };
  return (
    <>
      {field("street", t("individual.sell.buyerStreet"), strict, 120)}
      {field(
        "postal_code",
        t("individual.sell.buyerPostalCode"),
        strict,
        10,
        "numeric",
      )}
      {field("town", t("individual.sell.buyerTown"), true, 60)}
    </>
  );
}
