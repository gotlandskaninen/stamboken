"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useTranslation } from "react-i18next";
import {
  caseKey,
  forgetDraft,
  keepDraft,
  recallDraft,
} from "@/components/marknad/draft";
import { useMode } from "@/lib/mode-context";
import { decideSexChange } from "@/app/(app)/stamboken/(dashboard)/individ/[number]/actions";
import { askBreeder } from "./[id]/ask";
import type { InboxDetail } from "./lib";
import styles from "./inkorg.module.css";

const TZ = "Europe/Stockholm";
const day = (at: string) =>
  new Date(at).toLocaleDateString("sv-SE", {
    day: "numeric",
    month: "long",
    // an old, decided case is read up to 13 months later
    year:
      at.slice(0, 4) === String(new Date().getFullYear())
        ? undefined
        : "numeric",
    timeZone: TZ,
  });
const clock = (at: string) =>
  new Date(at)
    .toLocaleTimeString("sv-SE", {
      hour: "2-digit",
      minute: "2-digit",
      timeZone: TZ,
    })
    .replace(":", ".");

/**
 * A request to change a rabbit's sex (#682), read, asked about and decided in its item. The decision is the rabbit
 * page's own action (#368), so the rules are the same.
 */
export function SexCase({
  item,
  userId,
}: {
  item: InboxDetail;
  userId: number;
}) {
  return item.sex_change ? (
    <Case item={item} userId={userId} change={item.sex_change} />
  ) : null;
}

