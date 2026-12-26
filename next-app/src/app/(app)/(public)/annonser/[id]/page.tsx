import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ListingView } from "@/components/marknad/ListingView";
import styles from "@/components/marknad/marknad.module.css";
import { ApiError } from "@/lib/api";
import { imageUrl } from "@/lib/marknad";
import { getListing, listingsEnabled } from "@/lib/marknad-server";
import { isTestHost } from "@/lib/mode";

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
  return (
    <div className={`${styles.page} ${styles.stack}`}>
      <Link href="/annonser" className={styles.link}>
        Alla annonser
      </Link>
      <ListingView
        listing={ad}
        contact={null}
        onTestHost={isTestHost(await headers())}
      />
      <Link href="/annonser/regler" className={styles.link}>
        Regler för annonser
      </Link>
    </div>
  );
}
