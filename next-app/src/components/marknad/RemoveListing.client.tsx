"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";
import { removeListing } from "@/app/(app)/(public)/annonser/actions";
import { NOT_SENT, type Viewer } from "@/lib/marknad";
import { Field } from "./Field";
import styles from "./marknad.module.css";

/** "Ta bort annonsen", asked once more; the association also says why. */
export function RemoveListing({
  listingId,
  removesAs,
}: {
  listingId: number;
  removesAs: NonNullable<Viewer["removes_as"]>;
}) {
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
          Annonsen är borttagen.
        </p>
        <Link href="/annonser" className={styles.link}>
          Se alla annonser
        </Link>
      </div>
    );
  if (!open)
    return (
      <button
        type="button"
        className={`sb-btn sb-btn-secondary ${styles.button} ${styles.clear} ${styles.removeAsk}`}
        autoFocus={open === false} // back from Avbryt
        onClick={() => setOpen(true)}
      >
        Ta bort annonsen
      </button>
    );
  return (
    <form
      className={`${styles.stack} ${styles.panel} ${styles.one}`}
      aria-labelledby="ta-bort-fraga"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        setRefused(null);
        startTransition(async () => {
          try {
            const answer = await removeListing(listingId, note);
            if (answer.ok) setDone(true);
            else setRefused(answer);
          } catch {
            setRefused({ error: NOT_SENT });
          }
        });
      }}
    >
      <p ref={start} tabIndex={-1} id="ta-bort-fraga" className={styles.h2}>
        Ta bort annonsen? Det går inte att ångra.
      </p>
      {removesAs === "forening" && (
        <Field
          id="motivering"
          label="Varför tas annonsen bort?"
          multiline
          hint="Säljaren får motiveringen i ett mejl."
          value={note}
          onText={setNote}
          error={refused?.field === "note" ? refused.error : undefined}
        />
      )}
      {refused && refused.field !== "note" && (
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
          Ta bort annonsen
        </button>
        <button
          type="button"
          className={`sb-btn sb-btn-ghost ${styles.button}`}
          onClick={() => setOpen(false)}
        >
          Avbryt
        </button>
      </div>
    </form>
  );
}
