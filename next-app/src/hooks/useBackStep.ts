import { useEffect, useRef, type RefObject } from "react";

// The open dialogs, the topmost last. Back is the topmost one's alone, and they share one history entry.
const stack: RefObject<() => boolean>[] = [];
// whether that entry is the current one, and the address it was pushed on
let pushed = false;
let href = "";
// leave()'s history.back() calls not landed yet: their popstate is no Back
let leaving = 0;
let next: (() => void) | null = null;

/**
 * For a dialog that goes to another page when it closes (a save): takes the dialog's history entry first and runs
 * `go` when it is gone, so no extra Back is left between the two pages. Runs it now when there is no entry.
 */
export function afterBackStep(go: () => void) {
  if (pushed) takeBack();
  if (leaving > 0) next = go;
  else go();
}

const takeBack = () => {
  pushed = false;
  leaving++;
  window.history.back();
};

const runNext = () => {
  const go = next;
  next = null;
  go?.();
};

// A new page is on its way. Next changes the address only when it has arrived, so nothing else shows it.
let pageLeaving = false;
/** For a menu that calls router.push. A clicked link, the address bar and a reload are seen here. */
export const leavePage = () => {
  pageLeaving = true;
};

/** beforeunload: the page is leaving, unless a warning asks and the user stays. */
export const noteUnload = (event: Event) => {
  const before = pageLeaving;
  leavePage();
  // runs after the warning's own listener, and after the question is answered
  setTimeout(() => {
    if (event.defaultPrevented) pageLeaving = before;
  });
};

const onClick = (event: MouseEvent) => {
  const link = (event.target as Element | null)?.closest?.("a");
  if (link?.protocol === "mailto:") {
    // the page stays, but Chrome sends a beforeunload
    const before = pageLeaving;
    setTimeout(() => {
      pageLeaving = before;
    });
    return;
  }
  if (
    link?.href &&
    !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) &&
    (!link.target || link.target === "_self") &&
    !link.hasAttribute("download") &&
    link.pathname !== window.location.pathname
  )
    leavePage();
};

// `reuse`: the current entry may already be one (StrictMode mounts twice in development, or Forward lands on one
// whose state Next rewrote). The address is remembered too: a router.replace can take a dialog's entry over.
const push = (reuse = false) => {
  const here = () => `${entryKey()} ${window.location.href}`;
  if (!reuse || !(window.history.state?.backStep || entries.has(here())))
    window.history.pushState({ backStep: true }, "");
  const key = entryKey();
  if (key) {
    remember(key);
    remember(here());
  }
  pushed = true;
  orphan = false;
  href = window.location.href;
};

// In the capture phase, so that Next does not see a step that stays on the page: it would take it as a navigation
// and drop a router.refresh() on its way.
// A dialog's entry with no dialog on it, left by Forward, a link or a reload: Back from it goes past the entry
// under it too, which shows the same page. Next rewrites an entry's state, so the entry is also known by its key.
// kept for the tab: a reload after a router.refresh() finds the entry's state rewritten
const STORE = "sb-dialog-entries";
const stored = (): string[] => {
  try {
    return JSON.parse(window.sessionStorage.getItem(STORE) ?? "[]");
  } catch {
    return [];
  }
};
const entries = new Set<string>(typeof window !== "undefined" ? stored() : []);
const remember = (key: string) => {
  entries.add(key);
  try {
    window.sessionStorage.setItem(
      STORE,
      JSON.stringify([...entries].slice(-50)),
    );
  } catch {
    // no storage: the state flag is still there
  }
};
const entryKey = () =>
  (window as { navigation?: { currentEntry?: { key: string } | null } })
    .navigation?.currentEntry?.key;
const isDialogEntry = () =>
  !!window.history.state?.backStep || entries.has(entryKey() ?? "");
let orphan = typeof window !== "undefined" && isDialogEntry();
let orphanHref = typeof window !== "undefined" ? window.location.href : "";

const onStray = () => {
  if (stack.length > 0) return;
  const dialogs = isDialogEntry();
  const skip = orphan && !dialogs && window.location.href === orphanHref;
  orphan = dialogs;
  orphanHref = window.location.href;
  if (skip) window.history.back();
};
// Listens from the start, for the entry a reload left. It steps in only when no dialog is open.
if (typeof window !== "undefined") window.addEventListener("popstate", onStray);

const onPop = (event: PopStateEvent) => {
  const stays = window.location.href === href;
  if (leaving > 0) {
    leaving--;
    if (stays) event.stopImmediatePropagation();
    if (leaving > 0) return;
    // a dialog that opened while the back() was on its way (a push before it lands would race it)
    if (next) runNext();
    else if (stack.length > 0 && !pushed) push();
    return;
  }
  const top = stack[stack.length - 1];
  if (!top || !pushed) return;
  // A page on its way: Next has to see Back to give it up.
  if (stays && !pageLeaving) event.stopImmediatePropagation();
  pageLeaving = false;
  pushed = false;
  // put back when the dialog stays open, or there is another one under it
  if (top.current() || stack.length > 1) push();
};

/**
 * The phone's Back closes the topmost open dialog instead of leaving the page with what was typed (drift #165,
 * #689): one history entry while any dialog is open. `onBack` runs on Back and returns true when the dialog stays
 * open (a step closed, a question asked, a save running): the entry Back took is then put back. Returns `leave`,
 * for a button that closes the dialog: the last one takes the entry. A link that navigates leaves it, also when
 * the dialog closes (a save is done) before the new page has come: the back() would stop it.
 */
export function useBackStep(onBack: () => boolean): () => void {
  const onBackRef = useRef(onBack);
  useEffect(() => {
    onBackRef.current = onBack;
  });
  const remove = () => {
    const i = stack.indexOf(onBackRef);
    if (i >= 0) stack.splice(i, 1);
  };
  useEffect(() => {
    pageLeaving = false;
    if (stack.length === 0) pushed = false; // a link may have left the last one behind
    stack.push(onBackRef);
    window.addEventListener("popstate", onPop, true);
    window.addEventListener("click", onClick);
    window.addEventListener("beforeunload", noteUnload);
    if (!pushed && leaving === 0) push(true);
    return () => {
      remove();
      if (stack.length > 0) return;
      window.removeEventListener("click", onClick);
      window.removeEventListener("beforeunload", noteUnload);
    };
  }, []);
  return () => {
    remove();
    if (stack.length > 0 || !pushed) return;
    if (pageLeaving) pushed = false;
    else takeBack();
  };
}

/**
 * `{open && <BackStep onBack={…} />}`: useBackStep for a dialog that has no component of its own to call it in, or
 * for a page whose dialogs share one chain. Closing the dialog any other way takes the entry back, unless the page
 * itself was left: then the entry is behind the new page. `navigating`: set it when the dialog closes with a
 * router.replace on its way, which takes the entry over; a back() would undo it.
 */
export function BackStep({
  onBack,
  navigating,
}: {
  onBack: () => boolean;
  navigating?: RefObject<boolean>;
}) {
  const leave = useBackStep(onBack);
  const leaveRef = useRef(leave);
  useEffect(() => {
    leaveRef.current = leave;
  });
  useEffect(() => {
    const { pathname } = window.location;
    return () => {
      if (!navigating?.current && window.location.pathname === pathname)
        leaveRef.current();
      if (navigating) navigating.current = false;
    };
  }, [navigating]);
  return null;
}
