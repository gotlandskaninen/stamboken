"use client";

import { useState } from "react";
import { Dialog, useMediaQuery } from "@mui/material";
import { PictureAsPdfOutlined } from "@mui/icons-material";
import { useTranslation } from "react-i18next";
import { BackStep } from "@/hooks/useBackStep";
import type { Photo } from "./photo-actions";
import { Consent } from "./photoText";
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
  onBroken: (id: string) => void;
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
  const step = (by: number) =>
    onShow(pictures[(index + by + pictures.length) % pictures.length].id);
  const title = !picture?.photo
    ? t("individual.view.certificate")
    : t("photos.position", {
        n: numbered.findIndex((p) => p.id === picture.id) + 1,
        total: numbered.length,
      });

  return (
    <>
      {open && (
        <BackStep
          onBack={() => {
            onClose();
            return false;
          }}
        />
      )}
      <Dialog
        open={open}
        onClose={onClose}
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
            return; // the arrows move the cursor there
          if (pictures.length < 2) return;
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
                onClick={onClose}
              >
                {t("common.close")}
              </button>
            </div>
            <Sheet
              key={picture.id}
              picture={picture}
              // with one photo there is nothing to choose between
              single={numbered.length < 2}
              {...props}
            />
            {pictures.length > 1 && (
              <div className={styles.row}>
                <button
                  type="button"
                  className={`sb-btn sb-btn-secondary ${styles.button}`}
                  onClick={() => step(-1)}
                >
                  {t("photos.previous")}
                </button>
                <button
                  type="button"
                  className={`sb-btn sb-btn-secondary ${styles.button}`}
                  onClick={() => step(1)}
                >
                  {t("photos.next")}
                </button>
              </div>
            )}
          </div>
        )}
      </Dialog>
    </>
  );
}

/** One picture and what can be done with it; mounted anew for each, so nothing typed or failed follows along. */
function Sheet({
  picture,
  mayRemove,
  mayMakeFirst,
  single,
  onBroken,
  onChange,
  onRemove,
}: Props & { picture: Picture; single: boolean }) {
  const { t } = useTranslation();
  const [large, setLarge] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const { photo } = picture;
  const [photographer, setPhotographer] = useState(photo?.photographer ?? "");

  const run = async (call: () => Promise<string | null>, message = "") => {
    setBusy(true);
    setError(null);
    setDone(null);
    const failed = await call();
    setBusy(false);
    setError(failed);
    if (!failed) setDone(message);
  };
  const button = `sb-btn sb-btn-secondary ${styles.button}`;

  return (
    <>
      {/* The certificate at reading size scrolls, also from the keyboard */}
      <div
        className={styles.frame}
        data-scrolls={large || undefined}
        tabIndex={large ? 0 : undefined}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- cookie-authed image, not for next/image */}
        <img
          src={picture.src}
          alt={picture.alt}
          className={large ? styles.sheetLarge : styles.sheet}
          onError={() => onBroken(picture.id)}
        />
      </div>
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
      {done && (
        <p role="status" className={styles.ok}>
          {done}
        </p>
      )}
      {!photo ? (
        <>
          <p>{t("photos.certificateNote")}</p>
          <div className={styles.row}>
            <button
              type="button"
              className={button}
              onClick={() => setLarge(!large)}
            >
              {t(large ? "individual.view.whole" : "individual.view.enlarge")}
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
              {photographer.trim() !== (photo.photographer ?? "") && (
                <button
                  type="button"
                  className={button}
                  disabled={busy}
                  onClick={() =>
                    run(
                      () =>
                        onChange(photo, {
                          photographer: photographer.trim(),
                        }),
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
                  () => onChange(photo, { allowed }),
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
