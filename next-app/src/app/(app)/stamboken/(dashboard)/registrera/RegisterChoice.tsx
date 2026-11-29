"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { Autocomplete, TextField } from "@mui/material";
import type { HerdOption } from "@/lib/inkorg-server";
import { UploadForm } from "../inskick/ny/UploadForm";
import { takeItem } from "../inkorg/actions";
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
 * sender's item in the queue and its work view opens. Without a certificate,
 * the form of "+ Lägg till kanin" for the herd.
 */
export function RegisterChoice({ herds }: { herds: HerdOption[] }) {
  const router = useRouter();
  const [herd, setHerd] = useState<HerdOption | null>(null);
  const [withoutCertificate, setWithoutCertificate] = useState(false);

  const openItem = async (itemId: number | null) => {
    if (itemId === null) return router.push("/stamboken/inkorg");
    // The photos are stored either way: on a refused or dropped take the work view says who has the item.
    await takeItem(itemId).catch(() => null);
    router.push(`/stamboken/inkorg/${itemId}`);
  };

  return (
    <>
      <section className="sb-card">
        <div className={styles.cardBody}>
          <Autocomplete
            options={herds}
            value={herd}
            onChange={(_, h) => setHerd(h)}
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
          <UploadForm key={herd.herd} herds={[herd.herd]} onSent={openItem} />
          <p className={styles.note}>
            Inget intyg att fotografera?{" "}
            <button
              type="button"
              className="sb-btn sb-btn-ghost sb-btn-sm"
              onClick={() => setWithoutCertificate(true)}
            >
              Registrera utan intyg
            </button>
          </p>
          {withoutCertificate && (
            <RegisterRabbitDialog
              open
              onClose={() => setWithoutCertificate(false)}
              herdId={herd.herd}
              genebankId={herd.genebank_id}
            />
          )}
        </>
      )}
    </>
  );
}
