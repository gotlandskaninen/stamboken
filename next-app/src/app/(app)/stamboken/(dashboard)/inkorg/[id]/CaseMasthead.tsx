"use client";

import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Masthead } from "@/components/shell/Masthead";
import { caseTitle, type InboxDetail } from "../lib";
import styles from "../inkorg.module.css";

/** The item's page head: a case about a rabbit has the list's title (#697), and keeps its number above it. */
export function CaseMasthead({
  item,
  meta,
  actions,
}: {
  item: InboxDetail;
  meta: string;
  actions: ReactNode;
}) {
  const { t } = useTranslation();
  const title = caseTitle(item, t);
  return (
    <div className={styles.caseHead}>
      <Masthead
        eyebrow={title ? `Inkorg · ärende ${item.id}` : "Inkorg"}
        title={title ?? `Ärende ${item.id}`}
        meta={meta}
        actions={actions}
      />
    </div>
  );
}
