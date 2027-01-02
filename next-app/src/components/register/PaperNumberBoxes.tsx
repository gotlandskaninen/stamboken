"use client";

import { useEffect, useId, useRef, useState } from "react";
import TextField from "@mui/material/TextField";
import { useTranslation } from "react-i18next";

type Boxes = { litter: string; kit: string };
const EMPTY: Boxes = { litter: "", kit: "" };

/** Litter and kit from the digits after the year: 11, 121, or in pairs 01 01. */
function split(rest: string): Boxes | null {
  const m =
    rest.match(/^(\d{2}) ?0([1-9])$/) ?? rest.match(/^(\d{1,2})([1-9])$/);
  return m && Number(m[1]) > 0
    ? { litter: String(Number(m[1])), kit: m[2] }
    : null;
}

/** What `text` holds after `prefix` (G1274-26), or after its year alone; null when it is something else. */
function boxesOf(text: string, prefix: string): Boxes | null {
  const t = text.trim().toUpperCase();
  const year = prefix.slice(-2);
  const start = t.startsWith(prefix)
    ? prefix
    : t.startsWith(year)
      ? year
      : null;
  if (start === null) return null;
  const rest = t.slice(start.length).trim();
  // without the herd, five digits are a certificate number (23999), not litter 99
  if (
    start === year &&
    !/^(\d{2}|\d \d|\d{2} ?0\d)$/.test(rest) &&
    t.length !== 4
  )
    return null;
  return split(rest);
}

const build = (prefix: string | null, { litter, kit }: Boxes) =>
  prefix &&
  litter.length <= 2 &&
  kit.length <= 2 &&
  Number(litter) > 0 &&
  Number(kit) > 0 &&
  Number(kit) <= 9
    ? `${prefix}${Number(litter)}${Number(kit)}`
    : "";

/**
 * The paper certificate's individual number (#927): herd and year as the litter has them, and the litter and kit
 * the member copies from the paper into two empty boxes. Another herd or year is written whole.
 */
