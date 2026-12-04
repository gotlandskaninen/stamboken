"use client";

import { useState, useTransition } from "react";
import type { Rect } from "../lib";
import { askBreeder, type AskTo } from "./ask";
import styles from "../inkorg.module.css";

/**
 * "Svara avsändaren" and "Fråga uppfödaren": a question by mail to the item's
 * sender (`replyTo`, who the API says gets it, null when nobody can) or to the
 * breeder of the rabbit on the document shown, the holder of `breeder.herd`
 * (the document's breeder_herd, null when it cannot be told), who answers by
 * replying. The form says who gets the mail
 * before it goes. With "Bifoga utsnitt" a frame lies on the photo (the caller
 * draws it with the photo's rectangle editor) and its part of the photo goes
 * along. `crop` is the frame in the document's saved rotation, as the API
 * takes it, and `turn` that rotation and the straighten it was drawn in.
 */
export function AskBreeder({
  itemId,
  replyTo,
  breeder,
  documentId,
  crop,
  turn,
  onFrame,
}: {
  itemId: number;
  replyTo: string | null;
  breeder: { document: number; herd: string } | null;
  documentId: number | null;
  crop: Rect | null;
  turn: { rotation: number; straighten: number } | null;
  onFrame: (on: boolean) => void;
}) {
  const [to, setTo] = useState<AskTo | null>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const close = () => {
    setTo(null);
    setText("");
    setError(null);
    onFrame(false);
  };

  const label: Record<AskTo, string> = {
    avsandaren: "Svara avsändaren",
    innehavaren: `Fråga uppfödaren (${breeder?.herd})`,
  };
  const choices = [
    ...(replyTo ? (["avsandaren"] as const) : []),
    ...(breeder ? (["innehavaren"] as const) : []),
  ];
  if (!choices.length) return null;

  if (!to)
    return (
      <div className={styles.row}>
        {choices.map((choice) => (
          <button
            key={choice}
            type="button"
            className="sb-btn sb-btn-secondary sb-btn-sm"
            aria-expanded={false}
            onClick={() => setTo(choice)}
          >
            {label[choice]}
          </button>
        ))}
      </div>
    );

  return (
    <form
      className={styles.ask}
      aria-label={label[to]}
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
            part,
            to,
            to === "innehavaren" ? (breeder?.document ?? null) : null,
          );
          if (res.ok) close();
          else setError(res.problem.detail);
        });
      }}
    >
      <label className="sb-label">
        {to === "avsandaren"
          ? `Mejlet går till ${replyTo}. Svaret hamnar här.`
          : `Frågan går per mejl till uppfödaren, innehavaren av ${breeder?.herd}. Svaret hamnar här.`}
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
          Dra ramen på fotot runt det som frågan gäller.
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
