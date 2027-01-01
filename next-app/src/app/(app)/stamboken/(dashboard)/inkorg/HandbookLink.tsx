"use client";

import { useEffect } from "react";
import { HANDBOK_PATH } from "@/lib/constants";
import { headingSlugger } from "@/lib/headingSlug";
import styles from "./inkorg.module.css";

/** The routine in the handbook (#916) for each thing one does in a case, by its heading. */
export const ROUTINES = {
  arende: "Ta ett ärende, lägga tillbaka det och stänga det",
  ny_kanin: "Registrera en ny kanin från ett pappersintyg",
  pappersintyg: "Lägga ett pappersintyg på en kanin som finns",
  kopt: "Köpt kanin och försäljning på intyget",
  fel: "Intyget är fel",
  maskera: "Maskera och lägga bilden på kaninens sida",
} as const;

export type Routine = keyof typeof ROUTINES;

/** In a new tab: what has been filled in on the case stays. */
export function HandbookLink({ routine }: { routine: Routine }) {
  return (
    <a
      className={`sb-link ${styles.guide}`}
      href={`${HANDBOK_PATH}/${headingSlugger()(ROUTINES[routine])}`}
      target="_blank"
      rel="noopener"
    >
      Så här gör du
    </a>
  );
}

/** From the queue's list to the handbook's part for the one who is new; a case may be open beside it. */
export function HandbookStart() {
  return (
    <a
      className={`sb-link ${styles.guide}`}
      href={`${HANDBOK_PATH}#fragor-${headingSlugger()("Ny i inkorgen")}`}
      target="_blank"
      rel="noopener"
    >
      Rutiner och hjälp
    </a>
  );
}

/** The certificate's form says which routine it is about: only it knows what it is about to save. */
export function FormRoutine({
  routine,
  onChange,
}: {
  routine: Routine;
  onChange: (routine: Routine | null) => void;
}) {
  useEffect(() => {
    onChange(routine);
    return () => onChange(null);
  }, [routine, onChange]);
  return null;
}
