"use client";

import { useEffect, useState, useTransition } from "react";
import { useTranslation } from "react-i18next";
import {
  forgetDraft,
  keepDraft,
  noteKey,
  recallDraft,
} from "@/components/marknad/draft";
import { useMode } from "@/lib/mode-context";
import { addNote } from "./actions";
import type { NoteChoice } from "./lib";
import styles from "./inkorg.module.css";

/**
 * #403: an internal note on the item, by anyone who works its genebank. Never mailed. What is typed stays in the tab
 * until it is saved or cancelled, so that one can look at another case in between (#743).
 */
export function WriteNote({
  itemId,
  userId,
  choices,
}: {
  itemId: number;
  userId: number;
  choices: NoteChoice[];
}) {
  const { t } = useTranslation();
  const mode = useMode();
  const key = noteKey(userId, mode, itemId);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [about, setAbout] = useState("");
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  useEffect(() => {
    const kept = recallDraft<{ text: string; about: string }>(key);
    if (!kept?.text) return;
    /* eslint-disable react-hooks/set-state-in-effect -- the draft exists only in the browser */
    setText(kept.text);
    setAbout(kept.about ?? "");
    setOpen(true);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [key]);
  const keep = (text: string, about: string) => {
    setText(text);
    setAbout(about);
    if (text.trim()) keepDraft(key, { text, about });
    else forgetDraft(key);
  };
  const close = () => {
    setOpen(false);
    setText("");
    setAbout("");
    setError("");
  };

  if (!open)
    return (
      <p className={styles.noteButton}>
        <button
          type="button"
          className="sb-btn sb-btn-secondary"
          onClick={() => setOpen(true)}
        >
          {t("inboxNote.write")}
        </button>
      </p>
    );
  return (
    <form
      className={`${styles.ask} ${styles.noteForm}`}
      onSubmit={(e) => {
        e.preventDefault();
        setError("");
        start(async () => {
          // One who leaves the case and comes back before the answer does not find it there to send again, and may
          // have begun a new note, which the answer leaves alone.
          forgetDraft(key);
          const res = await addNote(itemId, text, about, mode);
          // the form stays on an error, with what was typed
          if (res.ok) close();
          else {
            if (!recallDraft(key)) keepDraft(key, { text, about });
            setError(res.problem.detail);
          }
        });
      }}
    >
      <label className="sb-label">
        {t("inboxNote.label")}
        <textarea
          className="sb-input"
          rows={3}
          maxLength={2000}
          value={text}
          onChange={(e) => keep(e.target.value, about)}
          aria-describedby={`note-hint-${itemId}`}
          data-tyck-till="dolj"
          readOnly={pending}
          required
          autoFocus={!text} // opening a case does not take one to an old draft
        />
      </label>
      <p id={`note-hint-${itemId}`} className={styles.muted}>
        {t("inboxNote.hint")} {t("inboxNote.private")}
      </p>
      <fieldset className={styles.noteAbout} disabled={pending}>
        <legend>{t("inboxNote.about")}</legend>
        {choices.map((c) => (
          <label key={c.about}>
            <input
              type="radio"
              name={`note-about-${itemId}`}
              value={c.about}
              checked={about === c.about}
              onChange={() => keep(text, c.about)}
              required
            />
            {t(`inboxNote.choice.${c.about}`, { herd: c.herd })}
          </label>
        ))}
      </fieldset>
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
      <div className={styles.row}>
        <button
          type="submit"
          className="sb-btn sb-btn-secondary"
          disabled={pending}
        >
          {t("inboxNote.save")}
        </button>
        <button
          type="button"
          className="sb-btn sb-btn-secondary"
          onClick={() => {
            forgetDraft(key);
            close();
          }}
        >
          {t("inboxNote.cancel")}
        </button>
      </div>
    </form>
  );
}
