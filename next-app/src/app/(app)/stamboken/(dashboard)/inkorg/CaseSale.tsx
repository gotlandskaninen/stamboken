"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslation } from "react-i18next";
import { useMode } from "@/lib/mode-context";
import {
  SaleProposalItem,
  useSaleProposals,
} from "../arsrapport/status/[year]/SaleProposalItem";
import { manages, type InboxDetail, type QueueUser } from "./lib";
import styles from "./inkorg.module.css";

type Item = Pick<
  InboxDetail,
  | "ref_type"
  | "ref_id"
  | "report_year"
  | "genebank_id"
  | "herd"
>;

/** A proposed sale that this user decides in the case. */
export const decidesSale = (item: Item, user: QueueUser) =>
  item.ref_type === "sale_proposal" &&
  !!item.report_year &&
  !!item.herd &&
  manages(user, item.genebank_id);

/** #896: the sale of a `sale_proposal` case with Godkänn and Avvisa, as the status view's dialog has them. */
export function CaseSale({ item }: { item: Item }) {
  const { t } = useTranslation();
  const env = useMode();
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [done, setDone] = useState<string | null>(null);
  const sales = useSaleProposals(item.herd!, item.report_year!, env, (said) => {
    setDone(said);
    startTransition(() => router.refresh());
  });
  const { items, error } = sales;
  const mine = items?.find((p) => p.id === item.ref_id);
  const others = items?.filter((p) => p.id !== item.ref_id).length ?? 0;

  return (
    <div className={styles.caseTask}>
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
      {done ? (
        <p role="status">{done}</p>
      ) : items === null ? (
        !error && <p className={styles.muted}>Hämtar …</p>
      ) : mine ? (
        <>
          <p>{t("queue.tasks.sale_proposal")}</p>
          <SaleProposalItem p={mine} sales={sales} />
        </>
      ) : (
        <p>{t("queue.tasks.sale_proposalGone")}</p>
      )}
      {others > 0 && (
        <p>
          {t("queue.tasks.sale_proposalMore", { count: others })}{" "}
          <Link
            href={`/stamboken/arsrapport/status/${item.report_year}?genebank_id=${item.genebank_id}&filter=forsaljningar`}
            prefetch={false}
          >
            {t("queue.steps.status")}
          </Link>
        </p>
      )}
    </div>
  );
}
