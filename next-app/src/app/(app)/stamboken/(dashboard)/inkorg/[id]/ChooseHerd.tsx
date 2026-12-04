"use client";

import { useState, useTransition } from "react";
import { useMode } from "@/lib/mode-context";
import { chooseHerd } from "../actions";
import type { HerdChoice } from "../lib";
import styles from "../inkorg.module.css";

/**
 * "Välj besättning": the handler gives an item one of its sender's herds, or
 * another until something is saved through it. The herd it has (`current`),
 * else the one the certificates' letter points to, is preselected.
 */
export function ChooseHerd({
  itemId,
  current,
  choices,
}: {
  itemId: number;
  current: string | null;
  choices: HerdChoice[];
}) {
  const [herd, setHerd] = useState(
    current ?? choices.find((c) => c.suggested)?.herd ?? "",
  );
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const env = useMode();

  return (
    <form
      className={styles.ask}
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        start(async () => {
          const res = await chooseHerd(itemId, herd, env);
          if (!res.ok) setError(res.problem.detail);
        });
      }}
    >
      <label className="sb-label">
        {current ? "Byt besättning" : "Välj besättning"}
        <select
          className="sb-input"
          value={herd}
          onChange={(e) => setHerd(e.target.value)}
          required
        >
          <option value="">Avsändarens besättningar</option>
          {choices.map((c) => (
            <option key={c.herd} value={c.herd}>
              {c.suggested ? `${c.herd} (enligt intygen)` : c.herd}
            </option>
          ))}
        </select>
      </label>
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
      <div className={styles.row}>
        <button
          type="submit"
          className="sb-btn sb-btn-sm"
          disabled={pending || !herd || herd === current}
        >
          Spara besättning
        </button>
      </div>
    </form>
  );
}
