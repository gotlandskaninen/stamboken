import type { ListingParent } from "@/lib/marknad";
import { Photo } from "./Gallery";
import styles from "./marknad.module.css";

export const capitalized = (text: string) =>
  text.charAt(0).toUpperCase() + text.slice(1);

/** Mother and father; the number is there only when the server sent it. */
export function Parents({
  adId,
  onTestHost,
  mother,
  father,
}: {
  adId: number;
  onTestHost: boolean;
  mother: ListingParent | null;
  father: ListingParent | null;
}) {
  const parents = [
    ["Mor", mother],
    ["Far", father],
  ] as const;
  return (
    <div className={styles.parents}>
      {parents.map(([label, parent]) => {
        const name = parent ? (parent.name ?? "Utan namn") : "Okänd";
        return (
          <div key={label} className={styles.parent}>
            {parent && (
              <Photo
                adId={adId}
                onTestHost={onTestHost}
                photo={parent.photo}
                alt={[`${label}: ${name}`, parent.color]
                  .filter(Boolean)
                  .join(", ")}
                className={styles.parentPhoto}
                empty={<span className={styles.noPhoto}>Foto saknas</span>}
              />
            )}
            <div>
              <p className={styles.eyebrow}>{label}</p>
              <p>
                <strong>{name}</strong>
              </p>
              {parent?.color && <p>{capitalized(parent.color)}</p>}
              {parent?.number && (
                <p className={styles.number}>{parent.number}</p>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
