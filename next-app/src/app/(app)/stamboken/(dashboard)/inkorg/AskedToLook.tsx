"use client";

import { useEffect, useState, useTransition } from "react";
import { useTranslation } from "react-i18next";
import {
  answerKey,
  forgetDraft,
  keepDraft,
  noteKey,
  recallDraft,
} from "@/components/marknad/draft";
import { useMode } from "@/lib/mode-context";
import { answerColleague } from "./actions";
import { askOf, lastAnswer, type InboxDetail } from "./lib";
import { focusCaseHeading } from "./QueueUndo";
import styles from "./inkorg.module.css";

type Props = { item: InboxDetail; userId: number };

/**
 * #409: what a colleague wants the reader to look at, with the buttons that answer; for the asker, who has not
 * answered; and for both, the last answer.
 */
export function AskedToLook({ item, userId }: Props) {
  const { t } = useTranslation();
  const ask = askOf(item, userId);
  const answer = ask ? null : lastAnswer(item, userId);
  const others = item.asks?.filter(({ to }) => to.id !== userId) ?? [];
  if (!ask && !answer && !others.length) return null;
  return (
    <div className={styles.caseTask}>
      {ask && (
        <>
          <p className={styles.said}>
            <strong>{t("inboxNote.wants", { name: ask.by })}:</strong>{" "}
            <span data-tyck-till="dolj">{ask.text}</span>
          </p>
          <p className={styles.muted}>
            {t("inboxNote.stays", { name: ask.by })}
          </p>
          <Answer
            key={ask.event}
            itemId={item.id}
            userId={userId}
            question={ask.event}
            asker={ask.by}
          />
        </>
      )}
      {answer && (
        <p className={styles.said}>
          <strong>
            {answer.by
              ? t("inboxNote.theyAnswered", { name: answer.by })
              : t("inboxNote.youAnswered", { name: item.assigned_to?.name })}
            :
          </strong>{" "}
          <span data-tyck-till="dolj">{answer.text}</span>
        </p>
      )}
      {others.length > 0 && (
        <p>
          {t(
            item.assigned_to?.id === userId
              ? "inboxNote.waiting"
              : "inboxNote.othersWaiting",
            {
              name: item.assigned_to?.name,
              who: others.map(({ to }) => to.name).join(", "),
            },
          )}
        </p>
      )}
    </div>
  );
}

/** What is typed stays in the tab until it is saved or cancelled, for this question only. */
function Answer({
  itemId,
  userId,
  question,
  asker,
}: {
  itemId: number;
  userId: number;
  question: number;
  asker: string;
}) {
  const { t } = useTranslation();
  const mode = useMode();
  const key = answerKey(userId, mode, itemId, question);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  useEffect(() => {
    const kept = recallDraft<{ text: string }>(key);
    if (!kept?.text) return;
    /* eslint-disable react-hooks/set-state-in-effect -- the draft exists only in the browser */
    setText(kept.text);
    setOpen(true);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [key]);
  const send = (answer: string) => {
    setError("");
    start(async () => {
      forgetDraft(key); // as WriteNote
      const res = await answerColleague(itemId, question, answer, mode);
      if (res.ok) return focusCaseHeading(); // the question and its buttons are gone
      setError(res.problem.detail);
      if (!open) return;
      // the question is over, and this form with it: the text goes on in the note's
      if (res.problem.status === 409) {
        if (!recallDraft(noteKey(userId, mode, itemId)))
          keepDraft(noteKey(userId, mode, itemId), {
            text: answer,
            about: "",
            ask: null,
            why: res.problem.detail,
          });
      } else if (!recallDraft(key)) keepDraft(key, { text: answer });
    });
  };
  const problem = error && (
    <p role="alert" className={styles.error}>
      {error}
    </p>
  );
  if (!open)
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
            onClick={() => send(t("inboxNote.looked"))}
          >
            {t("inboxNote.haveLooked")}
          </button>
        </div>
      </>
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
        {t("inboxNote.answerTo", { name: asker })}
        <textarea
          className="sb-input"
          rows={3}
          maxLength={2000}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            if (e.target.value.trim()) keepDraft(key, { text: e.target.value });
            else forgetDraft(key);
          }}
          aria-describedby={`answer-hint-${itemId}`}
          data-tyck-till="dolj"
          readOnly={pending}
          required
          autoFocus={!text} // opening a case does not take one to an old draft
        />
      </label>
      <p id={`answer-hint-${itemId}`} className={styles.muted}>
        {t("inboxNote.hint")} {t("inboxNote.answerPrivate")}
      </p>
      {problem}
      <div className={styles.row}>
        <button type="submit" className="sb-btn" disabled={pending}>
          {t("inboxNote.saveAnswer")}
        </button>
        <button
          type="button"
          className="sb-btn sb-btn-ghost"
          onClick={() => {
            forgetDraft(key);
            setText("");
            setError("");
            setOpen(false);
          }}
        >
          {t("inboxNote.cancel")}
        </button>
      </div>
    </form>
  );
}
