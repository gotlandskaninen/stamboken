import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ContactPanel } from "@/components/marknad/ContactPanel.client";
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
  getListing,
  getSender,
  listingsEnabled,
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
    const description = ad.body.slice(0, 160) || undefined;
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
  } catch (error) {
    // the advertiser still sees an expired ad; an outsider gets no title from it
    if (error instanceof ApiError) return unknown;
    throw error;
  }
}

export default async function ListingPage(props: Props) {
  const id = await adId(props);
  if (id === null || !(await listingsEnabled())) notFound();
  const ad = await getListing(id).catch((error) => {
    if (error instanceof ApiError && error.status === 404) notFound();
    throw error;
  });
  const { viewer } = ad;
  const onTestHost = isTestHost(await headers());
  const user = viewer.signed_in ? await getAccount() : null;
  const sender =
    user && !viewer.is_advertiser && viewer.can_message
      ? await getSender(id)
      : null;
  // Min profil changes the address of the mode's database: only where that is the host's, where the ad is
  const canChangeEmail =
    !!sender &&
    (onTestHost ||
      parseMode((await cookies()).get(MODE_COOKIE)?.value) === "prod") &&
    (await hasProdAccess(user!));
  const removal = viewer.removes_as && (
    <RemoveListing listingId={id} removesAs={viewer.removes_as} />
  );
  return (
    <div className={`${styles.page} ${styles.stack}`}>
      <Link href="/annonser" className={styles.link}>
        Alla annonser
      </Link>
      {viewer.is_advertiser && (
        <div className={`${styles.row} ${styles.receipt}`}>
          <p>
            <b>Det här är din annons.</b>
          </p>
          <Link href={`/stamboken/annonser/${id}`} className={styles.link}>
            Ändra annonsen
          </Link>
          {removal}
        </div>
      )}
      <ListingView
        listing={ad}
        contact={
          viewer.is_advertiser ? null : (
            <ContactPanel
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
          {removal}
          <ReportListing listingId={id} />
        </div>
      )}
      <Link href="/annonser/regler" className={styles.link}>
        Regler för annonser
      </Link>
    </div>
  );
}
