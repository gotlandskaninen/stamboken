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
  unseen,
}: {
  adId: number;
  onTestHost: boolean;
  mother: ListingParent | null;
  father: ListingParent | null;
  /** As Gallery's. */
  unseen?: string;
}) {
  const parents = [
    ["Mor", mother],
    ["Far", father],
  ] as const;
  return (
    <div className={styles.parents}>
      {parents.map(([label, parent]) => {
        // a name the server withholds is left out; only a parent that is not registered is "Okänd"
        const name = parent ? parent.name : "Okänd";
        return (
          <div key={label} className={styles.parent}>
            {parent && (
              <Photo
                adId={adId}
                onTestHost={onTestHost}
                photo={parent.photo}
                alt={[
                  name ? `${label}: ${name}` : label,
                  parent.color?.toLowerCase(),
                ]
                  .filter(Boolean)
                  .join(", ")}
                className={styles.parentPhoto}
                empty={
                  <span className={styles.noPhoto}>
                    {(parent.photo && unseen) || "Foto saknas"}
                  </span>
                }
              />
            )}
            <div>
              <p className={styles.eyebrow}>{label}</p>
              {name && (
                <p>
                  <strong>{name}</strong>
                </p>
              )}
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
