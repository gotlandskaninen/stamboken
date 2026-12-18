"use client";

import React, { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useMode } from "@/lib/mode-context";
import { MbCard } from "./min-besattning-ui";
import {
  getBoughtRabbits,
  moveBoughtRabbits,
  type BoughtRabbit,
} from "./boughtRabbitsActions";

/**
 * #507: rabbits the member bought from a seller who had no herd to sell to wait in GX1/MX1. Once the member's
 * membership has a herd in their genebank, the member is asked to move them there. "Inte nu" saves nothing: the
 * question is back at the next visit.
 */
export function BoughtRabbitsCard() {
  const env = useMode();
  const router = useRouter();
  const [rabbits, setRabbits] = useState<BoughtRabbit[]>([]);
  const [later, setLater] = useState(false);
  const [receipt, setReceipt] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    let current = true;
    getBoughtRabbits().then((res) => {
      if (current && res.success) setRabbits(res.rabbits);
    });
    return () => {
      current = false;
    };
  }, []);

  if (later || (rabbits.length === 0 && !receipt)) return null;

  const move = () =>
    start(async () => {
      setError(null);
      const res = await moveBoughtRabbits(
        rabbits.map((r) => r.number),
        env,
      );
      if (!res.success) {
        setError(res.error);
        return;
      }
      const n = res.rabbits.length;
      setReceipt(
        n === 1
          ? "1 kanin är flyttad till din besättning."
          : `${n} kaniner är flyttade till din besättning.`,
      );
      setRabbits([]);
      router.refresh();
    });

  if (receipt)
    return (
      <MbCard title="Köpta kaniner">
        <p role="status" style={{ margin: 0 }}>
          {receipt}
        </p>
      </MbCard>
    );

  const herds = [...new Set(rabbits.map((r) => r.herd))].join(" och ");
  const n = rabbits.length;
  return (
    <MbCard title="Köpta kaniner">
      <p style={{ marginTop: 0 }}>
        {n === 1
          ? "Du har 1 köpt kanin som väntar. Flytta den till din besättning?"
          : `Du har ${n} köpta kaniner som väntar. Flytta dem till din besättning?`}
      </p>
      <ul aria-label="Köpta kaniner" style={{ paddingLeft: 20 }}>
        {rabbits.map((r) => (
          <li key={r.number}>
            {r.number}
            {r.name ? ` ${r.name}` : ""}: till {r.herd}, {r.move_date}
          </li>
        ))}
      </ul>
      {error && (
        <p role="alert" style={{ color: "var(--sb-danger)" }}>
          {error}
        </p>
      )}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        <button
          type="button"
          className="sb-btn"
          disabled={pending}
          onClick={move}
        >
          {pending ? "Flyttar…" : `Flytta till ${herds}`}
        </button>
        <button
          type="button"
          className="sb-btn sb-btn-ghost"
          disabled={pending}
          onClick={() => setLater(true)}
        >
          Inte nu
        </button>
      </div>
    </MbCard>
  );
}