function Case({
  item,
  userId,
  change,
}: {
  item: InboxDetail;
  userId: number;
  change: NonNullable<InboxDetail["sex_change"]>;
}) {
  const { t } = useTranslation();
  const mode = useMode();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [open, setOpen] = useState<"reject" | "ask" | null>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [recalled, setRecalled] = useState(false);
  const [unsure, setUnsure] = useState(false); // the question may have been sent
  const key = caseKey(userId, mode, item.id, "kon");
  useEffect(() => {
    const kept = recallDraft<{
      open: "reject" | "ask";
      text: string;
      unsure: boolean;
    }>(key);
    if (!kept?.text || !kept.open) return;
    /* eslint-disable react-hooks/set-state-in-effect -- the draft exists only in the browser */
    setOpen(kept.open);
    setText(kept.text);
    setUnsure(kept.unsure === true);
    setRecalled(true);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [key]);

  const name = item.sender?.name ?? t("sexCase.someone");
  const rabbit = change.name
    ? `${change.name}, ${change.number}`
    : change.number;
  const sex = (s: string | null) =>
    t(
      `sexCase.sex.${s === "male" || s === "female" || s === "eunuch" ? s : "unknown"}`,
    );
  const decided = [...item.events]
    .reverse()
    .find((e) => e.kind === "kon_godkand" || e.kind === "kon_avslagen");

  const show = (next: "reject" | "ask" | null) => {
    forgetDraft(key);
    setOpen(next);
    setText("");
    setRecalled(false);
    setUnsure(false);
    setError(null);
  };
  // One who leaves the case and comes back before the answer does not find the text there to send again, and may have
  // begun a new one, which the answer leaves alone.
  const putBack = (lost = false) => {
    if (open && text.trim() && !recallDraft(key))
      keepDraft(key, { open, text, unsure: unsure || lost });
  };
  const decide = (approve: boolean) =>
    start(async () => {
      setError(null);
      forgetDraft(key);
      const r = await decideSexChange(
        change.number,
        item.id,
        approve,
        approve ? undefined : text.trim(),
        mode,
      ).catch(() => null);
      if (r?.success) setOpen(null);
      else {
        putBack();
        setError(
          !r || r.error === "unexpected_error" ? t("sexCase.error") : r.error,
        );
      }
      router.refresh(); // decided by us or by someone else meanwhile: show it
    });
  const ask = () =>
    start(async () => {
      setError(null);
      forgetDraft(key);
      const r = await askBreeder(item.id, text, mode, null, "avsandaren").catch(
        () => null,
      );
      if (r?.ok) setOpen(null);
      else {
        // as in AskBreeder: a lost connection says nothing of whether the mail went
        const lost = !r || [408, 502, 504].includes(r.problem.status);
        putBack(lost);
        if (lost) setUnsure(true);
        else setError(r.problem.detail);
      }
      router.refresh();
    });

  return (
    <section
      data-keep
      className={styles.caseSection}
      aria-labelledby="sex-case-title"
    >
      <h3 id="sex-case-title" className={styles.sexTitle} data-tyck-till="dolj">
        {t("sexCase.title", { name, rabbit })}
      </h3>
      <p>
        {t("sexCase.from")} <strong>{sex(change.before)}</strong>{" "}
        {t("sexCase.to")} <strong>{sex(change.after)}</strong>
      </p>
      {!change.reason_purged && (
        <p data-tyck-till="dolj" style={{ whiteSpace: "pre-wrap" }}>
          <strong>{t("sexCase.why")}</strong>{" "}
          {item.message ? `”${item.message}”` : t("sexCase.noReason")}
        </p>
      )}
      <p data-tyck-till="dolj">
        {t(decided || change.moved_to ? "sexCase.sentThen" : "sexCase.sent", {
          name,
          herd: item.herd,
          date: day(item.received_at),
          time: clock(item.received_at),
        })}
        {!decided &&
          ` ${t(change.may_decide ? "sexCase.youApprove" : "sexCase.managerApproves")}`}
      </p>
      {!decided && change.moved_to && (
        <p role="note">
          <strong>{t("sexCase.moved", { herd: change.moved_to })}</strong>
        </p>
      )}
      {decided && (
        <p data-tyck-till="dolj">
          <strong>
            {t(
              decided.kind === "kon_godkand"
                ? "sexCase.approved"
                : "sexCase.rejected",
              {
                name: decided.user?.name ?? t("sexCase.someone"),
                date: day(decided.at),
                time: clock(decided.at),
              },
            )}
          </strong>
          {decided.kind === "kon_avslagen" &&
            change.reason &&
            ` ${t("sexCase.reason", { reason: change.reason })}`}
        </p>
      )}
      <p>
        <Link href={`/stamboken/individ/${encodeURIComponent(change.number)}`}>
          {t("sexCase.rabbitPage")}
        </Link>
      </p>
      {error && (
        <p role="alert" style={{ color: "var(--sb-danger)" }}>
          {error}
        </p>
      )}
      {unsure && open === "ask" && (
        <p role="alert" style={{ color: "var(--sb-danger)" }}>
          {t("queueDetail.ask.unsure")}
        </p>
      )}
      {change.may_decide && open === null && (
        <>
          <div className={styles.actions}>
            <button
              type="button"
              className="sb-btn"
              disabled={pending}
              onClick={() => decide(true)}
            >
              {t("sexCase.approve")}
            </button>
            <button
              type="button"
              className="sb-btn sb-btn-secondary"
              disabled={pending}
              onClick={() => show("reject")}
            >
              {t("sexCase.reject")}
            </button>
            {item.reply_to && (
              <button
                type="button"
                className="sb-btn sb-btn-secondary"
                disabled={pending}
                onClick={() => show("ask")}
              >
                <span data-tyck-till="dolj">{t("sexCase.ask", { name })}</span>
              </button>
            )}
          </div>
          {!item.reply_to && <p className="sb-meta">{t("sexCase.noMail")}</p>}
        </>
      )}
      {change.may_decide && open !== null && (
        <form
          className={styles.ask}
          onSubmit={(e) => {
            e.preventDefault();
            if (open === "ask") ask();
            else decide(false);
          }}
        >
          <label className="sb-label">
            <span data-tyck-till="dolj">
              {open === "ask"
                ? t("sexCase.question", { name })
                : t("sexCase.rejectWhy")}
            </span>
            <textarea
              className="sb-input"
              rows={3}
              required
              maxLength={open === "ask" ? 2000 : 1000}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                if (e.target.value.trim())
                  keepDraft(key, { open, text: e.target.value, unsure });
                else forgetDraft(key);
              }}
              readOnly={pending}
              autoFocus={!recalled} // opening a case does not take one to an old draft
            />
          </label>
          <div className={styles.actions}>
            <button
              type="submit"
              className="sb-btn"
              disabled={pending || !text.trim()}
            >
              {t(open === "ask" ? "sexCase.send" : "sexCase.sendReject")}
            </button>
            <button
              type="button"
              className="sb-btn sb-btn-ghost"
              disabled={pending}
              onClick={() => show(null)}
            >
              {t("common.cancel")}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
