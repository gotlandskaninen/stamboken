"use client";

import React from "react";
import { TyckTillLink } from "@/components/tyck-till/TyckTillDialog.client";
import { AskHelpDialog } from "@/components/herd/AskHelpDialog";
import { stambokenPath } from "@/components/herd/RenumberBackLink";
import { useMode } from "@/lib/mode-context";
import {
  askRegistrationHelp,
  getRenumberExplanation,
  type RenumberExplanation as Explanation,
  type RenumberLitterRef,
} from "@/app/(app)/stamboken/(dashboard)/min-besattning/actions";

type Blocked = Extract<Explanation, { blocked: true }>;

/** A rabbit by id, or a page inside Stamboken (stambokenPath): never another value (no open redirect). */
const safeBack = (v: string | undefined) =>
  v && /^individ:\d+$/.test(v) ? v : stambokenPath(v);

/** Kullar och parningar with the litter filled in, or Numrera om opened, with a litter without a number (#484). */
export function renumberHref(link: Blocked["link"], back: string | null) {
  const q = new URLSearchParams({ herd: link.herd, tab: "breeding" });
  if ("breeding" in link) {
    q.set("breeding", String(link.breeding)); // its card opened, where the date is changed
  } else if ("renumber" in link) {
    q.set("numrera_om", String(link.year));
    if (link.include != null) q.set("med", String(link.include));
  } else {
    q.set("ny_kull", "1");
    if (link.mother != null) q.set("mor", String(link.mother)); // an unknown parent is left out
    if (link.father != null) q.set("far", String(link.father));
    q.set("fodd", link.birth_date);
    if (link.litter_size != null) q.set("antal", String(link.litter_size));
    if (link.mating != null) q.set("parning", String(link.mating));
  }
  if (back) q.set("tillbaka", back);
  return `/stamboken/min-besattning?${q}`;
}

function RegistrationHelp({
  litter,
  data,
  onClose,
}: {
  litter: RenumberLitterRef;
  data: Blocked;
  onClose: () => void;
}) {
  const mode = useMode();
  // the litter's parents as the server read them, also when the registration names the litter by id
  const mother = data.mother ?? litter.mother ?? null;
  const father = data.father ?? litter.father ?? null;
  const named = (n: string | null) => n ?? "okänd";
  return (
    <AskHelpDialog
      open
      optional
      onClose={onClose}
      intro={
        <p>
          Kullen född {litter.birthDate}, mor {named(mother)}, far{" "}
          {named(father)}, behöver ett kullnummer som är taget. Skriv gärna vad
          du vill ha hjälp med. Genbanksansvarig läser det och svarar dig via
          mejl.
        </p>
      }
      failed={(status) => (
        <>
          Frågan kunde inte skickas på grund av ett fel hos oss. Det du skrev
          finns kvar. Försök igen om en stund, eller rapportera felet via{" "}
          <TyckTillLink /> (felkod {status ?? "KV-01"}).
        </>
      )}
      send={(text) =>
        askRegistrationHelp(
          {
            herd: litter.herd,
            birth_date: litter.birthDate,
            mother,
            father,
            text,
          },
          mode,
        )
      }
    />
  );
}

/**
 * Why a registration waits for a renumber: which litter numbers change and every registered rabbit's old and new
 * number, and what to do by role. Shows `fallback` (the plain refusal) while loading, when nothing blocks and when
 * the explanation cannot be fetched.
 */
