"use client";

import Link from "next/link";
import { useState, useTransition, type ReactNode } from "react";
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
  "ref_type" | "ref_id" | "report_year" | "genebank_id" | "herd"
>;

/** A proposed sale that this user decides in the case. */
export const decidesSale = (item: Item, user: QueueUser) =>
  item.ref_type === "sale_proposal" &&
  !!item.report_year &&
  !!item.herd &&
  manages(user, item.genebank_id);

/** #896: the sale of a `sale_proposal` case with Godkänn and Avvisa, as the status view's dialog has them. */
export function CaseSale({
  item,
  closed,
  fallback = null,
}: {
  item: Item;
  closed: boolean;
  fallback?: ReactNode; // for a closed case: nothing is decided from it
}) {
  const { t } = useTranslation();
  const env = useMode();
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [done, setDone] = useState<string | null>(null);
  const sales = useSaleProposals(item.herd!, item.report_year!, env, (said) => {
    if (said) setDone(said);
    startTransition(() => router.refresh());
  });
  const { items, error } = sales;
  const mine = items?.find((p) => p.id === item.ref_id);
  const others = items?.filter((p) => p.id !== item.ref_id).length ?? 0;

  // decided here, a case closes and still says what became of the sale
  if (closed && !done)
    // a refusal is still said when the case turns out to be closed already
    return error ? (
      <p role="alert" className={styles.error}>
        {error}
      </p>
    ) : (
      fallback
    );

  return (
    <div className={styles.caseTask}>
      {error && !done && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
      {done ? (
        // the button that had the focus is gone
        <p role="status" tabIndex={-1} ref={(el) => el?.focus()}>
          {done}
        </p>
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
      {(others > 0 || (items === null && error)) && (
        <p>
          {others > 0 &&
            `${t("queue.tasks.sale_proposalMore", { count: others })} `}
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
