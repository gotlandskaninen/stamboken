"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import {
  answerDrafts,
  askKey,
  caseKey,
  noteKey,
  recallDraft,
} from "@/components/marknad/draft";
import { useMode } from "@/lib/mode-context";
import ChatBubbleOutlineIcon from "@mui/icons-material/ChatBubbleOutlineOutlined";
import EventOutlinedIcon from "@mui/icons-material/EventOutlined";
import MailOutlinedIcon from "@mui/icons-material/MailOutlined";
import PhotoOutlinedIcon from "@mui/icons-material/PhotoOutlined";
import SwapHorizIcon from "@mui/icons-material/SwapHoriz";
import {
  CLOSED_STATES,
  YOUR_GROUPS,
  accountOrLink,
  handlerSent,
  caseSort,
  kindLabel,
  queueHref,
  namesSender,
  plannedDay,
  queueSince,
  queueStatus,
  queueSubject,
  queueTodo,
  queueWait,
  uploadTitle,
  type InboxItem,
  type Person,
  type QueueGroup,
  type QueueList,
  mayAsk,
} from "./lib";
import { formatDay, formatTime } from "@/lib/inkorg";
import { AssignItem } from "./QueueControls";
import { QueueUndoStatus } from "./QueueUndo";
import { JustOpened } from "./JustOpened";
import { CaseView, fitCase, hasForm, isCutAway } from "./caseView";
import { HandbookStart } from "./HandbookLink";
import styles from "./inkorg.module.css";

const WIDE_LAYOUT = "(min-width: 1100px)";

/** The height of the row on top, for what stands or stops under it. */
function setHead(bar: HTMLElement | null) {
  if (!bar) return;
  const root = document.documentElement;
  root.style.setProperty("--inbox-head", `${bar.offsetHeight}px`);
  // the bars above it come and go: they are read where they are set
  root.style.scrollPaddingTop =
    getComputedStyle(bar).position === "sticky"
      ? "calc(56px + var(--mode-band-height, 0px) + var(--new-version-height, 0px) + var(--inbox-head) + 12px)"
      : "";
}

/** Why the open case is full (#868): asked for, the keyboard went into what is cut, it does not fit, a form is open. */
type Reason = "asked" | "focus" | "fit" | "form";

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

const KIND_ICON: Record<string, typeof MailOutlinedIcon> = {
  upload: PhotoOutlinedIcon,
  mail: MailOutlinedIcon,
  meddelande: ChatBubbleOutlineIcon,
  kontroll: SwapHorizIcon,
  avisering: EventOutlinedIcon,
};

function KindIcon({ item }: { item: InboxItem }) {
  const Icon = KIND_ICON[item.kind] ?? SwapHorizIcon;
  return (
    <span className={styles.rowIcon} data-group={item.group}>
      <Icon fontSize="small" />
    </span>
  );
}

const senderOf = (item: InboxItem) => accountOrLink(item) || item.member_name;

const rowFlags = (item: InboxItem, late: boolean) =>
  [
    item.maybe_blurry && "blurry",
    item.missing_proof && "noProof",
    item.stalled && "stalled",
    item.has_skipped && "skipped",
    late && !item.stalled && "longWait",
  ].filter((flag): flag is string => typeof flag === "string");

function Flags({ flags }: { flags: string[] }) {
  const { t } = useTranslation();
  return (
    flags.length > 0 && (
      <div className={styles.rowFlags}>
        {flags.map((flag) => (
          <span key={flag}>{t(`queue.flags.${flag}`)}</span>
        ))}
      </div>
    )
  );
}

