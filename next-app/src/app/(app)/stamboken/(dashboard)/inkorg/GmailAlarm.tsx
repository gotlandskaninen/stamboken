import { fetchApi } from "@/lib/api";
import { formatTime } from "@/lib/inkorg";
import styles from "./inkorg.module.css";

type GmailStatus = {
  enabled: boolean;
  last_run_at: string | null;
  last_error: string | null;
  alarm: boolean;
  spam_unread: number | null;
};

/**
 * At the top of the queue: one line when reading the mailbox has stopped or failed, and one when unread mail lies in
 * its spam while reading is on, where an upload can end up unread (GET /v2/inkorg/status). Replies to our mail are
 * fetched from spam.
 */
export async function GmailAlarm() {
  const gmail = await fetchApi<{ gmail: GmailStatus }>("/v2/inkorg/status")
    .then((r) => r.gmail)
    .catch(() => null);
  if (!gmail) return null;
  const spam = gmail.enabled ? (gmail.spam_unread ?? 0) : 0; // off: moving a mail reads nothing in
  return (
    <>
      {gmail.alarm && (
        <p role="alert" className={styles.error}>
          {gmail.last_error
            ? `Fel vid inläsning av mejl: ${gmail.last_error}`
            : gmail.last_run_at
              ? `Mejlen har inte lästs in sedan ${formatTime(gmail.last_run_at)}.`
              : "Mejlen har inte lästs in än."}
        </p>
      )}
      {spam > 0 && (
        <p className={styles.note}>
          {spam === 1 ? "1 oläst mejl" : `${spam} olästa mejl`} i skräpposten i
          föreningens brevlåda. Är ett inskick bland dem, markera det som Inte
          skräppost i Gmail, så läses det in.
        </p>
      )}
    </>
  );
}
