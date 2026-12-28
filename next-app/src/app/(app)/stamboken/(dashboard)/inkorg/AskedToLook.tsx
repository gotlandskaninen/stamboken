"use client";

import { useTranslation } from "react-i18next";
import { askOf, type InboxDetail } from "./lib";
import { WriteNote } from "./WriteNote";
import styles from "./inkorg.module.css";

/** #409: what a colleague wants the reader to look at, with the buttons that answer; for the asker, who has not yet. */
export function AskedToLook({
  item,
  userId,
}: {
  item: InboxDetail;
  userId: number;
}) {
  const { t } = useTranslation();
  const ask = askOf(item, userId);
  const others = item.asks?.filter(({ to }) => to.id !== userId) ?? [];
  if (!ask && !others.length) return null;
  return (
    <div className={styles.caseTask}>
      {ask && (
        <>
          <p>
            <strong>{t("inboxNote.wants", { name: ask.by })}:</strong>{" "}
            <span data-tyck-till="dolj">{ask.text}</span>
          </p>
          <p className={styles.muted}>
            {t("inboxNote.stays", { name: ask.by })}
          </p>
          <WriteNote
            key={`answer-${userId}-${item.id}`}
            itemId={item.id}
            userId={userId}
            choices={[]}
            asker={ask.by}
          />
        </>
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
