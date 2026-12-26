"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useTranslation } from "react-i18next";
import { extendListing } from "@/app/(app)/stamboken/(dashboard)/annonser/actions";
import { type Answer, dayText, type OwnListing } from "@/lib/marknad";
import type { Mode } from "@/lib/mode";
import { draftKey, forgetDraft } from "./draft";
import styles from "./marknad.module.css";
import { RemoveListing } from "./RemoveListing.client";
import { useRemoveText } from "./useRemoveText";

type Refusal = Extract<Answer, { ok: false }>;

/** "Mina annonser": the reader's ads and the others of their herds (#60). The server says what state each is in. */
export function MyListings({
  listings,
  account,
  host,
}: {
  listings: OwnListing[];
  account: number;
  host: Mode;
}) {
  const { t } = useTranslation();
  // the server's order, newest first, with the ads that are over last
  const over = ({ state }: OwnListing) =>
    Number(["utgangen", "borttagen", "nekad"].includes(state));
  return (
    <div className={`${styles.stack} ${styles.one}`}>
      <h1 className={styles.title}>{t("ads.mine.title")}</h1>
      <Link href="/annonser" className={styles.link}>
        {t("ads.mine.public")}
      </Link>
      {!listings.length && (
        <>
          <p>{t("ads.mine.none")}</p>
          <Link href="/stamboken/min-besattning" className={styles.link}>
            {t("ads.mine.herd")}
          </Link>
        </>
      )}
      {listings
        .toSorted((a, b) => over(a) - over(b))
        .map((listing) => (
          <Row
            key={listing.id}
            listing={listing}
            account={account}
            host={host}
          />
        ))}
    </div>
  );
}

function Row({
  listing,
  account,
  host,
}: {
  listing: OwnListing;
  account: number;
  host: Mode;
}) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language === "sv" ? "sv-SE" : i18n.language;
  const router = useRouter();
  const removeText = useRemoveText();
  const [refused, setRefused] = useState<Refusal | null>(null);
  const [extended, setExtended] = useState<string | null>(null);
  const [removed, setRemoved] = useState(false);
  const [pending, startTransition] = useTransition();
  const { id, reason, mine } = listing;
  const state = removed ? "borttagen" : listing.state;
  const ended = state === "borttagen" || state === "nekad";
  // what the server would answer 403, 404 or 409 is not offered
  const lost = reason === "ratt" || reason === "atkomst";
  // a draft is read in the form: its public page would look published
  const see =
    !ended && !lost && state !== "utkast" && (mine || state === "publik");
  const change = mine && !ended && !lost;
  const extend = change && state !== "utkast";
  const button = `sb-btn sb-btn-secondary ${styles.button}`;
  const edit = `/stamboken/annonser/${id}`;

  const onExtend = () => {
    setRefused(null);
    setExtended(null);
    startTransition(async () => {
      try {
        const answer = await extendListing(id);
        if (!answer.ok) return setRefused(answer);
        setExtended(dayText(answer.expires_at!, locale));
        router.refresh();
      } catch {
        setRefused({ ok: false, status: 0, error: t("ads.mine.failed") });
      }
    });
  };

  return (
    <section
      className={`${styles.stack} ${styles.panel}`}
      aria-labelledby={`rad-${id}`}
    >
      <div>
        <h2 id={`rad-${id}`} className={styles.h2}>
          {listing.title}
        </h2>
        <p>
          {t(`ads.mine.state.${state}`, {
            date: listing.expires_at ? dayText(listing.expires_at, locale) : "",
          })}
        </p>
        {/* "ratt" is about the advertiser's right, which the reader of another's ad still has */}
        {reason && !removed && (mine || reason !== "ratt") && (
          <p>{t(`ads.mine.reason.${reason}`)}</p>
        )}
        {listing.ended_note && <p>{listing.ended_note}</p>}
        {!mine && <p>{t("ads.mine.by", { name: listing.advertiser_name })}</p>}
      </div>
      <p role="status" className={styles.quiet}>
        {extended && t("ads.mine.extended", { date: extended })}
      </p>
      {refused && (
        <p role="alert" className={styles.error}>
          {refused.error}
        </p>
      )}
      {refused?.field && change && (
        <Link href={edit} className={styles.link}>
          {t("ads.mine.editLink")}
        </Link>
      )}
      {/* stays for the receipt after the removal */}
      {(!ended || removed) && (
        <div className={styles.row}>
          {see && (
            <Link href={`/annonser/${id}`} className={button}>
              {t("ads.mine.see")}
            </Link>
          )}
          {change && (
            <Link href={edit} className={button}>
              {t("ads.mine.edit")}
            </Link>
          )}
          {extend && (
            <button
              type="button"
              className={button}
              disabled={pending}
              onClick={onExtend}
            >
              {t("ads.mine.extend")}
            </button>
          )}
          <RemoveListing
            listingId={id}
            removesAs="egen"
            text={removeText}
            onRemoved={() => {
              setRemoved(true);
              forgetDraft(draftKey(account, host, { ad: id }));
            }}
          />
        </div>
      )}
    </section>
  );
}
