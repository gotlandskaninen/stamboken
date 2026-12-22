"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePathname } from "next/navigation";
import { useTranslation } from "react-i18next";
import { openDialog } from "@/components/tyck-till/pointing";
import styles from "./new-version.module.css";

const EVERY = 5 * 60_000;
const RELOADED = "sb-reloaded-for";
const REFUSED_LATE = "sb-refused-late";

const OPEN = [
  '.MuiModal-root:not([aria-hidden="true"])',
  '[role="dialog"]:not([aria-hidden="true"])',
  "dialog[open]",
  // Tyck till closes its sheet while one points, and keeps the picture in it afterwards
  "[data-tyck-pointing]",
  "[data-tyck-shot]",
].join();
// Controls that change a form without an input event: a chip, a MUI option, a calendar day, a masking box.
const CONTROL =
  'button, label, canvas, [role="button"], [role="option"], [role="radio"], [role="checkbox"], [role="switch"], [role="gridcell"]';
// Fields that take a key themselves: a date is stepped or cleared without an input event.
const FIELD =
  '[contenteditable="true"], [role="spinbutton"], [role="combobox"]';

// The page and what it opens, not the topbar's own buttons: they stay from page to page.
const PAGE = "main, .MuiModal-root, .MuiPopper-root";

/** One automatic reload per version and tab, so servers that answer differently during a deploy make no loop. */
function firstReloadFor(version: string): boolean {
  try {
    const done: string[] = JSON.parse(sessionStorage.getItem(RELOADED) ?? "[]");
    if (done.includes(version)) return false;
    sessionStorage.setItem(RELOADED, JSON.stringify([...done, version]));
    return true;
  } catch {
    return false; // storage is blocked: the row instead
  }
}

/** The address when Next fetches another page to show, as router.push does; not a prefetch or a refresh. */
function pageAsked([input, init]: Parameters<typeof fetch>): string | null {
  const headers = new Headers(init?.headers);
  if (!headers.has("rsc") || headers.has("next-router-prefetch")) return null;
  const url = new URL(String(input), window.location.href);
  if (url.pathname === window.location.pathname) return null;
  url.searchParams.delete("_rsc");
  return url.href;
}

/**
 * An open page gets the new version after a deploy (#679). `version` is the build that rendered the page. The server
 * is asked when the tab comes into view and every five minutes while it shows. A page where nothing has been touched
 * reloads by itself; otherwise, and whenever that is unsure, a row asks the member to.
 */
