import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ContactPanel,
  ContactUnreachable,
} from "@/components/marknad/ContactPanel.client";
import { ListingView } from "@/components/marknad/ListingView";
import styles from "@/components/marknad/marknad.module.css";
import { RemoveListing } from "@/components/marknad/RemoveListing.client";
import { ReportListing } from "@/components/marknad/ReportListing.client";
import { ApiError } from "@/lib/api";
import { hasProdAccess } from "@/lib/auth";
import { imageUrl } from "@/lib/marknad";
import {
  accountKey,
  getAccount,
  getEditView,
  getListing,
  getSender,
} from "@/lib/marknad-server";
import { isTestHost, MODE_COOKIE, parseMode } from "@/lib/mode";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ id: string }> };

async function adId({ params }: Props) {
  const { id } = await params;
  return /^\d+$/.test(id) ? Number(id) : null;
}

// Asked without cookies: what is shared must be what anyone may read, also when a member shares it.
export async function generateMetadata(props: Props): Promise<Metadata> {
  const id = await adId(props);
  const unknown = { title: "Annons" };
  if (id === null) return unknown;
  try {
    const ad = await getListing(id, { anonymous: true });
    const photo = ad.rabbits.flatMap((rabbit) => rabbit.photos)[0];
    // whole characters: half an emoji is not one
    const description = Array.from(ad.body).slice(0, 160).join("") || undefined;
    return {
      title: ad.title,
      description,
      openGraph: {
        title: ad.title,
        description,
        ...(photo && {
          images: [imageUrl(id, photo.id, "stor", isTestHost(await headers()))],
        }),
      },
    };
  } catch {
    // the advertiser still sees an expired ad; an outsider gets no title from it
    return unknown;
  }
}

export default async function ListingPage(props: Props) {
  const id = await adId(props);
  if (id === null) notFound();
  const ad = await getListing(id).catch((error) => {
    if (error instanceof ApiError && error.status === 404) notFound();
    throw error;
  });
  const { viewer } = ad;
  const onTestHost = isTestHost(await headers());
  let user = null;
  let sender = null;
  // a member never gets the outsider's form: without both answers there is no form
  let unreachable = false;
  if (viewer.signed_in && !viewer.is_advertiser && viewer.can_message) {
    try {
      user = await getAccount();
      if (user) sender = await getSender(id);
    } catch {
      // the ad still shows
    }
    unreachable = !sender;
  }
  // the sale dialog of each rabbit in the ad; none for a draft, or without the right to the herd
  const sales =
    viewer.is_advertiser && ad.published_at
      ? await getEditView(id)
          .then(({ fields, underlag }) =>
            underlag.rabbits.filter((r) => fields.individuals.includes(r.id)),
          )
          .catch(() => [])
      : [];
  // Min profil changes the address of the mode's database: only where that is the host's, where the ad is
  const canChangeEmail =
    !!sender &&
    (onTestHost ||
      parseMode((await cookies()).get(MODE_COOKIE)?.value) === "prod") &&
    (await hasProdAccess(user!));
  return (
    <div className={`${styles.page} ${styles.stack}`}>
      <Link href="/annonser" className={styles.link}>
        Alla annonser
      </Link>
      {viewer.is_advertiser && viewer.removes_as && (
        <RemoveListing listingId={id} removesAs={viewer.removes_as}>
          <p>
            <b>Det här är din annons.</b>
          </p>
          <Link href={`/stamboken/annonser/${id}`} className={styles.link}>
            Ändra annonsen
          </Link>
          {sales.map((rabbit) => (
            <Link
              key={rabbit.id}
              href={`/stamboken/individ/${encodeURIComponent(rabbit.number)}?salj=1&miljo=${onTestHost ? "demo" : "prod"}&kanin=${rabbit.id}`}
              className={styles.link}
            >
              Registrera försäljningen
              {sales.length > 1 && ` av ${rabbit.name ?? rabbit.number}`}
            </Link>
          ))}
        </RemoveListing>
      )}
      <ListingView
        listing={ad}
        contact={
          viewer.is_advertiser ? null : unreachable ? (
            <ContactUnreachable />
          ) : (
            <ContactPanel
              // another account gets nothing that was written for the last one
              key={`${accountKey(user)}:${id}`}
              rabbits={ad.rabbits.length}
              listingId={id}
              breed={ad.breed}
              audience={ad.audience}
              viewer={viewer}
              account={accountKey(user)}
              sender={sender}
              canChangeEmail={canChangeEmail}
            />
          )
        }
        onTestHost={onTestHost}
      />
      {!viewer.is_advertiser && (
        <div className={`${styles.stack} ${styles.section}`}>
          {viewer.removes_as && (
            <RemoveListing listingId={id} removesAs={viewer.removes_as} />
          )}
          {/* who may remove it has no one to tell */}
          {viewer.removes_as !== "forening" && <ReportListing listingId={id} />}
        </div>
      )}
      <Link href="/annonser/regler" className={styles.link}>
        Regler för annonser
      </Link>
    </div>
  );
}
