"use client";

import { useTranslation } from "react-i18next";
import styles from "./rabbitPhotos.module.css";

/**
 * Why a server action was rejected: the middleware turns away a call without its session cookie, which the
 * browser cannot tell from a lost network. Asking for the page shows which.
 */
export async function lost() {
  const turned = await fetch(window.location.pathname, {
    method: "HEAD",
    redirect: "manual",
  }).then(
    (res) => res.type === "opaqueredirect",
    () => false,
  );
  return { ok: false as const, status: turned ? 401 : 0, detail: "" };
}

/** The words for a failed call: the API's own for a refusal, ours when it was not reached or broke. */
export function usePhotoError() {
  const { t } = useTranslation();
  return (failure?: { status: number; detail: string }) => {
    if (failure?.status === 401) return t("photos.signedOut");
    return failure &&
      failure.status >= 400 &&
      failure.status < 500 &&
      failure.status !== 429
      ? failure.detail
      : t("photos.unreachable");
  };
}

/** The tick's approved text (Jonas 2026-12-24), word for word wherever it is ticked. */
export function Consent({
  checked,
  disabled,
  onChange,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      <label className={styles.consent}>
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
        />
        <span>
          <b>{t("photos.consentStrong")}</b>
          {t("photos.consentRest")}
        </span>
      </label>
      <p className={styles.small}>{t("photos.withdraw")}</p>
    </>
  );
}
