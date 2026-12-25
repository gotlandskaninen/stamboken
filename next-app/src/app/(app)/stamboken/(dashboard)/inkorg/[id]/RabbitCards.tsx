"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useMode } from "@/lib/mode-context";
import { IndividualAutocomplete } from "@/components/herd/IndividualAutocomplete";
import { rabbitCard, searchRabbits, type CardRabbit } from "../actions";
import { cardNumbers, type InboxDocument } from "../lib";
import styles from "../inkorg.module.css";

function Card({ rabbit }: { rabbit: CardRabbit }) {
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
export function RabbitCards({ doc }: { doc: InboxDocument | null }) {
  const env = useMode();
  const [open, setOpen] = useState(false);
  const wanted = cardNumbers(doc).join(" ");
  const [found, setFound] = useState<{
    key: string;
    rabbits: CardRabbit[];
    failed: boolean;
  }>();
  const [picked, setPicked] = useState<{
    number: string;
    rabbit?: CardRabbit | null;
  }>();
  const [total, setTotal] = useState(0);
  useEffect(() => {
    if (!open || !wanted) return;
    let current = true;
    Promise.all(wanted.split(" ").map((n) => rabbitCard(n, env))).then(
      (rabbits) => {
        if (current)
          setFound({
            key: wanted,
            rabbits: rabbits.filter((r) => r !== null),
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
      className={styles.history}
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
            noOptionsText="Ingen kanin hittades."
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
          {read && read.rabbits.length > 0 && (
            <>
              <h3 className="sb-h5">Numren på intyget, i Stamboken</h3>
              {read.rabbits.map((r) => (
                <Card key={r.number} rabbit={r} />
              ))}
            </>
          )}
        </div>
      )}
    </details>
  );
}
