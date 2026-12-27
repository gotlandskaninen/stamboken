"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import {
  QUEUE_MODES,
  accountOrLink,
  caseSort,
  kindLabel,
  queueHref,
  namesSender,
  queueSince,
  queueStatus,
  queueSubject,
  queueWait,
  type InboxItem,
  type QueueList,
  type QueueMode,
} from "./lib";
import { formatTime } from "@/lib/inkorg";
import type { InterpretationSummary } from "./lib";
import styles from "./inkorg.module.css";

const WIDE_LAYOUT = "(min-width: 1100px)";

// "Vad betyder lägena?" (#599): one row per label, and the colour key by who acts next.
const STATE_HELP = [
  "ny",
  "tagen",
  "vantar_uppfodare",
  "vantar_foralder",
  "ofullstandig",
  "hos_genbanksansvarig",
  "klar",
  "dubblett",
] as const;
const COLOR_KEY = [
  ["blue", "ny"],
  ["amber", "vantar_uppfodare"],
  ["violet", "hos_genbanksansvarig"],
  ["green", "klar"],
  ["grey", "dubblett"],
] as const;

export function InboxHeader({ reading }: { reading?: InterpretationSummary }) {
  const { t } = useTranslation();
  return (
    <header className={styles.inboxHeader}>
      <h1>{t("sidebar.inkorg")}</h1>
      {reading && reading.interpreter !== "av" && (
        <p>
          {t("queue.reading", { count: reading.waiting })}{" "}
          {reading.last_done_at &&
            t("queue.lastRead", { time: formatTime(reading.last_done_at) })}
        </p>
      )}
    </header>
  );
}

function QueueRow({
  item,
  userId,
  now,
}: {
  item: InboxItem;
  userId: number;
  now: number;
}) {
  const { t } = useTranslation();
  const since = queueSince(item, now, t);
  const flags = [
    item.maybe_blurry && "blurry",
    item.missing_proof && "noProof",
    item.stalled && "stalled",
    item.has_skipped && "skipped",
    since.late && !item.stalled && "longWait",
  ].filter((flag): flag is string => typeof flag === "string");
  const kind = t(`queue.kinds.${item.kind}`, {
    defaultValue: kindLabel(item.kind),
  });
  return (
    <>
      <div>
        <div className={styles.subject}>
          <span className={styles.caseNumber}>#{item.id}</span>{" "}
          <span data-tyck-till={item.subject?.trim() ? "dolj" : undefined}>
            {queueSubject(item, t)}
          </span>
        </div>
        <div className={styles.rowMeta}>
          <span data-tyck-till="dolj">
            {accountOrLink(item) ||
              item.member_name ||
              t("queue.unknownSender")}
          </span>{" "}
          ·{" "}
          {item.herd ? (
            <span className={styles.herdCode}>{item.herd}</span>
          ) : (
            t("queue.unknownHerd")
          )}{" "}
          {!item.sex_change && (
            <>
              {" "}
              {/* a case's title already says its sort (#697) */}
              {!caseSort(item) && <>· {kind.toLocaleLowerCase()} </>}·{" "}
              {t("queue.photos", { count: item.documents })}
            </>
          )}
        </div>
      </div>
      <div className={styles.rowSide}>
        <span
          className={`sb-badge ${styles.stateBadge}`}
          data-state={item.state}
          data-waiting={item.waiting_on?.to}
          data-tyck-till={namesSender(item) ? "dolj" : undefined}
        >
          {queueStatus(item, userId, t)}
        </span>
        <span className={styles.waitTime} data-late={since.late}>
          {since.text}
        </span>
      </div>
      {item.news && (
        <div className={styles.rowNews}>
          <span className={`sb-badge ${styles.stateBadge}`} data-state="ny">
            {t(`queue.news.${item.news.kind}`, {
              time: queueWait(item.news.at, now, t),
            })}
          </span>
        </div>
      )}
      {flags.length > 0 && (
        <div className={styles.rowFlags}>
          {flags.map((flag) => (
            <span key={flag}>{t(`queue.flags.${flag}`)}</span>
          ))}
        </div>
      )}
    </>
  );
}

