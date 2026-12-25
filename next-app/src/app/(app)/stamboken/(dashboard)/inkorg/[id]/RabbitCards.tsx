"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useMode } from "@/lib/mode-context";
import { IndividualAutocomplete } from "@/components/herd/IndividualAutocomplete";
import { rabbitCard, searchRabbits, type CardRabbit } from "../actions";
import { cardNumbers, type InboxDocument } from "../lib";
import styles from "../inkorg.module.css";

function Card({ rabbit, label }: { rabbit: CardRabbit; label?: string }) {
  const herd = rabbit.herd;
  const parent = (p: CardRabbit["mother"]) =>
    p.number ? [p.number, p.name].filter(Boolean).join(" ") : "okänd";
  const facts: [string, string][] = [
    ["Färg", rabbit.color ?? "–"],
    [
      "Besättning",
      herd ? [herd.herd, herd.herd_name].filter(Boolean).join(" ") : "–",
    ],
    [
      "Intyg",
      rabbit.digital_certificate
        ? "digitalt"
        : (rabbit.certificate ?? "saknas"),
    ],
    ["Mor", parent(rabbit.mother)],
    ["Far", parent(rabbit.father)],
  ];
  return (
    <div className={styles.rabbitCard}>
      {label && <h3>{label}</h3>}
      <p>
        <Link
          prefetch={false}
          href={`/stamboken/individ/${encodeURIComponent(rabbit.number)}`}
          target="_blank"
          rel="noopener"
          title="Öppnas i ny flik"
        >
          {[rabbit.number, rabbit.name].filter(Boolean).join(" ")}
        </Link>
        {!rabbit.alive && " · död"}
      </p>
      <dl>
        {facts.map(([term, value]) => (
          <div key={term}>
            <dt>{term}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/**
 * #268 "Kaniner i Stamboken": a small card for each rabbit the reading of the certificate found in the registry, and
 * a search that brings up the same card. Looked up only when opened; nothing here fills in a field of the form.
 */
export function RabbitCards({
  doc,
  letter,
}: {
  doc: InboxDocument | null;
  letter?: string;
}) {
  const env = useMode();
  const [open, setOpen] = useState(false);
  const numbers = cardNumbers(doc, letter);
  const wanted = numbers.map((n) => n.number).join(" ");
  const [found, setFound] = useState<{
    key: string;
    rabbits: (CardRabbit | null)[];
    failed: boolean;
  }>();
  const [picked, setPicked] = useState<{
    number: string;
    rabbit?: CardRabbit | null;
  }>();
  const [total, setTotal] = useState(0);
  const [typed, setTyped] = useState("");
  useEffect(() => {
    if (!open || !wanted) return;
    let current = true;
    Promise.all(wanted.split(" ").map((n) => rabbitCard(n, env))).then(
      (rabbits) => {
        if (current)
          setFound({
            key: wanted,
            rabbits,
            failed: false,
          });
      },
      () => {
        if (current) setFound({ key: wanted, rabbits: [], failed: true });
      },
    );
    return () => {
      current = false;
    };
  }, [open, wanted, env]);
  const search = useCallback(
    async (text: string) => {
      const result = await searchRabbits(text, env);
      setTotal(result.total);
      return result.items;
    },
    [env],
  );
  const pick = async (number: string) => {
    setPicked({ number });
    const rabbit = await rabbitCard(number, env).catch(() => null);
    // A later pick wins over an earlier answer that comes late.
    setPicked((p) => (p?.number === number ? { number, rabbit } : p));
  };
  const read = found?.key === wanted ? found : undefined;
  return (
    <details
      className={styles.disclosure}
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>Kaniner i Stamboken</summary>
      {open && (
        <div className={styles.rabbitCards} data-tyck-till="dolj">
          <IndividualAutocomplete
            label="Sök kanin (nummer eller namn)"
            value={null}
            onChange={(item) => item && void pick(item.number)}
            search={search}
            onInputChange={setTyped}
            noOptionsText={
              typed.trim().length < 3
                ? "Skriv minst tre tecken."
                : "Ingen kanin hittades."
            }
            helperText={
              total > 20
                ? "Många träffar: skriv mer för att se rätt kanin."
                : "Skriv minst tre tecken."
            }
          />
          {picked && picked.rabbit === undefined && (
            <p role="status">Hämtar …</p>
          )}
          {picked?.rabbit === null && (
            <p role="status">Kaninen kunde inte visas.</p>
          )}
          {picked?.rabbit && <Card rabbit={picked.rabbit} />}
          {read?.failed && (
            <p role="status">Intygets kaniner kunde inte hämtas.</p>
          )}
          {read?.rabbits.map(
            (r, i) =>
              r && <Card key={r.number} rabbit={r} label={numbers[i].label} />,
          )}
        </div>
      )}
    </details>
  );
}
