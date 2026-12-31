"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { dayText, NOT_ALLOWED, type RabbitListingState } from "@/lib/marknad";
import { useUser } from "@/lib/user-context";
import rabbit from "@/components/individual/rabbit.module.css";
import { draftKey, forgetDraft } from "./draft";
import { RemoveListing } from "./RemoveListing.client";
import styles from "./marknad.module.css";
import { useRemoveText } from "./useRemoveText";

const OTHER_GREEN =
  ".sb-btn:not(.sb-btn-secondary, .sb-btn-ghost, .sb-btn-accent, [data-listing]), .MuiButton-contained";

/** The way into an ad: green, unless something else on the page already is (docs/design/knappar.md). */
function Way({ href, children }: { href: string; children: React.ReactNode }) {
  const ref = useRef<HTMLAnchorElement>(null);
  const [alone, setAlone] = useState(false);
  useEffect(() => {
    // the certificate's parts below decide for themselves whether they have a button, and dialogs are outside
    const page = ref.current?.closest("main") ?? document.body;
    const look = () => setAlone(!page.querySelector(OTHER_GREEN));
    look();
    const observer = new MutationObserver(look);
    observer.observe(page, {
      childList: true,
      subtree: true,
      attributeFilter: ["class"],
    });
    return () => observer.disconnect();
  }, []);
  return (
    <Link
      ref={ref}
      href={href}
      data-listing
      className={`sb-btn ${alone ? "" : "sb-btn-secondary "}${rabbit.button}`}
    >
      {children}
    </Link>
  );
}

/** What the rabbit's page says about its public ad (#60): the server's `ad` field. */
export function RabbitListing({
  listing,
  individualId,
  number,
  name,
}: {
  listing: RabbitListingState;
  individualId: number;
  number: string;
  name: string | null;
}) {
  const { t, i18n } = useTranslation();
  const user = useUser();
  const removeText = useRemoveText();
  const { state, id, mine } = listing;
  if (state === "kan")
    return (
      <Way
        href={`/stamboken/annonser/ny?${new URLSearchParams({ kanin: number, id: String(individualId) })}`}
      >
        {t("ads.rabbit.advertise", { name: name || number })}
      </Way>
    );
  if (state === "utan_intyg")
    return (
      <div className={`${styles.onRabbit} ${styles.after}`}>
        <p>{t("ads.rabbit.noCertificate")}</p>
      </div>
    );
  if (state === "utkast")
    return (
      <Way href={`/stamboken/annonser/${id}`}>{t("ads.rabbit.continue")}</Way>
    );
  const button = `sb-btn sb-btn-secondary ${rabbit.button}`;
  const notAllowed = NOT_ALLOWED[state];
  return (
    <div className={`${styles.onRabbit} ${notAllowed ? styles.after : ""}`}>
      {notAllowed ? (
        <p>{t(notAllowed)}</p>
      ) : (
        <RemoveListing
          listingId={id!}
          removesAs="egen"
          text={removeText}
          onRemoved={() =>
            forgetDraft(draftKey(user.id, user.listings!, { ad: id! }))
          }
        >
          <p>
            <b>
              {mine
                ? t("ads.rabbit.until", {
                    date: dayText(
                      listing.expires_at!,
                      i18n.language === "sv" ? "sv-SE" : i18n.language,
                    ),
                  })
                : t("ads.rabbit.by", { name: listing.advertiser_name })}
            </b>
          </p>
          <Link href={`/annonser/${id}`} className={button}>
            {t("ads.rabbit.see")}
          </Link>
          {mine && (
            <Link href={`/stamboken/annonser/${id}`} className={button}>
              {t("ads.rabbit.change")}
            </Link>
          )}
        </RemoveListing>
      )}
    </div>
  );
}