export function PaperNumberBoxes({
  prefix,
  value,
  onChange,
  error,
  note,
}: {
  /** Herd and year, G1274-26; null until the litter or the birth date is known. */
  prefix: string | null;
  /** The whole number, "" until both boxes are filled. */
  value: string;
  onChange: (number: string) => void;
  error?: string | null;
  /** Under the boxes: what Stamboken says about the number. */
  note?: React.ReactNode;
}) {
  const { t } = useTranslation();
  const [boxes, setBoxes] = useState<Boxes>(EMPTY);
  const [whole, setWhole] = useState(false);
  const [refused, setRefused] = useState(false);
  // the member's own click between boxes and whole number: focus follows, as the clicked button is gone
  const [clicked, setClicked] = useState(false);
  const saidId = useId();
  // what was last shown: another value came from outside (a draft); the boxes' own is noted in give()
  const [seen, setSeen] = useState<{
    value: string;
    prefix: string | null;
  } | null>(null);

  const give = (next: Boxes) => {
    const number = build(prefix, next);
    setBoxes(next);
    setRefused(false);
    setSeen({ value: number, prefix });
    onChange(number);
  };
  if (!seen || seen.value !== value || (!seen.prefix && prefix)) {
    setSeen({ value, prefix });
    const own = prefix && value ? boxesOf(value, prefix) : null;
    if (own) setBoxes(own);
    else if (!value) setBoxes(EMPTY);
    // a number of another herd or year can only be shown whole
    else if (prefix) setWhole(true);
  }
  // the litter, and with it the year, was changed: the same boxes, another number
  const built = useRef(prefix);
  useEffect(() => {
    if (built.current === prefix) return;
    built.current = prefix;
    const number = build(prefix, boxes);
    if (!whole && number && number !== value) onChange(number);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefix]);

  if (whole) {
    return (
      <div>
        <TextField
          label={t("numberConflict.paperNumber")}
          value={value}
          onChange={(e) => onChange(e.target.value.toUpperCase())}
          error={!!error}
          helperText={error ?? t("numberConflict.paperNumberHelp")}
          size="small"
          fullWidth
          required
          autoFocus={clicked}
        />
        {note}
        <button
          type="button"
          className="sb-btn sb-btn-secondary sb-btn-sm"
          style={{ marginTop: 8 }}
          onClick={() => {
            setWhole(false);
            setClicked(true);
            give(EMPTY);
          }}
        >
          {t("numberConflict.backToBoxes")}
        </button>
      </div>
    );
  }

  const paste = (e: React.ClipboardEvent) => {
    e.preventDefault();
    const text = e.clipboardData.getData("text").trim().toUpperCase();
    const found = prefix ? boxesOf(text, prefix) : null;
    if (found) give(found);
    else if (/^[A-Z]+\d+-\d[\d ]{3,}$/.test(text)) {
      setWhole(true);
      onChange(text);
    } else setRefused(true);
  };
  const box = (key: keyof Boxes, label: string) => (
    <TextField
      label={label}
      value={boxes[key]}
      onChange={(e) =>
        give({
          ...boxes,
          [key]: e.target.value.replace(/\D/g, "").slice(0, 6),
        })
      }
      onPaste={paste}
      disabled={!prefix}
      autoFocus={clicked && key === "litter"}
      error={!!error}
      size="small"
      required
      slotProps={{
        htmlInput: {
          inputMode: "numeric",
          autoComplete: "off",
          "aria-describedby": said ? saidId : undefined,
        },
        inputLabel: { shrink: true },
      }}
      sx={{ width: 84 }}
    />
  );
  // 12 as kit would read as another litter. Said before `error`: a Spara sends no number then, and the
  // server's answer to that is about the whole number
  const range =
    boxes.litter.length > 2 || boxes.litter === "00"
      ? t("numberConflict.litterRange")
      : boxes.kit.length > 2 ||
          (boxes.kit !== "0" &&
            boxes.kit !== "" &&
            (Number(boxes.kit) < 1 || Number(boxes.kit) > 9))
        ? t("numberConflict.kitRange")
        : null;
  const said =
    range ?? error ?? (refused ? t("numberConflict.pasteRefused") : null);

  return (
    <fieldset style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
      <legend style={{ fontWeight: 600, padding: 0, marginBottom: 10 }}>
        {t("numberConflict.number")}
      </legend>
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <strong style={{ fontSize: "1.25rem", whiteSpace: "nowrap" }}>
          {prefix ? prefix.replace("-", " - ") : "–"}
        </strong>
        {box("litter", t("numberConflict.litterBox"))}
        {box("kit", t("numberConflict.kitBox"))}
      </div>
      {said && (
        <p
          id={saidId}
          role="alert"
          style={{
            color: "var(--sb-danger, #a32d2d)",
            margin: "8px 0 0",
          }}
        >
          {said}
        </p>
      )}
      {note}
      <p style={{ margin: "8px 0 0", fontSize: "0.9rem" }}>
        {t(prefix ? "numberConflict.boxesHelp" : "numberConflict.boxesWait", {
          year: prefix?.slice(-2),
        })}
      </p>
      <button
        type="button"
        className="sb-btn sb-btn-secondary sb-btn-sm"
        style={{ marginTop: 8 }}
        onClick={() => {
          setWhole(true);
          setClicked(true);
          give(EMPTY);
        }}
      >
        {t("numberConflict.somethingElse")}
      </button>
    </fieldset>
  );
}

/** "Stämmer, G1274-2611", or what Stamboken gives instead. */
export function NumberVerdict({
  check,
  typed,
}: {
  check: { status: string; stamboken_number: string | null } | null;
  typed: string;
}) {
  const { t } = useTranslation();
  const number = check?.stamboken_number;
  const fits = check?.status === "match";
  // a conflict with the same number is about something else (a sibling, the certificate): the dialog says it
  const says = !!number && (fits || number !== typed.trim().toUpperCase());
  // always there, so that a screen reader hears the text arrive
  return (
    <p
      role="status"
      style={{
        margin: says ? "8px 0 0" : 0,
        fontWeight: 600,
        color: fits ? undefined : "var(--sb-danger, #a32d2d)",
      }}
    >
      {says &&
        t(fits ? "numberConflict.fits" : "numberConflict.differs", { number })}
    </p>
  );
}