/** A case of the reader's: what it asks for, and the button that opens it (#743). The whole row is the link. */
function TodoRow({
  item,
  unsaved,
  userId,
  now,
  first,
}: {
  item: InboxItem;
  unsaved: boolean;
  userId: number;
  now: number;
  first: boolean;
}) {
  const { t, i18n } = useTranslation();
  const todo = queueTodo(item, userId, now, t, i18n.language);
  const { late } = queueSince(item, now, t);
  // the sentence says it of a case to follow up, and the line under it of one with news
  const flags = rowFlags(item, late).filter(
    (flag) =>
      (flag !== "longWait" || item.group === "beslut") &&
      (flag !== "stalled" || item.group === "nytt"),
  );
  if (unsaved) flags.push("unsaved");
  const handler =
    item.assigned_to && item.assigned_to.id !== userId
      ? item.assigned_to.name
      : null;
  return (
    <>
      <KindIcon item={item} />
      <div>
        <div
          className={styles.subject}
          data-tyck-till={todo.named ? "dolj" : undefined}
        >
          {todo.text}
        </div>
        <div className={styles.rowMeta}>
          <span className={styles.caseNumber}>#{item.id}</span>{" "}
          <span data-tyck-till={item.subject?.trim() ? "dolj" : undefined}>
            {queueSubject(item, t)}
          </span>{" "}
          ·{" "}
          {handler ? (
            <span data-tyck-till={handlerSent(item) ? "dolj" : undefined}>
              {t("queue.with", { name: handler })}
            </span>
          ) : (
            <span data-tyck-till="dolj">
              {senderOf(item) || t("queue.unknownSender")}
            </span>
          )}
        </div>
        {item.group === "nytt" && late && !item.stalled && (
          <div className={styles.rowFlags}>
            {t("queue.todo.waited", {
              time: queueWait(item.state_changed_at, now, t),
            })}
          </div>
        )}
        <JustOpened item={item} className={styles.rowMeta} />
        <Flags flags={flags} />
      </div>
      <span className={styles.rowGo} data-first={first}>
        {todo.action}
      </span>
    </>
  );
}

function QueueRow({
  item,
  unsaved,
  userId,
  now,
}: {
  item: InboxItem;
  unsaved: boolean;
  userId: number;
  now: number;
}) {
  const { t, i18n } = useTranslation();
  const since = queueSince(item, now, t);
  const planned = item.assigned_to?.id === userId && plannedDay(item, now);
  // a waiting case's label says for whom it waits, not who has it
  const handler =
    item.group === "andra" && item.state !== "tagen" && item.assigned_to?.name;
  const kind = t(`queue.kinds.${item.kind}`, {
    defaultValue: kindLabel(item.kind),
  });
  return (
    <>
      {item.group && <KindIcon item={item} />}
      <div>
        <div className={styles.subject}>
          <span className={styles.caseNumber}>#{item.id}</span>{" "}
          <span data-tyck-till={item.subject?.trim() ? "dolj" : undefined}>
            {queueSubject(item, t)}
          </span>
        </div>
        <div className={styles.rowMeta}>
          <span data-tyck-till="dolj">
            {senderOf(item) || t("queue.unknownSender")}
          </span>
          {!uploadTitle(item, t) && (
            <>
              {" "}
              ·{" "}
              {item.herd ? (
                <span className={styles.herdCode}>{item.herd}</span>
              ) : (
                t("queue.unknownHerd")
              )}
              {!item.sex_change && (
                <>
                  {/* a case's title already says its sort (#697) */}
                  {!caseSort(item) && <> · {kind.toLocaleLowerCase()}</>} ·{" "}
                  {t("queue.photos", { count: item.documents })}
                </>
              )}
            </>
          )}
          {handler && (
            <span data-tyck-till={handlerSent(item) ? "dolj" : undefined}>
              {" "}
              · {t("queue.with", { name: handler })}
            </span>
          )}
        </div>
        <JustOpened item={item} className={styles.rowMeta} />
        {planned && (
          <div className={styles.rowMeta}>
            {t("queue.followUp.on", { day: formatDay(planned, i18n.language) })}
          </div>
        )}
      </div>
      <div className={styles.rowSide}>
        {/* the heading "Nya att ta" says it */}
        {(item.group !== "nya" || item.state !== "ny") && (
          <span
            className={`sb-badge ${styles.stateBadge}`}
            data-state={item.state}
            data-waiting={item.waiting_on?.to}
            data-tyck-till={namesSender(item) ? "dolj" : undefined}
          >
            {queueStatus(item, userId, t)}
          </span>
        )}
        <span className={styles.waitTime} data-late={since.late}>
          {since.text}
        </span>
      </div>
      <Flags
        flags={[...rowFlags(item, since.late), ...(unsaved ? ["unsaved"] : [])]}
      />
    </>
  );
}

