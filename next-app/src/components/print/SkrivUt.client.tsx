"use client";

import { useRef } from "react";
import styles from "./print.module.css";

/** The page's print button; it is not in the print itself. */
export function SkrivUt({ label = "Skriv ut" }: { label?: string }) {
  const busy = useRef(false); // a double click must not print before the photos
  return (
    <button
      type="button"
      className={`sb-btn sb-btn-secondary ${styles.screenOnly}`}
      onClick={async () => {
        if (busy.current) return;
        busy.current = true;
        // Photos further down have not loaded yet (loading="lazy"); print them too.
        const bilder = [
          ...document.querySelectorAll<HTMLImageElement>("img[loading=lazy]"),
        ];
        bilder.forEach((img) => (img.loading = "eager"));
        await Promise.allSettled(bilder.map((img) => img.decode()));
        window.print();
        busy.current = false;
      }}
    >
      {label}
    </button>
  );
}
