"use client";

import { useState, type ReactNode } from "react";
import { imageUrl, type ListingPhoto } from "@/lib/marknad";
import styles from "./marknad.module.css";

type Source = { adId: number; onTestHost: boolean };

/** An img that says when it cannot be read, also when that happened before React could listen. */
function Img({
  src,
  alt,
  lazy,
  onBroken,
}: {
  src: string;
  alt: string;
  lazy?: boolean;
  onBroken: () => void;
}) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- answered per reader by the API, not for next/image
    <img
      src={src}
      alt={alt}
      loading={lazy ? "lazy" : undefined}
      onError={onBroken}
      ref={(el) => {
        if (el?.complete && el.naturalWidth === 0) onBroken();
      }}
    />
  );
}

/** A photo and its photographer: the one place that decides who sees the name. */
export function Photo({
  adId,
  onTestHost,
  photo,
  alt,
  size = "liten",
  lazy = true,
  className = "",
  empty = null,
  onBroken,
}: Source & {
  photo: ListingPhoto | null | undefined;
  alt: string;
  size?: "stor" | "liten";
  lazy?: boolean;
  className?: string;
  /** Shown without a photo; nothing by default, so that no empty frame is left */
  empty?: ReactNode;
  onBroken?: () => void;
}) {
  const [broken, setBroken] = useState<string | null>(null);
  if (!photo || broken === photo.id) return empty;
  return (
    <figure className={`${styles.figure} ${className}`}>
      <div className={styles.picture}>
        <Img
          key={photo.id}
          src={imageUrl(adId, photo.id, size, onTestHost)}
          alt={alt}
          lazy={lazy}
          onBroken={() => {
            setBroken(photo.id);
            onBroken?.();
          }}
        />
      </div>
      {photo.photographer && (
        <figcaption className={styles.credit}>
          Foto: {photo.photographer}
        </figcaption>
      )}
    </figure>
  );
}

/** One large picture and the others as small buttons. A picture that cannot be read is left out. */
export function Gallery({
  photos,
  unseen,
  ...source
}: Source & {
  photos: (ListingPhoto & { alt: string })[];
  /** Said in the place of a picture that cannot be read, which is then kept: the seller's preview. */
  unseen?: string;
}) {
  const [broken, setBroken] = useState<string[]>([]);
  const [chosen, setChosen] = useState<string | null>(null);
  const shown = unseen ? photos : photos.filter((p) => !broken.includes(p.id));
  if (!shown.length) return null;
  const n = Math.max(
    0,
    shown.findIndex((p) => p.id === chosen),
  );
  const leaveOut = (id: string) =>
    setBroken((ids) => (ids.includes(id) ? ids : [...ids, id]));
  return (
    <div className={styles.gallery}>
      <div className={styles.stage}>
        <Photo
          {...source}
          photo={shown[n]}
          alt={`Bild ${n + 1} av ${shown.length}: ${shown[n].alt}`}
          size="stor"
          lazy={false}
          onBroken={() => leaveOut(shown[n].id)}
          empty={unseen && <p className={styles.cardNoPhoto}>{unseen}</p>}
        />
        {shown.length > 1 && (
          <div className={styles.steps}>
            {[[-1, "Förra bilden"] as const, [1, "Nästa bild"] as const].map(
              ([by, name]) => (
                <button
                  key={by}
                  type="button"
                  onClick={() =>
                    setChosen(shown[(n + by + shown.length) % shown.length].id)
                  }
                >
                  {name}
                </button>
              ),
            )}
          </div>
        )}
      </div>
      {shown.length > 1 && (
        <div className={styles.thumbs} role="group" aria-label="Bilder">
          {shown.map((photo, i) => (
            <button
              key={photo.id}
              type="button"
              aria-pressed={i === n}
              aria-label={`Visa bild ${i + 1} av ${shown.length}`}
              onClick={() => setChosen(photo.id)}
            >
              <span className={styles.picture}>
                <Img
                  src={imageUrl(
                    source.adId,
                    photo.id,
                    "liten",
                    source.onTestHost,
                  )}
                  alt=""
                  lazy
                  onBroken={() => leaveOut(photo.id)}
                />
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
