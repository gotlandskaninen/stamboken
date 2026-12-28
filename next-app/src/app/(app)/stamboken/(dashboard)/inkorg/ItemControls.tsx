"use client";

import { useMode } from "@/lib/mode-context";
import { useTranslation } from "react-i18next";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { releaseItem, resumeItem, takeItem } from "./actions";
import { focusCaseHeading, QueueUndoStatus, useQueueUndo } from "./QueueUndo";
import {
  caseSort,
  itemActions,
  lacksRole,
  shownAssignment,
  OPEN_STATES,
  type InboxItem,
  type QueueUser,
} from "./lib";
import styles from "./inkorg.module.css";

export function ItemControls({
  item,
  user,
  myGenebanks,
  plain = false,
}: {
  item: Pick<
    InboxItem,
    | "id"
    | "assigned_to"
    | "assigned_at"
    | "genebank_id"
    | "state"
    | "state_changed_at"
  > &
    Partial<Pick<InboxItem, "ref_type" | "rabbit_number">>;
  user: QueueUser;
  myGenebanks: number[] | null;
  /** The filled button is another's. */
  plain?: boolean;
}) {
  const { t } = useTranslation();
  const env = useMode();
  const router = useRouter();
  const { offerUndo } = useQueueUndo();
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  const href = `/stamboken/inkorg/${item.id}`;
  const actions = itemActions(item, user, myGenebanks);
  const mine = item.assigned_to?.id === user.id;
  // #697: one filled button, the step. A photo check's step is here, as it takes the item; another case's step is
  // CaseTask's, and these are plain.
  const sort = caseSort(item);
  const compare = sort === "individual" && Boolean(item.rabbit_number);
  const style =
    !plain && (!sort || compare) ? "sb-btn" : "sb-btn sb-btn-secondary";
  const label = compare
    ? t("queue.steps.compare")
    : t("queueAssignment.register");
  if (
    !OPEN_STATES.includes(item.state) ||
    lacksRole(user, item.genebank_id, myGenebanks)
  )
    return null;

  function change(action: "take" | "resume" | "over" | "release") {
    setError("");
    start(async () => {
      const res =
        action === "release"
          ? await releaseItem(item.id, env)
          : action === "resume"
            ? await resumeItem(item.id, env, shownAssignment(item))
            : await takeItem(
                item.id,
                env,
                action === "over" ? shownAssignment(item) : undefined,
              );
      if (!res.ok) return setError(res.problem.detail);
      const message = {
        take: "taken",
        resume: "taken",
        over: "takenOver",
        release: "released",
      };
      offerUndo(
        res.data.undo,
        t(`queueAssignment.${message[action]}`, { id: item.id }),
      );
      focusCaseHeading();
      // Taken or taken over (#738), the case opens. One whose step has its own button stays in the list.
      if (action !== "release" && (!sort || compare)) router.push(href);
    });
  }

  return (
    <>
      {mine ? (
        <>
          {(!sort || compare) && (
            <Link className="sb-btn" href={href} prefetch={false}>
              {label}
            </Link>
          )}
          {/* a case with a step of its own has no other way to end a wait here (#740) */}
          {sort && !compare && actions.includes("arbeta_vidare") && (
            <button
              type="button"
              className="sb-btn sb-btn-secondary"
              disabled={pending}
              onClick={() => change("resume")}
            >
              {t("queueAssignment.resume")}
            </button>
          )}
          {item.state === "tagen" && (
            <button
              type="button"
              className="sb-btn sb-btn-secondary"
              disabled={pending}
              onClick={() => change("release")}
            >
              {t("queueAssignment.release")}
            </button>
          )}
        </>
      ) : actions.includes("ta") ? (
        <button
          type="button"
          className={style}
          disabled={pending}
          onClick={() => change("take")}
        >
          {sort && !compare ? t("queueAssignment.takeIt") : label}
        </button>
      ) : (
        actions.includes("ta_over") && (
          <button
            type="button"
            className={style}
            disabled={pending}
            onClick={() => change("over")}
          >
            {t("queueAssignment.takeOver", {
              name: item.assigned_to?.name.trim().split(/\s+/)[0],
            })}
          </button>
        )
      )}
      <QueueUndoStatus />
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
    </>
  );
}
