"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import {
  breedText,
  distanceKm,
  distanceText,
  findTown,
  kitsForSale,
  litterAge,
  priceText,
  SEX,
  type Listing,
  type Town,
  townLabel as label,
} from "@/lib/marknad";
import { stockholmToday } from "@/utils/saleRules";
import { Photo } from "./Gallery";
import { Verified } from "./Verified";
import styles from "./marknad.module.css";

const BREEDS = [
  ["", "Båda raserna"],
  ["gotlandskanin", "Gotlandskanin"],
  ["mellerudskanin", "Mellerudskanin"],
];
const KINDS = [
  ["", "Alla"],
  ["salj", "Säljes"],
  ["sok", "Sökes"],
];
const SOLD_TO = {
  alla: "Säljs till alla",
  medlem: "Säljs till medlemmar",
  besattning: "Säljs till genbanksbesättningar",
};
type Place = { name: string; lat: number; lon: number };

const distance = (from: Place, { lat, lon }: Listing) =>
  lat === null || lon === null ? null : distanceKm(from, { lat, lon });

function summary({ kind, breed, rabbits, town, litter }: Listing) {
  const where = town ? ` i ${town}` : "";
  if (kind === "sok") return `${breedText(breed)}${where}`;
  const [first] = rabbits;
  const what = litter
    ? kitsForSale(litter.kits.length)
    : rabbits.length === 1
      ? [SEX[first.sex ?? ""]?.[1], first.color?.toLowerCase()]
          .filter(Boolean)
          .join(", ")
      : `${rabbits.length} kaniner`;
  return `${[breed, what].filter(Boolean).join(", ")}${where}`;
}

