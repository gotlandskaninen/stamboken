"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";
import {
  endByLink,
  extendByLink,
  lookUpLink,
} from "@/app/(app)/(public)/annonser/actions";
import { type Answer, dayText, NOT_SENT } from "@/lib/marknad";
import { takeToken } from "@/lib/takeToken";
import styles from "./marknad.module.css";

type Looked = Awaited<ReturnType<typeof lookUpLink>>;
type State =
  | Extract<Looked, { ok: true }>
  | { done: "extended"; id: number; expiresAt: string }
  | { done: "removed" }
  | { done: "gone"; error: string; id?: number }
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
  function refuse(answer: Extract<Answer, { ok: false }>, id?: number) {
    if (answer.status === 404)
      setState({ done: "gone", error: answer.error, id });
    else setError(answer.error);
  }

  /** `action` with the link's token; what answers for a link that another has replaced is dropped. */
  function run<T>(
    action: (token: string) => Promise<T>,
    then: (answer: T) => void,
  ) {
    const used = token.current!;
    setError(null);
    startTransition(async () => {
      try {
        const answer = await action(used);
        if (token.current === used) then(answer);
      } catch {
        if (token.current === used) setError(NOT_SENT);
      }
    });
  }

  const lookUp = () =>
    run(lookUpLink, (answer) => {
      if (answer.ok) setState(answer);
      else refuse(answer);
    });

  useEffect(() => {
    function take() {
      const found = takeToken(window.location, window.history);
      if (!found) return false;
      token.current = found;
      setState(null);
      setAsking(null);
      lookUp();
      return true;
    }
    // once: Strict Mode runs the effect twice, and the second finds the fragment gone
    if (!looked.current) {
      looked.current = true;
      if (!take()) setState({ done: "no-token" });
    }
    // another link from a mail in the same tab changes only the fragment: no page load
    window.addEventListener("hashchange", take);
    return () => window.removeEventListener("hashchange", take);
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
        {state.done === "gone" && (
          <>
            <p>{state.error}</p>
            <Link
              href={state.id ? `/annonser/${state.id}` : "/annonser"}
              className={styles.link}
            >
              {state.id ? "Se annonsen" : "Alla annonser"}
            </Link>
          </>
        )}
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
      {/* what stops the extension is mended in the form */}
      {(!state.may_extend || error) && (
        <Link href={`/stamboken/annonser/${state.id}`} className={styles.link}>
          Ändra annonsen
        </Link>
      )}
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
              run(endByLink, (answer) => {
                if (answer.ok) setState({ done: "removed" });
                else refuse(answer, state.id);
              })
            }
          >
            Ta bort annonsen
          </button>
          <button
            type="button"
            className={`sb-btn sb-btn-ghost ${styles.button}`}
            disabled={pending}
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
                run(extendByLink, (answer) => {
                  if (answer.ok)
                    setState({
                      done: "extended",
                      id: state.id,
                      expiresAt: answer.expires_at,
                    });
                  else refuse(answer, state.id);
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
