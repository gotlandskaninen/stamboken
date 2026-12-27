import { useEffect, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import type { InboxCount } from "@/lib/inkorg";
import { useMode } from "@/lib/mode-context";

/**
 * How many cases in the Inkorg need the user (#743), as at the top of the list; null until it is known. The layout
 * is not read again when one goes from page to page, so the menu asks on every page, and when `inbox` is read again.
 */
export function useNeedsYou(inbox: InboxCount): number | null {
  const mode = useMode();
  const page = `${usePathname()}?${useSearchParams()}`;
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
      .then((res) => (res.ok ? res.json() : Promise.reject(res)))
      .then((body: { needs_you: number }) => setCount(body.needs_you))
      .catch(() => {
        // the last one known stays; without one the unread notices show on the phone
        if (!asked.signal.aborted) setCount((known) => known ?? 0);
      });
    return () => asked.abort(); // a slow answer from the last page must not win
  }, [inbox, mode, page]);
  return inbox.works_in_queue ? count : 0;
}
