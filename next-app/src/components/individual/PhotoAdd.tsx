"use client";

import { useEffect, useState } from "react";
import { Dialog, LinearProgress, useMediaQuery } from "@mui/material";
import { useTranslation } from "react-i18next";
import { BackStep } from "@/hooks/useBackStep";
import { useLeaveWarning } from "@/app/(app)/stamboken/(dashboard)/arsrapport/useLeaveWarning";
import { useMode } from "@/lib/mode-context";
import { newOperationId } from "@/lib/herdTracking";
import { addPhoto } from "./photo-actions";
import { Consent, usePhotoError } from "./photoText";
import { MAX_FILE_SIZE, preparePhoto } from "./preparePhoto";
import { CropDialog } from "./CropDialog";
import styles from "./rabbitPhotos.module.css";

type Chosen = {
  /** The client's id of the photo: the same at every try, so that a lost answer adds no second one */
  id: string;
  file: Blob;
  name: string;
  url: string;
  preview: boolean;
  error?: string;
};

/** The chosen photos, the tick and the photographer, then one upload at a time. */
export function PhotoAdd({
  number,
  individualId,
  files,
  leftOut,
  onClose,
}: {
  number: string;
  individualId: number;
  files: File[];
  /** Names of the files there was no place for */
  leftOut: string[];
  /** How many arrived */
  onClose: (uploaded: number) => void;
}) {
  const { t } = useTranslation();
  const env = useMode();
  const words = usePhotoError();
  const phone = useMediaQuery("(max-width: 599px)");
  const [chosen, setChosen] = useState<Chosen[]>(() =>
    files.map((file) => ({
      id: newOperationId(),
      file,
      name: file.name,
      url: URL.createObjectURL(file),
      preview: true,
    })),
  );
  const [allowed, setAllowed] = useState(false);
  const [photographer, setPhotographer] = useState("");
  const [uploaded, setUploaded] = useState(0);
  // {at, of} while sending
  const [sending, setSending] = useState<{ at: number; of: number } | null>(
    null,
  );
  const [started, setStarted] = useState(false);
  const [asking, setAsking] = useState(false);
  const [cropping, setCropping] = useState(false);
  useLeaveWarning(chosen.length > 0);
  useEffect(
    () => () => chosen.forEach((c) => URL.revokeObjectURL(c.url)),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- on unmount; the list only shrinks
    [],
  );

  const change = (id: string, fields: Partial<Chosen>) =>
    setChosen((list) =>
      list.map((c) => (c.id === id ? { ...c, ...fields } : c)),
    );

  const send = async (item: Chosen) => {
    const blob = await preparePhoto(item.file, allowed);
    if (blob.size > MAX_FILE_SIZE) return t("photos.tooBig");
    const data = new FormData();
    data.set("file", blob, item.name);
    data.set("id", item.id);
    data.set("individual_id", String(individualId));
    data.set("allowed", String(allowed));
    data.set("photographer", photographer.trim());
    const result = await addPhoto(number, data, env);
    return result.ok ? null : words(result);
  };

  const upload = async (items: Chosen[]) => {
    setStarted(true);
    let done = uploaded;
    for (const [at, item] of items.entries()) {
      setSending({ at: at + 1, of: items.length });
      change(item.id, { error: undefined });
      // a rejected call is a lost network: the photo stays, the others are still sent
      const error = await send(item).catch(() => words());
      if (error) change(item.id, { error });
      else {
        setChosen((list) => list.filter((c) => c.id !== item.id));
        setUploaded(++done);
      }
    }
    setSending(null);
    if (done - uploaded === items.length && items.length === chosen.length)
      onClose(done);
  };

  // false: the dialog stays
  const leave = () => {
    if (cropping) {
      setCropping(false);
      return false;
    }
    if (sending) return false;
    if (asking || !chosen.length) {
      onClose(uploaded);
      return true;
    }
    setAsking(true);
    return false;
  };

  const only = files.length === 1 && !leftOut.length ? chosen[0] : undefined;
  const button = `sb-btn sb-btn-secondary ${styles.button}`;

  return (
    <>
      <BackStep onBack={() => !leave()} />
      <Dialog
        open
        onClose={() => {
          if (asking) setAsking(false);
          else leave();
        }}
        fullScreen={phone}
        fullWidth
        maxWidth="sm"
        aria-labelledby="photo-add-title"
      >
        <div className={styles.viewer}>
          <h2 id="photo-add-title" className={styles.viewerTitle}>
            {t("photos.addTitle", { count: chosen.length })}
          </h2>
          {leftOut.length > 0 && (
            <p role="status">
              {t("photos.leftOut", {
                count: files.length,
                names: leftOut.join(", "),
              })}
            </p>
          )}
          <ul className={styles.chosen}>
            {chosen.map((c) => (
              <li key={c.id}>
                {c.preview && (
                  // eslint-disable-next-line @next/next/no-img-element -- a local file
                  <img
                    className={styles.chosenImage}
                    src={c.url}
                    alt=""
                    onError={() => change(c.id, { preview: false })}
                  />
                )}
                <span className={styles.name}>{c.name}</span>
                {c.error && (
                  <>
                    <p role="alert" className={styles.error}>
                      {c.error}
                    </p>
                    <button
                      type="button"
                      className={button}
                      disabled={!!sending}
                      onClick={() => upload([c])}
                    >
                      {t("common.retry")}
                    </button>
                  </>
                )}
              </li>
            ))}
          </ul>
          {only && !started && only.preview && (
            <button
              type="button"
              className={button}
              onClick={() => setCropping(true)}
            >
              {t("photos.crop")}
            </button>
          )}
          {/* Fixed from the first try: a retry of a photo that arrived would not change it */}
          <Consent checked={allowed} disabled={started} onChange={setAllowed} />
          <div className={styles.field}>
            <label className="sb-label" htmlFor="photo-add-photographer">
              {t("photos.photographer")}
            </label>
            <input
              id="photo-add-photographer"
              className="sb-input"
              maxLength={80}
              disabled={started}
              value={photographer}
              onChange={(e) => setPhotographer(e.target.value)}
            />
          </div>
          {sending && (
            <div role="status">
              <p>{t("photos.sending", { n: sending.at, total: sending.of })}</p>
              <LinearProgress />
            </div>
          )}
          {asking ? (
            <div className={styles.field}>
              <p role="alert">{t("photos.closeQuestion")}</p>
              <div className={styles.row}>
                <button
                  type="button"
                  className={`${button} ${styles.danger}`}
                  onClick={() => onClose(uploaded)}
                >
                  {t("photos.closeAnyway")}
                </button>
                <button
                  type="button"
                  className={`sb-btn sb-btn-ghost ${styles.button}`}
                  onClick={() => setAsking(false)}
                >
                  {t("photos.goBack")}
                </button>
              </div>
            </div>
          ) : (
            <div className={styles.row}>
              {!started && (
                <button
                  type="button"
                  className={`sb-btn ${styles.button}`}
                  onClick={() => upload(chosen)}
                >
                  {t("photos.upload")}
                </button>
              )}
              <button
                type="button"
                className={`sb-btn sb-btn-ghost ${styles.button}`}
                disabled={!!sending}
                onClick={leave}
              >
                {t(started ? "common.close" : "common.cancel")}
              </button>
            </div>
          )}
        </div>
      </Dialog>
      {cropping && only && (
        <CropDialog
          open
          imageUrl={only.url}
          onCancel={() => setCropping(false)}
          onConfirm={(blob) => {
            setCropping(false);
            change(only.id, { file: blob, url: URL.createObjectURL(blob) });
          }}
        />
      )}
    </>
  );
}
