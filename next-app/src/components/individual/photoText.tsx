"use client";

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import styles from "./rabbitPhotos.module.css";
import { listPhotos } from "./photo-actions";
import type { Mode } from "@/lib/mode";

/** The rabbit's photos; null when that cannot be read, or the number has passed to another rabbit. */
export async function countPhotos(
  number: string,
  individualId: number | undefined,
  env: Mode,
) {
  const result = await listPhotos(number, env).catch(() => undefined);
  return result?.ok && result.data.individual_id === individualId
    ? result.data.photos.length
    : null;
}

/**
 * Why a server action was rejected: the middleware turns away a call without its session cookie, which the
 * browser cannot tell from a lost network. Asking for the page shows which.
 */
export async function lost() {
  const turned = await fetch(window.location.pathname, {
    method: "HEAD",
    redirect: "manual",
    signal: AbortSignal.timeout(5000),
  }).then(
    (res) => res.type === "opaqueredirect",
    () => false,
  );
  return { ok: false as const, status: turned ? 401 : 0, detail: "" };
}

/** How long an upload gets before it is called slow: 5 MB takes some 40 s on a weak mobile connection */
export const UPLOAD_SLOW = 180_000;

/**
 * One request that may never answer. `start()` marks it as sent and returns what its answer calls; a late answer to
 * an earlier one frees nothing. `slow` after `limit` ms: what waits for it may be used again. Nothing is sent again
 * on its own, since server actions run one at a time.
 */
export function useWaiting(limit = 20_000) {
  const [token, setToken] = useState<object | null>(null);
  const [overdue, setOverdue] = useState<object | null>(null);
  useEffect(() => {
    if (!token) return;
    const timer = setTimeout(() => setOverdue(token), limit);
    return () => clearTimeout(timer);
  }, [token, limit]);
  return {
    waiting: !!token,
    slow: !!token && overdue === token,
    start: () => {
      const mine = {};
      setToken(mine);
      return () => setToken((now) => (now === mine ? null : now));
    },
    reset: () => setToken(null),
  };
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
