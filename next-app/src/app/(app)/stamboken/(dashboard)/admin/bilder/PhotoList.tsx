"use client";

import { useState, useTransition } from "react";
import { ConfirmDialog } from "../_components/ConfirmDialog";
import ds from "@/styles/ds-admin.module.css";
import { withdrawPermission } from "./actions";

export type Photo = {
  id: string;
  number: string;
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
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (photos.length === 0)
    return (
      <p className={`sb-card ${ds["ad-empty-note"]}`}>
        Det finns inga bilder här ännu. En bild visas när den som laddar upp den
        har kryssat i rutan Föreningen får använda bilderna.
      </p>
    );

  const confirm = () =>
    start(async () => {
      const res = await withdrawPermission(target!.id);
      setError(res?.error ?? null);
      setTarget(null);
    });

  return (
    <>
      {error && <p role="alert">{error}</p>}
      <ul style={GRID}>
        {photos.map((p) => {
          const rabbit = [p.name, p.number].filter(Boolean).join(" ");
          return (
            <li key={p.id} className="sb-card" style={{ padding: 16 }}>
              {/* eslint-disable-next-line @next/next/no-img-element -- behind the login: next/image would fetch it without the cookie */}
              <img
                src={`/api/v2/foton/${p.id}/stor`}
                alt={rabbit}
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
                {/* A plain link: every fetch of this address is logged, so nothing may prefetch it. */}
                <a
                  href={`/api/v2/foton/${p.id}/original`}
                  className="sb-btn sb-btn-secondary"
                >
                  Ladda ned
                </a>
                <button
                  type="button"
                  className="sb-btn sb-btn-secondary"
                  onClick={() => setTarget(p)}
                >
                  Ta tillbaka tillåtelsen
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      <ConfirmDialog
        open={target !== null}
        title="Ta tillbaka tillåtelsen?"
        body="Bilden försvinner från den här sidan. Det som redan är tryckt finns kvar."
        confirmLabel="Ta tillbaka tillåtelsen"
        confirmColor="error"
        busy={pending}
        onConfirm={confirm}
        onClose={() => setTarget(null)}
      />
    </>
  );
}
