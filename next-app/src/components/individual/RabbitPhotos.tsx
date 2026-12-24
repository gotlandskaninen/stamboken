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
import { usePhotoError } from "./photoText";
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
  onCertificateBroken,
}: {
  number: string;
  individualId: number;
  mayEdit: boolean;
  /** Only for someone who may see it; `pdf` for a digital one */
  certificate?: { src: string; pdf?: string };
  ref?: React.Ref<RabbitPhotosHandle>;
  onCertificateBroken?: () => void;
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
  const [sending, setSending] = useState(false);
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
    const result = await listPhotos(number, env).catch(() => undefined);
    if (read !== reads.current) return; // a later read has the news
    if (result?.ok) setData(result.data);
    setLoadError(result?.ok ? null : failed.current(result));
  }, [number, env]);
  useEffect(() => {
    void load();
  }, [load]);

  // Uploads interrupted before #703: never sent on their own
  useEffect(() => {
    let gone = false;
    const urls: string[] = [];
    getPendingUploads()
      .then((all) => {
        if (gone) return;
        setQueued(
          all
            .filter((item) => item.env === env && item.number === number)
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
  }, [env, number]);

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
  if (certificateShown)
    pictures.push({
      id: CERTIFICATE,
      src: certificateShown.src,
      alt: t("photos.certificateAlt", { number }),
      pdf: certificateShown.pdf,
    });
  const hiddenPictures: Picture[] = hidden.map((photo, i) => ({
    id: photo.id,
    src: src(photo, "stor"),
    alt: t("photos.hiddenAlt", { n: i + 1, total: hidden.length, number }),
    photo,
  }));
  const large = pictures.find((p) => p.id === picked) ?? pictures[0];
  const inHidden = hidden.some((p) => p.id === viewing);
  const viewed = hidden.find((p) => p.id === viewing);
  const edit = mayEdit && !!data?.may_edit;

  useImperativeHandle(ref, () => ({
    show: () => setViewing(photos[0]?.id ?? null),
    showCertificate: () => setViewing(CERTIFICATE),
  }));

  const onBroken = (id: string) => {
    if (id !== CERTIFICATE || !certificate) return;
    setBroken(certificate.src);
    setViewing(null);
    onCertificateBroken?.();
  };

  // After a change: the server's list again, and the header's photo
  const changed = async (done?: string) => {
    if (done) setMessage(done);
    await load();
    await refreshRabbitPage(number).catch(() => {});
  };

  const attempt = async (call: () => Promise<PhotoResult<unknown>>) => {
    setMessage(null);
    const result = await call().catch(() => undefined);
    return result?.ok ? null : words(result);
  };

  const sendQueued = async (item: PendingUpload) => {
    setSending(true);
    setQueueError(null);
    const form = new FormData();
    form.set("file", item.blob, `${number}.jpg`);
    form.set("id", item.uploadId);
    form.set("individual_id", String(item.individualId ?? individualId));
    form.set("allowed", "false");
    const error = await attempt(() => addPhoto(number, form, env));
    if (error) setQueueError(error);
    else {
      await dropQueued();
      await changed(t("photos.uploaded", { count: 1 }));
    }
    setSending(false);
  };
  const dropQueued = async () => {
    await removePendingUpload(env, number).catch(() => {});
    setQueued([]); // the queue held one photo per rabbit
  };

  const makeFirst = async (photo: Photo) => {
    const error = await attempt(() =>
      changePhoto(photo.id, { first: true }, env),
    );
    if (error) return error;
    setViewing(null);
    setPicked(null); // the large one is the first again
    await changed(t("photos.madeFirst"));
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

  if (!data && !loadError) return null;
  if (!loadError && !message && !edit && !pictures.length && !hidden.length)
    return null;

  return (
    <section className={styles.section} aria-labelledby="rabbit-photos-title">
      <h2 id="rabbit-photos-title" className={styles.title}>
        {photos.length
          ? t("photos.count", { count: photos.length })
          : t("photos.title")}
      </h2>
      {message && (
        <p ref={status} tabIndex={-1} role="status" className={styles.ok}>
          {message}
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
      {data && !photos.length && <p>{t("photos.none")}</p>}
      {large && (
        <div className={styles.gallery}>
          <button
            type="button"
            className={styles.large}
            aria-label={t("photos.enlarge")}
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
          {edit && large.photo && !large.photo.first && photos.length > 1 && (
            <div className={styles.field}>
              <button
                type="button"
                className={`sb-btn sb-btn-secondary ${styles.button}`}
                onClick={async () => {
                  const { photo } = large;
                  setFirstError(null);
                  const text = await makeFirst(photo!);
                  if (text) setFirstError({ id: photo!.id, text });
                }}
              >
                {t("photos.makeFirst")}
              </button>
              {firstError?.id === large.id && (
                <p role="alert" className={styles.error}>
                  {firstError.text}
                </p>
              )}
            </div>
          )}
          {pictures.length > 1 && (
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
            <div className={styles.row}>
              <button
                type="button"
                className={`sb-btn sb-btn-secondary ${styles.button}`}
                disabled={sending}
                onClick={() => void sendQueued(item)}
              >
                {t("photos.upload")}
              </button>
              <button
                type="button"
                className={`sb-btn sb-btn-secondary ${styles.button} ${styles.danger}`}
                disabled={sending}
                onClick={() => {
                  setMessage(t("photos.discarded"));
                  void dropQueued();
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
        pictures={inHidden ? hiddenPictures : pictures}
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
        onBroken={onBroken}
        onChange={async (photo, change) => {
          if (change.first) return makeFirst(photo);
          const error = await attempt(() => changePhoto(photo.id, change, env));
          if (error) return error;
          await changed();
          return null;
        }}
        onRemove={async (photo) => {
          const error = await attempt(() => removePhoto(photo.id, env));
          if (error) return error;
          setViewing(null);
          await changed(t("photos.removed"));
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
