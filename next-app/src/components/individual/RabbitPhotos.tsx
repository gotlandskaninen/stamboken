"use client";

import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { useMode } from "@/lib/mode-context";
import type { Mode } from "@/lib/mode";
import {
  getPendingUploads,
  removePendingUpload,
  type PendingUpload,
} from "@/utils/uploadRetryQueue";
import {
  addPhoto,
  changePhoto,
  listPhotos,
  refreshRabbitPage,
  removePhoto,
  type Photo,
  type Photos,
  type PhotoResult,
} from "./photo-actions";
import { lost, usePhotoError, UPLOAD_SLOW, useWaiting } from "./photoText";
import { PhotoViewer, type Picture } from "./PhotoViewer";
import { PhotoAdd } from "./PhotoAdd";
import styles from "./rabbitPhotos.module.css";

const CERTIFICATE = "intyg";

/** Where the browser reads pictures: the demo's from the demo API, as the rest of the page. */
export const apiBase = (mode: Mode) =>
  (mode === "demo" && process.env.NEXT_PUBLIC_API_TEST_URL) || "/api";

export type RabbitPhotosHandle = {
  /** The photo shown first, in full size */
  show: () => void;
  showCertificate: () => void;
};

/**
 * The rabbit's photos (#703): one large, the rest small, the certificate last. The API says who may do what
 * (may_edit, may_tick, may_untick); `mayEdit={false}` shows them read-only all the same.
 */
