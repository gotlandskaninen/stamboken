"use client";

import React from "react";
import { flushSync } from "react-dom";
import { usePathname } from "next/navigation";
import { useTranslation } from "react-i18next";
import { Alert } from "@mui/material";
import type { Driver } from "driver.js";
import "driver.js/dist/driver.css";
import "./tour.css";
import { useOptionalUser } from "@/lib/user-context";
import { useMode } from "@/lib/mode-context";
import { useSnackbar } from "@/components/SnackbarProvider";
import { startPage } from "@/app/(app)/stamboken/(dashboard)/admin/_components/navConfig";
import { answerOffer, shouldOffer, stepsFor, visibleTarget } from "./tour";

interface Tour {
  /** Starts the tour on the current page. */
  start: () => void;
  /** The first-login offer is still unanswered and nothing hides it. */
  offerOpen: () => boolean;
  /** Calls back when offerOpen() may have changed. */
  subscribeOffer: (onChange: () => void) => () => void;
  /** Nej tack: saved at once. */
  decline: () => void;
  /** Hides the offer while another Visa runt button is on the page. */
  hideOffer: (hidden: boolean) => void;
}

/** null outside a TourProvider; then no Visa runt button is shown. */
export const TourContext = React.createContext<Tour | null>(null);

export const useStartTour = () => React.useContext(TourContext)?.start ?? null;

/** While the calling component shows its own Visa runt, the offer hides. */
export function useHideTourOffer(hidden: boolean) {
  const hideOffer = React.useContext(TourContext)?.hideOffer;
  React.useEffect(() => {
    if (!hideOffer || !hidden) return;
    hideOffer(true);
    return () => hideOffer(false);
  }, [hideOffer, hidden]);
}

const noSubscription = () => () => {};

const escapeHtml = (s: string) =>
  s.replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!,
  );

/**
 * The tour (stamboken #229): driver.js points at the parts of the current
 * page, one step at a time. It starts only when the user asks for it.
 */