export function QueueBrowser({
  data,
  query,
  selected,
  stood,
  user,
  now,
  alarms,
  assignment,
  people,
  away,
  children,
}: {
  data: QueueList;
  query: string;
  selected: number | null;
  /** The group the open case stood in when it was opened. */
  stood: QueueGroup | null;
  user: { id: number; name?: string | null };
  now: number;
  alarms: ReactNode;
  assignment: ReactNode;
  /** Whom the reader may give a case to; empty for one who may not. */
  people: Person[];
  /** Above one person's cases ("Är någon borta?"). */
  away: ReactNode;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const router = useRouter();
  const params = new URLSearchParams(query);
  const modeCounts = data.mode_counts;
  const groups = data.groups;
  const whole = params.get("visa")?.split(",") ?? [];
  // the case may have moved or been closed since: "Nästa ärende" goes on from where it stood
  const openGroup =
    stood ?? data.items.find((item) => item.id === selected)?.group ?? null;
  const searched = ["herd", "bought", "ansvarig"].some((key) =>
    params.get(key),
  );
  const herd = params.get("herd") || "";
  const ofOne = Boolean(params.get("ansvarig")); // "Är någon borta?": what one person has
  const [searchText, setSearchText] = useState(herd);
  const offset = Number(params.get("offset")) || 0;
  const input = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pane = useRef<HTMLElement>(null);
  const mode = useMode();
  const [unsaved, setUnsaved] = useState(new Set<number>());
  useEffect(() => {
    // the drafts exist only in the browser
    setUnsaved(
      new Set(
        data.items
          .filter(
            (item) =>
              item.id !== selected &&
              (recallDraft(noteKey(user.id, mode, item.id)) ??
                (CLOSED_STATES.includes(item.state)
                  ? null
                  : (recallDraft(caseKey(user.id, mode, item.id, "kon")) ??
                    recallDraft(caseKey(user.id, mode, item.id, "bilaga")))) ??
                (answerDrafts(user.id, mode, item.id).length > 0 || null) ??
                // a mail only while its form is there to go back to
                (mayAsk(item, user) &&
                  recallDraft(askKey(user.id, mode, item.id)))),
          )
          .map((item) => item.id),
      ),
    );
  }, [data.items, selected, user, mode]);
  const list = useRef<HTMLElement>(null);
  const header = useRef<HTMLElement>(null);
  // #868: the case that is full, and why; the next case is cut again
  const [full, setFull] = useState<{
    id: number;
    why: Reason;
  } | null>(null);
  const why = full && full.id === selected ? full.why : null;
  // where the page stood when the whole case was shown, and whether to go back there
  const returnTo = useRef({ y: 0, go: false });
  // the clicked row's place in the window, for it to stay there beside the case
  const held = useRef<{ id: string; top: number } | null>(null);
  // where the page stood when the case was opened from the list; null: it was not
  const scrolled = useRef<number | null>(null);
  const previous = useRef<{ selected: number | null; query: string } | null>(
    null,
  );
  // The row on top may take two lines: what stands or stops under it follows its height. Before the effects that scroll.
  useEffect(() => {
    const bar = header.current;
    if (!bar || typeof ResizeObserver === "undefined") return;
    setHead(header.current);
    const seen = new ResizeObserver(() => setHead(header.current));
    seen.observe(bar);
    return () => {
      const root = document.documentElement;
      seen.disconnect();
      root.style.removeProperty("--inbox-head");
      root.style.scrollPaddingTop = "";
    };
  }, []);
  useEffect(() => {
    const last = previous.current;
    previous.current = { selected, query };
    if (last?.selected === selected) return;
    if (last?.selected && selected !== null) scrolled.current = null; // "Nästa ärende"
    setFull(null);
    const clicked = held.current;
    held.current = null;
    if (selected !== null && pane.current) {
      if (!window.matchMedia(WIDE_LAYOUT).matches) {
        pane.current.focus({ preventScroll: true });
        pane.current.scrollIntoView?.({ block: "start" });
      } else {
        // the list has moved into its own column beside the case
        const row = document.getElementById(`case-row-${selected}`);
        if (row && clicked?.id === row.id)
          window.scrollBy?.(0, row.getBoundingClientRect().top - clicked.top);
        else row?.scrollIntoView?.({ block: "nearest" });
      }
    } else if (last?.selected && last.query === query) {
      // the row is gone when the case was closed: then the list, where the arrows still work
      (
        document.getElementById(`case-row-${last.selected}`) ?? list.current
      )?.focus({ preventScroll: scrolled.current !== null });
      // the row may have moved, once read: the list stands where it stood all the same
      if (scrolled.current !== null) window.scrollTo?.(0, scrolled.current);
    }
  }, [selected, query]);
  // the window passed 1100 px: the other layout has its own place for the open case
  useEffect(() => {
    if (selected === null) return;
    const wide = window.matchMedia(WIDE_LAYOUT);
    const place = () => {
      if (wide.matches)
        document
          .getElementById(`case-row-${selected}`)
          ?.scrollIntoView?.({ block: "nearest" });
      else pane.current?.scrollIntoView?.({ block: "start" });
    };
    wide.addEventListener?.("change", place);
    return () => wide.removeEventListener?.("change", place);
  }, [selected]);
  const show = (reason: Reason) => {
    if (selected === null || why || !window.matchMedia(WIDE_LAYOUT).matches)
      return false;
    returnTo.current = { y: window.scrollY, go: false };
    setFull({ id: selected, why: reason });
    return true;
  };
  const measure = useEffectEvent(() => {
    const article = pane.current?.querySelector("article");
    if (!article || !window.matchMedia(WIDE_LAYOUT).matches) return;
    const at = document.activeElement;
    const reason =
      fitCase(article) ??
      // a lower window may have cut away what the keyboard is on
      (at &&
      article.contains(at) &&
      at.matches(":focus-visible") &&
      isCutAway(at)
        ? "focus"
        : null);
    if (reason) show(reason);
  });
  // after the effect that places the row: a case that does not fit goes full from there
  useEffect(() => {
    const el = pane.current;
    if (!el || selected === null || why) return;
    const sizes =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(() => measure());
    const watch = () => {
      el.querySelectorAll(
        "article, article > *, [data-case-text] > *, [data-cuts] > *",
      ).forEach((part) => sizes?.observe(part));
      measure();
    };
    const changes = new MutationObserver(watch);
    changes.observe(el, {
      subtree: true,
      childList: true,
      characterData: true,
      attributeFilter: ["width", "height", "open", "hidden"], // not what measuring sets
    });
    watch();
    return () => {
      changes.disconnect();
      sizes?.disconnect();
    };
  }, [selected, why]);
  useEffect(() => {
    const el = pane.current;
    if (why && el) {
      const at = document.activeElement;
      if (why !== "asked" && at !== el && el.contains(at))
        at?.scrollIntoView?.({ block: "nearest" });
      else {
        el.scrollIntoView?.({ block: "start" });
        el.focus({ preventScroll: true }); // the button that was pressed is gone
      }
    } else if (returnTo.current.go) {
      returnTo.current.go = false;
      window.scrollTo?.(0, returnTo.current.y);
      // the list may have been scrolled away from the row: then the case, which always shows
      const row = document.getElementById(`case-row-${selected}`);
      const at = row?.getBoundingClientRect();
      const seen =
        at &&
        at.top >= (header.current?.getBoundingClientRect().bottom ?? 0) &&
        at.bottom <= window.innerHeight;
      (seen ? row : el)?.focus({ preventScroll: true });
    }
  }, [why, selected]);
  // the browser's Back never leaves the list away behind the same case
  useEffect(() => {
    const back = () =>
      setFull((now) =>
        now?.why === "asked" || now?.why === "focus" ? null : now,
      );
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, []);
  const view = {
    open: () => show("asked"),
    back: () => {
      const article = pane.current?.querySelector("article");
      if (!why || !article || !window.matchMedia(WIDE_LAYOUT).matches)
        return false;
      // one that does not fit, or has a form open, cannot be cut: the link then closes it, as under 1100 px
      const grid = article.closest<HTMLElement>("[data-view]");
      if (!grid || hasForm(article)) return false;
      const y = window.scrollY;
      grid.dataset.view = "cut"; // to measure it, before anything is drawn
      setHead(header.current); // the shortcuts are back, maybe on a line of their own
      const no = fitCase(article);
      grid.dataset.view = "full";
      if (no) {
        setHead(header.current);
        window.scrollTo?.(0, y);
        return false;
      }
      returnTo.current.go = true;
      setFull(null);
      return true;
    },
  };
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
      grupp: null,
      offset: null,
      herd: value.trim().toUpperCase() || null,
      ...changes,
    });
  const search = (value: string) => {
    router.replace(filterHref({ exact: null }, value), {
      scroll: false,
    });
  };

  function arrow(event: KeyboardEvent<HTMLElement>) {
    if (
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      (event.key !== "ArrowDown" && event.key !== "ArrowUp")
    )
      return;
    const links = Array.from(
      event.currentTarget.querySelectorAll<HTMLAnchorElement>(
        "a[id^=case-row-]",
      ),
    );
    const index = links.indexOf(event.target as HTMLAnchorElement);
    if (index < 0 && event.target !== event.currentTarget) return;
    event.preventDefault();
    const next = links[index + (event.key === "ArrowDown" ? 1 : -1)];
    if (next) {
      next.focus({ preventScroll: true });
      next.scrollIntoView?.({ block: "nearest" });
    }
  }

  const row = (item: InboxItem, content: ReactNode, below?: ReactNode) => (
    <li key={item.id}>
      <Link
        href={queueHref(query, { arende: item.id, grupp: item.group ?? null })}
        prefetch={false}
        scroll={false}
        id={`case-row-${item.id}`}
        className={styles.queueRow}
        aria-current={selected === item.id ? "true" : undefined}
      >
        {content}
      </Link>
      {below}
    </li>
  );
  const plainRow = (item: InboxItem) =>
    row(
      item,
      <QueueRow
        item={item}
        unsaved={unsaved.has(item.id)}
        userId={user.id}
        now={now}
      />,
    );

  function section({ group, count, shown }: NonNullable<typeof groups>[0]) {
    const yours = YOUR_GROUPS.includes(group);
    const folds = group === "vantar" || group === "andra";
    const open = whole.includes(group);
    const name = t(`queue.groups.${group}.name`);
    const why = t(`queue.groups.${group}.why`, { defaultValue: "" });
    // `shown` is also all of them for a search, and beside an open case that would be hidden
    const toggle = !searched && (open || shown < count) && (
      <Link
        href={queueHref(query, {
          visa:
            (open
              ? whole.filter((other) => other !== group)
              : [...whole, group]
            ).join(",") || null,
          arende: selected,
          grupp: openGroup,
        })}
        prefetch={false}
        scroll={false}
        className={`sb-link ${styles.groupToggle}`}
        aria-expanded={open}
        aria-controls={`grupp-${group}`}
      >
        {open
          ? t(folds ? "queue.hide" : "queue.showFewer")
          : folds
            ? t("queue.show")
            : t("queue.showWhole", { count })}
        <span className={styles.srOnly}>: {name}</span>
      </Link>
    );
    const rows = data.items.filter((item) => item.group === group);
    return (
      <section
        key={group}
        id={`grupp-${group}`}
        className={styles.group}
        aria-labelledby={`grupp-${group}-namn`}
      >
        <header>
          <h2 id={`grupp-${group}-namn`}>{name}</h2>
          <span className={styles.groupCount} data-group={group}>
            {count}
          </span>
          {folds && toggle}
          {why && <p>{why}</p>}
        </header>
        {rows.length > 0 && (
          <ul
            className={yours ? `sb-card ${styles.caseList}` : styles.caseList}
          >
            {yours
              ? rows.map((item, index) =>
                  row(
                    item,
                    <TodoRow
                      item={item}
                      unsaved={unsaved.has(item.id)}
                      userId={user.id}
                      now={now}
                      // one green button on the page: the first thing to do, the open case's own, or "Ge alla till"
                      first={
                        !ofOne &&
                        selected === null &&
                        index === 0 &&
                        groups?.[0].group === group
                      }
                    />,
                    group === "liggande" &&
                      selected === null &&
                      people.length > 0 && (
                        <div className={styles.rowAssign}>
                          <AssignItem
                            item={item}
                            people={people.filter(
                              (person) => person.id !== item.assigned_to?.id,
                            )}
                            location="list"
                          />
                        </div>
                      ),
                  ),
                )
              : rows.map(plainRow)}
          </ul>
        )}
        {!folds && toggle}
      </section>
    );
  }

  // what someone who is away has stands together, also what has not waited long
  const some = (inside: boolean) =>
    (groups ?? []).filter(
      (g) => (ofOne || YOUR_GROUPS.includes(g.group)) === inside,
    );
  const yourGroups = some(true);
  const otherGroups = some(false);
  const needsYou = data.needs_you ?? 0;
  const firstName = user.name?.trim().split(/\s+/)[0];
  const reading = data.interpretation;

  const nothingHere = (
    <div className={`sb-card ${styles.emptyList}`}>
      <p>{t("queue.empty")}</p>
      <Link
        href={filterHref({
          mode: null,
          order: null,
          herd: null,
          bought: null,
          exact: null,
          ansvarig: null,
        })}
        className="sb-btn sb-btn-secondary"
        prefetch={false}
      >
        {t("queue.reset")}
      </Link>
    </div>
  );

  const tools = (
    <div className={styles.tools}>
      <nav className={styles.toolLinks} aria-label={t("queue.toolsLabel")}>
        {modeCounts &&
          (groups ? (
            <Link
              href={filterHref({ mode: "klara" })}
              prefetch={false}
              className="sb-link"
            >
              {t("queue.closed", { count: modeCounts.klara })}
            </Link>
          ) : (
            <Link
              href={filterHref({ mode: null, order: null })}
              prefetch={false}
              className="sb-link"
            >
              {t("queue.toOpen")}
            </Link>
          ))}
        {/* what one person has is read from every genebank (#743) */}
        {data.scope && !ofOne && (
          <Link
            href={filterHref({
              scope: data.scope === "mina" ? "alla" : "mina",
            })}
            prefetch={false}
            scroll={false}
            className="sb-link"
          >
            {t(data.scope === "mina" ? "queue.allScope" : "queue.myScope")}
          </Link>
        )}
      </nav>
      <details className={styles.stateHelp}>
        <summary>{t("queue.helpTitle")}</summary>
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
        <p>{t("queue.keys")}</p>
      </details>
      {assignment}
      {reading && reading.interpreter !== "av" && (
        <p className={styles.listMeta}>
          {t("queue.reading", { count: reading.waiting })}{" "}
          {reading.last_done_at &&
            t("queue.lastRead", { time: formatTime(reading.last_done_at) })}
        </p>
      )}
    </div>
  );

  return (
    <div
      onClickCapture={(e) => {
        if (e.target instanceof Element && e.target.closest("a"))
          cancelSearch();
        if (selected === null) scrolled.current = window.scrollY;
        const row =
          e.target instanceof Element && e.target.closest('a[id^="case-row-"]');
        if (row)
          held.current = { id: row.id, top: row.getBoundingClientRect().top };
      }}
    >
      <header ref={header} className={styles.inboxHeader}>
        <h1>{t("sidebar.inkorg")}</h1>
        <HandbookStart />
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
        {groups && (
          <nav className={styles.jump} aria-label={t("queue.jumpLabel")}>
            <p>
              {firstName && `${t("queue.hello", { name: firstName })} `}
              {needsYou
                ? t("queue.needsYou", { count: needsYou })
                : t("queue.needsNone")}
            </p>
            {groups
              .filter(({ group }) => ["mina", "nya", "vantar"].includes(group))
              .map(({ group, count, shown }) => (
                <Link
                  key={group}
                  prefetch={false}
                  className="sb-link"
                  href={
                    queueHref(query, {
                      visa: shown
                        ? whole.join(",")
                        : [...whole, group].join(","),
                      arende: selected,
                      grupp: openGroup,
                    }) + `#grupp-${group}`
                  }
                >
                  {t(`queue.groups.${group}.name`)} ({count})
                </Link>
              ))}
            {people.length > 0 && (
              <a className="sb-link" href="#borta">
                {t("queueAssignment.awayTitle")}
              </a>
            )}
          </nav>
        )}
      </header>
      {alarms}
      <div
        className={styles.queueGrid}
        data-show-item={selected !== null}
        data-grouped={Boolean(groups)}
        data-view={selected === null ? undefined : why ? "full" : "cut"}
      >
        <section
          ref={list}
          tabIndex={-1}
          className={styles.queueList}
          aria-label={t("queue.listLabel")}
          onKeyDown={arrow}
        >
          <div>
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
            <QueueUndoStatus location="list" />
            {ofOne && (
              <>
                {away}
                <p className={styles.listFilter}>
                  <Link
                    href={filterHref({ ansvarig: null })}
                    prefetch={false}
                    scroll={false}
                    className="sb-link"
                  >
                    {t("queue.leaveAway")}
                  </Link>
                </p>
              </>
            )}
            {groups ? (
              <>
                {yourGroups.map(section)}
                {searched && !groups.length && nothingHere}
                {!yourGroups.length &&
                  !ofOne &&
                  !(searched && !groups.length) && (
                    <div className={`sb-card ${styles.emptyList}`}>
                      <h2>
                        {t(
                          searched
                            ? "queue.noneFound"
                            : needsYou
                              ? "queue.elsewhere"
                              : "queue.allDone",
                        )}
                      </h2>
                      {!searched && groups.some((g) => g.group === "nya") && (
                        <p>{t("queue.spareTime")}</p>
                      )}
                    </div>
                  )}
              </>
            ) : (
              <>
                <div className={styles.listToolbar}>
                  <h2>{t("queue.modes.klara")}</h2>
                  <select
                    className="sb-input"
                    aria-label={t("queue.order")}
                    disabled={!modeCounts}
                    value={params.get("order") || "oldest"}
                    onChange={(event) => {
                      cancelSearch();
                      router.replace(
                        filterHref({
                          order:
                            event.target.value === "newest" ? "newest" : null,
                        }),
                        { scroll: false },
                      );
                    }}
                  >
                    <option value="oldest">{t("queue.oldest")}</option>
                    <option value="newest">{t("queue.newest")}</option>
                  </select>
                  <p>{t("queue.help.klara")}</p>
                </div>
                <p className={styles.listMeta}>
                  {t("queue.count", { count: data.total })}
                </p>
                {data.items.length ? (
                  <ul className={`sb-card ${styles.caseList}`}>
                    {data.items.map(plainRow)}
                  </ul>
                ) : (
                  nothingHere
                )}
                {(offset > 0 || data.total > data.items.length) && (
                  <nav
                    className={styles.pagination}
                    aria-label={t("queue.pages")}
                  >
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
                        href={queueHref(query, {
                          offset: offset + 50,
                          arende: null,
                        })}
                      >
                        {t("queue.next")}
                      </Link>
                    )}
                  </nav>
                )}
              </>
            )}
          </div>
          <div className={styles.rest}>
            {otherGroups.map(section)}
            {tools}
          </div>
        </section>
        {(selected !== null || !groups) && (
          <section
            tabIndex={-1}
            ref={pane}
            className={styles.detailPane}
            aria-label={t("queue.caseLabel")}
            onFocus={(event) => {
              // the keyboard reaches what is cut away: show it
              if (
                event.target.matches(":focus-visible") &&
                isCutAway(event.target)
              )
                show("focus");
            }}
          >
            <CaseView.Provider value={view}>
              {children ?? (
                <p className={styles.emptyPane}>{t("queue.selectCase")}</p>
              )}
            </CaseView.Provider>
          </section>
        )}
      </div>
    </div>
  );
}
