import { useEffect, useRef, type RefObject } from "react";

// leave()'s history.back() calls not landed yet: their popstate is no Back
let leaving = 0;

/**
 * The phone's Back steps back inside an open dialog instead of leaving the
 * page with what was typed (drift #165): one history entry while it is open,
 * as the yearly report's AddRabbit has. `onBack` runs on Back and returns
 * true when the dialog stays open (a step closed, a save running): the entry
 * Back took is then put back. Returns `leave`, for a button that closes the
 * dialog: it takes the entry. A link that navigates leaves it.
 */
export function useBackStep(onBack: () => boolean): () => void {
  // "owed": opened while an earlier dialog's back() was on its way, pushed when it lands (a push before it
  // would race the traversal)
  const entry = useRef<"none" | "owed" | "pushed">("none");
  const onBackRef = useRef(onBack);
  useEffect(() => {
    onBackRef.current = onBack;
  });
  useEffect(() => {
    if (leaving > 0) entry.current = "owed";
    else {
      // once: StrictMode mounts twice in development
      if (!window.history.state?.backStep)
        window.history.pushState({ backStep: true }, "");
      entry.current = "pushed";
    }
    const onPop = () => {
      if (leaving > 0) {
        if (entry.current === "owed") {
          window.history.pushState({ backStep: true }, "");
          entry.current = "pushed";
        }
        return;
      }
      if (entry.current !== "pushed") return;
      entry.current = "none";
      if (onBackRef.current()) {
        window.history.pushState({ backStep: true }, "");
        entry.current = "pushed";
      }
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  return () => {
    if (entry.current === "owed") entry.current = "none";
    else if (entry.current === "pushed") {
      entry.current = "none";
      leaving++;
      // counted down once every listener has seen this popstate
      window.addEventListener("popstate", () => setTimeout(() => leaving--), {
        once: true,
      });
      window.history.back();
    }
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
