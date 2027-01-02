// The dialogs' tests write the whole number in one field; the two boxes are tested in register/PaperNumberBoxes.
import TextField from "@mui/material/TextField";

export function PaperNumberBoxes({
  value,
  onChange,
  error,
  note,
}: {
  value: string;
  onChange: (number: string) => void;
  error?: string | null;
  note?: React.ReactNode;
}) {
  return (
    <>
      <TextField
        label="Individnummer på pappret"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        error={!!error}
        helperText={error}
        required
      />
      {note}
    </>
  );
}

export const NumberVerdict = () => null;
