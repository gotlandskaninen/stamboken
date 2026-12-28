"use client";

import { useEffect, useState, useTransition } from "react";
import { useTranslation } from "react-i18next";
import {
  answerDrafts,
  answerKey,
  forgetDraft,
  keepDraft,
  recallDraft,
} from "@/components/marknad/draft";
import { useMode } from "@/lib/mode-context";
import { answerColleague } from "./actions";
import { askOf, lastAnswer, type InboxDetail } from "./lib";
import { focusCaseHeading } from "./QueueUndo";
import { WriteNote } from "./WriteNote";
import styles from "./inkorg.module.css";

type Props = { item: InboxDetail; userId: number };

/**
 * #409: what a colleague wants the reader to look at, with the buttons that answer; for the asker, who has not
 * answered; and for both, the last answer. An answer the reader had begun when the question ended is kept, to be saved
 * as a note.
 */
export function AskedToLook({ item, userId }: Props) {
  const { t } = useTranslation();
  const ask = askOf(item, userId);
  const answer = ask ? null : lastAnswer(item, userId);
  const others = item.asks?.filter(({ to }) => to.id !== userId) ?? [];
  const mode = useMode();
  const [over, setOver] = useState(false);
  const [left, setLeft] = useState<number[]>([]);
  useEffect(() => {
    // still in the tab: just saved, or saved when the connection was lost before the reply
    const saved = (question: number) =>
      item.events.some(
        (e) =>
          e.detail?.answers === question &&
          e.user?.id === userId &&
          String(e.detail.anteckning ?? "").trim() ===
            recallDraft<{ text: string }>(
              answerKey(userId, mode, item.id, question),
            )?.text?.trim(),
      );
    for (const question of answerDrafts(userId, mode, item.id).filter(saved))
      forgetDraft(answerKey(userId, mode, item.id, question));
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the drafts exist only in the browser
    setLeft(
      answerDrafts(userId, mode, item.id).filter(
        (question) => question !== askOf(item, userId)?.event,
      ),
    );
  }, [item, userId, mode]);
  const choices = item.note_choices;
  const unsent = choices ? left : [];
  if (!ask && !answer && !others.length && !over && !unsent.length) return null;
  return (
    <div className={styles.caseTask}>
      {/* not above a question that does apply */}
      {over && !ask && !answer && <p role="status">{t("inboxNote.ended")}</p>}
      {choices &&
        unsent.map((question) => (
          <WriteNote
            key={question}
            itemId={item.id}
            userId={userId}
            choices={choices}
            left={{
              question,
              onDone: () => setLeft((all) => all.filter((q) => q !== question)),
            }}
          />
        ))}
      {ask && (
        <>
          <p className={styles.said} data-tyck-till="dolj">
            <strong>{t("inboxNote.wants", { name: ask.by })}:</strong>{" "}
            {ask.text}
          </p>
          <p className={styles.muted} data-tyck-till="dolj">
            {t("inboxNote.stays", { name: ask.by })}
          </p>
          <Answer
            key={ask.event}
            itemId={item.id}
            userId={userId}
            question={ask.event}
            asker={ask.by}
            onOver={() => setOver(true)}
          />
        </>
      )}
      {answer && (
        <p className={styles.said} data-tyck-till="dolj">
          <strong>
            {answer.by
              ? t("inboxNote.theyAnswered", { name: answer.by })
              : t("inboxNote.youAnswered", { name: item.assigned_to?.name })}
            :
          </strong>{" "}
          {answer.text}
        </p>
      )}
      {others.length > 0 && (
        <p data-tyck-till="dolj">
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
  onOver,
}: {
  itemId: number;
  userId: number;
  question: number;
  asker: string;
  onOver: () => void;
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
      const res = await answerColleague(itemId, question, answer, mode).catch(
        () => null,
      );
      // the question and its buttons are gone, and with them the draft: until then it is kept
      if (res?.ok) {
        // one who left and came back meanwhile may have written on
        if (recallDraft<{ text: string }>(key)?.text === answer)
          forgetDraft(key);
        return focusCaseHeading();
      }
      // this form goes with the question that is over; AskedToLook says so, and keeps what was typed
      if (res?.problem.status === 409 && !open) onOver();
      setError(res?.problem.detail ?? t("inboxNote.lost"));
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
            data-tyck-till="dolj"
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
        <span data-tyck-till="dolj">
          {t("inboxNote.answerTo", { name: asker })}
        </span>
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
