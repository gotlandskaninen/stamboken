"use client";

import Link from "next/link";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  useTransition,
} from "react";
import { removeListing } from "@/app/(app)/(public)/annonser/actions";
import { lost } from "@/components/individual/photoText";
import { NOT_SENT, type Viewer } from "@/lib/marknad";
import { Field } from "./Field";
import styles from "./marknad.module.css";
import { SignedOut } from "./SignedOut.client";

const SWEDISH = {
  ask: "Ta bort annonsen",
  question: "Ta bort annonsen? Det går inte att ångra.",
  cancel: "Avbryt",
  done: "Annonsen är borttagen.",
  all: "Se alla annonser",
  signedOut: "Du är utloggad. Logga in och försök igen.",
  signIn: "Logga in",
};

function Receipt({ text }: { text: typeof SWEDISH }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <div className={styles.stack}>
      <p ref={ref} tabIndex={-1} role="status">
        {text.done}
      </p>
      <Link href="/annonser" className={styles.link}>
        {text.all}
      </Link>
    </div>
  );
}

const WholePage = createContext<(() => void) | null>(null);

/** An ad's page: after a removal from anywhere on it, the receipt stands in its place, with no form left. */
export function AdUntilRemoved({ children }: { children: ReactNode }) {
  const [removed, setRemoved] = useState(false);
  if (removed) return <Receipt text={SWEDISH} />;
  return (
    <WholePage.Provider value={() => setRemoved(true)}>
      {children}
    </WholePage.Provider>
  );
}

/** "Ta bort annonsen", asked once more; the association also says why. */
export function RemoveListing({
  listingId,
  removesAs,
  wanted,
  children,
  text = SWEDISH,
  onRemoved,
  note: warning,
}: {
  listingId: number;
  removesAs: NonNullable<Viewer["removes_as"]>;
  /** A wanted ad has no seller. */
  wanted?: boolean;
  /** The owner's banner around the button: gone with the ad. */
  children?: ReactNode;
  /** For the pages that are read in other languages. */
  text?: typeof SWEDISH;
  onRemoved?: () => void;
  /** Said with the question. */
  note?: string;
}) {
  const replacePage = useContext(WholePage);
  const questionId = useId();
  const [open, setOpen] = useState<boolean | null>(null); // null: never asked
  const [done, setDone] = useState(false);
  const [note, setNote] = useState("");
  const [refused, setRefused] = useState<{
    error: string;
    status?: number;
    field?: string;
  } | null>(null);
  const [pending, startTransition] = useTransition();
  const start = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (open) start.current?.focus();
  }, [open]);

  if (done) return <Receipt text={text} />;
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
              onRemoved?.();
              if (replacePage) replacePage();
              else setDone(true);
            } else setRefused(answer);
          } catch {
            const { status } = await lost();
            setRefused({ status, error: NOT_SENT });
          }
        });
      }}
    >
      <p ref={start} tabIndex={-1} id={questionId} className={styles.h2}>
        {text.question}
      </p>
      {warning && <p>{warning}</p>}
      {removesAs === "forening" && (
        <Field
          id="motivering"
          label="Varför tas annonsen bort?"
          multiline
          hint={`${wanted ? "Annonsören" : "Säljaren"} får motiveringen i ett mejl.`}
          value={note}
          onText={setNote}
          error={noteShown ? refused.error : undefined}
        />
      )}
      {refused &&
        !noteShown &&
        (refused.status === 401 ? (
          <SignedOut text={text.signedOut} link={text.signIn} />
        ) : (
          <p role="alert" className={styles.error}>
            {refused.error}
          </p>
        ))}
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
