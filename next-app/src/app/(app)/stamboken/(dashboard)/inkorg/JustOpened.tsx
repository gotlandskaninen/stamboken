"use client";

import { useTranslation } from "react-i18next";
import { formatClock } from "@/lib/inkorg";
import type { InboxItem } from "./lib";

/** #410: a colleague may be reading the case that nobody has taken. It stops no one. */
export function JustOpened({
  item,
  className,
}: {
  item: Pick<InboxItem, "opened">;
  className?: string;
}) {
  const { t, i18n } = useTranslation();
  if (!item.opened) return null;
  return (
    <div className={className} data-tyck-till="dolj">
      {t("queue.opened", {
        name: item.opened.name,
        time: formatClock(item.opened.at, i18n.language),
      })}
    </div>
  );
}
