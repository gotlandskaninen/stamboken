"use client";

import Link from "next/link";
import { useTranslation } from "react-i18next";
import { useMode } from "@/lib/mode-context";
import { CaseSale, decidesSale } from "./CaseSale";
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
  if (!sort || lacksRole(user, item.genebank_id, myGenebanks)) return null;
  if (decidesSale(item, user))
    return <CaseSale key={item.id} item={item} closed={!!item.closed_at} />;
  if (item.closed_at) return null;
  return <Task {...props} sort={sort} />;
}

function Task({ item, user, sort }: Props & { sort: string }) {
  const { t } = useTranslation();
  const miljo = useMode();

  const page = `/stamboken/inkorg/${item.id}`;
  let text: string = sort;
  let step: [label: string, href: string] | null = null;
  if (!item.rabbit_number) {
    // removed or undone: nothing to compare or sell, and the server would refuse it
    text = "gone";
    step = ["open", page];
  } else if (sort === "individual") {
    // its button is ItemControls', which takes the item on the way
    text = item.registered?.existing ? "individualExisting" : "individual";
  } else if (sort === "kopanmalan") {
    const data =
      item.ref_data && "from_herd" in item.ref_data ? item.ref_data : null;
    const sale = data && purchaseStep(item, data, miljo);
    // a helper neither approves a proposed sale nor writes to a rabbit through a notice
    if (!manages(user, item.genebank_id)) {
      text = sale?.pending ? "kopanmalanPendingOther" : "kopanmalanOther";
    } else if (sale?.pending) {
      text = "kopanmalanPending";
      step = ["status", sale.href];
    } else if (sale) {
      step = ["sell", sale.href];
    }
  } else if (sort === "sale_proposal") {
    // who decides it has CaseSale instead
    text = "sale_proposalOther";
  } else if (item.sale_request?.decides) {
    step = ["open", page];
  } else {
    text = "forsaljningsbegaranOther";
  }

  return (
    <div className={styles.caseTask}>
      <p>{t(`queue.tasks.${text}`)}</p>
      {step && (
        <Link href={step[1]} prefetch={false} className="sb-btn">
          {t(`queue.steps.${step[0]}`)}
        </Link>
      )}
    </div>
  );
}
