"use client";

import styles from "./print.module.css";

/** The page's print button; it is not in the print itself. */
export function SkrivUt({ label = "Skriv ut" }: { label?: string }) {
  return (
    <button
      type="button"
      className={`sb-btn sb-btn-secondary ${styles.screenOnly}`}
      onClick={async () => {
        // Photos further down have not loaded yet (loading="lazy"); print them too.
        const bilder = [
          ...document.querySelectorAll<HTMLImageElement>("img[loading=lazy]"),
        ];
        bilder.forEach((img) => (img.loading = "eager"));
        await Promise.allSettled(bilder.map((img) => img.decode()));
        window.print();
      }}
    >
      {label}
    </button>
  );
}