export function NewVersion({ version }: { version: string }) {
  const { t } = useTranslation();
  const pathname = usePathname();
  const [newer, setNewer] = useState(false);
  const [refused, setRefused] = useState(false);
  const [host, setHost] = useState<Element | null>(null);
  const [readAgain, setReadAgain] = useState(0);
  const rowRef = useRef<HTMLDivElement>(null);
  const touched = useRef(new Set<Element>());

  // What was typed on the page before is gone with it; a field still here (Tyck till) may hold text.
  useEffect(() => {
    for (const el of touched.current)
      if (!el.isConnected) touched.current.delete(el);
  }, [pathname]);

  useEffect(() => {
    const note = (e: Event) => {
      if (!(e.target instanceof Element)) return;
      if (e.type === "click" || e.type === "keydown") {
        if ((e as KeyboardEvent).key === "Tab") return;
        if (!e.target.closest(PAGE) || e.target.closest("a[href]")) return;
        const own = e.type === "keydown" ? `${CONTROL}, ${FIELD}` : CONTROL;
        if (!e.target.closest(own)) return;
      }
      touched.current.add(e.target);
    };
    // A save from a page that is gone was refused: this one tells, and does not reload the message away.
    const late = () => {
      touched.current.add(document.body);
      setRefused(true);
    };
    const events = ["input", "change", "drop", "paste", "click", "keydown"];
    events.forEach((name) => document.addEventListener(name, note, true));
    window.addEventListener(REFUSED_LATE, late);
    return () => {
      events.forEach((name) => document.removeEventListener(name, note, true));
      window.removeEventListener(REFUSED_LATE, late);
    };
  }, []);

  useEffect(() => {
    const nothingToLose = () =>
      touched.current.size === 0 &&
      !document.querySelector(OPEN) &&
      // useLeaveWarning's listeners answer for what they hold
      window.dispatchEvent(new Event("beforeunload", { cancelable: true }));

    let timer: ReturnType<typeof setTimeout>;
    let asked = new AbortController();
    const check = async () => {
      clearTimeout(timer);
      if (document.visibilityState !== "visible") return;
      timer = setTimeout(check, EVERY);
      asked.abort();
      const { signal } = (asked = new AbortController());
      try {
        const res = await fetch("/stamboken/version.json", {
          cache: "no-store",
          signal,
        });
        if (!res.ok) return; // mid-deploy: unknown, asked again later
        const { version: current } = await res.json();
        if (typeof current !== "string") return;
        // A late answer: this shell is gone and cannot tell what is typed in the next one, or the tab is hidden.
        if (signal.aborted || document.visibilityState !== "visible") return;
        if (current !== version && nothingToLose() && firstReloadFor(current))
          window.location.reload();
        else setNewer(current !== version);
      } catch {
        // offline or mid-deploy: unknown, asked again later
      }
    };
    timer = setTimeout(check, EVERY);
    document.addEventListener("visibilitychange", check);

    // The server refuses a Server Action from an older build. Next then throws, and the error page would take the
    // place of the form with everything typed in it. So the call is left unanswered: the form stays, and the row
    // tells that nothing was saved. React then holds every transition back, and Next navigates in transitions: another
    // page that a button asks for is loaded in full instead.
    const { fetch: original } = window;
    let stuck = false;
    let gone = false;
    const watching: typeof fetch = async (...args) => {
      const page = stuck && pageAsked(args);
      if (page) window.location.assign(page);
      else {
        const res = await original(...args);
        if (res.headers.get("x-nextjs-action-not-found") !== "1") return res;
        if (gone) {
          // Next let a navigation pass the call: no form here to keep, and what is typed in the next shell is unknown.
          window.dispatchEvent(new Event(REFUSED_LATE));
          return res;
        }
        stuck = true;
        document.documentElement.toggleAttribute("data-save-refused", true); // an upload no longer asks to be waited for
        setRefused(true);
        void check();
      }
      return new Promise<never>(() => {});
    };
    window.fetch = watching;
    return () => {
      gone = true;
      document.documentElement.removeAttribute("data-save-refused");
      clearTimeout(timer);
      asked.abort();
      document.removeEventListener("visibilitychange", check);
      if (window.fetch === watching) window.fetch = original;
    };
  }, [version]);

  // A link and Back to another page load it in full too. Within the page both work as they are: the entry of an open
  // dialog, a link to #. A reload there would lose what is typed.
  useEffect(() => {
    if (!refused) return;
    const page = window.location.pathname;
    const follow = (e: MouseEvent) => {
      const link = e.target instanceof Element && e.target.closest("a");
      if (!link || link.origin !== window.location.origin) return;
      if (
        link.hash &&
        link.search === window.location.search &&
        link.pathname === page
      )
        return;
      if (link.target || link.hasAttribute("download")) return;
      if (e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      window.location.assign(link.href);
    };
    const back = () => {
      if (window.location.pathname !== page) window.location.reload();
    };
    window.addEventListener("click", follow, true); // before next/link, which leaves a prevented click alone
    window.addEventListener("popstate", back);
    return () => {
      window.removeEventListener("click", follow, true);
      window.removeEventListener("popstate", back);
    };
  }, [refused]);

  const shown = newer || refused;
  // An open dialog hides the rest of the page from screen readers and takes the clicks: the row moves into it.
  // A menu hides it too, but is soon closed: a row that came meanwhile is read out then.
  useEffect(() => {
    if (!shown) return;
    const covered = () => !!rowRef.current?.closest('[aria-hidden="true"]');
    let missed = covered();
    const find = () => {
      const dialog = document.querySelector("dialog[open]") ?? openDialog();
      setHost(dialog);
      if (!missed || (!dialog && covered())) return;
      missed = false;
      if (!dialog) setReadAgain((n) => n + 1);
    };
    find();
    const dialogs = new MutationObserver(find);
    dialogs.observe(document.body, {
      childList: true,
      subtree: true,
      attributeFilter: ["open", "aria-hidden"],
    });
    return () => dialogs.disconnect();
  }, [shown, refused]);

  // What sticks under the topbar sticks under the row too: tabs, the report's toolbar, the inbox columns.
  useEffect(() => {
    const el = rowRef.current;
    if (!el || host) return;
    const { style } = document.documentElement;
    const size = new ResizeObserver(() =>
      style.setProperty("--sb-notice", `${el.offsetHeight}px`),
    );
    size.observe(el);
    return () => {
      size.disconnect();
      style.removeProperty("--sb-notice");
    };
  }, [shown, refused, host, readAgain]);

  if (!shown) return null;
  const row = (
    <div
      ref={rowRef}
      key={`${refused}${readAgain}`} // read out again when a refused save changes the text
      role="alert"
      className={host ? `${styles.row} ${styles.inDialog}` : styles.row}
    >
      <p>{t(refused ? "newVersion.refused" : "newVersion.available")}</p>
      <button
        type="button"
        className="sb-btn sb-btn-secondary sb-btn-sm"
        onClick={() => window.location.reload()}
      >
        {t("newVersion.reload")}
      </button>
    </div>
  );
  return host ? createPortal(row, host) : row;
}
