"use client";

import Link from "next/link";
import { useTranslation } from "react-i18next";
import { RabbitPhotos } from "@/components/individual/RabbitPhotos";
import rabbit from "@/components/individual/rabbit.module.css";
import { dayText, type LitterListingState, NOT_ALLOWED } from "@/lib/marknad";
import { useMode } from "@/lib/mode-context";
import { useOptionalUser } from "@/lib/user-context";
import { draftKey, forgetDraft } from "./draft";
import { RemoveListing } from "./RemoveListing.client";
import { useRemoveText } from "./useRemoveText";
import styles from "./marknad.module.css";

// one green button to a view, and the tab has "+ Ny kull" (docs/design/knappar.md)
const BUTTON = `sb-btn sb-btn-secondary ${rabbit.button}`;

/** What the litter lacks, as the end of a message's key. */
function lacking(saknar: LitterListingState["saknar"] = []) {
  const mother = saknar.includes("mother");
  const father = saknar.includes("father");
  if (mother && father) return "parents";
  if (mother) return "mother";
  if (father) return "father";
  return saknar.includes("born") ? "born" : null;
}

/** A litter's public ad in "Kullar och parningar" (#60): as on the rabbit's page, and the litter's photos. */
export function LitterListing({
  listing,
  breedingId,
  herd,
  expanded,
}: {
  listing: LitterListingState;
  breedingId: number;
  /** The herd shown, where the form's Avbryt leads back to. */
  herd?: string;
  /** The litter's card is open: what a closed one leaves out, to stay short on a phone. */
  expanded: boolean;
}) {
  const { t, i18n } = useTranslation();
  const user = useOptionalUser();
  const env = useMode();
  const removeText = useRemoveText();
  const { state, id, mine, saknar } = listing;
  if (!user?.listings || user.listings !== env) return null;

  const noKits = !!saknar?.includes("kits");
  const need = lacking(saknar);
  // nothing to sell: nothing to add either, on a litter without an ad
  const sentence = state === "saknar" && !noKits && need;
  const notAllowed = NOT_ALLOWED[state];
  if ((state === "saknar" || notAllowed) && !expanded) return null;

  let body;
  if (notAllowed) body = <p>{t(notAllowed)}</p>;
  else if (state === "saknar")
    body = sentence && <p>{t(`ads.litter.needs_${need}`)}</p>;
  else if (state === "kan")
    body = (
      <Link
        href={`/stamboken/annonser/ny?kull=${breedingId}${herd ? `&herd=${encodeURIComponent(herd)}` : ""}`}
        className={BUTTON}
      >
        {t("ads.litter.advertise")}
      </Link>
    );
  else if (state === "utkast")
    body = (
      <>
        <Link href={`/stamboken/annonser/${id}`} className={BUTTON}>
          {t("ads.rabbit.continue")}
        </Link>
        {expanded && (noKits || need) && (
          <p>
            {noKits ? t("ads.litter.noKits") : t(`ads.litter.needs_${need}`)}
          </p>
        )}
      </>
    );
  else
    body = (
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
        {state === "vilar" && (
          <>
            <p>{t("ads.litter.rests")}</p>
            {noKits ? (
              <p>{t("ads.litter.noKits")}</p>
            ) : (
              <p>
                {t(need ? `ads.litter.back_${need}` : "ads.litter.soldOut")}
              </p>
            )}
          </>
        )}
        {/* resting with nothing lacking: the page would say "0 ungar till salu" */}
        {(state === "publik" || (mine && !noKits && need)) && (
          <Link href={`/annonser/${id}`} className={BUTTON}>
            {t("ads.rabbit.see")}
          </Link>
        )}
        {mine && (
          <Link href={`/stamboken/annonser/${id}`} className={BUTTON}>
            {t("ads.rabbit.change")}
          </Link>
        )}
      </RemoveListing>
    );

  return (
    // the card around it opens and closes on a click, also on one from a dialog in here
    <div className={styles.onLitter} onClick={(e) => e.stopPropagation()}>
      {body && <div className={styles.onRabbit}>{body}</div>}
      {expanded && !notAllowed && (
        <RabbitPhotos
          litterId={breedingId}
          mayEdit
          // nothing to sell: no place is held for a button before the list is read
          mayExpect={!noKits}
          title={t("ads.litter.photos")}
        />
      )}
    </div>
  );
}
