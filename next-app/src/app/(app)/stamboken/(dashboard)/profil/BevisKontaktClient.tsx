"use client";

import { useState, useTransition } from "react";
import { FormControlLabel, Switch } from "@mui/material";
import { useSnackbar } from "@/components/SnackbarProvider";
import type { BevisContact } from "@/redux/api/apiSlice";
import { setContactOnBevis } from "./actions";
import styles from "./profil.module.css";

/* The seller's own choice to have their contact printed on the sales certificates they print (Jonas
   2026-12-07). null = not chosen yet: the print dialog then asks each time. */
export function BevisKontaktClient({
  initial,
  kontakt,
  saljare,
}: {
  initial: boolean | null;
  kontakt: BevisContact["kontakt"];
  saljare: number;
}) {
  const [show, setShow] = useState(initial);
  const [pending, start] = useTransition();
  const { showSnackbar } = useSnackbar();
  const lines = [kontakt.phone, kontakt.email, kontakt.address].filter(Boolean);

  const change = (next: boolean) =>
    start(async () => {
      const res = await setContactOnBevis(next, saljare);
      if (res.ok) {
        setShow(res.show);
        showSnackbar("Valet är sparat", "success");
      } else {
        showSnackbar(res.error, "error");
      }
    });

  return (
    <section className="sb-card">
      <div className={styles.cardHead}>
        <h3 className={`sb-h6 ${styles.cardTitle}`}>Försäljningsbevis</h3>
      </div>
      <div className={styles.cardBody}>
        <p className={styles.note}>
          På ett försäljningsbevis som du skriver ut i Stamboken står ditt namn
          och besättningsnumret alltid. Dina kontaktuppgifter kan också stå med,
          så att köparen kan nå dig:{" "}
          {lines.length ? (
            <strong>{lines.join(", ")}</strong>
          ) : (
            "du har inga kontaktuppgifter ifyllda än."
          )}{" "}
          Valet gäller dina riktiga bevis, också när du provar Stamboken i
          testläget.
        </p>
        {show === null ? (
          <>
            <p className={styles.note}>
              <strong>Du har inte valt än.</strong> Då frågar Stamboken varje
              gång du skriver ut ett bevis.
            </p>
            <div className={styles.actions}>
              <button
                type="button"
                className="sb-btn sb-btn-ghost"
                disabled={pending}
                onClick={() => change(false)}
              >
                Aldrig med
              </button>
              <button
                type="button"
                className="sb-btn"
                disabled={pending}
                onClick={() => change(true)}
              >
                Alltid med
              </button>
            </div>
          </>
        ) : (
          <FormControlLabel
            className={styles.switchRow}
            /* ADR-0010 touch target */
            sx={{ minHeight: 44 }}
            labelPlacement="start"
            label="Mina kontaktuppgifter står med på försäljningsbevis"
            control={
              <Switch
                checked={show}
                disabled={pending}
                onChange={(e) => change(e.target.checked)}
              />
            }
          />
        )}
      </div>
    </section>
  );
}
