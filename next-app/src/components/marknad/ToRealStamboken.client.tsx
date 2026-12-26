"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { switchMode } from "@/components/shell/ModeSwitch.client";
import styles from "./marknad.module.css";

/** In the place of "Registrera försäljningen" on the real host in the testmiljö: the sale dialog follows sb_mode. */
export function ToRealStamboken({ mayProd }: { mayProd: boolean }) {
  const router = useRouter();
  const [failed, setFailed] = useState(false);
  const [pending, startTransition] = useTransition();
  if (!mayProd)
    return (
      <p>
        Du är i testmiljön, och ditt konto har inte tillgång till den riktiga
        stamboken. Mejla stamboken@gotlandskaninen.se.
      </p>
    );
  return (
    <>
      <p>
        Försäljningen registreras i den riktiga stamboken. Du är i testmiljön.
      </p>
      {failed && (
        <p role="alert" className={styles.error}>
          Det gick inte att byta. Du är kvar i testmiljön. Försök igen.
        </p>
      )}
      <button
        type="button"
        className={`sb-btn sb-btn-secondary ${styles.button} ${styles.clear}`}
        disabled={pending}
        onClick={() => {
          setFailed(false);
          startTransition(async () => {
            if ((await switchMode("prod")) === "switched") router.refresh();
            else setFailed(true);
          });
        }}
      >
        Byt till riktiga stamboken
      </button>
    </>
  );
}