export function RenumberExplanation({
  litter,
  inbox = false,
  tillbaka,
  fallback = null,
  initial,
  then = "Kom tillbaka hit och registrera kaninen.",
}: {
  litter: RenumberLitterRef;
  /** A genebank helper registering through an inbox item */
  inbox?: boolean;
  /** Where Kullar och parningar returns to; the page the user is on when absent */
  tillbaka?: string;
  fallback?: React.ReactNode;
  /** The explanation an answer brought along (the correction's 409): shown as it is, not fetched */
  initial?: Blocked;
  /** The last step, after the renumber */
  then?: string;
}) {
  const [answer, setAnswer] = React.useState<{
    key: string;
    data: Blocked;
  } | null>(null);
  const [asking, setAsking] = React.useState(false);
  const { herd, birthDate, breedingId, mother, father, litterSize } = litter;
  // an answer to another litter is not shown
  const key = JSON.stringify([
    herd,
    birthDate,
    breedingId,
    mother,
    father,
    litterSize,
  ]);
  React.useEffect(() => {
    if (initial) return;
    let current = true;
    getRenumberExplanation({
      herd,
      birthDate,
      breedingId,
      mother,
      father,
      litterSize,
    })
      .then((r) => {
        if (current && r.success && r.data.blocked)
          setAnswer({ key, data: r.data });
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [herd, birthDate, breedingId, mother, father, litterSize, key, initial]);

  const data = initial ?? (answer?.key === key ? answer.data : null);
  if (!data) return <>{fallback}</>;
  const back = safeBack(
    tillbaka ?? `${window.location.pathname}${window.location.search}`,
  );
  const mayAct = !data.renumber_info && (data.manager || data.may_renumber);
  const renumber = "renumber" in data.link;
  return (
    <section aria-label={data.title}>
      <h3 style={{ margin: "0 0 8px" }}>{data.title}</h3>
      <h4 style={{ margin: "8px 0 4px" }}>Varför</h4>
      <p style={{ margin: 0 }}>{data.why}</p>
      <h4 style={{ margin: "12px 0 4px" }}>Vad som ändras</h4>
      {data.litters.map((l, i) => (
        <div key={l.breeding_id ?? `ny-${i}`} style={{ marginBottom: 8 }}>
          <p style={{ margin: 0, fontWeight: 600 }}>
            {l.current_litter_number != null
              ? `Kull ${l.current_litter_number}`
              : "Kullen utan nummer"}
            , född {l.birth_date}, blir kull {l.suggested_litter_number}
            {l.rabbits.length > 0
              ? ":"
              : ". Den har inga registrerade kaniner."}
          </p>
          {l.rabbits.length > 0 && (
            <ul style={{ margin: "4px 0 0", paddingLeft: 20 }}>
              {l.rabbits.map((r) => (
                <li key={r.number}>
                  {r.number} blir {r.new_number}
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}
      <p style={{ margin: "8px 0" }}>{data.summary}</p>
      {data.taken.map((n) => (
        <p key={n} role="alert" style={{ margin: "4px 0" }}>
          {n} finns redan på en annan kanin, så Numrera om stoppar tills det är
          rättat.
        </p>
      ))}
      {mayAct ? (
        <>
          <h4 style={{ margin: "12px 0 4px" }}>Gör så här</h4>
          <ol style={{ margin: "0 0 12px", paddingLeft: 20 }}>
            {"breeding" in data.link ? (
              <>
                <li>
                  Öppna kullen född {data.link.from_date} under Kullar och
                  parningar och ändra födelsedatum till {data.link.birth_date}.
                </li>
                <li>
                  Välj sedan Numrera om för {data.link.year}, som visar hela
                  listan innan något sparas.
                </li>
              </>
            ) : renumber ? (
              <li>
                Öppna Kullar och parningar och välj Numrera om för{" "}
                {data.link.year}, som visar hela listan innan något sparas.
              </li>
            ) : (
              <>
                <li>
                  Öppna Kullar och parningar. Kullen är ifylld under + Ny kull.
                </li>
                <li>
                  Spara kullen och välj Numrera om, som visar hela listan innan
                  något sparas.
                </li>
              </>
            )}
            <li>{then}</li>
          </ol>
          {/* A full load: the page may be the one under this dialog, which a client navigation would leave open */}
          <a
            className="sb-btn"
            href={renumberHref(data.link, back)}
            style={{ display: "inline-block" }}
          >
            Öppna Kullar och parningar för {data.link.herd}
          </a>
        </>
      ) : data.renumber_info ? (
        <p>{data.renumber_info}</p>
      ) : inbox ? (
        <p>
          Det gör genbanksansvarig, eftersom hjälpare inte numrerar om. Lämna
          posten till genbanksansvarig med Lämna till genbanksansvarig.
        </p>
      ) : (
        <>
          <p>
            Det gör genbanksansvarig, eftersom registrerade kaniner får nya
            nummer.
          </p>
          <button
            type="button"
            className="sb-btn"
            onClick={() => setAsking(true)}
          >
            Få hjälp
          </button>
          {asking && (
            <RegistrationHelp
              litter={litter}
              data={data}
              onClose={() => setAsking(false)}
            />
          )}
        </>
      )}
    </section>
  );
}
