"use client";

import React from "react";
import { useRouter } from "next/navigation";
import { useTranslation } from "react-i18next";
import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
} from "@mui/material";
import { setMode } from "@/app/(app)/(auth)/actions";
import { DemoBanner } from "@/components/public/DemoBanner.client";
import { rawModeCookie } from "@/components/genetics/workList";
import { useAppDispatch } from "@/hooks/useAppDispatch";
import { TRIED_DEMO_KEY } from "@/lib/constants";
import { readModeCookieClient, type Mode } from "@/lib/mode";
import { useMode } from "@/lib/mode-context";
import { useUser } from "@/lib/user-context";
import { apiSlice } from "@/redux/api/apiSlice";
import styles from "./mode-switch.module.css";

/** The environment the switch goes to, its label (null: no switch for this account) and the question before it. */
type ModeSwitch = { to: Mode; label: string | null; ask: () => void };

const ModeSwitchCtx = React.createContext<ModeSwitch>({
  to: "demo",
  label: null,
  ask: () => {},
});

export const useModeSwitch = () => React.useContext(ModeSwitchCtx);

/** The switch between riktiga stamboken and testmiljön: one confirmation, asked from the menus and the buttons. */
export function ModeSwitchProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = React.useState(false);
  const [pending, setPending] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  const router = useRouter();
  const dispatch = useAppDispatch();
  const user = useUser();
  const to: Mode = useMode() === "prod" ? "demo" : "prod";

  const ask = React.useCallback(() => {
    setFailed(false);
    setOpen(true);
  }, []);
  const close = () => {
    if (!pending) setOpen(false);
  };

  const confirm = async () => {
    setPending(true);
    setFailed(false);
    try {
      await setMode(to);
      // setMode stays in testmiljön, without an error, when production does not confirm the access.
      if (readModeCookieClient() !== to) throw new Error("mode not switched");
    } catch (err) {
      setPending(false);
      // On the test host the browser is on its way to production.
      if ((err as { digest?: string })?.digest?.startsWith("NEXT_REDIRECT"))
        setOpen(false);
      else setFailed(true);
      return;
    }
    if (to === "demo") {
      try {
        localStorage.setItem(TRIED_DEMO_KEY, "1");
      } catch {
        // unavailable storage: the checklist step stays open
      }
    }
    // CR-01: RTK cache keys don't include mode; purge so refetches read the new
    // sb_mode cookie instead of the other backend's cached rows.
    dispatch(apiSlice.util.resetApiState());
    router.refresh();
    setPending(false);
    setOpen(false);
  };

  const label = user?.v2_prod_access ? t(`mode.${to}.switch`) : null;
  const value = React.useMemo(() => ({ to, label, ask }), [to, label, ask]);

  return (
    <ModeSwitchCtx.Provider value={value}>
      {children}
      <Dialog open={open} onClose={close} aria-labelledby="mode-dialog-title">
        <DialogTitle id="mode-dialog-title">{t(`mode.${to}.ask`)}</DialogTitle>
        <DialogContent>
          <DialogContentText>{t(`mode.${to}.text`)}</DialogContentText>
          {failed && (
            <p role="alert" className={styles.failed}>
              {t(`mode.${to}.failed`)}
            </p>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={close} disabled={pending}>
            {t("mode.cancel")}
          </Button>
          <Button
            onClick={confirm}
            disabled={pending}
            variant="contained"
            autoFocus
          >
            {pending ? t("mode.pending") : t(`mode.${to}.confirm`)}
          </Button>
        </DialogActions>
      </Dialog>
    </ModeSwitchCtx.Provider>
  );
}

/** The switch as a button on the page, for the accounts that have it and only where it goes to `to`. */
export function ModeSwitchButton({ to }: { to: Mode }) {
  const modeSwitch = useModeSwitch();
  if (!modeSwitch.label || modeSwitch.to !== to) return null;
  return (
    <button
      type="button"
      className="sb-btn sb-btn-secondary sb-btn-sm"
      onClick={modeSwitch.ask}
    >
      {modeSwitch.label}
    </button>
  );
}

/** Whether another tab has switched since this page was rendered: every tab shares the cookie. */
function useSwitchedElsewhere(mode: Mode): boolean {
  const [switched, setSwitched] = React.useState(false);
  React.useEffect(() => {
    // No cookie is a signed-out session, not a switch.
    const check = () =>
      setSwitched(
        rawModeCookie() !== undefined && readModeCookieClient() !== mode,
      );
    // focus too: of two windows side by side, both stay visible.
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [mode]);
  return switched;
}

/** What sticks further down the page sticks under the band, whose height follows its text and the buttons. */
function publishHeight(band: HTMLDivElement | null) {
  if (!band) return;
  const root = document.documentElement;
  const observer = new ResizeObserver(() =>
    root.style.setProperty(
      "--mode-band-height",
      `${band.getBoundingClientRect().height}px`,
    ),
  );
  observer.observe(band);
  return () => {
    observer.disconnect();
    root.style.removeProperty("--mode-band-height");
  };
}

/** First on the page: that this is testmiljön and the way back, and in either one that another tab has switched. */
export function ModeBand() {
  const { t } = useTranslation();
  const mode = useMode();
  const switched = useSwitchedElsewhere(mode);
  if (mode !== "demo" && !switched) return null;
  return (
    <div ref={publishHeight} className={styles.sticky}>
      {mode === "demo" && (
        <DemoBanner action={<ModeSwitchButton to="prod" />} />
      )}
      {switched && (
        <div role="alert" className={styles.elsewhere}>
          <p>{t(`mode.${mode}.switchedElsewhere`)}</p>
          <button
            type="button"
            className="sb-btn sb-btn-secondary sb-btn-sm"
            onClick={() => window.location.reload()}
          >
            {t("mode.reload")}
          </button>
        </div>
      )}
    </div>
  );
}
