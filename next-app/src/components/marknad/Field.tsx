import { useEffect, useRef, type InputHTMLAttributes } from "react";
import styles from "./marknad.module.css";

/** A labelled field with its hint and the server's error, which takes focus when it arrives. */
export function Field({
  id,
  label,
  tip,
  hint,
  error,
  over,
  multiline,
  onText,
  ...input
}: Omit<InputHTMLAttributes<HTMLInputElement>, "onChange"> & {
  id: string;
  label: string;
  /** What to write; the hint is about how much. */
  tip?: string;
  hint?: string;
  error?: string;
  /** The text is past its limit, which the hint counts. */
  over?: boolean;
  multiline?: boolean;
  onText: (value: string) => void;
}) {
  const ref = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  useEffect(() => {
    if (error) ref.current?.focus();
  }, [error]);
  const Tag = (multiline ? "textarea" : "input") as "input";
  return (
    <div>
      <label className={styles.label} htmlFor={id}>
        {label}
      </label>
      {tip && (
        <p id={`${id}-tip`} className={styles.muted}>
          {tip}
        </p>
      )}
      {hint && (
        <p id={`${id}-hint`} className={over ? styles.error : styles.muted}>
          {hint}
        </p>
      )}
      <Tag
        {...input}
        ref={ref}
        id={id}
        className={`sb-input ${styles.input}`}
        {...(multiline && { rows: 5 })}
        aria-invalid={error || over ? true : undefined}
        aria-describedby={
          [tip && `${id}-tip`, hint && `${id}-hint`, error && `${id}-error`]
            .filter(Boolean)
            .join(" ") || undefined
        }
        onChange={(event) => onText(event.target.value)}
      />
      {error && (
        <p id={`${id}-error`} role="alert" className={styles.error}>
          {error}
        </p>
      )}
    </div>
  );
}

/** The hidden field that only a bot fills in: the server decides what it means. */
export function Trap({
  value,
  onText,
}: {
  value: string;
  onText: (value: string) => void;
}) {
  return (
    <div className={styles.trap} aria-hidden="true">
      <label>
        Lämna tomt
        <input
          type="text"
          name="webbplats"
          tabIndex={-1}
          autoComplete="off"
          value={value}
          onChange={(event) => onText(event.target.value)}
        />
      </label>
    </div>
  );
}
