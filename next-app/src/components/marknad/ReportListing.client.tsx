"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { reportListing } from "@/app/(app)/(public)/annonser/actions";
import { NOT_SENT } from "@/lib/marknad";
import { Field, Trap } from "./Field";
import styles from "./marknad.module.css";

/** "Anmäl annonsen": anyone may, and an address is never required. */
export function ReportListing({ listingId }: { listingId: number }) {
  const [open, setOpen] = useState<boolean | null>(null); // null: never asked
  const [done, setDone] = useState(false);
  const [body, setBody] = useState("");
  const [email, setEmail] = useState("");
  const [trap, setTrap] = useState("");
  const [refused, setRefused] = useState<{
    error: string;
    field?: string;
  } | null>(null);
  const [pending, startTransition] = useTransition();
  const receipt = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (done) receipt.current?.focus();
  }, [done]);

  if (done)
    return (
      <p ref={receipt} tabIndex={-1} role="status">
        Tack. Genbanksansvarig tittar på annonsen.
      </p>
    );
  if (!open)
    return (
      <button
        type="button"
        className={`sb-btn sb-btn-ghost ${styles.button} ${styles.clear}`}
        onClick={() => setOpen(true)}
        autoFocus={open === false} // back from Avbryt
      >
        Anmäl annonsen
      </button>
    );

  const errorOf = (field: string) =>
    refused?.field === field ? refused.error : undefined;
  return (
    <form
      className={`${styles.stack} ${styles.panel} ${styles.one}`}
      aria-labelledby="anmal-rubrik"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        setRefused(null);
        startTransition(async () => {
          try {
            const answer = await reportListing(listingId, {
              body,
              email,
              webbplats: trap,
            });
            if (answer.ok) setDone(true);
            else setRefused(answer);
          } catch {
            setRefused({ error: NOT_SENT });
          }
        });
      }}
    >
      <h2 className={styles.h2} id="anmal-rubrik">
        Anmäl annonsen
      </h2>
      <p>Genbanksansvarig läser anmälan och kan ta bort annonsen.</p>
      <Field
        id="anmalan"
        label="Vad är fel?"
        multiline
        autoFocus
        value={body}
        onText={setBody}
        error={errorOf("body")}
      />
      <Field
        id="anmalarens-epost"
        label="Din e-post (om du vill)"
        type="email"
        autoComplete="email"
        hint="Då kan genbanksansvarig svara dig."
        value={email}
        onText={setEmail}
        error={errorOf("email")}
      />
      <Trap value={trap} onText={setTrap} />
      {refused && !["body", "email"].includes(refused.field ?? "") && (
        <p role="alert" className={styles.error}>
          {refused.error}
        </p>
      )}
      <div className={styles.row}>
        <button
          type="submit"
          className={`sb-btn sb-btn-secondary ${styles.button}`}
          disabled={pending}
        >
          Skicka
        </button>
        <button
          type="button"
          className={`sb-btn sb-btn-ghost ${styles.button}`}
          disabled={pending}
          onClick={() => setOpen(false)}
        >
          Avbryt
        </button>
      </div>
    </form>
  );
}
