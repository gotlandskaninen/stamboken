"use client";

import { useRef, useState } from "react";
import { Dialog, useMediaQuery } from "@mui/material";
import { PictureAsPdfOutlined } from "@mui/icons-material";
import { useTranslation } from "react-i18next";
import { BackStep } from "@/hooks/useBackStep";
import type { Photo } from "./photo-actions";
import { Consent, useSlow } from "./photoText";
import styles from "./rabbitPhotos.module.css";

export type Picture = {
  id: string;
  src: string;
  alt: string;
  /** Absent on the certificate */
  photo?: Photo;
  pdf?: string;
};

export type PhotoChange = {
  allowed?: boolean;
  photographer?: string;
  first?: true;
};

interface Props {
  number: string;
  pictures: Picture[];
  /** The one shown; null closes the dialog */
  current: string | null;
  mayRemove: boolean;
  mayMakeFirst: boolean;
  onShow: (id: string) => void;
  onClose: () => void;
  onClosed: () => void;
  /** The certificate's picture could not be read; `onRetry` asks for it again */
  broken: boolean;
  onBroken: (id: string) => void;
  onRetry: () => void;
  /** Both answer with what went wrong, or null when done */
  onChange: (photo: Photo, change: PhotoChange) => Promise<string | null>;
  onRemove: (photo: Photo) => Promise<string | null>;
}

/** A photo, or the certificate, in full size. */
export function PhotoViewer(props: Props) {
  const { pictures, current, onShow, onClose, onClosed } = props;
  const { t } = useTranslation();
  const phone = useMediaQuery("(max-width: 599px)");
  const index = pictures.findIndex((p) => p.id === current);
  const open = index >= 0;
  // What was shown stays while the dialog fades out
  const [last, setLast] = useState<Picture | null>(null);
  if (open && last !== pictures[index]) setLast(pictures[index]);
  const picture = open ? pictures[index] : last;
  const numbered = pictures.filter((p) => p.photo);
  // Nothing is left while a change is being saved: its answer, or its failure, would be lost. The number is the
  // change's own, so that a late answer to a given-up one does not free the next.
  const [saving, setSaving] = useState(0);
  const changes = useRef(0);
  const busy = saving !== 0;
  const slow = useSlow(saving);
  const [done, setDone] = useState<{ id: string; text: string } | null>(null);
  const [large, setLarge] = useState<string | null>(null);
  const show = (id: string) => {
    setDone(null);
    setLarge(null);
    onShow(id);
  };
  const step = (by: number) =>
    show(pictures[(index + by + pictures.length) % pictures.length].id);
  const close = () => {
    if (busy && !slow) return;
    setSaving(0);
    setDone(null);
    setLarge(null);
    onClose();
  };
  const title = !picture?.photo
    ? t("individual.view.certificate")
    : t("photos.position", {
        n: numbered.findIndex((p) => p.id === picture.id) + 1,
        total: numbered.length,
      });
  const enlarged = !!picture && large === picture.id;
  const news = slow
    ? t("photos.noAnswer")
    : busy
      ? t("photos.saving")
      : done && done.id === picture?.id
        ? done.text
        : "";
  const unread = !!picture && !picture.photo && props.broken;
  const button = `sb-btn sb-btn-secondary ${styles.button}`;

  return (
    <>
      {open && (
        <BackStep
          onBack={() => {
            close();
            return busy && !slow;
          }}
        />
      )}
      <Dialog
        open={open}
        onClose={close}
        fullScreen={phone}
        fullWidth
        maxWidth="md"
        aria-labelledby="photo-viewer-title"
        slotProps={{ transition: { onExited: onClosed } }}
        onKeyDown={(event) => {
          if (
            (event.target as Element).matches(
              "input:not([type=checkbox]), [data-scrolls]",
            )
          )
            return; // the arrows move the cursor, or scroll, there
          if (busy || pictures.length < 2) return;
          if (event.key === "ArrowLeft") step(-1);
          if (event.key === "ArrowRight") step(1);
        }}
      >
        {picture && (
          <div className={styles.viewer}>
            <div className={styles.viewerHead}>
              <h2 id="photo-viewer-title" className={styles.viewerTitle}>
                {title}
              </h2>
              <button
                type="button"
                className={`sb-btn sb-btn-ghost ${styles.button}`}
                disabled={busy && !slow}
                onClick={close}
              >
                {t("common.close")}
              </button>
            </div>
            {/* One height for every picture, so that Förra and Nästa stay where they are */}
            <div
              className={styles.frame}
              data-scrolls={enlarged || undefined}
              tabIndex={enlarged ? 0 : undefined}
            >
              {unread ? (
                <div className={styles.unread}>
                  <p role="alert">{t("photos.certificateBroken")}</p>
                  <button
                    type="button"
                    className={button}
                    onClick={props.onRetry}
                  >
                    {t("common.retry")}
                  </button>
                </div>
              ) : (
                // eslint-disable-next-line @next/next/no-img-element -- cookie-authed image, not for next/image
                <img
                  key={picture.src}
                  src={picture.src}
                  alt={picture.alt}
                  className={enlarged ? styles.sheetLarge : styles.sheet}
                  onError={() => props.onBroken(picture.id)}
                />
              )}
            </div>
            {pictures.length > 1 && (
              <div className={styles.row}>
                <button
                  type="button"
                  className={button}
                  disabled={busy}
                  onClick={() => step(-1)}
                >
                  {t("photos.previous")}
                </button>
                <button
                  type="button"
                  className={button}
                  disabled={busy}
                  onClick={() => step(1)}
                >
                  {t("photos.next")}
                </button>
              </div>
            )}
            {/* There before its text, or a screen reader may not say it */}
            <p aria-live="polite" className={news ? styles.ok : styles.silent}>
              {news}
            </p>
            <Sheet
              key={picture.id}
              {...props}
              picture={picture}
              // with one photo there is nothing to choose between
              single={numbered.length < 2}
              busy={busy}
              start={() => {
                const change = ++changes.current;
                setSaving(change);
                return () => setSaving((now) => (now === change ? 0 : now));
              }}
              onDone={(text) => setDone({ id: picture.id, text })}
              enlarged={enlarged}
              onEnlarge={() => setLarge(enlarged ? null : picture.id)}
            />
          </div>
        )}
      </Dialog>
    </>
  );
}