export function TourProvider({ children }: { children: React.ReactNode }) {
  const user = useOptionalUser();
  const { t } = useTranslation();
  const { showSnackbar } = useSnackbar();
  const pathname = usePathname();
  const tour = React.useRef<Driver | null>(null);
  // Bumped by every end: a start still loading driver.js sees it and stops.
  const generation = React.useRef(0);
  // The offer's state is kept out of the context value, which never changes
  // while the page hydrates: a change there makes React client-render a page
  // still streaming in, and its server HTML stays behind as a hidden copy.
  const offer = React.useRef({
    answered: false,
    hidden: false,
    listeners: new Set<() => void>(),
  });
  const setOffer = React.useCallback(
    (change: { answered?: boolean; hidden?: boolean }) => {
      Object.assign(offer.current, change);
      offer.current.listeners.forEach((onChange) => onChange());
    },
    [],
  );

  const end = React.useCallback(() => {
    generation.current++;
    const running = tour.current;
    tour.current = null; // ended by us: leave focus where it is
    running?.destroy();
  }, []);
  // A new page has other parts: end the tour rather than point at nothing.
  React.useEffect(() => end, [pathname, end]);

  const start = React.useCallback(async () => {
    if (!user) return;
    end();
    const mine = generation.current;
    // driver.js returns focus to the last focused element, which after Nästa
    // is a button in the closed popover. Return it to where the tour started,
    // read before the await below unmounts the offer, or to the menu when
    // that button is gone.
    const opener = document.activeElement;
    let driver: typeof import("driver.js").driver;
    try {
      ({ driver } = await import("driver.js"));
    } catch {
      if (mine === generation.current) showSnackbar(t("tour.failed"), "error");
      return;
    }
    // The page changed, or another start came, while driver.js loaded.
    if (mine !== generation.current) return;
    const steps = stepsFor(user);
    if (steps.length === 0) {
      showSnackbar(t("tour.failed"), "error");
      return;
    }
    // The tour will run: it now counts as the answer to the offer. The offer
    // leaves the page before driver.js measures it, so nothing shifts after.
    answerOffer(user.id);
    flushSync(() => setOffer({ answered: true }));
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    // A resize or rotation can hide a top link mid-step: point anew.
    const onResize = () => {
      if (tour.current !== running)
        return window.removeEventListener("resize", onResize);
      const index = running.getActiveIndex();
      const shown = running.getActiveElement();
      if (index !== undefined && shown && shown.getClientRects().length === 0)
        running.moveTo(index);
    };
    const running = driver({
      steps: steps.map((step) => ({
        // Looked up when the step is shown, so it follows the layout.
        element: () => visibleTarget(step.target) ?? step.element,
        popover: {
          // driver.js sets both as HTML: every text is escaped.
          title: escapeHtml(t(`tour.steps.${step.id}.title`)),
          description:
            `<p>${escapeHtml(t(`tour.steps.${step.textKey}`))}</p>` +
            (step.href
              ? `<p><a href="${escapeHtml(step.href)}">${escapeHtml(t("tour.more"))}</a></p>`
              : ""),
        },
      })),
      animate: !still,
      smoothScroll: !still,
      showProgress: true,
      // Kept as driver.js placeholders, which it fills in per step.
      progressText: t("tour.progress", {
        current: "{{current}}",
        total: "{{total}}",
      }),
      nextBtnText: t("tour.next"),
      prevBtnText: t("tour.prev"),
      doneBtnText: t("tour.done"),
      closeBtnLabel: t("tour.close"),
      // A click on the highlighted link would leave the page mid-tour.
      disableActiveInteraction: true,
      popoverClass: "sb-tour",
      onPopoverRender: (popover) =>
        popover.wrapper.setAttribute("aria-modal", "true"),
      // Every close by the user (Klar, the cross, Esc, the overlay) comes here
      // first; driver.js then leaves the teardown to us. Its own onDestroyed
      // is skipped when Esc comes between two steps.
      onDestroyStarted: () => {
        window.removeEventListener("resize", onResize);
        running.destroy();
        if (tour.current !== running) return;
        tour.current = null;
        // After driver.js's own focus call, which can land on the old popover;
        // read then, since the width may have changed mid-tour.
        requestAnimationFrame(() => {
          const back =
            opener instanceof HTMLElement &&
            opener !== document.body &&
            opener.getClientRects().length > 0 // connected and shown
              ? opener
              : // The account button hides below 1280 px; the menu button stands in.
                (visibleTarget(
                  '[data-tour="user-menu"], [data-tour="menu"]',
                ) as HTMLElement | null);
          back?.focus();
        });
      },
      onDestroyed: () => window.removeEventListener("resize", onResize),
    });
    tour.current = running;
    window.addEventListener("resize", onResize);
    running.drive();
  }, [user, t, end, showSnackbar, setOffer]);

  const value = React.useMemo<Tour>(
    () => ({
      start,
      // localStorage, read on the client only (see TourOffer).
      offerOpen: () =>
        !!user &&
        !offer.current.answered &&
        !offer.current.hidden &&
        shouldOffer(user.id),
      subscribeOffer: (onChange) => {
        offer.current.listeners.add(onChange);
        return () => offer.current.listeners.delete(onChange);
      },
      decline: () => {
        end(); // a start still loading driver.js must not open the tour
        if (user) answerOffer(user.id);
        setOffer({ answered: true });
      },
      hideOffer: (hidden) => setOffer({ hidden }),
    }),
    [start, end, user, setOffer],
  );

  return <TourContext.Provider value={value}>{children}</TourContext.Provider>;
}

/**
 * The offer after the first login, on the page where the user lands (Min
 * besättning, or without a herd Adminpanelen or Alla kaniner). It stays until
 * the user answers, and never starts the tour itself.
 */
export function TourOffer() {
  const tour = React.useContext(TourContext);
  const user = useOptionalUser();
  const mode = useMode();
  const pathname = usePathname();
  const { t } = useTranslation();
  // "No" on the server, so hydration matches.
  const open = React.useSyncExternalStore(
    tour?.subscribeOffer ?? noSubscription,
    () => !!tour?.offerOpen(),
    () => false,
  );

  if (!tour || !open || !user) return null;
  if (pathname !== startPage(user, mode !== "prod")) return null;

  return (
    <Alert
      severity="info"
      role="region"
      aria-label={t("tour.offerLabel")}
      sx={{
        borderRadius: 0,
        alignItems: "center",
        flexWrap: "wrap",
        // Icon in line with the logo and the page (#335).
        px: "var(--sb-page-pad)",
      }}
      action={
        <span className="sb-tour-offer-actions">
          <button
            type="button"
            className="sb-btn sb-btn-sm"
            onClick={tour.start}
          >
            {t("tour.start")}
          </button>
          <button
            type="button"
            className="sb-btn sb-btn-ghost sb-btn-sm"
            onClick={tour.decline}
          >
            {t("tour.noThanks")}
          </button>
        </span>
      }
    >
      {t("tour.offer")}
    </Alert>
  );
}
