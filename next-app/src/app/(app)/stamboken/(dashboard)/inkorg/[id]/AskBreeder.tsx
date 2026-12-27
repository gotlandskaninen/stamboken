"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useTranslation } from "react-i18next";
import HelpTooltip from "@/components/genetics/HelpTooltip";
import { useMode } from "@/lib/mode-context";
import type { Rect } from "../lib";
import { askBreeder, type AskTo } from "./ask";
import styles from "../inkorg.module.css";

/**
 * **Svara**, to the item's sender (`replyTo`, who the API says gets it, null when nobody can), and **Fråga någon
 * annan**: the holder of a herd the handler chooses (filled in with `breederHerd`, the shown document's breeder_herd,
 * when it can be told, or else the herd already asked) or the genebank's other managers (`managers`, when there are any). They get a mail and answer
 * by replying. The form says who gets it before it goes. With "Skicka med en del av fotot" a frame lies on the photo (the caller
 * draws it with the photo's rectangle editor) and its part of the photo goes along. `crop` is the frame in the
 * document's saved rotation, as the API takes it, and `turn` that rotation and the straighten it was drawn in.
 * With `draft` (#617) the form starts open to the breeder with the text filled in; `onClose` is told when it
 * is closed, by Avbryt or a sent question.
 */
export function AskBreeder({
  itemId,
  replyTo,
  breederHerd,
  managers,
  documentId,
  crop,
  turn,
  onFrame,
  onShowPhoto,
  draft,
  onClose,
}: {
  itemId: number;
  replyTo: string | null;
  breederHerd: string | null;
  managers: boolean;
  documentId: number | null;
  crop: Rect | null;
  turn: { rotation: number; straighten: number } | null;
  onFrame: (on: boolean) => void;
  /** The photo stands far from the form: takes the handler to it. */
  onShowPhoto?: () => void;
  draft?: string;
  onClose?: () => void;
}) {
  const { t } = useTranslation();
  const env = useMode();
  const [to, setTo] = useState<AskTo | null>(draft ? "innehavaren" : null);
  const [text, setText] = useState(draft ?? "");
  const choose = (next: AskTo | null) => {
    setTo(next);
    setError(null); // what was wrong with the other one
  };
  // null: the field shows the suggestion, and follows it while the handler has not typed.
  const [herd, setHerd] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  // A form that goes (a choice made, the lock gone, the item no longer to ask about) takes its frame off the photo:
  // the next question may be to someone else. The latest onFrame knows whose the frame is.
  const frame = useRef(onFrame);
  useEffect(() => {
    frame.current = onFrame;
  });
  useEffect(() => () => frame.current(false), []);
  const close = () => {
    setTo(null);
    setText("");
    setError(null);
    onFrame(false);
    onClose?.();
  };

  const shown = herd ?? breederHerd ?? "";
  const chosen = shown.trim().toUpperCase();
  // the address of one without a name stays out of the button; the form shows it
  const sender =
    replyTo && !replyTo.includes("@") ? replyTo : t("queueDetail.toSender");
  const goesTo =
    to === "avsandaren"
      ? replyTo
      : to === "genbanksansvarig"
        ? t("queueDetail.ask.managers")
        : chosen && t("queueDetail.toHolderOf", { herd: chosen });

  if (!to)
    return (
      <>
        {replyTo && (
          <HelpTooltip
            tooltip={t("queueDetail.ask.replyTip")}
            label={t("queueDetail.ask.replyHelp")}
          >
            <button
              type="button"
              className="sb-btn sb-btn-secondary"
              onClick={() => choose("avsandaren")}
              data-tyck-till="dolj"
            >
              {t("queueDetail.ask.reply", { name: sender })}
            </button>
          </HelpTooltip>
        )}
        <HelpTooltip
          tooltip={t("queueDetail.ask.otherTip")}
          label={t("queueDetail.ask.otherHelp")}
        >
          <button
            type="button"
            className="sb-btn sb-btn-secondary"
            onClick={() => {
              setHerd(null);
              choose("innehavaren");
            }}
          >
            {t(replyTo ? "queueDetail.ask.other" : "queueDetail.ask.someone")}
          </button>
        </HelpTooltip>
      </>
    );

  return (
    <form
      id={draft ? undefined : `ask-${itemId}`}
      className={styles.ask}
      aria-label={t(
        to === "avsandaren"
          ? "queueDetail.ask.formReply"
          : "queueDetail.ask.formOther",
      )}
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const part =
            crop && turn && documentId !== null
              ? { document: documentId, crop, ...turn }
              : null;
          // a lost connection says nothing of whether the mail went: the text stays, and one looks before sending again
          const res = await askBreeder(
            itemId,
            text,
            env,
            part,
            to,
            to === "innehavaren" ? chosen : null,
          ).catch(() => null);
          if (!res || (!res.ok && [408, 502, 504].includes(res.problem.status)))
            return setError(t("queueDetail.ask.unsure"));
          if (res.ok) close();
          else setError(res.problem.detail);
        });
      }}
    >
      {to !== "avsandaren" && managers && (
        <fieldset className={styles.noteAbout} disabled={pending}>
          <legend>{t("queueDetail.ask.whom")}</legend>
          {(["innehavaren", "genbanksansvarig"] as const).map((choice) => (
            <label key={choice}>
              <input
                type="radio"
                name={`ask-${itemId}`}
                checked={to === choice}
                autoFocus={!breederHerd && to === choice}
                onChange={() => choose(choice)}
              />
              {t(`queueDetail.ask.to.${choice}`)}
            </label>
          ))}
        </fieldset>
      )}
      {to === "innehavaren" && (
        <label className="sb-label">
          {t("queueDetail.ask.herd")}
          <input
            className="sb-input"
            value={shown}
            onChange={(e) => {
              setHerd(e.target.value);
              setError(null);
            }}
            maxLength={20}
            required
            autoFocus={!breederHerd && !managers}
          />
        </label>
      )}
      <label className="sb-label">
        {goesTo ? (
          <span className={styles.goesTo}>
            {t("queueDetail.ask.goesTo")}{" "}
            <span data-tyck-till="dolj">{goesTo}</span>.{" "}
            {t("queueDetail.ask.comesBack")}
          </span>
        ) : (
          t("queueDetail.ask.question")
        )}
        <textarea
          className="sb-input"
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={4}
          maxLength={2000}
          required
          autoFocus={to === "avsandaren" || !!breederHerd}
        />
      </label>
      {documentId !== null && (
        <label className={styles.check}>
          <input
            type="checkbox"
            checked={crop !== null}
            onChange={(e) => onFrame(e.target.checked)}
          />
          {t("queueDetail.ask.attach")}
        </label>
      )}
      {crop && (
        <p className={styles.muted}>
          {t(draft ? "queueDetail.ask.frameDiffers" : "queueDetail.ask.frame")}{" "}
          {onShowPhoto && (
            <button
              type="button"
              className="sb-btn sb-btn-secondary sb-btn-sm"
              onClick={onShowPhoto}
            >
              {t("queueDetail.ask.showPhoto")}
            </button>
          )}
        </p>
      )}
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
      <div className={styles.row}>
        <button
          type="submit"
          className="sb-btn sb-btn-secondary"
          disabled={pending}
        >
          {t("queueDetail.ask.send")}
        </button>
        <button type="button" className="sb-btn sb-btn-ghost" onClick={close}>
          {t("queueDetail.ask.cancel")}
        </button>
      </div>
    </form>
  );
}
