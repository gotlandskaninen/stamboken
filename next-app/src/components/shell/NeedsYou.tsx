"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from "react";
import { NO_INBOX, type MenuCount } from "@/lib/inkorg";

const Tell = createContext<(count: number) => void>(() => {});
export const TellNeedsYou = Tell.Provider;

/**
 * The menu's numbers: the layout's, until a page has read a newer one. The layout is not read again when one goes
 * from page to page, so the number at Inkorg would differ from the page's own (#743).
 */
export function useMenuCount(inbox: MenuCount = NO_INBOX) {
  const [told, setTold] = useState({ inbox, needs_you: inbox.needs_you });
  const tell = useCallback(
    (needs_you: number) => setTold({ inbox, needs_you }),
    [inbox],
  );
  // a layout that has been read again has the newest
  const { needs_you } = told.inbox === inbox ? told : inbox;
  return [{ ...inbox, needs_you }, tell] as const;
}

/** On a page that has read how many cases need the user. */
export function NeedsYou({ count }: { count: number | null | undefined }) {
  const tell = useContext(Tell);
  useEffect(() => {
    if (count != null) tell(count);
  }, [count, tell]);
  return null;
}
