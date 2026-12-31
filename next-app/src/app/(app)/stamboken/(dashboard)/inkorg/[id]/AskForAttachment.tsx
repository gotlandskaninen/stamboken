"use client";

import { useEffect, useState, useTransition } from "react";
import { useMode } from "@/lib/mode-context";
import { useTranslation } from "react-i18next";
import {
  caseKey,
  forgetDraft,
  keepDraft,
  recallDraft,
} from "@/components/marknad/draft";
import { changeState } from "../actions";
import styles from "../inkorg.module.css";

export function AskForAttachment({
  itemId,
  userId,
}: {
  itemId: number;
  userId: number;
}) {
  const { t } = useTranslation();
  const env = useMode();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [recalled, setRecalled] = useState(false);
  const [pending, start] = useTransition();
  const key = caseKey(userId, env, itemId, "bilaga");
  useEffect(() => {
    const kept = recallDraft<{ note: string }>(key);
    if (!kept?.note) return;
    /* eslint-disable react-hooks/set-state-in-effect -- the draft exists only in the browser */
    setNote(kept.note);
    setRecalled(true);
    setOpen(true);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [key]);

  if (!open)
    return (
      <button
        type="button"
        className="sb-btn sb-btn-secondary"
        onClick={() => {
          setNote(t("queueDetail.requestNote"));
          setRecalled(false);
          setError(null);
          setOpen(true);
        }}
      >
        {t("queueDetail.request")}
      </button>
    );

  return (
    <form
      className={styles.ask}
      onSubmit={(event) => {
        event.preventDefault();
        setError(null);
        start(async () => {
          // as in WriteNote: not there to send again before the answer, which leaves a newer text alone
          forgetDraft(key);
          const result = await changeState(itemId, "ofullstandig", env, {
            note: note.trim(),
          }).catch(() => null);
          if (result?.ok) setOpen(false);
          else {
            if (!recallDraft(key)) keepDraft(key, { note });
            setError(result?.problem.detail ?? t("inboxNote.lost"));
          }
        });
      }}
    >
      <label className="sb-label">
        {t("queueDetail.messageToSender")}
        <textarea
          className="sb-input"
          rows={3}
          maxLength={2000}
          value={note}
          onChange={(event) => {
            setNote(event.target.value);
            keepDraft(key, { note: event.target.value });
          }}
          readOnly={pending}
          autoFocus={!recalled}
          required
        />
      </label>
      <p className={styles.muted}>{t("queueDetail.requestEffect")}</p>
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
      <div className={styles.row}>
        <button
          type="submit"
          className="sb-btn"
          disabled={pending || !note.trim()}
        >
          {t("queueDetail.send")}
        </button>
        <button
          type="button"
          className="sb-btn sb-btn-secondary"
          disabled={pending}
          onClick={() => {
            forgetDraft(key);
            setOpen(false);
          }}
        >
          {t("common.cancel")}
        </button>
      </div>
    </form>
  );
}
