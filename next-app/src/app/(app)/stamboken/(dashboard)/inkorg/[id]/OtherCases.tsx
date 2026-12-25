import Link from "next/link";
import type { TFunction } from "i18next";
import {
  manages,
  stateLabel,
  type InboxDetail,
  type OtherCase,
  type QueueUser,
} from "../lib";
import styles from "../inkorg.module.css";

const SAME = {
  person: "samma person",
  address: "samma e-postadress",
  herd: "samma besättning",
};

/**
 * #404 "Fler ärenden": the same sender's and herd's other items, closed until opened so that the case stays short.
 * Nothing when there is none. Each link opens a new tab, so that what is typed in the case stays.
 */
export function OtherCases({
  item,
  user,
  paneT,
}: {
  item: InboxDetail;
  user: QueueUser;
  paneT?: TFunction;
}) {
  const cases = item.other_cases;
  if (!cases) return null;
  const count = [
    cases.open_total > 0 &&
      (paneT?.("otherCases.open", { count: cases.open_total }) ??
        `${cases.open_total} ${cases.open_total === 1 ? "öppet" : "öppna"}`),
    cases.closed_total > 0 &&
      (paneT?.("otherCases.closed", { count: cases.closed_total }) ??
        `${cases.closed_total} ${cases.closed_total === 1 ? "stängt" : "stängda"}`),
  ]
    .filter(Boolean)
    .join(", ");
  const handler = (c: OtherCase) =>
    !c.assigned_to
      ? (paneT?.("otherCases.untaken") ?? "ingen har tagit det")
      : c.assigned_to.id === user.id
        ? (paneT?.("otherCases.mine") ?? "hos dig")
        : (paneT?.("otherCases.theirs", { name: c.assigned_to.name }) ??
          `hos ${c.assigned_to.name}`);
  const row = (c: OtherCase, open: boolean) => (
    <li key={c.id}>
      <Link
        prefetch={false}
        href={`/stamboken/inkorg/${c.id}`}
        target="_blank"
        rel="noopener"
      >
        {paneT?.("queueDetail.caseNumber", { id: c.id }) ?? `Ärende ${c.id}`}
      </Link>
      {[
        "",
        stateLabel(c.state, paneT),
        ...(open ? [handler(c)] : []),
        paneT?.(`otherCases.same.${c.same}`) ?? SAME[c.same],
      ].join(" · ")}
    </li>
  );
  const more = cases.open_total - cases.open.length;
  const older = cases.closed_total - cases.closed.length;
  return (
    <details className={styles.disclosure} data-tyck-till="dolj">
      <summary>
        {paneT?.("otherCases.title") ?? "Fler ärenden"}: {count}
      </summary>
      <ul>
        {cases.open.map((c) => row(c, true))}
        {more > 0 && (
          <li>
            {paneT?.("otherCases.more", { count: more }) ?? `och ${more} till`}
          </li>
        )}
        {cases.closed.map((c) => row(c, false))}
        {older > 0 && (
          <li>
            {paneT?.("otherCases.older", { count: older }) ??
              `och ${older} äldre stängda`}
          </li>
        )}
      </ul>
      {cases.herd_open > 0 && item.herd && manages(user, item.genebank_id) && (
        <p>
          <Link
            prefetch={false}
            href={`/stamboken/inkorg?tilldela=${encodeURIComponent(item.herd)}`}
            target="_blank"
            rel="noopener"
          >
            {paneT?.("otherCases.assign") ??
              "Tilldela alla öppna ärenden i besättningen"}
          </Link>
        </p>
      )}
    </details>
  );
}
