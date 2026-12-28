"use client";

import { useState, useTransition } from "react";
import { useTranslation } from "react-i18next";
import { formatDate, formatDay } from "@/lib/inkorg";
import { useMode } from "@/lib/mode-context";
import { setFollowUp } from "./actions";
import { shownAssignment, type InboxItem } from "./lib";
import { focusCaseHeading } from "./QueueUndo";
import styles from "./inkorg.module.css";

const CHOICES = [
  ["week", 7],
  ["twoWeeks", 14],
  ["month", 30],
] as const;
const FURTHEST = 90; // as FOLLOW_UP_DAYS in app/utils/inbox.py

/** "Påminn mig" (#743): the day the handler wants the case back, among the case's buttons. */
export function FollowUp({
  item,
  mine,
}: {
  item: Pick<
    InboxItem,
    | "id"
    | "assigned_to"
    | "assigned_at"
    | "state"
    | "state_changed_at"
    | "follow_up_on"
  >;
  mine: boolean;
}) {
  const { t, i18n } = useTranslation();
  const env = useMode();
  const [choosing, setChoosing] = useState(false);
  const [other, setOther] = useState("");
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const say = (day: string) => formatDay(day, i18n.language);
  const today = formatDate(new Date().toISOString());
  const inDays = (days: number) =>
    new Date(Date.parse(today) + days * 86_400_000).toISOString().slice(0, 10);
  const on = item.follow_up_on;

  if (!mine)
    return on && on > today && item.assigned_to ? (
      <p className={styles.followUp} data-tyck-till="dolj">
        {t("queue.followUp.theirs", {
          name: item.assigned_to.name,
          day: say(on),
        })}
      </p>
    ) : null;

  const save = (day: string | null) =>
    start(async () => {
      setError("");
      const res = await setFollowUp(item.id, day, env, {
        ...shownAssignment(item),
        follow_up_on: on ?? null,
      }).catch(() => null);
      if (!res?.ok)
        return setError(res?.problem.detail ?? t("queue.followUp.lost"));
      setChoosing(false);
      setOther("");
      focusCaseHeading();
    });

  const toggle = (label: string) => (
    <button
      type="button"
      className="sb-btn sb-btn-secondary"
      aria-expanded={choosing}
      disabled={pending}
      onClick={() => setChoosing(!choosing)}
    >
      {label}
    </button>
  );
  return (
    <>
      {!on && toggle(t("queue.followUp.remind"))}
      {(on || choosing || error) && (
        <div className={styles.followUp}>
          {on && (
            <div className={styles.row}>
              <p role="status">
                {on > today
                  ? t("queue.followUp.on", { day: say(on) })
                  : on === today
                    ? t("queue.followUp.today")
                    : t("queue.followUp.passed", { day: say(on) })}
              </p>
              {toggle(t("queue.followUp.change"))}
              <button
                type="button"
                className="sb-btn sb-btn-secondary"
                disabled={pending}
                onClick={() => save(null)}
              >
                {t("queue.followUp.remove")}
              </button>
            </div>
          )}
          {choosing && (
            <form
              className={styles.ask}
              onSubmit={(e) => {
                e.preventDefault();
                save(other);
              }}
            >
              <strong>{t("queue.followUp.when")}</strong>
              <div className={styles.row}>
                {CHOICES.map(([key, days]) => (
                  <button
                    key={key}
                    type="button"
                    className="sb-btn sb-btn-secondary"
                    disabled={pending}
                    onClick={() => save(inDays(days))}
                  >
                    {t(`queue.followUp.${key}`, { day: say(inDays(days)) })}
                  </button>
                ))}
              </div>
              <label className="sb-label">
                {t("queue.followUp.other")}
                <input
                  type="date"
                  className="sb-input"
                  required
                  min={inDays(1)}
                  max={inDays(FURTHEST)}
                  value={other}
                  onChange={(e) => setOther(e.target.value)}
                />
              </label>
              <p className={styles.muted}>{t("queue.followUp.how")}</p>
              <div className={styles.row}>
                <button
                  type="submit"
                  className="sb-btn sb-btn-secondary"
                  disabled={pending}
                >
                  {t("queue.followUp.save")}
                </button>
                <button
                  type="button"
                  className="sb-btn sb-btn-ghost"
                  onClick={() => setChoosing(false)}
                >
                  {t("queue.followUp.cancel")}
                </button>
              </div>
            </form>
          )}
          {error && (
            <p role="alert" className={styles.error}>
              {error}
            </p>
          )}
        </div>
      )}
    </>
  );
}