export function RabbitPhotos({
  number,
  individualId,
  mayEdit,
  certificate,
  ref,
  hasPhoto = false,
  mayExpect = mayEdit,
  version,
  onRead,
}: {
  number: string;
  individualId: number;
  mayEdit: boolean;
  /** Only for someone who may see it; `pdf` for a digital one */
  certificate?: { src: string; pdf?: string };
  ref?: React.Ref<RabbitPhotosHandle>;
  /** The page knows of a photo: its place is kept while the list is fetched */
  hasPhoto?: boolean;
  /** The page's own idea of who may add: only decides whether the section shows while the list is fetched */
  mayExpect?: boolean;
  /** Changes when the rabbit does (a sale, an undone one): the list is read again */
  version?: string;
  /** Whether there is a photo to show, once the list is read */
  onRead?: (hasPhotos: boolean) => void;
}) {
  const { t } = useTranslation();
  const env = useMode();
  const words = usePhotoError();
  const [data, setData] = useState<Photos | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [broken, setBroken] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const [adding, setAdding] = useState<{
    files: File[];
    leftOut: string[];
    key: number;
  } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [queued, setQueued] = useState<(PendingUpload & { url: string })[]>([]);
  const [queueError, setQueueError] = useState<string | null>(null);
  const sending = useWaiting(UPLOAD_SLOW);
  const makingFirst = useWaiting();
  // Why a photo answered after its dialog was closed did not get in
  const [lateError, setLateError] = useState<string | null>(null);
  const toStatus = useRef(false);
  const [firstError, setFirstError] = useState<{
    id: string;
    text: string;
  } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const status = useRef<HTMLParagraphElement>(null);
  const reads = useRef(0);

  // words and t are new on every render: kept out of the dependencies
  const failed = useRef(words);
  useEffect(() => {
    failed.current = words;
  });
  const load = useCallback(async () => {
    const read = ++reads.current;
    const result = await listPhotos(number, env).catch(lost);
    if (read !== reads.current) return; // a later read has the news
    if (result.ok) setData(result.data);
    setLoadError(result.ok ? null : failed.current(result));
  }, [number, env]);
  useEffect(() => {
    void load();
  }, [load, version]);

  const hasPhotos = !!data?.photos.length;
  useEffect(() => {
    onRead?.(hasPhotos);
    return () => onRead?.(false);
  }, [hasPhotos, onRead]);

  useEffect(() => {
    if (!toStatus.current || !message) return;
    toStatus.current = false;
    status.current?.focus();
  });

  // Uploads interrupted before #703: never sent on their own
  useEffect(() => {
    let gone = false;
    const urls: string[] = [];
    getPendingUploads()
      .then((all) => {
        if (gone) return;
        setQueued(
          all
            .filter(
              (item) =>
                item.env === env &&
                // the rabbit may have changed number since; only an old entry has nothing but the number
                (item.individualId != null
                  ? item.individualId === individualId
                  : item.number === number),
            )
            .map((item) => {
              const url = URL.createObjectURL(item.blob);
              urls.push(url);
              return { ...item, url };
            }),
        );
      })
      .catch(() => {}); // no IndexedDB, no queue
    return () => {
      gone = true;
      urls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [env, number, individualId]);

  const certificateShown =
    certificate && broken !== certificate.src ? certificate : undefined;
  const src = (photo: Photo, size: "liten" | "stor") =>
    `${apiBase(env)}/v2/foton/${photo.id}/${size}`;
  const photos = data?.photos ?? [];
  const hidden = data?.own_hidden ?? [];
  const pictures: Picture[] = photos.map((photo, i) => ({
    id: photo.id,
    src: src(photo, "stor"),
    alt: t("photos.alt", { n: i + 1, total: photos.length, number }),
    photo,
  }));
  const certificatePicture: Picture | undefined = certificate && {
    id: CERTIFICATE,
    src: certificate.src,
    alt: t("photos.certificateAlt", { number }),
    pdf: certificate.pdf,
  };
  // The viewer always has the certificate; the page leaves out a picture that cannot be read
  const viewable = certificatePicture
    ? [...pictures, certificatePicture]
    : pictures;
  if (certificateShown && certificatePicture) pictures.push(certificatePicture);
  const hiddenPictures: Picture[] = hidden.map((photo, i) => ({
    id: photo.id,
    src: src(photo, "stor"),
    alt: t("photos.hiddenAlt", { n: i + 1, total: hidden.length, number }),
    photo,
  }));
  // Until the list is read, the first photo's place is not given to the certificate
  const waiting = !data && !loadError;
  const large =
    waiting && hasPhoto
      ? undefined
      : (pictures.find((p) => p.id === picked) ?? pictures[0]);
  const inHidden = hidden.some((p) => p.id === viewing);
  const viewed = hidden.find((p) => p.id === viewing);
  const edit = mayEdit && !!data?.may_edit;

  useImperativeHandle(ref, () => ({
    show: () => setViewing(photos[0]?.id ?? null),
    showCertificate: () => setViewing(CERTIFICATE),
  }));

  const onBroken = (id: string) => {
    if (id === CERTIFICATE && certificate) setBroken(certificate.src);
  };

  // After a change: the server's list again, and the header's photo
  const changed = async (done?: string) => {
    if (done) setMessage(done);
    await load();
    await refreshRabbitPage(number).catch(() => {});
  };

  const attempt = async <T,>(call: () => Promise<PhotoResult<T>>) => {
    setMessage(null);
    setLateError(null);
    const result = await call().catch(lost);
    return result.ok
      ? { error: null, data: result.data }
      : { error: words(result), data: undefined };
  };

  // The server's answer goes into the list at once: the reread may fail
  const keep = (answer: Photo) =>
    setData((list) => {
      if (!list) return list;
      const put = (all: Photo[]) =>
        all
          .map((p) =>
            p.id === answer.id
              ? answer
              : answer.first
                ? { ...p, first: false }
                : p,
          )
          .sort((a, b) => Number(b.first) - Number(a.first));
      return {
        ...list,
        photos: put(list.photos),
        own_hidden: put(list.own_hidden),
      };
    });

  const drop = (id: string) =>
    setData(
      (list) =>
        list && {
          ...list,
          photos: list.photos.filter((p) => p.id !== id),
          own_hidden: list.own_hidden.filter((p) => p.id !== id),
        },
    );

  const sendQueued = async (item: PendingUpload) => {
    const answered = sending.start();
    setQueueError(null);
    const form = new FormData();
    form.set("file", item.blob, `${number}.jpg`);
    form.set("id", item.uploadId);
    form.set("individual_id", String(item.individualId ?? individualId));
    form.set("allowed", "false");
    const { error } = await attempt(() => addPhoto(number, form, env));
    if (error) setQueueError(error);
    else {
      await dropQueued(item);
      void changed(t("photos.uploaded", { count: 1 }));
    }
    answered();
  };
  const dropQueued = async (item: PendingUpload) => {
    await removePendingUpload(env, item.number).catch(() => {});
    setQueued((list) => list.filter((q) => q.uploadId !== item.uploadId));
  };

  const makeFirst = async (photo: Photo) => {
    const { error, data } = await attempt(() =>
      changePhoto(photo.id, { first: true }, env),
    );
    if (error) return error;
    if (data) keep(data);
    // a late answer leaves a viewer that shows another photo alone
    setViewing((shown) => (shown === photo.id ? null : shown));
    setPicked(null); // the large one is the first again
    void changed(t("photos.madeFirst"));
    return null;
  };

  const small = (picture: Picture, label: string) => (
    <button
      key={picture.id}
      type="button"
      className={styles.thumb}
      aria-label={label}
      aria-pressed={picture.id === large?.id}
      onClick={() => setPicked(picture.id)}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- cookie-authed image, not for next/image */}
      <img
        src={picture.photo ? src(picture.photo, "liten") : picture.src}
        alt=""
        className={picture.photo ? undefined : styles.whole}
        onError={() => onBroken(picture.id)}
      />
      {!picture.photo ? (
        <span className={styles.label}>{t("individual.view.certificate")}</span>
      ) : (
        picture.photo.first &&
        photos.length > 1 && (
          <span className={styles.label}>{t("photos.profile")}</span>
        )
      )}
    </button>
  );

  const nothing = !pictures.length && !hidden.length && !certificate;
  if (data && !loadError && !message && !edit && nothing) return null;
  // nothing known to come: no section that flashes and goes
  if (waiting && !hasPhoto && !certificate && !mayExpect) return null;

  return (
    <section className={styles.section} aria-labelledby="rabbit-photos-title">
      <h2 id="rabbit-photos-title" className={styles.title}>
        {photos.length
          ? t("photos.count", { count: photos.length })
          : t("photos.title")}
      </h2>
      {/* There before its text, or a screen reader may not say it */}
      <p
        ref={status}
        tabIndex={-1}
        aria-live="polite"
        className={message ? styles.ok : styles.silent}
      >
        {message}
      </p>
      {lateError && (
        <p role="alert" className={styles.error}>
          {lateError}
        </p>
      )}
      {loadError && (
        <div className={styles.field}>
          <p role="alert" className={styles.error}>
            {loadError}
          </p>
          <button
            type="button"
            className={`sb-btn sb-btn-secondary ${styles.button}`}
            onClick={() => void load()}
          >
            {t("common.retry")}
          </button>
        </div>
      )}
      {waiting && (
        <p className={hasPhoto ? styles.waiting : styles.small}>
          {t("photos.loading")}
        </p>
      )}
      {data && !photos.length && <p>{t("photos.none")}</p>}
      {(large || pictures.length > 0) && (
        <div className={styles.gallery}>
          {large && (
            <button
              type="button"
              className={styles.large}
              aria-label={t("photos.enlargeNamed", { what: large.alt })}
              onClick={() => setViewing(large.id)}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- as above */}
              <img
                src={large.src}
                alt={large.alt}
                className={large.photo ? undefined : styles.whole}
                onError={() => onBroken(large.id)}
              />
            </button>
          )}
          {pictures.length > (large ? 1 : 0) && (
            <div className={styles.grid}>
              {pictures.map((p, i) =>
                small(
                  p,
                  p.photo
                    ? [
                        t("photos.showSmall", { n: i + 1 }),
                        p.photo.first && photos.length > 1
                          ? t("photos.profile")
                          : "",
                      ]
                        .filter(Boolean)
                        .join(", ")
                    : t("individual.view.showCertificate"),
                ),
              )}
            </div>
          )}
          {edit && large?.photo && !large.photo.first && photos.length > 1 && (
            <div className={styles.field}>
              <button
                type="button"
                className={`sb-btn sb-btn-secondary ${styles.button}`}
                disabled={makingFirst.waiting && !makingFirst.slow}
                onClick={async () => {
                  const { photo } = large;
                  setFirstError(null);
                  const answered = makingFirst.start();
                  toStatus.current = true; // the button goes away with the success
                  const text = await makeFirst(photo!);
                  answered();
                  if (!text) return;
                  toStatus.current = false;
                  setFirstError({ id: photo!.id, text });
                }}
              >
                {t(
                  makingFirst.waiting && !makingFirst.slow
                    ? "photos.saving"
                    : "photos.makeFirst",
                )}
              </button>
              {makingFirst.slow && (
                <p role="alert" className={styles.error}>
                  {t("photos.noAnswer")}
                </p>
              )}
              {firstError?.id === large.id && (
                <p role="alert" className={styles.error}>
                  {firstError.text}
                </p>
              )}
            </div>
          )}
          <p className={styles.small}>{t("photos.tapHint")}</p>
        </div>
      )}
      {edit &&
        (photos.length < data!.max ? (
          <button
            type="button"
            className={`sb-btn sb-btn-secondary ${styles.button}`}
            onClick={() => input.current?.click()}
          >
            {t("photos.add")}
          </button>
        ) : (
          <p>{t("photos.full")}</p>
        ))}
      <input
        ref={input}
        type="file"
        accept="image/*"
        multiple
        hidden
        data-testid="photo-files"
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = ""; // so that the same files can be chosen again
          if (!files.length || !data) return;
          const free = Math.max(0, data.max - photos.length);
          setMessage(null);
          setLateError(null);
          setAdding({
            files: files.slice(0, free),
            leftOut: files.slice(free).map((f) => f.name),
            key: Date.now(),
          });
        }}
      />
      {edit &&
        queued.map((item) => (
          <div key={item.uploadId} className={styles.queued}>
            <h3 className={styles.subtitle}>{t("photos.queuedTitle")}</h3>
            {/* eslint-disable-next-line @next/next/no-img-element -- a local blob */}
            <img src={item.url} alt={t("photos.queuedAlt")} />
            <p className={styles.small}>{t("photos.queuedNote")}</p>
            {queueError && (
              <p role="alert" className={styles.error}>
                {queueError}
              </p>
            )}
            {sending.slow && (
              <p role="alert" className={styles.error}>
                {t("photos.slowUpload")}
              </p>
            )}
            <div className={styles.row}>
              <button
                type="button"
                className={`sb-btn sb-btn-secondary ${styles.button}`}
                disabled={sending.waiting && !sending.slow}
                onClick={() => void sendQueued(item)}
              >
                {t("photos.upload")}
              </button>
              <button
                type="button"
                className={`sb-btn sb-btn-secondary ${styles.button} ${styles.danger}`}
                // while it may still arrive it cannot be called thrown away
                disabled={sending.waiting}
                onClick={() => {
                  setMessage(t("photos.discarded"));
                  void dropQueued(item);
                }}
              >
                {t("photos.discard")}
              </button>
            </div>
          </div>
        ))}
      {hidden.length > 0 && (
        <>
          <h3 className={styles.subtitle}>{t("photos.hiddenTitle")}</h3>
          <p className={styles.small}>{t("photos.hiddenNote")}</p>
          <div className={styles.grid}>
            {hiddenPictures.map((picture, i) => (
              <button
                key={picture.id}
                type="button"
                className={styles.thumb}
                aria-label={t("photos.showHidden", { n: i + 1 })}
                onClick={() => setViewing(picture.id)}
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- as above */}
                <img src={src(picture.photo!, "liten")} alt={picture.alt} />
              </button>
            ))}
          </div>
        </>
      )}
      <PhotoViewer
        number={number}
        pictures={inHidden ? hiddenPictures : viewable}
        current={viewing}
        // A hidden photo is its herd's to remove; the API offers its untick exactly then, outside the demo
        mayRemove={mayEdit && (viewed ? viewed.may_untick : edit)}
        mayMakeFirst={edit && !inHidden}
        onShow={(id) => {
          setViewing(id);
          if (!inHidden) setPicked(id);
        }}
        onClose={() => setViewing(null)}
        onClosed={() => {
          // the photo that opened it may be gone: the message gets the focus then
          if (document.activeElement === document.body) status.current?.focus();
        }}
        broken={!!certificate && broken === certificate.src}
        onBroken={onBroken}
        onRetry={() => setBroken(null)}
        onChange={async (photo, change) => {
          if (change.first) return makeFirst(photo);
          const { error, data } = await attempt(() =>
            changePhoto(photo.id, change, env),
          );
          if (error) return error;
          if (data) keep(data);
          void changed();
          return null;
        }}
        onRemove={async (photo) => {
          const { error } = await attempt(() => removePhoto(photo.id, env));
          if (error) return error;
          setViewing((shown) => (shown === photo.id ? null : shown));
          drop(photo.id); // also when the list cannot be read again
          void changed(t("photos.removed"));
          return null;
        }}
      />
      {adding && (
        <PhotoAdd
          key={adding.key}
          number={number}
          individualId={individualId}
          files={adding.files}
          leftOut={adding.leftOut}
          onLate={(arrived, error) => {
            setLateError(error);
            if (error) void changed();
            else void changed(t("photos.uploaded", { count: arrived }));
          }}
          onClose={(uploaded) => {
            setAdding(null);
            // Read again also when none arrived for sure: a lost answer may have left one there
            if (uploaded)
              void changed(t("photos.uploaded", { count: uploaded }));
            else void load();
          }}
        />
      )}
    </section>
  );
}
