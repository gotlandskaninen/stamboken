"use client";

import React from "react";
import CheckRounded from "@mui/icons-material/CheckRounded";
import { useTranslation } from "react-i18next";
import type { Individual } from "@/redux/api/apiSlice";
import { MANUAL_PATH, TRIED_DEMO_KEY } from "@/lib/constants";
import { readModeCookieClient } from "@/lib/mode";
import { useUser } from "@/lib/user-context";
import { ModeSwitchButton } from "@/components/shell/ModeSwitch.client";
import { useHideTourOffer, useStartTour } from "@/components/tour/Tour.client";
import {
  MbCard,
  rabbitStatus,
  type BreedingRecord,
  type TabValue,
} from "./min-besattning-ui";
import styles from "./min-besattning.module.css";

export interface OnboardingStep {
  title: string;
  text: string;
  done: boolean;
  manual: string;
  /** Link text into the manual, distinct per step for screen readers. */
  more: string;
}

// A new herd cannot register its own first rabbit: the add-rabbit dialog needs
// a mother already in the herd. The start animals arrive when the seller sells
// them to the herd, so that is step one.
export function onboardingSteps(
  individuals: Individual[],
  breedings: BreedingRecord[],
  // undefined: no test environment step (the user has no menu item for it)
  triedDemo?: boolean,
): OnboardingStep[] {
  // Living, uncastrated breeding stock. Not "Aktiv": that needs a life sign
  // within 13 months, which a herd that has not bred may lack.
  const stock = individuals.filter(
    (i) => rabbitStatus(i) !== "Död" && !i.castration_date,
  );
  const steps: OnboardingStep[] = [
    {
      title: "Ta emot dina startdjur",
      text: "När du har köpt dina startdjur säljer uppfödaren dem till din besättning i Stamboken. De syns sedan under Kaniner. Du behöver minst en hane och en hona.",
      done:
        stock.some((i) => i.sex === "male") &&
        stock.some((i) => i.sex === "female"),
      manual: "#sälja-eller-flytta-en-kanin",
      more: "Så säljer uppfödaren",
    },
    {
      title: "Lägg till en bild",
      text: "Öppna en kanin under Kaniner och klicka Lägg till bilder, så känner andra igen den.",
      done: individuals.some((i) => i.has_photo),
      manual: "#lägg-till-bilder-på-en-kanin",
      more: "Så lägger du till bilder",
    },
    {
      title: "Registrera din första parning",
      text: "När du parar dina djur registrerar du parningen. Stamboken räknar då ut när ungarna väntas.",
      done: breedings.length > 0,
      manual: "#registrera-en-parning",
      more: "Så registrerar du en parning",
    },
  ];
  if (triedDemo === undefined) return steps;
  return [
    ...steps,
    {
      title: "Prova i testmiljön",
      text: "Vill du prova utan att ändra något på riktigt? I testmiljön kan du klicka runt fritt. Allt återställs varje natt.",
      done: triedDemo,
      manual: "#testmiljön-och-riktiga-stamboken",
      more: "Om testmiljön",
    },
  ];
}

/**
 * Getting-started steps for a herd that has not bred yet (issue #41). Whether
 * a step is done comes from the herd's own data, so it holds across browsers
 * and logins; only "Stäng" and the test environment step (#228) are
 * remembered per browser.
 */