/** What can be done with one picture; mounted anew for each, so nothing typed or failed follows along. */
function Sheet({
  picture,
  mayRemove,
  mayMakeFirst,
  single,
  busy,
  start,
  onDone,
  enlarged,
  onEnlarge,
  onChange,
  onRemove,
}: Props & {
  picture: Picture;
  single: boolean;
  busy: boolean;
  /** Marks a change as on its way; the answer calls what it returns */
  start: () => () => void;
  onDone: (text: string) => void;
  enlarged: boolean;
  onEnlarge: () => void;
}) {
  const { t } = useTranslation();
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const { photo } = picture;
  const stored = photo?.photographer ?? "";
  const [photographer, setPhotographer] = useState(stored);
  // The server's name changed (saved, or gone with the tick): the field follows
  const [seen, setSeen] = useState(stored);
  if (seen !== stored) {
    setSeen(stored);
    setPhotographer(stored);
  }
  const typed = photographer.trim();

  const run = async (call: () => Promise<string | null>, message = "") => {
    const answered = start();
    setError(null);
    onDone("");
    try {
      const failed = await call();
      setError(failed);
      if (!failed) onDone(message);
    } finally {
      answered();
    }
  };
  const button = `sb-btn sb-btn-secondary ${styles.button}`;

  return (
    <>
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
      {!photo ? (
        <>
          <p>{t("photos.certificateNote")}</p>
          <div className={styles.row}>
            <button type="button" className={button} onClick={onEnlarge}>
              {t(
                enlarged ? "individual.view.whole" : "individual.view.enlarge",
              )}
            </button>
            {picture.pdf && (
              <a
                className={button}
                href={picture.pdf}
                target="_blank"
                rel="noopener"
              >
                <PictureAsPdfOutlined fontSize="small" aria-hidden />
                {t("photos.openPdf")}{" "}
                <span className="sb-meta">
                  {t("individual.certificate.newTab")}
                </span>
              </a>
            )}
          </div>
        </>
      ) : (
        <>
          {photo.may_tick ? (
            <div className={styles.field}>
              <label className="sb-label" htmlFor={`fotograf-${photo.id}`}>
                {t("photos.photographer")}
              </label>
              <input
                id={`fotograf-${photo.id}`}
                className="sb-input"
                maxLength={80}
                value={photographer}
                onChange={(e) => setPhotographer(e.target.value)}
              />
              {typed !== stored && (
                <button
                  type="button"
                  className={button}
                  disabled={busy}
                  onClick={() =>
                    run(
                      () => onChange(photo, { photographer: typed }),
                      t("photos.photographerSaved"),
                    )
                  }
                >
                  {t("photos.savePhotographer")}
                </button>
              )}
            </div>
          ) : (
            photo.photographer && (
              <p>{t("photos.by", { name: photo.photographer })}</p>
            )
          )}
          {photo.may_tick && (!photo.allowed || photo.may_untick) ? (
            <Consent
              checked={photo.allowed}
              disabled={busy}
              onChange={(allowed) =>
                run(
                  () =>
                    onChange(photo, {
                      allowed,
                      ...(allowed && typed !== stored
                        ? { photographer: typed }
                        : {}),
                    }),
                  t(allowed ? "photos.ticked" : "photos.unticked"),
                )
              }
            />
          ) : (
            photo.allowed &&
            photo.may_untick && (
              // someone else's words are not shown as this user's own: a button, no box
              <div className={styles.field}>
                <p>{t("photos.mayUse")}</p>
                <button
                  type="button"
                  className={button}
                  disabled={busy}
                  onClick={() =>
                    run(
                      () => onChange(photo, { allowed: false }),
                      t("photos.unticked"),
                    )
                  }
                >
                  {t("photos.untick")}
                </button>
                <p className={styles.small}>{t("photos.withdraw")}</p>
              </div>
            )
          )}
          {removing ? (
            <div className={styles.field}>
              <p>{t("photos.removeQuestion")}</p>
              <div className={styles.row}>
                <button
                  type="button"
                  className={`${button} ${styles.danger}`}
                  disabled={busy}
                  onClick={() => run(() => onRemove(photo))}
                >
                  {t("photos.removeYes")}
                </button>
                <button
                  type="button"
                  className={`sb-btn sb-btn-ghost ${styles.button}`}
                  disabled={busy}
                  onClick={() => setRemoving(false)}
                >
                  {t("common.cancel")}
                </button>
              </div>
            </div>
          ) : (
            <div className={styles.row}>
              {photo.first && !single && (
                <span className={styles.profile}>{t("photos.profile")}</span>
              )}
              {mayMakeFirst && !photo.first && (
                <button
                  type="button"
                  className={button}
                  disabled={busy}
                  onClick={() => run(() => onChange(photo, { first: true }))}
                >
                  {t("photos.makeFirst")}
                </button>
              )}
              {mayRemove && (
                <button
                  type="button"
                  className={`${button} ${styles.danger}`}
                  onClick={() => setRemoving(true)}
                >
                  {t("photos.remove")}
                </button>
              )}
            </div>
          )}
        </>
      )}
    </>
  );
}
