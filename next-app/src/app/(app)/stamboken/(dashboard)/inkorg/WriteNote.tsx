"use client";

import { useEffect, useId, useState, useTransition } from "react";
import { useTranslation } from "react-i18next";
import {
  answerKey,
  forgetDraft,
  keepDraft,
  noteKey,
  recallDraft,
} from "@/components/marknad/draft";
import { useMode } from "@/lib/mode-context";
import { addNote } from "./actions";
import type { NoteChoice, Person } from "./lib";
import styles from "./inkorg.module.css";

/**
 * #403: an internal note on the item, by anyone who works its genebank. Never mailed. What is typed stays in the tab
 * until it is saved or cancelled, so that one can look at another case in between (#743). Its handler may ask one of
 * `people` to look at the case, in the same form (#409). `left` is an answer that was never saved, to a question that
 * is over: it can be saved as a note.
 */
export function WriteNote({
  itemId,
  userId,
  choices,
  people = [],
  left,
}: {
  itemId: number;
  userId: number;
  choices: NoteChoice[];
  people?: Person[];
  left?: { question: number; onDone: () => void };
}) {
  const { t } = useTranslation();
  const mode = useMode();
  const key = left
    ? answerKey(userId, mode, itemId, left.question)
    : noteKey(userId, mode, itemId);
  const hint = useId();
  const [form, setForm] = useState<"note" | "ask" | null>(null);
  const [ask, setAsk] = useState("");
  const [text, setText] = useState("");
  const [about, setAbout] = useState("");
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  useEffect(() => {
    const kept = recallDraft<{
      text: string;
      about: string;
      ask?: string | null; // null: not a question
    }>(key);
    if (!kept?.text) return;
    /* eslint-disable react-hooks/set-state-in-effect -- the draft exists only in the browser */
    setText(kept.text);
    setAbout(kept.about ?? "");
    setAsk(kept.ask ?? "");
    setForm(typeof kept.ask === "string" ? "ask" : "note");
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [key]);
  const asking = form === "ask" && people.length > 0;
  // one kept from before may have left the genebank
  const asked = asking ? people.find((p) => String(p.id) === ask) : undefined;
  const draft = { text, about, ask: asking ? ask : null };
  const keep = (changed: Partial<typeof draft>) => {
    const note = { ...draft, ...changed };
    setText(note.text);
    setAbout(note.about);
    setAsk(note.ask ?? "");
    if (note.text.trim()) keepDraft(key, note);
    else forgetDraft(key);
  };
  const close = () => {
    left?.onDone();
    setForm(null);
    setText("");
    setAbout("");
    setAsk("");
    setError("");
  };

  if (!form && left) return null;
  if (!form)
    return (
      <>
        {people.length > 0 && (
          <button
            type="button"
            className="sb-btn sb-btn-secondary"
            onClick={() => setForm("ask")}
          >
            {t("inboxNote.ask")}
          </button>
        )}
        <button
          type="button"
          className="sb-btn sb-btn-secondary"
          onClick={() => setForm("note")}
        >
          {t("inboxNote.write")}
        </button>
      </>
    );
  return (
    <form
      className={styles.ask}
      onSubmit={(e) => {
        e.preventDefault();
        setError("");
        start(async () => {
          // One who leaves the case and comes back before the answer does not find it there to send again, and may
          // have begun a new note, which the answer leaves alone.
          forgetDraft(key);
          const res = await addNote(
            itemId,
            text,
            about,
            mode,
            asked?.id ?? null,
          ).catch(() => null);
          // the form stays on an error, with what was typed
          if (res?.ok) close();
          else {
            if (!recallDraft(key)) keepDraft(key, draft);
            setError(res?.problem.detail ?? t("inboxNote.lost"));
          }
        });
      }}
    >
      {left && <p>{t("inboxNote.over")}</p>}
      {asking && (
        <label className="sb-label">
          {t("inboxNote.who")}
          <select
            className="sb-input"
            value={asked ? ask : ""}
            onChange={(e) => keep({ ask: e.target.value })}
            disabled={pending}
            required
            autoFocus={!text}
            data-tyck-till="ifyllt"
          >
            <option value="">{t("inboxNote.choose")}</option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {asking && <p className={styles.muted}>{t("inboxNote.notified")}</p>}
      <label className="sb-label">
        {t(asking ? "inboxNote.question" : "inboxNote.label")}
        <textarea
          className="sb-input"
          rows={3}
          maxLength={2000}
          value={text}
          onChange={(e) => keep({ text: e.target.value })}
          aria-describedby={hint}
          data-tyck-till="dolj"
          readOnly={pending}
          required
          autoFocus={!text && !asking} // opening a case does not take one to an old draft
        />
      </label>
      <p id={hint} className={styles.muted}>
        {t("inboxNote.hint")} {t("inboxNote.private")}
      </p>
      <fieldset className={styles.noteAbout} disabled={pending}>
        <legend>
          {t(asking ? "inboxNote.questionAbout" : "inboxNote.about")}
        </legend>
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
      {asking && <p className={styles.muted}>{t("inboxNote.asks")}</p>}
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
          data-tyck-till={asked ? "dolj" : undefined}
        >
          {asked
            ? t("inboxNote.askName", { name: asked.name })
            : t(asking ? "inboxNote.ask" : "inboxNote.save")}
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