/** The public list. Where the visitor is stays in this component: never in an address, storage or a request. */
export function ListingList({
  listings,
  onTestHost,
}: {
  listings: Listing[];
  onTestHost: boolean;
}) {
  const [breed, setBreed] = useState("");
  const [kind, setKind] = useState("");
  // the count is said once something has been chosen, not on arrival
  const [chose, setChose] = useState(false);
  const [text, setText] = useState("");
  const [towns, setTowns] = useState<Town[]>([]);
  const [from, setFrom] = useState<Place | null>(null);
  const [error, setError] = useState("");
  const [waiting, setWaiting] = useState(false);
  const loading = useRef<Promise<Town[]> | null>(null);
  const field = useRef<HTMLInputElement>(null);
  // an answer that a later press has overtaken is dropped
  const press = useRef(0);

  const load = () => {
    loading.current ??= fetch(
      `${onTestHost ? "/api-test" : "/api"}/v2/marknad/orter`,
      { credentials: "omit" },
    )
      .then(async (res) => {
        if (!res.ok) throw new Error();
        const found: Town[] = (await res.json()).towns;
        setTowns(found);
        return found;
      })
      .catch((e) => {
        loading.current = null;
        throw e;
      });
    return loading.current;
  };
  const answer = (place: Place | null, message = "") => {
    setWaiting(false);
    setError(message);
    if (place) setFrom(place);
  };

  const byTown = async () => {
    const mine = ++press.current;
    setError("");
    setWaiting(false);
    if (!text.trim()) return answer(null, "Skriv en ort eller ett postnummer.");
    try {
      const found = findTown(await load(), text);
      if (mine !== press.current) return;
      if (typeof found === "string") answer(null, found);
      else answer({ name: label(found), lat: found[2], lon: found[3] });
    } catch {
      if (mine === press.current)
        answer(null, "Vi kunde inte hämta ortslistan. Försök igen.");
    }
  };
  const nearMe = () => {
    const mine = ++press.current;
    const refused = () => {
      if (mine === press.current)
        answer(null, "Vi fick inte din plats. Skriv din ort i stället.");
    };
    setError("");
    if (!navigator.geolocation) return refused();
    setWaiting(true);
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        if (mine !== press.current) return;
        setText("");
        answer({ name: "dig", lat: coords.latitude, lon: coords.longitude });
      },
      refused,
      { timeout: 10_000 },
    );
  };

  const shown = listings
    .filter((listing) => !kind || listing.kind === kind)
    .filter(
      (listing) =>
        !breed || listing.breed === breed || listing.breed === "bada",
    )
    .map((listing) => ({
      listing,
      km: from && distance(from, listing),
    }));
  if (from) shown.sort((a, b) => (a.km ?? Infinity) - (b.km ?? Infinity));

  return (
    <div className={styles.stack}>
      <form
        className={`${styles.stack} ${styles.search}`}
        onSubmit={(event) => {
          event.preventDefault();
          void byTown();
        }}
      >
        <div>
          <label className={styles.label} htmlFor="var-ar-du">
            Var är du?
          </label>
          {/* No name: a submit before the script has loaded must not put the postal code in the address */}
          <input
            id="var-ar-du"
            ref={field}
            className={`sb-input ${styles.input}`}
            list="orter"
            autoComplete="off"
            placeholder="Ort eller postnummer"
            aria-describedby={error ? "var-fel" : undefined}
            value={text}
            onFocus={() => void load().catch(() => {})}
            onChange={(event) => setText(event.target.value)}
          />
          <datalist id="orter">
            {towns.map((town) => (
              <option key={label(town)} value={label(town)} />
            ))}
          </datalist>
        </div>
        {error && (
          <p id="var-fel" role="alert" className={styles.error}>
            {error}
          </p>
        )}
        <div className={styles.row}>
          <button type="submit" className={`sb-btn ${styles.button}`}>
            Visa närmast först
          </button>
          <button
            type="button"
            className={`sb-btn sb-btn-secondary ${styles.button}`}
            onClick={nearMe}
          >
            Nära mig
          </button>
        </div>
        {/* There before its text, or a screen reader may not say it */}
        <p role="status" className={styles.quiet}>
          {waiting
            ? "Hämtar din plats…"
            : from &&
              `Närmast ${from.name} visas först. Avstånden är fågelvägen.`}
        </p>
        {from && (
          <button
            type="button"
            className={`sb-btn sb-btn-ghost ${styles.button} ${styles.clear}`}
            onClick={() => {
              press.current++;
              setFrom(null);
              setText("");
              answer(null);
              field.current?.focus(); // this button is gone
            }}
          >
            Rensa
          </button>
        )}
      </form>
      {[
        { label: "Säljes eller sökes", options: KINDS, on: kind, set: setKind },
        { label: "Ras", options: BREEDS, on: breed, set: setBreed },
      ].map(({ label: name, options, on, set }) => (
        <div
          key={name}
          className={styles.filter}
          role="group"
          aria-label={name}
        >
          {options.map(([value, text]) => (
            <button
              key={value}
              type="button"
              aria-pressed={on === value}
              onClick={() => {
                set(value);
                setChose(true);
              }}
            >
              {text}
            </button>
          ))}
        </div>
      ))}
      <p role="status" className={`${styles.quiet} ${styles.muted}`}>
        {chose &&
          `${shown.length} ${shown.length === 1 ? "annons" : "annonser"}`}
      </p>
      {shown.length === 0 ? (
        <p>Inga annonser här just nu.</p>
      ) : (
        <ul className={styles.grid}>
          {shown.map(({ listing, km }) => (
            <li key={listing.id}>
              <Link href={`/annonser/${listing.id}`} className={styles.card}>
                {listing.kind !== "sok" && (
                  <Photo
                    adId={listing.id}
                    onTestHost={onTestHost}
                    photo={
                      (listing.litter?.photos ??
                        listing.rabbits.flatMap((rabbit) => rabbit.photos))[0]
                    }
                    alt={`Bild på ${listing.title}`}
                    className={styles.cardPhoto}
                    empty={
                      <span className={styles.cardNoPhoto}>Foto saknas</span>
                    }
                  />
                )}
                <div className={styles.cardText}>
                  {listing.kind === "sok" && (
                    <p className={styles.eyebrow}>Sökes</p>
                  )}
                  <h2 className={styles.cardTitle}>{listing.title}</h2>
                  <p>{summary(listing)}</p>
                  {listing.litter?.born && (
                    <p>
                      Ålder: {litterAge(listing.litter.born, stockholmToday())}
                    </p>
                  )}
                  {listing.price !== null && (
                    <p>
                      <strong>
                        {priceText(listing.price)}
                        {listing.litter && !!listing.price && " per unge"}
                      </strong>
                    </p>
                  )}
                  {km !== null && (
                    <p>
                      <strong>{distanceText(km)}</strong>
                    </p>
                  )}
                  {listing.kind !== "sok" && listing.audience && (
                    <p className={styles.muted}>{SOLD_TO[listing.audience]}</p>
                  )}
                  {listing.rabbits.length > 0 &&
                    listing.rabbits.every((rabbit) => rabbit.badge) && (
                      <p>
                        <Verified />
                      </p>
                    )}
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {/* the server's MAX_LISTED */}
      {listings.length >= 200 && (
        <p>Här visas de 200 senast publicerade annonserna.</p>
      )}
      <p className={styles.muted}>Orter: GeoNames, CC BY 4.0</p>
    </div>
  );
}
