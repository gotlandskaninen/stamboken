"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { commentOnUpload } from "./ny/actions";
import { useMode } from "@/lib/mode-context";
import styles from "./inskick.module.css";

/** Lägg till kommentar på ett öppet inskick (#528): text, inga filer. */
export function CommentForm({ itemId }: { itemId: number }) {
  const env = useMode();
  const router = useRouter();
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const id = `kommentar-${itemId}`;

  const send = () =>
    start(async () => {
      const res = await commentOnUpload(itemId, text, env);
      if (res.ok) {
        setText("");
        setError(null);
        router.refresh();
      } else setError(res.error);
    });

  return (
    <div className={styles.comment}>
      <label className="sb-label" htmlFor={id}>
        Lägg till kommentar
      </label>
      <textarea
        id={id}
        className="sb-input"
        rows={3}
        maxLength={2000}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      {error && (
        <p role="alert" className="sb-meta">
          {error}
        </p>
      )}
      <button
        type="button"
        className={`sb-btn ${styles.bigBtn}`}
        disabled={pending || !text.trim()}
        onClick={send}
      >
        Skicka kommentar
      </button>
    </div>
  );
}
