"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useTranslation } from "react-i18next";
import HelpTooltip from "@/components/genetics/HelpTooltip";
import {
  askKey,
  forgetDraft,
  keepDraft,
  recallDraft,
} from "@/components/marknad/draft";
import { useMode } from "@/lib/mode-context";
import type { Rect } from "../lib";
import { askBreeder, type AskTo, type SeenPaper } from "./ask";
import type { PaperLetter } from "./letter";
import styles from "../inkorg.module.css";

type Kept = {
  text: string;
  to?: AskTo;
  herd: string;
  /** The genebank whose managers it is to. */
  genebank?: number | null;
  /** Whom it may have gone to: the connection was lost while it was sent. */
  unsure?: string | null;
};

/**
 * **Svara**, to the item's sender (`replyTo`, who the API says gets it, null when nobody can), and **Fråga någon
 * annan**: the holder of a herd the handler chooses (filled in with `breederHerd`, the shown document's breeder_herd,
 * when it can be told, or else the herd already asked) or the genebank's other managers (`managers`, when there are any). They get a mail and answer
 * by replying. The form says who gets it before it goes. With "Skicka med en del av fotot" a frame lies on the photo (the caller
 * draws it with the photo's rectangle editor) and its part of the photo goes along. `crop` is the frame in the
 * document's saved rotation, as the API takes it, and `turn` that rotation and the straighten it was drawn in.
 * With `draft` (#617) the form starts open to the breeder with the text filled in, and follows it (#809): an untouched
 * text is written anew when the draft or the herd changes, and closed when there is none any longer (null); one the
 * handler has written in, or a herd they have typed, is replaced only when they say so, and not sent before that. A
 * text that is kept goes to the new herd, unless they chose another one themselves and choose it again; a framed part
 * of the photo has to be framed again.
 * `blocked` holds the sending back, and says why. `about` is which letter it is: another one starts with the herd as
 * its recipient and no photo. `onOwn` is told whether the handler has written in it. `onClose` is told when it is closed, by Avbryt or a sent question,
 * or (`gone`) by itself. With `userId` what is typed stays in the tab, with whom it is to, until it
 * is sent or cancelled or one signs out (#773); the frame on the photo does not.
 */