export default function OnboardingChecklist({
  herd,
  breedings,
  herdNumber,
  onGoTab,
  onNewMating,
}: {
  herd: { is_active?: boolean; individuals?: Individual[] } | null;
  breedings: BreedingRecord[] | null;
  herdNumber: string;
  onGoTab: (tab: TabValue) => void;
  onNewMating: () => void;
}) {
  const user = useUser();
  const startTour = useStartTour();
  const { t } = useTranslation();
  // Per mode too: Stäng in the test environment must not hide the list in
  // the real stamboken (same origin, the mode is a cookie).
  const key = `sb-onboarding-dismissed-${readModeCookieClient()}-${herdNumber}`;
  // Read per render, not once: the herd switcher changes herdNumber without
  // remounting. Min besättning renders tabs only after hydration, so reading
  // localStorage here cannot cause a markup mismatch.
  const [closedKey, setClosedKey] = React.useState<string | null>(null);
  let dismissed = closedKey === key;
  // Set by the switch (ModeSwitchProvider) when the user goes to the test environment.
  let triedDemo = false;
  try {
    dismissed ||= localStorage.getItem(key) === "1";
    triedDemo = localStorage.getItem(TRIED_DEMO_KEY) === "1";
  } catch {
    // unavailable storage: only this visit's Stäng counts
  }

  // Only the owner gets "your start animals"; a herd that has bred is not
  // new; a failed fetch shows nothing.
  const shown =
    !!user?.is_owner?.includes(herdNumber) &&
    !dismissed &&
    !!herd?.is_active &&
    breedings?.length === 0;
  // One Visa runt on the page: the list's own replaces the offer.
  useHideTourOffer(shown && !!startTour);
  if (!shown || !herd || !breedings) return null;

  const individuals = herd.individuals ?? [];
  const steps = onboardingSteps(
    individuals,
    breedings,
    user.v2_prod_access ? triedDemo : undefined,
  );
  // The mating form needs a doe in the herd; the buck may be borrowed.
  const hasDoe = individuals.some(
    (i) => i.sex === "female" && rabbitStatus(i) !== "Död",
  );
  const actions: Array<React.ReactNode> = [
    null,
    individuals.length > 0 && (
      <button
        key="kaniner"
        type="button"
        className="sb-btn sb-btn-secondary sb-btn-sm"
        onClick={() => onGoTab("individuals")}
      >
        Till Kaniner
      </button>
    ),
    hasDoe && (
      <button
        key="parning"
        type="button"
        className="sb-btn sb-btn-secondary sb-btn-sm"
        onClick={onNewMating}
      >
        Ny parning
      </button>
    ),
    <ModeSwitchButton key="testmiljö" to="demo" />,
  ];

  const dismiss = () => {
    try {
      localStorage.setItem(key, "1");
    } catch {
      // unavailable storage: closed for this visit only
    }
    setClosedKey(key);
  };

  return (
    <div className={styles["mb-onboarding"]}>
      <MbCard
        title="Kom igång med din besättning"
        action={
          <button
            type="button"
            className="sb-btn sb-btn-ghost sb-btn-sm"
            aria-label="Stäng Kom igång med din besättning"
            onClick={dismiss}
          >
            Stäng
          </button>
        }
      >
        <ol
          className={styles["mb-onboarding-steps"]}
          // list-style: none drops list semantics in Safari/VoiceOver.
          role="list"
        >
          {steps.map((step, i) => (
            <li key={step.title} data-done={step.done}>
              <span className={styles["mb-onboarding-num"]} aria-hidden>
                {step.done ? <CheckRounded fontSize="small" /> : i + 1}
              </span>
              <div>
                <h3 className="sb-h6">
                  {step.title}
                  {step.done && (
                    <span className="sb-badge sb-badge-skog">Klart</span>
                  )}
                </h3>
                <p>{step.text}</p>
                <div className={styles["mb-onboarding-links"]}>
                  {!step.done && actions[i]}
                  <a href={MANUAL_PATH + step.manual}>{step.more}</a>
                </div>
              </div>
            </li>
          ))}
        </ol>
        {startTour && (
          <div
            className={`${styles["mb-onboarding-links"]} ${styles["mb-onboarding-tour"]}`}
          >
            <span>{t("tour.checklistLead")}</span>
            <button
              type="button"
              className="sb-btn sb-btn-secondary sb-btn-sm"
              onClick={startTour}
            >
              {t("tour.start")}
            </button>
          </div>
        )}
      </MbCard>
    </div>
  );
}
