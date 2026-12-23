import type { Individual } from "@/redux/api/apiSlice";

/**
 * The form's fields that a certificate prints, and whether every paper form has a box for it.
 * shortcut: a second list beside certificate_correction.FIELDS on the server; when Uppdatera intyget compares with
 * the certificate itself (#596), the page can read the server's answer instead.
 */
const PRINTED = {
  name: true,
  sex: true,
  color: true,
  color_note: false,
  eye_color: false,
  claw_color: false,
  belly_color: false,
  rex: false,
  hair_notes: false,
  notes: false,
} as const;
export type PrintedField = keyof typeof PRINTED;

export interface PrintedChange {
  field: PrintedField;
  from: Individual[PrintedField];
  to: Individual[PrintedField];
  onEveryPaper: boolean;
}

/** What a save changed that the rabbit's certificate shows. The digital one prints Päls, not Hårlag. */
export function printedChanges(
  before: Individual,
  changed: Partial<Individual>,
  digital: boolean,
): PrintedChange[] {
  return (Object.keys(PRINTED) as PrintedField[])
    .filter(
      (field) =>
        field in changed &&
        !(digital && field === "hair_notes") &&
        (changed[field] || "") !== (before[field] || ""),
    )
    .map((field) => ({
      field,
      from: before[field],
      to: changed[field],
      onEveryPaper: PRINTED[field],
    }));
}
