"use client";

import { useEffect, useState, useTransition, type ReactNode } from "react";
import HelpTooltip from "@/components/genetics/HelpTooltip";
import { useMode } from "@/lib/mode-context";
import type { Rect } from "../lib";
import { askBreeder, type AskTo } from "./ask";
import styles from "../inkorg.module.css";

/**
 * "Svara avsändaren", "Fråga uppfödaren" and "Fråga genbanksansvarig": a
 * question by mail to the item's sender (`replyTo`, who the API says gets it,
 * null when nobody can), to the holder of a herd the handler chooses (filled
 * in with `breederHerd`, the shown document's breeder_herd, when it can be
 * told), or to the genebank's other managers (`managers`, when the item has a
 * genebank). They answer by replying. The form says who gets the mail before
 * it goes, never an address. With "Bifoga utsnitt" a frame lies on the photo (the caller
 * draws it with the photo's rectangle editor) and its part of the photo goes
 * along. `crop` is the frame in the document's saved rotation, as the API
 * takes it, and `turn` that rotation and the straighten it was drawn in.
 * With `draft` (#617) the form starts open to the breeder with the text filled in; `onClose` is told when it
 * is closed, by Avbryt or a sent question.
 */
export function AskBreeder({
  itemId,
  replyTo,
  breederHerd,
  managers,
  documentId,
  crop,
  turn,
  onFrame,
  draft,
  onClose,
}: {
  itemId: number;
  replyTo: string | null;
  breederHerd: string | null;
  managers: boolean;
  documentId: number | null;
  crop: Rect | null;
  turn: { rotation: number; straighten: number } | null;
  onFrame: (on: boolean) => void;
  draft?: string;
  onClose?: () => void;
}) {
  const env = useMode();
  const [to, setTo] = useState<AskTo | null>(draft ? "innehavaren" : null);
  const [text, setText] = useState(draft ?? "");
  // null: the field shows the suggestion, and follows it while the handler has not typed.
  const [herd, setHerd] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  // A form closed by its caller (a choice made, the lock gone) leaves no frame on the photo.
  useEffect(
    () => {
      if (draft) onFrame(false); // a new question starts without the other form's part of the photo
      return () => {
        if (draft) onFrame(false);
      };
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const close = () => {
    setTo(null);
    setText("");
    setError(null);
    onFrame(false);
    onClose?.();
  };

  const label: Record<AskTo, string> = {
    avsandaren: "Svara avsändaren",
    innehavaren: breederHerd
      ? `Fråga uppfödaren (${breederHerd})`
      : "Fråga uppfödaren",
    genbanksansvarig: "Fråga genbanksansvarig",
  };
  const tip: Record<AskTo, string> = {
    avsandaren: "Ett mejl till den som skickade in. Svaret hamnar i ärendet.",
    innehavaren:
      "Ett mejl till innehavaren av besättningen du väljer. Svaret hamnar i ärendet.",
    genbanksansvarig:
      "Ett mejl till genbankens andra genbanksansvariga. Svaret hamnar i ärendet.",
  };
  const choices: AskTo[] = [
    ...(replyTo ? (["avsandaren"] as const) : []),
    "innehavaren",
    ...(managers ? (["genbanksansvarig"] as const) : []),
  ];
  const shown = herd ?? breederHerd ?? "";
  const chosen = shown.trim().toUpperCase();
  const goesTo: Record<AskTo, ReactNode> = {
    avsandaren: (
      <>
        Mejlet går till <span data-tyck-till="dolj">{replyTo}</span>. Svaret
        hamnar här.
      </>
    ),
    innehavaren: chosen ? (
      <>
        Frågan går per mejl till innehavaren av{" "}
        <span data-tyck-till="dolj">{chosen}</span>. Svaret hamnar här.
      </>
    ) : (
      "Skriv besättningen som ska få frågan."
    ),
    genbanksansvarig:
      "Frågan går per mejl till genbankens andra genbanksansvariga. Svaret hamnar här.",
  };

  if (!to)
    return (
      <div className={styles.row}>
        {choices.map((choice) => (
          <HelpTooltip
            key={choice}
            tooltip={tip[choice]}
            label={`Vad gör ${label[choice]}?`}
          >
            <button
              type="button"
              className="sb-btn sb-btn-secondary sb-btn-sm"
              aria-expanded={false}
              onClick={() => {
                setHerd(null);
                setTo(choice);
              }}
            >
              {label[choice]}
            </button>
          </HelpTooltip>
        ))}
      </div>
    );

  return (
    <form
      className={styles.ask}
      aria-label={to === "innehavaren" ? "Fråga uppfödaren" : label[to]}
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const part =
            crop && turn && documentId !== null
              ? { document: documentId, crop, ...turn }
              : null;
          const res = await askBreeder(
            itemId,
            text,
            env,
            part,
            to,
            to === "innehavaren" ? chosen : null,
          );
          if (res.ok) close();
          else setError(res.problem.detail);
        });
      }}
    >
      {to === "innehavaren" && (
        <label className="sb-label">
          Besättning
          <input
            className="sb-input"
            value={shown}
            onChange={(e) => setHerd(e.target.value)}
            maxLength={20}
            required
          />
        </label>
      )}
      <label className="sb-label">
        {goesTo[to]}
        <textarea
          className="sb-input"
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={4}
          maxLength={2000}
          required
          autoFocus
        />
      </label>
      {documentId !== null && (
        <label className={styles.check}>
          <input
            type="checkbox"
            checked={crop !== null}
            onChange={(e) => onFrame(e.target.checked)}
          />
          Bifoga utsnitt
        </label>
      )}
      {crop && (
        <p className={styles.muted}>
          {draft
            ? "Dra ramen på fotot runt raderna som skiljer. Säljare och köpare ska inte med."
            : "Dra ramen på fotot runt det som frågan gäller."}
        </p>
      )}
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
      <div className={styles.row}>
        <button type="submit" className="sb-btn sb-btn-sm" disabled={pending}>
          Skicka
        </button>
        <button
          type="button"
          className="sb-btn sb-btn-ghost sb-btn-sm"
          onClick={close}
        >
          Avbryt
        </button>
      </div>
    </form>
  );
}
