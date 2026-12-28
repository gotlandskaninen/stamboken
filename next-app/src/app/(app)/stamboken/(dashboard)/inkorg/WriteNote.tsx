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
import type { NoteChoice, Person } from "./lib";
import { focusCaseHeading } from "./QueueUndo";
import styles from "./inkorg.module.css";

/**
 * #403: an internal note on the item, by anyone who works its genebank. Never mailed. What is typed stays in the tab
 * until it is saved or cancelled, so that one can look at another case in between (#743). Its handler may ask one of
 * `people` to look at the case; `asker` is the colleague who has asked the reader, whose note is then the answer (#409).
 */
export function WriteNote({
  itemId,
  userId,
  choices,
  people = [],
  asker = null,
}: {
  itemId: number;
  userId: number;
  choices: NoteChoice[];
  people?: Person[];
  asker?: string | null;
}) {
  const { t } = useTranslation();
  const mode = useMode();
  const key = noteKey(userId, mode, itemId);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [about, setAbout] = useState("");
  const [ask, setAsk] = useState("");
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  useEffect(() => {
    const kept = recallDraft<{ text: string; about: string; ask?: string }>(
      key,
    );
    if (!kept?.text) return;
    /* eslint-disable react-hooks/set-state-in-effect -- the draft exists only in the browser */
    setText(kept.text);
    setAbout(kept.about ?? "");
    setAsk(kept.ask ?? "");
    setOpen(true);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [key]);
  const keep = (changed: { text?: string; about?: string; ask?: string }) => {
    const note = { text, about, ask, ...changed };
    setText(note.text);
    setAbout(note.about);
    setAsk(note.ask);
    if (note.text.trim()) keepDraft(key, note);
    else forgetDraft(key);
  };
  const close = () => {
    setOpen(false);
    setText("");
    setAbout("");
    setAsk("");
    setError("");
  };
  // one kept from before may have left the genebank
  const asked = people.find((p) => String(p.id) === ask);
  const send = (text: string) => {
    setError("");
    start(async () => {
      // One who leaves the case and comes back before the answer does not find it there to send again, and may
      // have begun a new note, which the answer leaves alone.
      forgetDraft(key);
      const res = await (asker
        ? addNote(itemId, text, null, mode)
        : addNote(itemId, text, about, mode, asked?.id ?? null));
      // the form stays on an error, with what was typed
      if (res.ok) {
        close();
        if (asker) focusCaseHeading(); // the question and its buttons are gone
      } else {
        if (open && !recallDraft(key)) keepDraft(key, { text, about, ask });
        setError(res.problem.detail);
      }
    });
  };
  const problem = error && (
    <p role="alert" className={styles.error}>
      {error}
    </p>
  );

  if (!open && asker)
    return (
      <>
        {problem}
        <div className={styles.row}>
          <button
            type="button"
            className="sb-btn"
            disabled={pending}
            onClick={() => setOpen(true)}
          >
            {t("inboxNote.answer", { name: asker })}
          </button>
          <button
            type="button"
            className="sb-btn sb-btn-secondary"
            disabled={pending}
            onClick={() => send(t("inboxNote.nothing"))}
          >
            {t("inboxNote.noAnswer")}
          </button>
        </div>
      </>
    );
  if (!open)
    return (
      <button
        type="button"
        className="sb-btn sb-btn-secondary"
        onClick={() => setOpen(true)}
      >
        {t("inboxNote.write")}
      </button>
    );
  return (
    <form
      className={styles.ask}
      onSubmit={(e) => {
        e.preventDefault();
        send(text);
      }}
    >
      <label className="sb-label">
        {asker
          ? t("inboxNote.answerTo", { name: asker })
          : t("inboxNote.label")}
        <textarea
          className="sb-input"
          rows={3}
          maxLength={2000}
          value={text}
          onChange={(e) => keep({ text: e.target.value })}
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
      {!asker && (
        <fieldset className={styles.noteAbout} disabled={pending}>
          <legend>{t("inboxNote.about")}</legend>
          {choices.map((c) => (
            <label key={c.about}>
              <input
                type="radio"
                name={`note-about-${itemId}`}
                value={c.about}
                checked={about === c.about}
                onChange={() => keep({ about: c.about })}
                required
              />
              {t(`inboxNote.choice.${c.about}`, { herd: c.herd })}
            </label>
          ))}
        </fieldset>
      )}
      {people.length > 0 && !asker && (
        <label className="sb-label">
          {t("inboxNote.ask")}
          <select
            className="sb-input"
            value={asked ? ask : ""}
            onChange={(e) => keep({ ask: e.target.value })}
            disabled={pending}
          >
            <option value="">{t("inboxNote.nobody")}</option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {asked && (
        <p className={styles.muted}>
          {t("inboxNote.asks", { name: asked.name })}
        </p>
      )}
      {problem}
      <div className={styles.row}>
        <button
          type="submit"
          className={asker ? "sb-btn" : "sb-btn sb-btn-secondary"}
          disabled={pending}
        >
          {t(asker ? "inboxNote.saveAnswer" : "inboxNote.save")}
        </button>
        <button
          type="button"
          className="sb-btn sb-btn-ghost"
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
