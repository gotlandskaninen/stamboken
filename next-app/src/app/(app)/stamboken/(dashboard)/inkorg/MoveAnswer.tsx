"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useTranslation } from "react-i18next";
import { useMode } from "@/lib/mode-context";
import type { ActionResult } from "./actions";
import { moveAnswer, undoMovedAnswer } from "./actions";
import { formatDay } from "@/lib/inkorg";
import {
  namesSender,
  queueStatus,
  senderText,
  type InboxDetail,
  type InboxItem,
} from "./lib";
import styles from "./inkorg.module.css";

/** Runs one of the moves and opens the case where the answer now lies. */
function useMove() {
  const { t } = useTranslation();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const run = (move: () => Promise<ActionResult<InboxItem>>) =>
    start(async () => {
      setError(null);
      const res = await move().catch(() => null);
      if (!res) setError(t("queueDetail.move.unsure"));
      else if (res.ok) router.push(`/stamboken/inkorg/${res.data.id}`);
      else setError(res.problem.detail);
    });
  return { run, pending, error };
}

/**
 * #412: a mail that came in on its own but may be an answer in another case. Who wrote and whom the other case waits
 * for stand side by side, so the click is the handler's own judgement; it can be undone from the message.
 */
export function MoveAnswer({
  item,
  userId,
}: {
  item: InboxDetail;
  userId: number;
}) {
  const { t, i18n } = useTranslation();
  const mode = useMode();
  const { run, pending, error } = useMove();
  const target = item.answer_to;
  if (!target) return null;
  const unknown = !item.sender && !item.member_name;
  const other = (
    <Link
      prefetch={false}
      href={`/stamboken/inkorg/${target.id}`}
      target="_blank"
      rel="noopener"
      className="sb-link"
    >
      {t(target.corrects ? "queueDetail.caseNumber" : "queueDetail.move.case", {
        id: target.id,
      })}
    </Link>
  );
  const move = target.refusal ? (
    <p className={styles.muted}>{target.refusal}</p>
  ) : (
    <>
      <button
        type="button"
        className="sb-btn sb-btn-secondary"
        disabled={pending}
        onClick={() => run(() => moveAnswer(item.id, target.id, mode))}
      >
        {t(
          target.corrects
            ? "queueDetail.move.photoButton"
            : "queueDetail.move.button",
          { id: target.id },
        )}
      </button>
      <p className={styles.muted}>{t("queueDetail.move.what")}</p>
    </>
  );
  // #851: the number on the photo says so, and the handler sees the photo beside it
  if (target.corrects)
    return (
      <section
        className={styles.moveAnswer}
        aria-label={t("queueDetail.move.photoLabel")}
        data-keep
      >
        <p>
          <strong>{other}</strong>{" "}
          {t("queueDetail.move.waitsForPaper", { number: target.corrects })}
        </p>
        {move}
        {error && <p role="alert">{error}</p>}
      </section>
    );
  return (
    <section
      className={styles.moveAnswer}
      aria-label={t("queueDetail.move.label")}
      data-keep
    >
      <p>
        <strong>{t("queueDetail.move.maybe")}</strong> {other}
      </p>
      <dl>
        <dt>{t("queueDetail.move.from")}</dt>
        <dd data-tyck-till="dolj">
          {senderText(item) ?? t("queueDetail.move.unknown")}
          {item.sender_address && senderText(item) !== item.sender_address && (
            <> ({item.sender_address})</>
          )}
          {unknown && item.sender_address && (
            <>
              {" "}
              <strong>{t("queueDetail.move.unknown")}</strong>
            </>
          )}
          {item.sender_authenticated === false && (
            <>
              {" "}
              <strong>{t("queueDetail.unverified")}</strong>
            </>
          )}
        </dd>
        <dt>{t("queueDetail.caseNumber", { id: target.id })}</dt>
        <dd data-tyck-till={namesSender(target) ? "dolj" : undefined}>
          {queueStatus(target, userId, t)},{" "}
          {t("queueDetail.wait.since", {
            since: formatDay(target.state_changed_at, i18n.language),
          })}
        </dd>
        {target.asked?.address && (
          <>
            <dt>{t("queueDetail.move.askedAddress")}</dt>
            <dd data-tyck-till="dolj">{target.asked.address}</dd>
          </>
        )}
        {target.asked?.text && (
          <>
            <dt>{t("queueDetail.move.question")}</dt>
            <dd data-tyck-till="dolj">{target.asked.text}</dd>
          </>
        )}
      </dl>
      {move}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}

/** Under an answer that was moved in: back to the case it came as. */
export function UndoMove({
  itemId,
  eventId,
}: {
  itemId: number;
  eventId: number;
}) {
  const { t } = useTranslation();
  const mode = useMode();
  const { run, pending, error } = useMove();
  return (
    <>
      <button
        type="button"
        className="sb-btn sb-btn-secondary sb-btn-sm"
        disabled={pending}
        onClick={() => run(() => undoMovedAnswer(itemId, eventId, mode))}
      >
        {t("queueDetail.move.undo")}
      </button>
      {error && <p role="alert">{error}</p>}
    </>
  );
}
