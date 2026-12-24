"use client";

import Link from "next/link";
import { useTranslation } from "react-i18next";
import { useMode } from "@/lib/mode-context";
import {
  caseSort,
  lacksRole,
  manages,
  purchaseStep,
  type InboxDetail,
  type QueueUser,
} from "./lib";
import styles from "./inkorg.module.css";

type Props = {
  item: InboxDetail;
  user: QueueUser;
  myGenebanks: number[] | null;
};

/** #697: what has happened and what to do, at the top of the preview, with the button to that step. */
export function CaseTask(props: Props) {
  const { item, user, myGenebanks } = props;
  const sort = caseSort(item);
  if (!sort || item.closed_at || lacksRole(user, item.genebank_id, myGenebanks))
    return null;
  return <Task {...props} sort={sort} />;
}

function Task({ item, user, sort }: Props & { sort: string }) {
  const { t } = useTranslation();
  const miljo = useMode();

  const page = `/stamboken/inkorg/${item.id}`;
  let text: string = sort;
  let step: [label: string, href: string] | null = null;
  if (sort === "individual") {
    text = item.registered?.existing ? "individualExisting" : "individual";
    step = ["compare", page];
  } else if (sort === "kopanmalan") {
    const data =
      item.ref_data && "from_herd" in item.ref_data ? item.ref_data : null;
    const sale = data && purchaseStep(item, data, miljo);
    if (sale?.pending) {
      text = "kopanmalanPending";
      step = ["status", sale.href];
    } else if (sale && item.rabbit_number) {
      step = ["sell", sale.href];
    } else {
      text = "kopanmalanGone";
      step = ["open", page];
    }
  } else if (sort === "sale_proposal") {
    if (item.report_year && manages(user, item.genebank_id))
      step = [
        "status",
        `/stamboken/arsrapport/status/${item.report_year}?genebank_id=${item.genebank_id}`,
      ];
    else text = "sale_proposalOther";
  } else if (item.sale_request?.decides) {
    step = ["open", page];
  } else {
    text = "forsaljningsbegaranOther";
  }

  return (
    <div className={styles.caseSection}>
      <p>{t(`queue.tasks.${text}`)}</p>
      {step && (
        <Link href={step[1]} prefetch={false} className="sb-btn">
          {t(`queue.steps.${step[0]}`)}
        </Link>
      )}
    </div>
  );
}
