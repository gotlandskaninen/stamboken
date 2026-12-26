"use client";

import Link from "next/link";
import {
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
  useTransition,
} from "react";
import { removeListing } from "@/app/(app)/(public)/annonser/actions";
import { NOT_SENT, type Viewer } from "@/lib/marknad";
import { Field } from "./Field";
import styles from "./marknad.module.css";

const SWEDISH = {
  ask: "Ta bort annonsen",
  question: "Ta bort annonsen? Det går inte att ångra.",
  cancel: "Avbryt",
  done: "Annonsen är borttagen.",
  all: "Se alla annonser",
};

/** "Ta bort annonsen", asked once more; the association also says why. */
export function RemoveListing({
  listingId,
  removesAs,
  children,
  text = SWEDISH,
  onRemoved,
}: {
  listingId: number;
  removesAs: NonNullable<Viewer["removes_as"]>;
  /** The owner's banner around the button: gone with the ad. */
  children?: ReactNode;
  /** For the pages that are read in other languages. */
  text?: typeof SWEDISH;
  onRemoved?: () => void;
}) {
  const questionId = useId();
  const [open, setOpen] = useState<boolean | null>(null); // null: never asked
  const [done, setDone] = useState(false);
  const [note, setNote] = useState("");
  const [refused, setRefused] = useState<{
    error: string;
    field?: string;
  } | null>(null);
  const [pending, startTransition] = useTransition();
  const start = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (open || done) start.current?.focus();
  }, [open, done]);

  if (done)
    return (
      <div className={styles.stack}>
        <p ref={start} tabIndex={-1} role="status">
          {text.done}
        </p>
        <Link href="/annonser" className={styles.link}>
          {text.all}
        </Link>
      </div>
    );
  const noteShown = removesAs === "forening" && refused?.field === "note";
  const control = !open ? (
    <button
      type="button"
      className={`sb-btn sb-btn-secondary ${styles.button} ${styles.clear} ${styles.removeAsk}`}
      autoFocus={open === false} // back from Avbryt
      onClick={() => setOpen(true)}
    >
      {text.ask}
    </button>
  ) : (
    <form
      className={`${styles.stack} ${styles.panel} ${styles.one}`}
      aria-labelledby={questionId}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        setRefused(null);
        startTransition(async () => {
          try {
            const answer = await removeListing(listingId, note);
            if (answer.ok) {
              setDone(true);
              onRemoved?.();
            } else setRefused(answer);
          } catch {
            setRefused({ error: NOT_SENT });
          }
        });
      }}
    >
      <p ref={start} tabIndex={-1} id={questionId} className={styles.h2}>
        {text.question}
      </p>
      {removesAs === "forening" && (
        <Field
          id="motivering"
          label="Varför tas annonsen bort?"
          multiline
          hint="Säljaren får motiveringen i ett mejl."
          value={note}
          onText={setNote}
          error={noteShown ? refused.error : undefined}
        />
      )}
      {refused && !noteShown && (
        <p role="alert" className={styles.error}>
          {refused.error}
        </p>
      )}
      <div className={styles.row}>
        <button
          type="submit"
          className={`sb-btn ${styles.button} ${styles.remove}`}
          disabled={pending}
        >
          {text.ask}
        </button>
        <button
          type="button"
          className={`sb-btn sb-btn-ghost ${styles.button}`}
          disabled={pending}
          onClick={() => setOpen(false)}
        >
          {text.cancel}
        </button>
      </div>
    </form>
  );
  if (!children) return control;
  return (
    <div className={`${styles.row} ${styles.receipt}`}>
      {children}
      {control}
    </div>
  );
}