export function AskBreeder({
  itemId,
  userId,
  replyTo,
  breederHerd,
  managers,
  genebank,
  documentId,
  crop,
  turn,
  onFrame,
  onShowPhoto,
  draft,
  blocked = false,
  about,
  held = null,
  newPaperFor = null,
  paperLetter,
  seenPaper,
  onOwn,
  onClose,
}: {
  itemId: number;
  userId?: number;
  replyTo: string | null;
  breederHerd: string | null;
  managers: boolean;
  genebank?: number | null;
  documentId: number | null;
  crop: Rect | null;
  turn: { rotation: number; straighten: number } | null;
  onFrame: (on: boolean) => void;
  /** The photo stands far from the form: takes the handler to it. */
  onShowPhoto?: () => void;
  draft?: string | null;
  blocked?: string | boolean;
  about?: "ask" | "tell";
  /** The letter is to whoever has this rabbit, `breederHerd`; `onRefused` says why it was not sent. */
  held?: { rabbit: number; onRefused: (why: string) => void } | null;
  /** The certificate the letter asks the breeder to correct (#832). */
  newPaperFor?: number | null;
  /** #879: it is to the one who has the sold rabbit: which letter. */
  paperLetter?: PaperLetter;
  /** #879: what the letter was written from. */
  seenPaper?: SeenPaper;
  onOwn?: (own: boolean) => void;
  onClose?: (gone?: boolean) => void;
}) {
  const { t } = useTranslation();
  const env = useMode();
  const [to, setTo] = useState<AskTo | null>(
    draft === undefined ? null : "innehavaren",
  );
  const [text, setText] = useState(draft ?? "");
  const [recalled, setRecalled] = useState(false); // opening a case does not take one to an old draft
  const choose = (next: AskTo | null) => {
    setTo(next);
    setError(null); // what was wrong with the other one
  };
  // null: the field shows the suggestion, and follows it while the handler has not typed.
  const [herd, setHerd] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [unsure, setUnsure] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [wrote, setWrote] = useState(false);
  // the question about a changed letter goes away when it is answered, and the text takes its focus
  const box = useRef<HTMLTextAreaElement>(null);
  const shown = herd ?? breederHerd ?? "";
  // The draft and the herd the text stands for.
  const latest = `${breederHerd}|${draft}`;
  const [writtenAbout, setWrittenAbout] = useState(about);
  const [standsFor, setStandsFor] = useState(latest);
  const [toHerd, setToHerd] = useState(breederHerd);
  const typed = wrote || herd !== null || unsure !== null;
  const moved = draft !== undefined && breederHerd !== toHerd; // about another herd's rabbit now
  const changed = draft !== undefined && latest !== standsFor && !pending;
  const standNow = () => {
    setStandsFor(latest);
    setToHerd(breederHerd); // and the frame goes, below
  };
  // a recipient the handler chose, which the new herd does not replace without a word
  const chose =
    to === "genbanksansvarig"
      ? t("queueDetail.ask.managers")
      : herd !== null && herd.trim().toUpperCase() !== breederHerd
        ? herd.trim().toUpperCase()
        : null;
  const own = typed || (!!draft && moved && (crop !== null || !!chose));
  const twoTo = moved && breederHerd && chose ? [breederHerd, chose] : null;
  // a text the handler has not written is only ever written anew
  const keepable = wrote || unsure !== null;
  const rewrite = (toMine = false) => {
    setWrittenAbout(about); // another letter's frame goes, below
    if (!toMine && (moved || about !== writtenAbout)) setTo("innehavaren");
    standNow();
    setText(draft ?? "");
    setWrote(false);
    if (!toMine) setHerd(null);
    setError(null);
    setUnsure(null);
  };
  if (changed && !own && draft) rewrite();
  const gone = draft === null && !own && !pending;
  useEffect(() => {
    if (gone) onClose?.(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when there is nothing left to write about
  }, [gone]);
  const key = userId === undefined ? null : askKey(userId, env, itemId);
  useEffect(() => {
    const kept = key && recallDraft<Kept>(key);
    if (!kept || !kept.text || !kept.to) return;
    // one who can no longer be written to: the handler chooses the herd anew
    const gone =
      (kept.to === "avsandaren" && !replyTo) ||
      (kept.to === "genbanksansvarig" &&
        (!managers || kept.genebank !== genebank));
    /* eslint-disable react-hooks/set-state-in-effect -- the draft exists only in the browser */
    setText(kept.text);
    setHerd(gone ? "" : (kept.herd ?? ""));
    setTo(gone ? "innehavaren" : kept.to);
    setRecalled(true);
    setUnsure(kept.unsure ?? null);
    /* eslint-enable react-hooks/set-state-in-effect */
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once: what is typed since stands
  }, [key]);
  // kept with the herd it shows, which may be another document's suggestion when one comes back
  const keep = (next: Partial<Kept>) => {
    if (!key) return;
    const now = {
      text,
      to: to ?? undefined,
      herd: shown,
      genebank,
      unsure,
      ...next,
    };
    if (now.text.trim()) keepDraft(key, now);
    else forgetDraft(key);
  };

  // A form that goes (a choice made, the lock gone, the item no longer to ask about) takes its frame off the photo:
  // the next question may be to someone else. The latest onFrame knows whose the frame is.
  const frame = useRef(onFrame);
  useEffect(() => {
    frame.current = onFrame;
  });
  useEffect(() => () => frame.current(false), [writtenAbout, toHerd]);
  const tellOwn = useRef(onOwn);
  useEffect(() => {
    tellOwn.current = onOwn;
  });
  useEffect(() => {
    tellOwn.current?.(typed);
    return () => tellOwn.current?.(false);
  }, [typed]);
  const close = (gone = false) => {
    setTo(null);
    setText("");
    setRecalled(false);
    setError(null);
    setUnsure(null);
    onFrame(false);
    onClose?.(gone);
  };

  const chosen = shown.trim().toUpperCase();
  const target =
    to === "innehavaren"
      ? chosen
      : to === "genbanksansvarig"
        ? `${to}:${genebank}`
        : to;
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
      id={draft !== undefined ? undefined : `ask-${itemId}`}
      className={styles.ask}
      aria-label={t(
        to === "avsandaren"
          ? "queueDetail.ask.formReply"
          : "queueDetail.ask.formOther",
      )}
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        start(async () => {
          // as WriteNote: one who comes back before the answer does not find it there to send again
          if (key) forgetDraft(key);
          const part =
            crop && turn && documentId !== null
              ? { document: documentId, crop, ...turn }
              : null;
          // another herd that the handler has typed is asked whether it has the rabbit or not, but a certificate is
          // corrected by the breeder alone, so the server is told which rabbit it is
          const asHolder =
            to === "innehavaren" &&
            (chosen === breederHerd || newPaperFor !== null)
              ? held
              : null;
          // a lost connection says nothing of whether the mail went: the text stays, and one looks before sending again
          const res = await askBreeder(
            itemId,
            text,
            env,
            part,
            to,
            to === "innehavaren" ? chosen : null,
            asHolder?.rabbit ?? null,
            to === "innehavaren" ? newPaperFor : null,
            ...(paperLetter || seenPaper
              ? [
                  {
                    ...(paperLetter && { paper_letter: paperLetter }),
                    ...(seenPaper && { seen_paper: seenPaper }),
                  },
                ]
              : []),
          ).catch(() => null);
          const lost =
            !res || (!res.ok && [408, 502, 504].includes(res.problem.status));
          if (!res?.ok && key && !recallDraft(key))
            keep(lost ? { unsure: target } : {});
          if (!res || lost) return setUnsure(target);
          if (res.ok) close();
          // shown beside the letter, which may be written anew or closed when the rows are compared again; of a herd
          // the handler typed it is said here, by the field
          else if (
            asHolder &&
            chosen === breederHerd &&
            res.problem.status === 409
          )
            asHolder.onRefused(res.problem.detail);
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
                autoFocus={!recalled && !breederHerd && to === choice}
                onChange={() => {
                  choose(choice);
                  keep({ to: choice });
                }}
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
              keep({ herd: e.target.value });
              setError(null);
            }}
            readOnly={pending}
            maxLength={20}
            required
            autoFocus={!recalled && !breederHerd && !managers}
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
          ref={box}
          className="sb-input"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setWrote(true);
            // a new suggestion does not change whom a begun text is to, but a letter about a rabbit follows it
            if (draft === undefined) setHerd(shown);
            if (!e.target.value.trim()) setUnsure(null); // the next is another mail
            keep({ text: e.target.value });
          }}
          readOnly={pending}
          rows={draft ? 10 : 4} // a letter written for them is read before it is sent
          maxLength={2000}
          required
          autoFocus={!recalled && (to === "avsandaren" || !!breederHerd)}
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
          {t(
            draft !== undefined
              ? "queueDetail.ask.frameDiffers"
              : "queueDetail.ask.frame",
          )}{" "}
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
      {changed && own && (
        <div className={styles.differsNext} role="alert">
          <p>
            {t(draft ? "queueDetail.ask.changed" : "queueDetail.ask.gone")}
            {moved &&
              breederHerd &&
              ` ${t("queueDetail.ask.moved", { herd: breederHerd })}`}
            {moved && crop && ` ${t("queueDetail.ask.frameGoes")}`}
          </p>
          <div className={styles.row}>
            {draft && twoTo && !keepable ? (
              twoTo.map((name, i) => (
                <button
                  key={name}
                  type="button"
                  className="sb-btn sb-btn-secondary"
                  onClick={() => {
                    rewrite(i === 1);
                    box.current?.focus();
                  }}
                >
                  {t("queueDetail.ask.redoTo", { to: name })}
                </button>
              ))
            ) : (
              <button
                type="button"
                className="sb-btn sb-btn-secondary"
                onClick={() => {
                  if (!draft) return close(true);
                  rewrite();
                  box.current?.focus();
                }}
              >
                {t(
                  draft ? "queueDetail.ask.redo" : "queueDetail.ask.closeText",
                )}
              </button>
            )}
            {keepable &&
              (twoTo ?? [null]).map((name, i) => (
                <button
                  key={name}
                  type="button"
                  className="sb-btn sb-btn-secondary"
                  onClick={() => {
                    standNow();
                    if (twoTo && i === 0) setTo("innehavaren");
                    if (!chose || (twoTo && i === 0)) setHerd(null);
                    box.current?.focus();
                  }}
                >
                  {name
                    ? t("queueDetail.ask.keepTextTo", { to: name })
                    : t("queueDetail.ask.keepText")}
                </button>
              ))}
          </div>
        </div>
      )}
      {typeof blocked === "string" && <p role="status">{blocked}</p>}
      {[
        error,
        unsure !== null && unsure === target && t("queueDetail.ask.unsure"),
      ].map(
        (text) =>
          text && (
            <p key={text} role="alert" className={styles.error}>
              {text}
            </p>
          ),
      )}
      <div className={styles.row}>
        <button
          type="submit"
          className="sb-btn sb-btn-secondary"
          disabled={pending || changed || !!blocked}
        >
          {t("queueDetail.ask.send")}
        </button>
        <button
          type="button"
          className="sb-btn sb-btn-ghost"
          disabled={pending}
          onClick={() => {
            if (key) forgetDraft(key);
            close();
          }}
        >
          {t("queueDetail.ask.cancel")}
        </button>
      </div>
    </form>
  );
}
