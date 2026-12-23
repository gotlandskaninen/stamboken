"use client";

import { useTranslation } from "react-i18next";
import styles from "./demo-banner.module.css";

/**
 * Unmissable demo-mode banner. The caller renders it only in demo mode; when
 * shown it is deliberately impossible to hide — no dismiss button, no
 * persisted-dismissal storage — so a demo user can never lose the "everything
 * resets nightly" warning. `action` is the way back, on pages that have one.
 *
 * Terminology (user-approved copy): demo mode is "testmiljön" in UI text;
 * "demo"/"prod" remain the internal Mode values.
 */
export function DemoBanner({ action }: { action?: React.ReactNode }) {
  const { t } = useTranslation();
  return (
    <div role="alert" className={styles.band}>
      <p>
        <strong>{t("mode.demo.name")}</strong>{" "}
        <span className={styles.wide}>{t("mode.demo.band")}</span>
        <span className={styles.phone}>{t("mode.demo.bandShort")}</span>
      </p>
      {action}
    </div>
  );
}
