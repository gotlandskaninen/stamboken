import { useEffect, useRef } from "react";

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
  const pushed = useRef(false);
  const onBackRef = useRef(onBack);
  useEffect(() => {
    onBackRef.current = onBack;
  });
  useEffect(() => {
    // once: StrictMode mounts twice in development
    if (!window.history.state?.backStep)
      window.history.pushState({ backStep: true }, "");
    pushed.current = true;
    const onPop = () => {
      if (leaving > 0) {
        // an earlier dialog's leave() landing after this one opened: this one keeps an entry
        if (pushed.current) window.history.pushState({ backStep: true }, "");
        return;
      }
      if (!pushed.current) return;
      pushed.current = false;
      if (onBackRef.current()) {
        window.history.pushState({ backStep: true }, "");
        pushed.current = true;
      }
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  return () => {
    if (pushed.current) {
      pushed.current = false;
      leaving++;
      // counted down once every listener has seen this popstate
      window.addEventListener("popstate", () => setTimeout(() => leaving--), {
        once: true,
      });
      window.history.back();
    }
  };
}
