"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useTranslation } from "react-i18next";
import { extendListing } from "@/app/(app)/stamboken/(dashboard)/annonser/actions";
import { type Answer, dayText, type OwnListing } from "@/lib/marknad";
import { lost } from "@/components/individual/photoText";
import type { Mode } from "@/lib/mode";
import { useMode } from "@/lib/mode-context";
import { draftKey, forgetDraft } from "./draft";
import styles from "./marknad.module.css";
import { RemoveListing } from "./RemoveListing.client";
import { SignedOut } from "./SignedOut.client";
import { useRemoveText } from "./useRemoveText";

type Refusal = Extract<Answer, { ok: false }>;

/** "Mina annonser": the reader's ads and the others of their herds (#60). The server says what state each is in. */
export function MyListings({
  listings,
  account,
  host,
  sale = null,
  mayWrite = false,
  koharen = null,
}: {
  listings: OwnListing[];
  account: number;
  host: Mode;
  /** Whether the reader may advertise a rabbit; null without a herd. */
  sale?: "kan" | "ej_kopplad" | null;
  /** An active member may write a wanted ad. */
  mayWrite?: boolean;
  /** How many ads are ticked for Koharen; null for who may not fetch them. */
  koharen?: number | null;
}) {
  const { t } = useTranslation();
  // the ads are the host's: on the real one they are real also in the testmiljö
  const mode = useMode();
  const real = host === "prod" && mode !== host;
  // the server's order, newest first, with the ads that are over last
  const over = ({ state }: OwnListing) =>
    Number(["utgangen", "nekad"].includes(state));
  // the removed ones are history; the association's removals stay to be read
  const removed = listings.filter((listing) => listing.state === "borttagen");
  const rows = (ads: OwnListing[]) =>
    ads.map((listing) => (
      <Row
        key={listing.id}
        listing={listing}
        account={account}
        host={host}
        real={real}
      />
    ));
  return (
    <div className={`${styles.stack} ${styles.one}`}>
      <h1 className={styles.title}>{t("ads.mine.title")}</h1>
      <Link href="/annonser" className={styles.link}>
        {t("ads.mine.public")}
      </Link>
      {real && <p className={styles.panel}>{t("ads.mine.testHost")}</p>}
      {mayWrite && (
        <Link
          href="/stamboken/annonser/ny?typ=sok"
          className={`sb-btn ${styles.button} ${styles.clear}`}
        >
          {t("ads.mine.writeWanted")}
        </Link>
      )}
      {!listings.length && (
        <>
          <p>{t("ads.mine.none")}</p>
          {sale === "ej_kopplad" && <p>{t("ads.rabbit.notLinked")}</p>}
          {sale === "kan" && (
            <>
              <p>{t("ads.mine.start")}</p>
              <Link href="/stamboken/min-besattning" className={styles.link}>
                {t("ads.mine.herd")}
              </Link>
            </>
          )}
        </>
      )}
      {rows(
        listings
          .filter((listing) => listing.state !== "borttagen")
          .toSorted((a, b) => over(a) - over(b)),
      )}
      {removed.length > 0 && (
        <details>
          <summary className={styles.earlier}>
            {t("ads.mine.earlier", { n: removed.length })}
          </summary>
          <div className={styles.stack}>{rows(removed)}</div>
        </details>
      )}
      {koharen !== null && (
        <section
          className={`${styles.stack} ${styles.section}`}
          aria-labelledby="koharen"
        >
          <h2 id="koharen" className={styles.h2}>
            {t("ads.koharen.title")}
          </h2>
          {koharen === 0 ? (
            <p>{t("ads.koharen.none")}</p>
          ) : (
            <>
              <p>{t("ads.koharen.count", { count: koharen })}</p>
              {/* the server refuses the file in the testmiljö */}
              {host === "demo" ? (
                <p>{t("ads.koharen.testHost")}</p>
              ) : (
                <a
                  href="/api/v2/marknad/koharen/fil"
                  download
                  className={`sb-btn sb-btn-secondary ${styles.button} ${styles.clear}`}
                >
                  {t("ads.koharen.download")}
                </a>
              )}
            </>
          )}
        </section>
      )}
    </div>
  );
}

function Row({
  listing,
  account,
  host,
  real,
}: {
  listing: OwnListing;
  account: number;
  host: Mode;
  real: boolean;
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
  const noRight = reason === "ratt" || reason === "atkomst";
  // without a rabbit left the page is empty
  const empty = ["utan_intyg", "sald", "borta", "kull_slut"].includes(
    reason ?? "",
  );
  // a draft is read in the form: its public page would look published
  const see =
    !ended &&
    !noRight &&
    !empty &&
    state !== "utkast" &&
    (mine || state === "publik");
  const change = mine && !ended && !noRight;
  const extend = change && listing.extendable;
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
        const { status } = await lost();
        setRefused({ ok: false, status, error: t("ads.mine.failed") });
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
          {/* a wanted draft is saved before it has one */}
          {listing.title || t("ads.mine.untitled")}
        </h2>
        <p>
          {t(`ads.mine.state.${state}`, {
            date: listing.expires_at ? dayText(listing.expires_at, locale) : "",
          })}
        </p>
        {/* "ratt" is about the advertiser's right, which the reader of another's ad still has */}
        {reason && !removed && (mine || reason !== "ratt") && (
          <p>
            {t(
              // "ratt" is a wanted ad's membership: it has no herd
              reason === "ratt" && listing.kind === "sok"
                ? "ads.mine.reason.medlemskap"
                : `ads.mine.reason.${reason}`,
            )}
          </p>
        )}
        {listing.ended_note && <p>{listing.ended_note}</p>}
        {!mine && <p>{t("ads.mine.by", { name: listing.advertiser_name })}</p>}
      </div>
      <p role="status" className={styles.quiet}>
        {extended && t("ads.mine.extended", { date: extended })}
      </p>
      {refused &&
        (refused.status === 401 ? (
          <SignedOut
            text={t("ads.remove.signedOut")}
            link={t("ads.remove.signIn")}
          />
        ) : (
          <p role="alert" className={styles.error}>
            {refused.error}
          </p>
        ))}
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
            note={real ? t("ads.mine.testHost") : undefined}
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
