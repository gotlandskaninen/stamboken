"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { QuestionGroup } from "@/lib/manualQuestions";
import { ManualLinks } from "./ManualLinks";
import styles from "./ManualStart.module.css";

/**
 * The questions of the manual's first page. On a phone each heading opens its
 * questions; on wider screens they all show. An address from before every
 * section had its own page (manual#logga-in) is sent on to that page.
 */
export function ManualStart({
  groups,
  pages,
}: {
  groups: QuestionGroup[];
  /** The page each anchor in the manual is on. */
  pages: Record<string, string>;
}) {
  const router = useRouter();
  const [open, setOpen] = useState<string[]>([]);

  useEffect(() => {
    const follow = () => {
      let anchor = window.location.hash.slice(1);
      try {
        anchor = decodeURIComponent(anchor);
      } catch {
        return; // not one of ours
      }
      if (Object.hasOwn(pages, anchor)) router.replace(pages[anchor]);
      else if (groups.some((g) => g.id === anchor)) setOpen([anchor]);
    };
    follow();
    window.addEventListener("hashchange", follow);
    return () => window.removeEventListener("hashchange", follow);
  }, [groups, pages, router]);

  const toggle = (id: string) => {
    const opens = !open.includes(id);
    setOpen(opens ? [...open, id] : open.filter((o) => o !== id));
    // the browser's back button then finds the same heading open
    window.history.replaceState(
      null,
      "",
      opens ? `#${id}` : window.location.pathname,
    );
  };

  return (
    <div className={styles.groups}>
      {groups.map(({ id, title, questions }) => (
        <section key={id} id={id} className={styles.group}>
          <h2>
            <span className={styles.wide}>{title}</span>
            <button
              type="button"
              className={styles.phone}
              aria-expanded={open.includes(id)}
              onClick={() => toggle(id)}
            >
              {title}
            </button>
          </h2>
          <ManualLinks
            links={questions}
            className={open.includes(id) ? undefined : styles.closed}
          />
        </section>
      ))}
    </div>
  );
}
