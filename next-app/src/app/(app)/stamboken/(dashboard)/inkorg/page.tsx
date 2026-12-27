import { cache } from "react";
import Link from "next/link";
import { ApiError, fetchApi } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { NeedsYou } from "@/components/shell/NeedsYou";
import { RefreshBadge } from "@/components/shell/RefreshBadge";
import {
  fetchHandlers,
  getInboxCount,
  requireQueueWorker,
} from "@/lib/inkorg-server";
import { GmailAlarm } from "./GmailAlarm";
import { CasePane } from "./CasePane";
import { QueueBrowser } from "./QueueBrowser";
import { AssignHerd, ChooseAway, GiveAll } from "./QueueControls";
import type { AssignPreview } from "./actions";
import {
  CLOSED_STATES,
  queueHref,
  type InboxDetail,
  manages,
  people,
  QUEUE_GROUPS,
  type QueueGroup,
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
  // the open cases stand in groups (#743): an old link to a tab shows them all
  const closed = sp.mode === "klara";
  if (closed) filters.set("mode", sp.mode!);
  const isGroup = (name?: string): name is QueueGroup =>
    QUEUE_GROUPS.includes(name as QueueGroup);
  const whole = (sp.visa ?? "").split(",").filter(isGroup);
  if (whole.length) filters.set("visa", whole.join(","));
  if (sp.herd?.trim()) filters.set("herd", sp.herd.trim().toUpperCase());
  if (sp.order === "newest") filters.set("order", sp.order);
  if (sp.bought === "1") filters.set("bought", sp.bought);
  if (sp.exact === "1") filters.set("exact", sp.exact);
  // "Är någon borta?" (#743): what one person has, for those who may give it to someone else. A search leaves it:
  // "Ge alla till" stands above all it gives away.
  const away =
    !closed &&
    !filters.has("herd") &&
    !filters.has("bought") &&
    manages(user, null) &&
    /^[1-9]\d*$/.test(sp.ansvarig ?? "")
      ? Number(sp.ansvarig)
      : null;
  if (away !== null) filters.set("ansvarig", String(away));
  if (closed && /^[1-9]\d*$/.test(sp.offset ?? ""))
    filters.set("offset", sp.offset!);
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
  api.delete("visa");
  api.delete("ansvarig");
  if (away !== null) {
    api.set("assigned_to", String(away));
    api.set("scope", "alla");
  }
  if (closed) api.set("limit", "50");
  else {
    api.set("grouped", "1");
    if (whole.length) api.set("show", whole.join(","));
    // the group the open case stood in: it stays there, and "Nästa ärende" goes on from it
    if (isGroup(sp.grupp)) api.set("group", sp.grupp);
  }

  // before the list: what changes in between is refused, not given away unseen
  const preview = async () =>
    away !== null
      ? fetchApi<AssignPreview>(`/v2/inkorg/tilldela?from_user=${away}`)
      : null;
  let theirs = await preview();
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
  if (item && CLOSED_STATES.includes(item.state)) {
    theirs = await preview();
    data = await fetchApi<QueueList>(`/v2/inkorg?${api}`);
  }
  // one given away and back between the two reads: the list must show each of them
  const rows = new Set(data.items.map((i) => i.id));
  if (theirs && !theirs.items.every((id) => rows.has(id)))
    theirs = { ...theirs, revision: "changed" }; // refused, and the page is read again
  if (!data.mode_counts) {
    for (const key of ["mode", "herd", "order"]) filters.delete(key);
  }
  const query = filters.toString();
  // "Nästa ärende" stays in the list one stands in; only the free one may leave it (#742)
  const next = data.next_in_list;
  const nextHref = next
    ? queueHref(query, {
        arende: next.id,
        offset: next.offset || null,
        grupp: next.group ?? null,
        // a row past the group's first ones: keep it in the list when going back to it
        ...(next.group &&
          !whole.includes(next.group) &&
          !data.items.some((item) => item.id === next.id) && {
            visa: [...whole, next.group].join(","),
          }),
      })
    : null;
  const free = data.next_untaken?.find((id) => id !== selected);
  const freeHref = !free
    ? null
    : free === next?.id
      ? nextHref // the free one is the next row
      : queueHref(query, {
          // a search that does not have it, or the closed cases, are left
          ...(!data.items.some((item) => item.id === free) && {
            mode: null,
            herd: null,
            order: null,
            offset: null,
            bought: null,
            exact: null,
            ansvarig: null,
          }),
          arende: free,
          // from the closed cases it may be one for genbanksansvarig: the server then places it
          grupp: data.groups ? "nya" : null,
        });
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
  const gone = pickable.find((person) => person.id === away);
  return (
    <div className={styles.inbox}>
      <NeedsYou count={data.needs_you} />
      {count && (
        <RefreshBadge
          key={selected}
          // the list was read before the opening, which reads the news and may settle a sale (#743)
          unread={count.unread + (stale ? 1 : 0)}
        />
      )}
      <QueueBrowser
        data={data}
        query={query}
        selected={selected}
        stood={isGroup(sp.grupp) ? sp.grupp : null}
        user={{ id: user.id, name: user.fullname }}
        now={now}
        alarms={
          <>
            <GmailAlarm />
            {data.interpretation?.alarm && (
              <p role="alert" className={styles.error}>
                Tre foton i rad gick inte att tolka. Kontrollera att
                bildtolkningen är igång.
              </p>
            )}
          </>
        }
        assignment={
          canAssign && (
            <>
              <ChooseAway
                people={pickable.filter((person) => person.id !== user.id)}
                chosen={away}
                query={query}
              />
              <AssignHerd people={pickable} defaultHerd={sp.tilldela} />
            </>
          )
        }
        people={canAssign ? pickable : []}
        away={
          gone &&
          theirs && (
            <GiveAll
              key={gone.id}
              from={gone}
              people={pickable.filter(
                (person) =>
                  person.id !== gone.id && theirs.can_take.includes(person.id),
              )}
              preview={theirs}
              listed={data.total}
            />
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
