"use client";

import Link from "next/link";
import { useTranslation } from "react-i18next";
import {
  ModeSwitchButton,
  useModeSwitch,
} from "@/components/shell/ModeSwitch.client";
import { RequireMode, useMode } from "@/lib/mode-context";
import type { Mode } from "@/lib/mode";
import styles from "./marknad.module.css";

/**
 * The seller's form only in the environment of the host's database, where the ad is: the photos and the sale
 * dialog follow sb_mode, and would else belong to the other database.
 */
export function HostGate({
  host,
  children,
}: {
  host: Mode;
  children: React.ReactNode;
}) {
  const { t } = useTranslation();
  const mode = useMode();
  const { label } = useModeSwitch();
  if (mode === host) return <RequireMode mode={host}>{children}</RequireMode>;
  return (
    <div className={`${styles.stack} ${styles.panel}`}>
      <h1 className={styles.h2}>{t("ads.gate.title")}</h1>
      <p>{t(label ? "ads.gate.switch" : "ads.gate.noAccess")}</p>
      <div className={styles.row}>
        <ModeSwitchButton to={host} className={`sb-btn ${styles.button}`} />
        <Link href="/stamboken/annonser" className={styles.link}>
          {t("ads.gate.back")}
        </Link>
      </div>
    </div>
  );
}

/** A refusal of the whole page, in the server's words. */
export function Refused({ detail }: { detail: string }) {
  const { t } = useTranslation();
  return (
    <div className={`${styles.stack} ${styles.panel}`}>
      <p role="alert">{detail}</p>
      <Link href="/stamboken/annonser" className={styles.link}>
        {t("ads.gate.back")}
      </Link>
    </div>
  );
}
