"use client";

import { useEffect, useRef, useState } from "react";
import {
  unstable_isUnrecognizedActionError as isFromOldPage,
  usePathname,
} from "next/navigation";
import { useTranslation } from "react-i18next";
import styles from "./new-version.module.css";

const EVERY = 5 * 60_000;
const RELOADED = "sb-reloaded-for";
// Tyck till closes its sheet while one points.
const OPEN = '[role="dialog"], dialog[open], [data-tyck-pointing]';
// The page and what it opens, not the topbar's buttons or the menus: opening one is no work to lose.
const PAGE = "main, dialog, .MuiModal-root, .MuiPopper-root";
const LEADS_ON = 'a[href], [role="menu"], .MuiDrawer-root';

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

/**
 * An open page gets the new version after a deploy (#679). `version` is the build that rendered the page. The server
 * is asked when the tab comes into view and every five minutes while it shows. A page where nothing has been touched
 * reloads by itself; otherwise, and whenever that is unsure, a row asks the member to.
 */
export function NewVersion({ version }: { version: string }) {
  const { t } = useTranslation();
  const pathname = usePathname();
  const [newer, setNewer] = useState(false);
  const touched = useRef(new Set<Element>());

  // What was typed on the page before is gone with it; a field still here (Tyck till) may hold text.
  useEffect(() => {
    for (const el of touched.current)
      if (!el.isConnected) touched.current.delete(el);
  }, [pathname]);

  useEffect(() => {
    const note = (e: Event) => {
      if (!(e.target instanceof Element) || !e.target.closest(PAGE)) return;
      if (e.target.closest(LEADS_ON)) return;
      if (e.type === "keydown" && (e as KeyboardEvent).key === "Tab") return;
      touched.current.add(e.target);
    };
    // Clicks and keys too: a chip, a calendar day or a stepped date changes a form without an input event.
    const events = ["input", "change", "drop", "paste", "click", "keydown"];
    events.forEach((name) => document.addEventListener(name, note, true));
    return () =>
      events.forEach((name) => document.removeEventListener(name, note, true));
  }, []);

  useEffect(() => {
    const nothingToLose = () =>
      touched.current.size === 0 &&
      !document.querySelector(OPEN) &&
      // useLeaveWarning's listeners answer for what they hold
      window.dispatchEvent(new Event("beforeunload", { cancelable: true }));

    let gone = false;
    const check = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const res = await fetch("/stamboken/version.json", {
          cache: "no-store",
        });
        if (!res.ok) return; // mid-deploy: unknown, asked again later
        const { version: current } = await res.json();
        if (typeof current !== "string" || current === version) return;
        // A late answer: this shell is gone and cannot tell what is typed in the next one, or the tab is hidden.
        if (gone || document.visibilityState !== "visible") return;
        if (nothingToLose() && firstReloadFor(current))
          window.location.reload();
        else setNewer(true); // and stays: a late answer must not take back what a refused call said
      } catch {
        // offline or mid-deploy: unknown, asked again later
      }
    };
    // A refused call that nothing on the page catches: without the row the member sees nothing at all.
    const refused = (e: PromiseRejectionEvent) => {
      if (!isFromOldPage(e.reason)) return;
      touched.current.add(document.body); // no reload before the member has seen it
      setNewer(true);
    };
    const timer = setInterval(check, EVERY);
    document.addEventListener("visibilitychange", check);
    window.addEventListener("unhandledrejection", refused);
    return () => {
      gone = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("unhandledrejection", refused);
    };
  }, [version]);

  if (!newer) return null;
  return (
    <div role="alert" className={styles.row}>
      <p>{t("newVersion.available")}</p>
      <button
        type="button"
        className="sb-btn sb-btn-secondary sb-btn-sm"
        onClick={() => window.location.reload()}
      >
        {t("newVersion.reload")}
      </button>
    </div>
  );
}
