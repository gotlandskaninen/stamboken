"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { Autocomplete, TextField } from "@mui/material";
import type { HerdOption } from "@/lib/inkorg-server";
import { UploadForm } from "../inskick/ny/UploadForm";
import styles from "../inskick/inskick.module.css";

const RegisterRabbitDialog = dynamic(
  () =>
    import("@/components/herd/RegisterRabbitDialog").then(
      (m) => m.RegisterRabbitDialog,
    ),
  { ssr: false },
);

const label = (h: HerdOption) =>
  `${h.herd}${h.herd_name ? ` – ${h.herd_name}` : ""}${h.is_active ? "" : " (inaktiv)"}`;

/**
 * Choose a herd, then photograph the certificate: the upload becomes the
 * sender's item in the queue and its work view opens. Without a photo (in the
 * genebanks of `withoutPhotoIn`), the reason first, then the form of
 * "+ Lägg till kanin" for the herd. Nothing changes while a send runs.
 */
export function RegisterChoice({
  herds,
  withoutPhotoIn,
}: {
  herds: HerdOption[];
  withoutPhotoIn: number[];
}) {
  const router = useRouter();
  const [herd, setHerd] = useState<HerdOption | null>(null);
  // null: not asked; otherwise the reason as typed (the card shows).
  const [reason, setReason] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [sending, setSending] = useState(false);

  const openItem = async (itemId: number | null) =>
    router.push(itemId ? `/stamboken/inkorg/${itemId}` : "/stamboken/inkorg");

  return (
    <>
      <section className="sb-card">
        <div className={styles.cardBody}>
          <Autocomplete
            options={herds}
            value={herd}
            disabled={sending}
            onChange={(_, h) => {
              setHerd(h);
              setReason(null);
            }}
            getOptionLabel={label}
            isOptionEqualToValue={(a, b) => a.herd === b.herd}
            renderInput={(params) => (
              <TextField {...params} label="Besättning" size="small" />
            )}
          />
        </div>
      </section>
      {herd && (
        <>
          <h2 className="sb-h6" style={{ margin: 0 }}>
            Fotografera eller ladda upp intyget
          </h2>
          <UploadForm
            key={herd.herd}
            herds={[herd.herd]}
            onSent={openItem}
            onPending={setSending}
          />
          {withoutPhotoIn.includes(herd.genebank_id) &&
            (reason === null ? (
              <p className={styles.note}>
                Inget intyg att fotografera?{" "}
                <button
                  type="button"
                  className="sb-btn sb-btn-ghost sb-btn-sm"
                  disabled={sending}
                  onClick={() => setReason("")}
                >
                  Registrera utan foto
                </button>
              </p>
            ) : (
              <section className="sb-card">
                <div className={styles.cardBody}>
                  <div className={styles.field}>
                    <label className="sb-label" htmlFor="utan-foto-anledning">
                      Varför finns inget foto av intyget?
                    </label>
                    <textarea
                      id="utan-foto-anledning"
                      className="sb-input"
                      rows={2}
                      maxLength={500}
                      // The button that opened the card is gone: the field takes the focus.
                      autoFocus
                      disabled={sending}
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                    />
                    <span className="sb-meta">
                      Till exempel: kaninen får digitalt intyg, eller pappret
                      finns inte kvar. Genbanksansvariga ser anledningen i
                      kaninens ändringshistorik i 13 månader, så skriv inga
                      kontaktuppgifter.
                    </span>
                  </div>
                  <div className={styles.actions}>
                    <button
                      type="button"
                      className="sb-btn"
                      disabled={sending || !reason.trim()}
                      onClick={() => setDialogOpen(true)}
                    >
                      Fortsätt till registreringen
                    </button>
                    <button
                      type="button"
                      className="sb-btn sb-btn-ghost"
                      disabled={sending}
                      onClick={() => setReason(null)}
                    >
                      Avbryt
                    </button>
                  </div>
                </div>
              </section>
            ))}
          {dialogOpen && reason?.trim() && (
            <RegisterRabbitDialog
              open
              onClose={() => setDialogOpen(false)}
              herdId={herd.herd}
              genebankId={herd.genebank_id}
              withoutPhotoReason={reason.trim()}
            />
          )}
        </>
      )}
    </>
  );
}
