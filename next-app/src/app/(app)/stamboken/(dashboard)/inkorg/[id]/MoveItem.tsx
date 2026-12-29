"use client";

import { useState, useTransition } from "react";
import { useMode } from "@/lib/mode-context";
import { moveItem } from "../actions";
import type { MoveTarget } from "../lib";
import styles from "../inkorg.module.css";

/**
 * "Flytta till …" (#506): the item moves to the genebank its rabbit belongs
 * to, once the reader confirms it here. Whoever has it and does not work
 * there leaves it in that genebank's queue.
 */
export function MoveItem({
  itemId,
  target,
}: {
  itemId: number;
  target: MoveTarget;
}) {
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const env = useMode();

  if (!asking)
    return (
      <div className={styles.row}>
        <button
          type="button"
          className="sb-btn sb-btn-secondary sb-btn-sm"
          onClick={() => setAsking(true)}
        >
          Flytta till {target.name}
        </button>
      </div>
    );
  return (
    <div className={styles.ask}>
      <p>
        Ärendet flyttas till {target.name}, och de som arbetar där får en notis.
        {target.loses &&
          ` Du arbetar inte i ${target.name}, så ärendet läggs i inkorgen där.`}
      </p>
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
      <div className={styles.row}>
        <button
          type="button"
          className="sb-btn sb-btn-sm"
          disabled={pending}
          onClick={() => {
            setError(null);
            start(async () => {
              const res = await moveItem(itemId, target.id, env);
              if (res.ok) setAsking(false);
              else setError(res.problem.detail);
            });
          }}
        >
          Flytta
        </button>
        <button
          type="button"
          className="sb-btn sb-btn-ghost sb-btn-sm"
          disabled={pending}
          onClick={() => setAsking(false)}
        >
          Avbryt
        </button>
      </div>
    </div>
  );
}
