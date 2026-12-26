"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";
import {
  endByLink,
  extendByLink,
  lookUpLink,
} from "@/app/(app)/(public)/annonser/actions";
import { takeToken } from "@/app/(app)/(public)/kopare/ta-bort/EraseBuyer";
import { type Answer, dayText, NOT_SENT } from "@/lib/marknad";
import styles from "./marknad.module.css";

type Looked = Awaited<ReturnType<typeof lookUpLink>>;
type State =
  | Extract<Looked, { ok: true }>
  | { done: "extended"; id: number; expiresAt: string }
  | { done: "removed" }
  | { done: "gone"; error: string }
  | { done: "no-token" }
  | null;

/** The page behind the reminder's link. Opening it only reads: mail filters open links. */
export function LinkActions() {
  const token = useRef<string | null>(null);
  const looked = useRef(false);
  const [state, setState] = useState<State>(null);
  const [asking, setAsking] = useState<boolean | null>(null); // null: never asked
  const question = useRef<HTMLParagraphElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const receipt = useRef<HTMLDivElement>(null);

  // a refusal ends the page only when the link itself is gone
  function refuse(answer: Extract<Answer, { ok: false }>) {
    if (answer.status === 404) setState({ done: "gone", error: answer.error });
    else setError(answer.error);
  }

  function run(action: (token: string) => Promise<void>) {
    setError(null);
    startTransition(async () => {
      try {
        await action(token.current!);
      } catch {
        setError(NOT_SENT);
      }
    });
  }

  const lookUp = () =>
    run(async (found) => {
      const answer = await lookUpLink(found);
      if (answer.ok) setState(answer);
      else refuse(answer);
    });

  useEffect(() => {
    // once: Strict Mode runs the effect twice, and the second finds the fragment gone
    if (looked.current) return;
    looked.current = true;
    token.current = takeToken(window.location, window.history);
    if (token.current) lookUp();
    else setState({ done: "no-token" });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (state && "done" in state) receipt.current?.focus();
  }, [state]);
  useEffect(() => {
    if (asking) question.current?.focus();
  }, [asking]);

  const problem = error && (
    <p role="alert" className={styles.error}>
      {error}
    </p>
  );

  if (!state)
    return error ? (
      <>
        {problem}
        <button
          type="button"
          className={`sb-btn sb-btn-secondary ${styles.button}`}
          disabled={pending}
          onClick={lookUp}
        >
          Försök igen
        </button>
      </>
    ) : (
      <p role="status">Hämtar annonsen…</p>
    );

  if ("done" in state)
    return (
      <div ref={receipt} tabIndex={-1} className={styles.stack}>
        {state.done === "no-token" && (
          <p>Öppna länken i mejlet för att förlänga annonsen.</p>
        )}
        {state.done === "gone" && <p>{state.error}</p>}
        {state.done === "removed" && <p>Annonsen är borttagen.</p>}
        {state.done === "extended" && (
          <>
            <p>
              <b>Annonsen är förlängd.</b>
            </p>
            <p>Den ligger nu uppe till {dayText(state.expiresAt)}.</p>
            <Link href={`/annonser/${state.id}`} className={styles.link}>
              Se annonsen
            </Link>
          </>
        )}
      </div>
    );

  return (
    <div className={`${styles.stack} ${styles.panel}`}>
      <h2 className={styles.h2}>{state.title}</h2>
      {/* the link works for a while after the end date */}
      <p>
        Annonsen {new Date(state.expires_at) < new Date() ? "låg" : "ligger"}{" "}
        uppe till {dayText(state.expires_at)}.
      </p>
      {state.reason && <p>{state.reason}</p>}
      {problem}
      {asking ? (
        <>
          <p ref={question} tabIndex={-1} className={styles.label}>
            Ta bort annonsen? Det går inte att ångra.
          </p>
          <button
            type="button"
            className={`sb-btn ${styles.button} ${styles.remove}`}
            disabled={pending}
            onClick={() =>
              run(async (found) => {
                const answer = await endByLink(found);
                if (answer.ok) setState({ done: "removed" });
                else refuse(answer);
              })
            }
          >
            Ta bort annonsen
          </button>
          <button
            type="button"
            className={`sb-btn sb-btn-ghost ${styles.button}`}
            onClick={() => setAsking(false)}
          >
            Avbryt
          </button>
        </>
      ) : (
        <>
          {state.may_extend && (
            <button
              type="button"
              className={`sb-btn ${styles.button}`}
              disabled={pending}
              onClick={() =>
                run(async (found) => {
                  const answer = await extendByLink(found);
                  if (answer.ok)
                    setState({
                      done: "extended",
                      id: state.id,
                      expiresAt: answer.expires_at,
                    });
                  else refuse(answer);
                })
              }
            >
              Förläng 90 dagar
            </button>
          )}
          <button
            type="button"
            className={`sb-btn sb-btn-secondary ${styles.button} ${styles.removeAsk}`}
            onClick={() => setAsking(true)}
            autoFocus={asking === false} // back from Avbryt
          >
            Ta bort annonsen
          </button>
        </>
      )}
    </div>
  );
}
