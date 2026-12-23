"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { useTranslation } from "react-i18next";
import styles from "./new-version.module.css";

const EVERY = 5 * 60_000;
// A deploy swaps the servers in 20-40 s. A page loaded in the middle of it can lack a script, and then nothing works.
const SETTLE = 60_000;
const RELOADED = "sb-reloaded-for";
const OPEN = '[role="dialog"], dialog[open]';
// The page and what it opens, not the topbar's buttons or the menus: opening one is no work to lose.
const PAGE = "main, dialog, .MuiModal-root, .MuiPopper-root";
const LEADS_ON = 'a[href], [role="menu"], .MuiDrawer-root, .MuiBackdrop-root';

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
 * is asked when the tab comes into view, every five minutes while it shows and at a click on the page. A page where
 * nothing has been touched reloads by itself, once the server has given the same answer for a minute (#693); otherwise,
 * and whenever that is unsure, a row asks the member to.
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
    const nothingToLose = () =>
      touched.current.size === 0 && !document.querySelector(OPEN);

    let gone = false;
    let seen = version; // the server's latest answer, and whether a minute has passed since it changed
    let settled = false;
    let settling: ReturnType<typeof setTimeout> | undefined;
    const check = async () => {
      if (document.visibilityState !== "visible") return;
      const confirms = settled; // only a question asked after the minute
      try {
        const res = await fetch("/stamboken/version.json", {
          cache: "no-store",
        });
        if (!res.ok) return; // mid-deploy: unknown, asked again later
        const { version: current } = await res.json();
        if (typeof current !== "string") return;
        if (gone) return; // a late answer: this shell cannot tell what is typed in the next one
        if (current !== seen) {
          seen = current;
          settled = false;
          clearTimeout(settling);
          settling = setTimeout(() => {
            settled = true;
            void check();
          }, SETTLE);
        }
        if (current === version) return;
        if (!nothingToLose()) setNewer(true);
        else if (
          confirms &&
          settled &&
          document.visibilityState === "visible"
        ) {
          if (firstReloadFor(current)) window.location.reload();
          else setNewer(true);
        }
      } catch {
        // offline or mid-deploy: unknown, asked again later
      }
    };
    const note = (e: Event) => {
      if (!(e.target instanceof Element) || !e.target.closest(PAGE)) return;
      if (e.target.closest(LEADS_ON)) return;
      if (e.type === "keydown" && (e as KeyboardEvent).key === "Tab") return;
      touched.current.add(e.target);
      if (seen !== version) setNewer(true); // begun during the wait
      // A Spara from before an update is refused, and what the form then says, if anything, is to try again.
      if (e.type === "click") void check();
    };
    const timer = setInterval(check, EVERY);
    document.addEventListener("visibilitychange", check);
    // Clicks and keys too: a chip, a calendar day or a stepped date changes a form without an input event.
    const events = ["input", "change", "drop", "paste", "click", "keydown"];
    events.forEach((name) => document.addEventListener(name, note, true));
    return () => {
      gone = true;
      clearInterval(timer);
      clearTimeout(settling);
      document.removeEventListener("visibilitychange", check);
      events.forEach((name) => document.removeEventListener(name, note, true));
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
