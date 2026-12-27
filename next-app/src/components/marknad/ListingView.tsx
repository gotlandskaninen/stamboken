import type { ReactNode } from "react";
import {
  ageText,
  breedText,
  dayText,
  kitsForSale,
  litterAge,
  mayMoveFrom,
  MOVE_WEEKS,
  priceText,
  SEX,
  type Listing,
  type ListingLitter,
  type ListingRabbit,
} from "@/lib/marknad";
import { stockholmToday } from "@/utils/saleRules";
import { Gallery } from "./Gallery";
import { capitalized, Parents } from "./Parents";
import { Verified } from "./Verified";
import styles from "./marknad.module.css";

const BADGE = {
  digital:
    "har ett digitalt genbanksintyg. Det är utfärdat i Stamboken och signerat av Föreningen Gotlandskaninen.",
  digital_aldre: "har ett digitalt genbanksintyg från gamla Stamboken.",
  papper:
    "har ett genbanksintyg på papper. Föreningen Gotlandskaninen har kontrollerat det mot Stamboken.",
};

/** Without a name: sex and colour, as the ad's title has it, so that two such rabbits differ. */
const headingOf = (rabbit: ListingRabbit) =>
  rabbit.name ??
  [
    capitalized(SEX[rabbit.sex ?? ""]?.[1] ?? "kanin"),
    rabbit.color?.toLowerCase(),
  ]
    .filter(Boolean)
    .join(", ");

function Certificate({ rabbit }: { rabbit: ListingRabbit }) {
  const name = rabbit.name ?? "Kaninen";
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
  return `Född ${rabbit.birth_date ? "" : "i "}${date}, ${ageText(rabbit.born_month, stockholmToday())}.`;
}

function Litter({
  litter,
  breed,
  adId,
  onTestHost,
  unseen,
}: {
  litter: ListingLitter;
  breed: string;
  adId: number;
  onTestHost: boolean;
  unseen?: string;
}) {
  const { born, size, kits } = litter;
  const count = kits.length;
  const from = born && mayMoveFrom(born, stockholmToday());
  const facts = [
    born && `Född ${dayText(born)}, ${litterAge(born, stockholmToday())}.`,
    size !== undefined &&
      `${size} ${size === 1 ? "unge föddes" : "ungar föddes"}, ${count} är till salu.`,
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <section className={styles.stack}>
      {facts && <p>{facts}</p>}
      <div className={styles.tags}>
        <span className={styles.tag}>{kitsForSale(count)}</span>
        <span className={styles.tag}>{breed}</span>
      </div>
      <div className={styles.section}>
        <h2 id="ungar" className={styles.h2}>
          Ungar till salu
        </h2>
        <ul aria-labelledby="ungar" className={styles.kits}>
          {kits.map(({ position, label, sex, color }) => (
            <li key={position}>
              <b>{[`Unge ${position}`, label].filter(Boolean).join(", ")}</b>
              <span>
                {[
                  sex
                    ? capitalized(SEX[sex]?.[1] ?? sex)
                    : "Oklart om hona eller hane",
                  color?.toLowerCase(),
                ]
                  .filter(Boolean)
                  .join(", ")}
              </span>
            </li>
          ))}
        </ul>
        {from && (
          <p>
            Ungarna kan flytta tidigast {dayText(from)}, när de är {MOVE_WEEKS}{" "}
            veckor.
          </p>
        )}
        <p>Ungarna får intyg innan de säljs.</p>
      </div>
      <div className={styles.section}>
        <h2 className={styles.h2}>Mor och far</h2>
        <Parents
          adId={adId}
          onTestHost={onTestHost}
          mother={litter.mother}
          father={litter.father}
          unseen={unseen}
        />
      </div>
    </section>
  );
}

/** An ad as its reader sees it; also the advertiser's preview, where a draft may have nothing filled in. */
export function ListingView({
  listing,
  contact,
  onTestHost,
  preview,
}: {
  listing: Listing;
  contact: ReactNode;
  onTestHost: boolean;
  /** The seller's preview: a picture that cannot be read keeps its place, and says so. */
  preview?: boolean;
}) {
  const unseen = preview
    ? "Bilden kunde inte visas här, men den kan synas i annonsen."
    : undefined;
  const wanted = listing.kind === "sok";
  const several = listing.rabbits.length > 1;
  const Sub = several ? "h3" : "h2";
  const { litter } = listing;
  const photos = litter
    ? litter.photos.map((photo) => ({ ...photo, alt: listing.title }))
    : listing.rabbits.flatMap((rabbit) =>
        rabbit.photos.map((photo) => ({
          ...photo,
          alt: rabbit.name
            ? [
                rabbit.name,
                rabbit.color?.toLowerCase(),
                SEX[rabbit.sex ?? ""]?.[1],
              ]
                .filter(Boolean)
                .join(", ")
            : headingOf(rabbit),
        })),
      );
  return (
    <div className={`${styles.view} ${contact ? styles.two : styles.one}`}>
      <div className={styles.stack}>
        <Gallery
          adId={listing.id}
          onTestHost={onTestHost}
          photos={photos}
          unseen={unseen}
        />
        <div>
          <p className={styles.eyebrow}>
            {wanted ? "Sökes" : listing.price === 0 ? "Skänks" : "Säljes"}
            {listing.town && ` i ${listing.town}`}
            {!!listing.price && (
              // "KR" is not how it is written
              <span className={styles.asWritten}>
                {` · ${priceText(listing.price)}${litter ? " per unge" : ""}`}
              </span>
            )}
          </p>
          <h1 className={styles.name}>{listing.title || "Annons"}</h1>
        </div>
        {wanted && (
          <div className={styles.tags}>
            <span className={styles.tag}>{breedText(listing.breed)}</span>
          </div>
        )}
        {listing.body && <p className={styles.text}>{listing.body}</p>}
        {litter && (
          <Litter
            litter={litter}
            breed={listing.breed}
            adId={listing.id}
            onTestHost={onTestHost}
            unseen={unseen}
          />
        )}
        {listing.rabbits.map((rabbit, i) => {
          const sex = SEX[rabbit.sex ?? ""];
          const facts = [
            birth(rabbit),
            rabbit.color && `${capitalized(rabbit.color)}.`,
          ]
            .filter(Boolean)
            .join(" ");
          return (
            <section
              key={i}
              className={`${styles.stack} ${several ? styles.section : ""}`}
            >
              {several && (
                <h2 className={styles.rabbitName}>{headingOf(rabbit)}</h2>
              )}
              {facts && <p>{facts}</p>}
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
                  unseen={unseen}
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
