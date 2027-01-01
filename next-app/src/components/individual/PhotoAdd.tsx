"use client";

import { useCallback, useRef, useState } from "react";
import { Dialog, LinearProgress, useMediaQuery } from "@mui/material";
import { useTranslation } from "react-i18next";
import { BackStep } from "@/hooks/useBackStep";
import { useLeaveWarning } from "@/app/(app)/stamboken/(dashboard)/arsrapport/useLeaveWarning";
import { useMode } from "@/lib/mode-context";
import { useOptionalUser } from "@/lib/user-context";
import { newOperationId } from "@/lib/herdTracking";
import { addPhoto } from "./photo-actions";
import {
  Consent,
  lost,
  UPLOAD_SLOW,
  usePhotoError,
  useWaiting,
} from "./photoText";
import { MAX_FILE_SIZE, preparePhoto } from "./preparePhoto";
import { CropDialog } from "./CropDialog";
import styles from "./rabbitPhotos.module.css";

type Chosen = {
  /** The client's id of the photo: the same at every try, so that a lost answer adds no second one */
  id: string;
  file: Blob;
  name: string;
  preview: boolean;
  error?: string;
  /** Refused for what the file is: another try would be too */
  final?: boolean;
};

/** A local file as a picture. Its address lives exactly as long as the element, StrictMode or not. */
function Preview({ file, onError }: { file: Blob; onError: () => void }) {
  const show = useCallback(
    (img: HTMLImageElement | null) => {
      if (!img) return;
      const url = URL.createObjectURL(file);
      img.src = url;
      return () => URL.revokeObjectURL(url);
    },
    [file],
  );
  return (
    // eslint-disable-next-line @next/next/no-img-element -- a local file
    <img ref={show} className={styles.chosenImage} alt="" onError={onError} />
  );
}

/** A canvas that never answers would otherwise hold the dialog for good */
const SHRINK_LIMIT = 60_000;

