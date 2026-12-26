import type { ReactNode } from "react";
import { ageText, type Listing, type ListingRabbit } from "@/lib/marknad";
import { Gallery } from "./Gallery";
import { capitalized, Parents } from "./Parents";
import { Verified } from "./Verified";
import styles from "./marknad.module.css";

const SEX: Record<string, [sign: string, label: string]> = {
  female: ["♀", "hona"],
  male: ["♂", "hane"],
  eunuch: ["♂", "hane (kastrerad)"],
};

const BADGE = {
  digital:
    "har ett digitalt genbanksintyg. Det är utfärdat i Stamboken och signerat av Föreningen Gotlandskaninen.",
  digital_aldre: "har ett digitalt genbanksintyg från gamla Stamboken.",
  papper:
    "har ett genbanksintyg på papper. Föreningen Gotlandskaninen har kontrollerat det mot Stamboken.",
};

const nameOf = (rabbit: ListingRabbit) => rabbit.name ?? "Kaninen";

function Certificate({ rabbit }: { rabbit: ListingRabbit }) {
  const name = nameOf(rabbit);
  if (rabbit.badge)
    return (
      <details className={styles.badgeDetails}>
        <summary>
          <Verified />
          <span className={styles.ask}>Vad betyder det?</span>
        </summary>
        <p>
          {name} {BADGE[rabbit.badge]} Märket gäller intyget. Det säger inget om
          kaninens hälsa.
        </p>
      </details>
    );
  // a digital certificate without the mark is not current: nothing is said about it
  if (rabbit.certificate === "digital") return null;
  return (
    <p className={styles.muted}>
      {rabbit.certificate
        ? `${name} har ett genbanksintyg på papper.`
        : `${name} har inget genbanksintyg.`}
    </p>
  );
}

function birth(rabbit: ListingRabbit) {
  if (!rabbit.born_month) return null;
  const date = new Intl.DateTimeFormat("sv-SE", {
    ...(rabbit.birth_date && { day: "numeric" }),
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(rabbit.birth_date ?? `${rabbit.born_month}-01`));
  return `Född ${rabbit.birth_date ? "" : "i "}${date}, ${ageText(rabbit.born_month, new Date())}.`;
}

/** An ad as its reader sees it; also the advertiser's preview, where a draft may have nothing filled in. */
export function ListingView({
  listing,
  contact,
  onTestHost,
}: {
  listing: Listing;
  contact: ReactNode;
  onTestHost: boolean;
}) {
  const several = listing.rabbits.length > 1;
  const Sub = several ? "h3" : "h2";
  const photos = listing.rabbits.flatMap((rabbit) =>
    rabbit.photos.map((photo) => ({
      ...photo,
      alt: [nameOf(rabbit), rabbit.color, SEX[rabbit.sex ?? ""]?.[1]]
        .filter(Boolean)
        .join(", "),
    })),
  );
  return (
    <div className={contact ? styles.two : styles.one}>
      <div className={styles.stack}>
        <Gallery adId={listing.id} onTestHost={onTestHost} photos={photos} />
        <div>
          <p className={styles.eyebrow}>
            {listing.town ? `Säljes i ${listing.town}` : "Säljes"}
            {listing.price !== null && ` · ${listing.price} kr`}
          </p>
          <h1 className={styles.name}>{listing.title}</h1>
        </div>
        {listing.body && <p className={styles.text}>{listing.body}</p>}
        {listing.rabbits.map((rabbit, i) => {
          const sex = SEX[rabbit.sex ?? ""];
          return (
            <section
              key={i}
              className={`${styles.stack} ${several ? styles.section : ""}`}
            >
              {several && (
                <h2 className={styles.rabbitName}>{nameOf(rabbit)}</h2>
              )}
              <p>
                {[
                  birth(rabbit),
                  rabbit.color && `${capitalized(rabbit.color)}.`,
                ]
                  .filter(Boolean)
                  .join(" ")}
              </p>
              <div className={styles.tags}>
                {sex && (
                  <span className={styles.tag}>
                    <span aria-hidden="true">{sex[0]}</span>
                    {sex[1]}
                  </span>
                )}
                <span className={styles.tag}>{listing.breed}</span>
                {rabbit.rex && <span className={styles.tag}>rex</span>}
                {rabbit.number && (
                  <span className={styles.tag}>{rabbit.number}</span>
                )}
              </div>
              {rabbit.certificate_number && (
                <p>Intygsnummer: {rabbit.certificate_number}</p>
              )}
              <Certificate rabbit={rabbit} />
              <div className={styles.section}>
                <Sub className={styles.h2}>Mor och far</Sub>
                <Parents
                  adId={listing.id}
                  onTestHost={onTestHost}
                  mother={rabbit.mother}
                  father={rabbit.father}
                />
              </div>
            </section>
          );
        })}
      </div>
      {contact && <div>{contact}</div>}
    </div>
  );
}