export function QueueBrowser({
  data,
  query,
  selected,
  userId,
  now,
  assignment,
  children,
}: {
  data: QueueList;
  query: string;
  selected: number | null;
  userId: number;
  now: number;
  assignment: ReactNode;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const router = useRouter();
  const params = new URLSearchParams(query);
  const modeCounts = data.mode_counts;
  const mode = (params.get("mode") || "oppna") as QueueMode;
  const herd = params.get("herd") || "";
  const [searchText, setSearchText] = useState(herd);
  const offset = Number(params.get("offset")) || 0;
  const input = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pane = useRef<HTMLElement>(null);
  const previous = useRef<{ selected: number | null; query: string } | null>(
    null,
  );
  useEffect(() => {
    const last = previous.current;
    previous.current = { selected, query };
    if (last?.selected === selected) return;
    if (selected !== null && pane.current) {
      pane.current.scrollTop = 0;
      if (!window.matchMedia(WIDE_LAYOUT).matches) {
        pane.current.focus({ preventScroll: true });
        pane.current.scrollIntoView?.({ block: "start" });
      }
    } else if (last?.selected && last.query === query) {
      document.getElementById(`case-row-${last.selected}`)?.focus();
    }
  }, [selected, query]);
  useEffect(() => {
    if (input.current !== document.activeElement) setSearchText(herd);
  }, [herd]);
  function cancelSearch() {
    if (timer.current !== null) clearTimeout(timer.current);
  }
  useEffect(() => {
    window.addEventListener("popstate", cancelSearch);
    return () => {
      window.removeEventListener("popstate", cancelSearch);
      cancelSearch();
    };
  }, []);

  const filterHref = (
    changes: Record<string, string | null>,
    value = searchText,
  ) =>
    queueHref(query, {
      arende: null,
      offset: null,
      herd: value.trim().toUpperCase() || null,
      ...changes,
    });
  const search = (value: string) => {
    router.replace(filterHref({ exact: null }, value), {
      scroll: false,
    });
  };

  function arrow(event: KeyboardEvent<HTMLUListElement>) {
    if (
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      (event.key !== "ArrowDown" && event.key !== "ArrowUp")
    )
      return;
    const links = Array.from(event.currentTarget.querySelectorAll("a"));
    const index = links.indexOf(event.target as HTMLAnchorElement);
    if (index < 0) return;
    event.preventDefault();
    const next = links[index + (event.key === "ArrowDown" ? 1 : -1)];
    if (next) {
      next.focus({ preventScroll: true });
      next.scrollIntoView?.({ block: "nearest" });
    }
  }

  return (
    <div
      className={styles.queueGrid}
      data-show-item={selected !== null}
      onClickCapture={(e) => {
        if (e.target instanceof Element && e.target.closest("a"))
          cancelSearch();
      }}
    >
      <aside className={styles.queueSidebar} aria-label={t("queue.toolsLabel")}>
        {modeCounts && (
          <>
            <nav className={styles.modeNav} aria-label={t("queue.modesLabel")}>
              {QUEUE_MODES.map((value) => (
                <Link
                  key={value}
                  prefetch={false}
                  scroll={false}
                  href={filterHref({ mode: value === "oppna" ? null : value })}
                  aria-current={mode === value ? "page" : undefined}
                >
                  {t(`queue.modes.${value}`)} <span>{modeCounts[value]}</span>
                </Link>
              ))}
            </nav>
            <details className={styles.modeHelp}>
              <summary>{t("queue.helpTitle")}</summary>
              <dl>
                {QUEUE_MODES.map((value) => (
                  <div key={value}>
                    <dt>{t(`queue.modes.${value}`)}</dt>
                    <dd>{t(`queue.help.${value}`)}</dd>
                  </div>
                ))}
              </dl>
              <dl>
                {STATE_HELP.map((state) => (
                  <div key={state}>
                    <dt>
                      <span
                        className={`sb-badge ${styles.stateBadge}`}
                        data-state={state}
                      >
                        {t(`queue.stateHelp.${state}.name`)}
                      </span>
                    </dt>
                    <dd>{t(`queue.stateHelp.${state}.text`)}</dd>
                  </div>
                ))}
              </dl>
              <p>{t("queue.stateHelpColors")}</p>
              <ul className={styles.colorKey}>
                {COLOR_KEY.map(([color, state]) => (
                  <li key={color}>
                    <span
                      className={`sb-badge ${styles.stateBadge}`}
                      data-state={state}
                    >
                      {t(`queue.colorKey.${color}.name`)}
                    </span>{" "}
                    {t(`queue.colorKey.${color}.text`)}
                  </li>
                ))}
              </ul>
            </details>
            {assignment}
          </>
        )}
      </aside>
      <section className={styles.queueList} aria-label={t("queue.listLabel")}>
        <div className={styles.listToolbar}>
          <nav className={styles.scopeNav} aria-label={t("queue.scope")}>
            {(["mina", "alla"] as const).map((scope) => (
              <Link
                key={scope}
                href={filterHref({ scope })}
                prefetch={false}
                scroll={false}
                aria-current={data.scope === scope ? "page" : undefined}
              >
                {t(scope === "mina" ? "queue.myScope" : "queue.allScope")}
              </Link>
            ))}
          </nav>
          {params.get("bought") === "1" && (
            // #258: the annual report's "Köp anmält" opens the list so; say it, and how to leave it
            <p className={styles.listFilter}>
              {t("queue.onlyPurchases")}{" "}
              <Link
                href={filterHref({ bought: null, exact: null })}
                prefetch={false}
                scroll={false}
                className="sb-link"
              >
                {t("queue.showAllCases")}
              </Link>
            </p>
          )}
          <form
            className={styles.herdSearch}
            role="search"
            onSubmit={(event) => {
              event.preventDefault();
              cancelSearch();
              search(searchText);
            }}
          >
            <input
              ref={input}
              type="search"
              disabled={!modeCounts}
              className="sb-input"
              aria-label={t("queue.search")}
              placeholder={t("queue.search")}
              autoComplete="off"
              value={searchText}
              onChange={(event) => {
                cancelSearch();
                const value = event.target.value;
                setSearchText(value);
                timer.current = setTimeout(() => search(value), 250);
              }}
            />
          </form>
          <select
            className="sb-input"
            aria-label={t("queue.order")}
            disabled={!modeCounts}
            value={params.get("order") || "oldest"}
            onChange={(event) => {
              cancelSearch();
              router.replace(
                filterHref({
                  order: event.target.value === "newest" ? "newest" : null,
                }),
                { scroll: false },
              );
            }}
          >
            <option value="oldest">{t("queue.oldest")}</option>
            <option value="newest">{t("queue.newest")}</option>
          </select>
        </div>
        <div className={styles.listMeta}>
          <span>{t("queue.count", { count: data.total })}</span>
          <span>{t("queue.keys")}</span>
        </div>
        {data.items.length ? (
          <ul className={`sb-card ${styles.caseList}`} onKeyDown={arrow}>
            {data.items.map((item) => (
              <li key={item.id}>
                <Link
                  href={queueHref(query, { arende: item.id })}
                  prefetch={false}
                  scroll={false}
                  id={`case-row-${item.id}`}
                  className={styles.queueRow}
                  aria-current={selected === item.id ? "true" : undefined}
                >
                  <QueueRow item={item} userId={userId} now={now} />
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <div className={`sb-card ${styles.emptyList}`}>
            <p>{t("queue.empty")}</p>
            <Link
              href={filterHref({
                mode: null,
                herd: null,
                bought: null,
                exact: null,
              })}
              className="sb-btn sb-btn-secondary"
              prefetch={false}
            >
              {t("queue.reset")}
            </Link>
          </div>
        )}
        {(offset > 0 || data.total > data.items.length) && (
          <nav className={styles.pagination} aria-label={t("queue.pages")}>
            {offset > 0 && (
              <Link
                className="sb-btn sb-btn-secondary"
                prefetch={false}
                href={queueHref(query, {
                  offset: Math.max(0, offset - 50) || null,
                  arende: null,
                })}
              >
                {t("queue.prev")}
              </Link>
            )}
            {offset + data.items.length < data.total && (
              <Link
                className="sb-btn sb-btn-secondary"
                prefetch={false}
                href={queueHref(query, { offset: offset + 50, arende: null })}
              >
                {t("queue.next")}
              </Link>
            )}
          </nav>
        )}
      </section>
      <section
        tabIndex={-1}
        ref={pane}
        className={styles.detailPane}
        aria-label={t("queue.caseLabel")}
      >
        {children ?? (
          <p className={styles.emptyPane}>{t("queue.selectCase")}</p>
        )}
      </section>
    </div>
  );
}
