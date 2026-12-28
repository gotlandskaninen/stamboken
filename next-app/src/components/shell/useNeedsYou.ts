import { useEffect, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import type { InboxCount } from "@/lib/inkorg";
import { useMode } from "@/lib/mode-context";

/**
 * How many cases in the Inkorg need the user (#743), as at the top of the list; null until it is known. The layout
 * is not read again when one goes from page to page, so the menu asks on every page, when `inbox` is read again, and by
 * the function returned with it.
 */
export function useNeedsYou(
  inbox: InboxCount,
): [count: number | null, askAgain: () => void] {
  const mode = useMode();
  const path = usePathname();
  const search = useSearchParams().toString();
  // there an open case or a filter reads the queue again; elsewhere a search field may write each letter in the address
  const page = path.startsWith("/stamboken/inkorg")
    ? `${path}?${search}`
    : path;
  const [again, setAgain] = useState(0);
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => {
    if (!inbox.works_in_queue) return;
    const asked = new AbortController();
    // The mode picks the API, by the RTK baseQuery's rule (modeAwareBaseQuery).
    const api =
      (mode === "demo" && process.env.NEXT_PUBLIC_API_TEST_URL) || "/api";
    fetch(`${api}/v2/inkorg/behover-dig`, {
      cache: "no-store",
      signal: asked.signal,
    })
      .then(async (res) => {
        // signed out or without the role: nothing there is theirs to do
        if (res.status === 401 || res.status === 403) return setCount(0);
        if (!res.ok) throw res;
        setCount((await res.json()).needs_you);
      })
      .catch(() => {
        // the last one known stays; without one the unread notices show on the phone
        if (!asked.signal.aborted) setCount((known) => known ?? 0);
      });
    return () => asked.abort(); // a slow answer from the last page must not win
  }, [inbox, mode, page, again]);
  return [
    inbox.works_in_queue ? count : 0,
    () => setAgain((times) => times + 1),
  ];
}