/** The chosen photos, the tick and the photographer, then one upload at a time. */
export function PhotoAdd({
  number,
  individualId,
  litterId,
  files,
  leftOut,
  onClose,
  onLate,
  onAdded,
}: {
  number: string;
  individualId?: number;
  litterId?: number;
  files: File[];
  /** Names of the files there was no place for */
  leftOut: string[];
  /** How many arrived */
  onClose: (uploaded: number) => void;
  /** The answer for the photo that was on its way when the dialog was closed */
  onLate: (arrived: number, error: string | null) => void;
  /** Each photo the server took, also after the dialog was closed */
  onAdded?: (id: string) => void;
}) {
  const { t } = useTranslation();
  const env = useMode();
  const words = usePhotoError();
  const listings = useOptionalUser()?.listings;
  const phone = useMediaQuery("(max-width: 599px)");
  const [chosen, setChosen] = useState<Chosen[]>(() =>
    files.map((file) => ({
      id: newOperationId(),
      file,
      name: file.name,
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
  // counted from when a file is sent, not while it is shrunk
  const onTheWay = useWaiting(UPLOAD_SLOW);
  const { slow } = onTheWay;
  const [started, setStarted] = useState(false);
  const [asking, setAsking] = useState(false);
  // The address of the photo being cropped
  const [cropping, setCropping] = useState<string | null>(null);
  const closed = useRef(false);
  useLeaveWarning(chosen.length > 0);
  const close = (arrived: number) => {
    if (closed.current) return;
    closed.current = true;
    onClose(arrived);
  };
  const stopCropping = () => {
    if (cropping) URL.revokeObjectURL(cropping);
    setCropping(null);
  };

  const change = (id: string, fields: Partial<Chosen>) =>
    setChosen((list) =>
      list.map((c) => (c.id === id ? { ...c, ...fields } : c)),
    );

  const send = async (item: Chosen) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const blob = await Promise.race([
      preparePhoto(item.file, allowed),
      new Promise<null>((r) => (timer = setTimeout(r, SHRINK_LIMIT, null))),
    ]);
    clearTimeout(timer);
    if (!blob) return t("photos.unreadable");
    if (blob.size > MAX_FILE_SIZE) return t("photos.tooBig");
    const data = new FormData();
    data.set("file", blob, item.name);
    data.set("id", item.id);
    if (litterId === undefined) data.set("individual_id", String(individualId));
    else data.set("breeding_id", String(litterId));
    data.set("allowed", String(allowed));
    data.set("photographer", photographer.trim());
    const answered = onTheWay.start();
    const result = await addPhoto(litterId ?? number, data, env).catch(lost);
    answered();
    if (result.ok) onAdded?.(result.data.id);
    return result.ok ? null : result;
  };

  const upload = async (items: Chosen[]) => {
    setStarted(true);
    let done = uploaded;
    for (const [at, item] of items.entries()) {
      setSending({ at: at + 1, of: items.length });
      setAsking(false); // the question was about the file before
      change(item.id, { error: undefined });
      const failed = await send(item);
      const error =
        failed && (typeof failed === "string" ? failed : words(failed));
      // given up on: nothing more is sent
      if (closed.current) {
        // a refusal keeps the API's words; otherwise there is no button to try again with
        const refused =
          typeof failed === "string" ||
          (!!failed &&
            failed.status >= 400 &&
            failed.status < 500 &&
            ![401, 429].includes(failed.status));
        return onLate(
          failed ? done : done + 1,
          failed && !refused
            ? t("photos.lateFailed", { name: item.name })
            : error,
        );
      }
      if (!failed) {
        setChosen((list) => list.filter((c) => c.id !== item.id));
        setUploaded(++done);
        continue;
      }
      change(item.id, {
        error: error!,
        // not the time limit for shrinking: a slow phone may make it next time
        final:
          typeof failed === "string"
            ? failed === t("photos.tooBig")
            : [413, 415, 422].includes(failed.status),
      });
      if (typeof failed !== "string" && failed.status === 401) {
        // signed out: the rest would only be refused too
        items
          .slice(at + 1)
          .forEach((rest) => change(rest.id, { error: error! }));
        break;
      }
    }
    setSending(null);
    if (done - uploaded === items.length && items.length === chosen.length)
      close(done);
  };

  const leave = () => {
    if (sending && !slow) return;
    if (!chosen.length) close(uploaded);
    else setAsking(true);
  };
  // Escape and the phone's Back: one step back each time
  const stepBack = () => {
    if (cropping) stopCropping();
    else if (asking) setAsking(false);
    else leave();
  };

  const only = files.length === 1 && !leftOut.length ? chosen[0] : undefined;
  const button = `sb-btn sb-btn-secondary ${styles.button}`;

  return (
    <>
      <BackStep
        onBack={() => {
          stepBack();
          return !closed.current;
        }}
      />
      <Dialog
        open
        onClose={stepBack}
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
                  <Preview
                    file={c.file}
                    onError={() => change(c.id, { preview: false })}
                  />
                )}
                <span className={styles.name}>{c.name}</span>
                {c.error && (
                  <>
                    <p role="alert" className={styles.error}>
                      {c.error}
                    </p>
                    {!c.final && (
                      <button
                        type="button"
                        className={button}
                        disabled={!!sending}
                        onClick={() => upload([c])}
                      >
                        {t("common.retry")}
                      </button>
                    )}
                  </>
                )}
              </li>
            ))}
          </ul>
          {only && !started && only.preview && (
            <button
              type="button"
              className={button}
              onClick={() => setCropping(URL.createObjectURL(only.file))}
            >
              {t("photos.crop")}
            </button>
          )}
          <p className={styles.small}>
            {litterId === undefined ? (
              <>
                {t("photos.belong")}
                {listings && ` ${t("photos.belongAds")}`}
              </>
            ) : (
              t("photos.litterBelong")
            )}
          </p>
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
          {/* There before its text, or a screen reader may not say it */}
          <div
            aria-live="polite"
            className={sending ? undefined : styles.silent}
          >
            {sending && (
              <>
                <p>
                  {t("photos.sending", { n: sending.at, total: sending.of })}
                </p>
                <LinearProgress />
                {slow && <p>{t("photos.slowUpload")}</p>}
              </>
            )}
          </div>
          {asking ? (
            <div className={styles.field}>
              <p role="alert">
                {t(
                  !onTheWay.waiting
                    ? "photos.closeQuestion"
                    : chosen.length > 1
                      ? "photos.closeSendingMore"
                      : "photos.closeSending",
                )}
              </p>
              <div className={styles.row}>
                <button
                  type="button"
                  className={`${button} ${styles.danger}`}
                  onClick={() => close(uploaded)}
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
                disabled={!!sending && !slow}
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
          imageUrl={cropping}
          onCancel={stopCropping}
          onConfirm={(blob) => {
            stopCropping();
            change(only.id, { file: blob });
          }}
        />
      )}
    </>
  );
}
