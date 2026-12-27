import { cache } from "react";
import Link from "next/link";
import { ApiError, fetchApi } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { RefreshBadge } from "@/components/shell/RefreshBadge";
import {
  fetchHandlers,
  getInboxCount,
  requireQueueWorker,
} from "@/lib/inkorg-server";
import { GmailAlarm } from "./GmailAlarm";
import { CasePane } from "./CasePane";
import { InboxHeader, QueueBrowser } from "./QueueBrowser";
import { AssignHerd } from "./QueueControls";
import {
  CLOSED_STATES,
  queueHref,
  type InboxDetail,
  manages,
  people,
  QUEUE_MODES,
  type QueueMode,
  type QueueList,
} from "./lib";
import styles from "./inkorg.module.css";

export const dynamic = "force-dynamic";
const requestTime = cache(Date.now);

export default async function InkorgPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser();
  await requireQueueWorker();
  const sp = Object.fromEntries(
    Object.entries(await searchParams).map(([key, value]) => [
      key,
      Array.isArray(value) ? value[0] : value,
    ]),
  );
  const filters = new URLSearchParams();
  if (sp.scope) filters.set("scope", sp.scope);
  if (QUEUE_MODES.includes(sp.mode as QueueMode) && sp.mode !== "oppna")
    filters.set("mode", sp.mode!);
  if (sp.herd?.trim()) filters.set("herd", sp.herd.trim().toUpperCase());
  if (sp.order === "newest") filters.set("order", sp.order);
  if (sp.bought === "1") filters.set("bought", sp.bought);
  if (sp.exact === "1") filters.set("exact", sp.exact);
  if (/^[1-9]\d*$/.test(sp.offset ?? "")) filters.set("offset", sp.offset!);
  const selected = /^[1-9]\d*$/.test(sp.arende ?? "")
    ? Number(sp.arende)
    : null;
  const api = new URLSearchParams(filters);
  // "Köp anmält" names one herd (G12 is not G120) until the reader types in the search box
  api.delete("exact");
  if (filters.has("herd") && !filters.has("exact")) {
    api.set("herd_prefix", filters.get("herd")!);
    api.delete("herd");
  }
  if (selected !== null) api.set("after", String(selected));
  api.set("limit", "50");

  let data: QueueList;
  try {
    data = await fetchApi<QueueList>(`/v2/inkorg?${api}`);
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 400) throw error;
    return (
      <div className={styles.container}>
        <h1>Inkorg</h1>
        <p role="alert">{error.detail}</p>
        <Link href="/stamboken/inkorg">Visa alla öppna</Link>
      </div>
    );
  }
  // after the list: a refused list must not mark the case's notices read
  const item = selected
    ? await fetchApi<InboxDetail>(`/v2/inkorg/${selected}`).catch((error) => {
        if (error instanceof ApiError && error.status === 404) return null;
        throw error;
      })
    : null;
  // opening can close a case (a registered sale): read the list again, so that the next row's page is right
  if (item && CLOSED_STATES.includes(item.state))
    data = await fetchApi<QueueList>(`/v2/inkorg?${api}`);
  if (!data.mode_counts) {
    for (const key of ["mode", "herd", "order"]) filters.delete(key);
  }
  const query = filters.toString();
  // "Nästa ärende" stays in the list one stands in; only the free one may leave it (#742)
  const next = data.next_in_list;
  const nextHref = next
    ? queueHref(query, { arende: next.id, offset: next.offset || null })
    : null;
  const free = data.next_untaken?.find((id) => id !== selected);
  const freeHref = !free
    ? null
    : free === next?.id
      ? nextHref // the free one is the next row: keep the tab and its page
      : queueHref(
          query,
          data.items.some((item) => item.id === free)
            ? { arende: free }
            : {
                mode: "nya",
                herd: null,
                order: null,
                offset: null,
                bought: null,
                exact: null,
                arende: free,
              },
        );
  const canAssign = Boolean(data.mode_counts) && manages(user, null);
  const [handlers, count] = await Promise.all([
    canAssign ? fetchHandlers() : [],
    selected ? getInboxCount() : null,
  ]);
  const listed = data.items.find((i) => i.id === selected);
  const stale = listed && (listed.news || listed.state !== item?.state);
  const pickable = people(
    { id: user.id, name: user.fullname || `Konto ${user.id}` },
    data.items,
    handlers,
  );
  const now = requestTime();
  return (
    <div className={styles.inbox}>
      {count && (
        <RefreshBadge
          key={selected}
          // the list was read before the opening, which reads the news and may settle a sale (#743)
          unread={count.unread + (stale ? 1 : 0)}
        />
      )}
      <InboxHeader reading={data.interpretation} />
      <GmailAlarm />
      {data.interpretation?.alarm && (
        <p role="alert" className={styles.error}>
          Tre foton i rad gick inte att tolka. Kontrollera att bildtolkningen är
          igång.
        </p>
      )}
      <QueueBrowser
        data={data}
        query={query}
        selected={selected}
        userId={user.id}
        now={now}
        assignment={
          canAssign && (
            <AssignHerd people={pickable} defaultHerd={sp.tilldela} />
          )
        }
      >
        {item ? (
          <CasePane
            key={item.id}
            item={item}
            user={{
              id: user.id,
              is_admin: user.is_admin,
              is_manager: user.is_manager,
            }}
            myGenebanks={data.my_genebanks ?? null}
            now={now}
            nextHref={nextHref}
            freeHref={freeHref}
            backHref={queueHref(query, {})}
          />
        ) : selected !== null ? (
          <div className={`sb-card ${styles.emptyList}`}>
            <p>Ärendet finns inte.</p>
            <Link
              href={queueHref(query, {})}
              className="sb-btn sb-btn-secondary"
            >
              Tillbaka till listan
            </Link>
          </div>
        ) : null}
      </QueueBrowser>
    </div>
  );
}
