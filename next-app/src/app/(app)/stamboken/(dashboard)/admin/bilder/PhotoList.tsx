"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { DialogContentText } from "@mui/material";
import { downloadExport } from "@/components/genetics/workList";
import { ConfirmDialog } from "../_components/ConfirmDialog";
import ds from "@/styles/ds-admin.module.css";
import { withdrawPermission } from "./actions";

export type Photo = {
  id: string;
  /** Null for a litter's photo, which has `breeding_id` and the litter's title as `name`. */
  number: string | null;
  breeding_id?: number | null;
  name: string | null;
  color: string | null;
  photographer: string | null;
  date: string;
  large: boolean;
};

const GRID = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 22rem), 1fr))",
  gap: 16,
  listStyle: "none",
  padding: 0,
} as const;

export function PhotoList({ photos }: { photos: Photo[] }) {
  const [target, setTarget] = useState<Photo | null>(null);
  const [open, setOpen] = useState(false); // apart from target: the text stays while the dialog fades out
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState("");
  const [refused, setRefused] = useState<{ id: string; why: string } | null>(
    null,
  );
  const [downloading, setDownloading] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const doneRef = useRef<HTMLParagraphElement>(null);
  const shortName = target && (target.name ?? target.number);

  // The card with the button that opened the dialog is gone: focus what happened instead.
  useEffect(() => {
    if (done && !open) doneRef.current?.focus();
  }, [done, open, photos]);

  const close = () => {
    setOpen(false);
    setError(null);
  };
  const confirm = () =>
    start(async () => {
      const res = await withdrawPermission(target!.id);
      if (res?.error) return setError(res.error);
      setDone(`Tillåtelsen för bilden på ${shortName} är borttagen.`);
      close();
    });
  // Fetched, not linked: a refusal is shown here instead of replacing the page. Every fetch is logged.
  const download = async (id: string) => {
    setDownloading(id);
    setRefused(null);
    const why = await downloadExport(`/api/v2/foton/${id}/original`);
    if (why) setRefused({ id, why });
    setDownloading(null);
  };

  return (
    <>
      <p role="status" tabIndex={-1} ref={doneRef}>
        {done}
      </p>
      {photos.length === 0 && (
        <p className={`sb-card ${ds["ad-empty-note"]}`}>
          Det finns inga bilder här ännu. En bild visas när den som laddar upp
          den har kryssat i rutan Föreningen får använda bilderna.
        </p>
      )}
      <ul style={GRID}>
        {photos.map((p, i) => {
          const rabbit = [p.name, p.number].filter(Boolean).join(" ");
          // Two photos of one rabbit have the same heading: the place in the list tells them apart.
          const which = `bild ${i + 1}, ${rabbit}`;
          return (
            <li key={p.id} className="sb-card" style={{ padding: 16 }}>
              {/* eslint-disable-next-line @next/next/no-img-element -- behind the login: next/image would fetch it without the cookie */}
              <img
                src={`/api/v2/foton/${p.id}/liten`}
                alt={`${rabbit}, bild ${i + 1}`}
                loading="lazy"
                data-tyck-till="dolj"
                style={{
                  display: "block",
                  width: "100%",
                  aspectRatio: "4 / 3",
                  objectFit: "contain",
                  background: "var(--sb-paper-2)",
                }}
              />
              <h3>{rabbit}</h3>
              <p>{[p.color, p.date].filter(Boolean).join(" · ")}</p>
              <p data-tyck-till="dolj">
                {p.photographer
                  ? `Foto: ${p.photographer}`
                  : "Fotograf ej angiven"}
              </p>
              {!p.large && (
                <p className={ds["ad-hint"]}>
                  Bilden finns bara i mindre format och kan vara för liten för
                  tryck.
                </p>
              )}
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                <button
                  type="button"
                  className="sb-btn sb-btn-secondary"
                  aria-label={`Ladda ned ${which}`}
                  disabled={downloading === p.id}
                  onClick={() => download(p.id)}
                >
                  Ladda ned
                </button>
                <button
                  type="button"
                  className="sb-btn sb-btn-secondary"
                  aria-label={`Ta tillbaka tillåtelsen för ${which}`}
                  onClick={() => {
                    setDone("");
                    setTarget(p);
                    setOpen(true);
                  }}
                >
                  Ta tillbaka tillåtelsen
                </button>
              </div>
              {refused?.id === p.id && <p role="alert">{refused.why}</p>}
            </li>
          );
        })}
      </ul>
      <ConfirmDialog
        open={open}
        title={`Ta tillbaka tillåtelsen för bilden på ${shortName}?`}
        body={`Föreningen får då inte använda bilden mer${target?.large ? ", och den stora versionen raderas" : ""}. Det går inte att ångra här.`}
        confirmLabel="Ta tillbaka tillåtelsen"
        confirmColor="error"
        busy={pending}
        onConfirm={confirm}
        onClose={close}
      >
        <DialogContentText sx={{ mt: 2 }}>
          Bilden ligger kvar på{" "}
          {target?.breeding_id ? "kullen" : "kaninens sida"}. Det som redan är
          tryckt finns kvar.
        </DialogContentText>
        {error && (
          <DialogContentText role="alert" color="error" sx={{ mt: 2 }}>
            {error}
          </DialogContentText>
        )}
      </ConfirmDialog>
    </>
  );
}
