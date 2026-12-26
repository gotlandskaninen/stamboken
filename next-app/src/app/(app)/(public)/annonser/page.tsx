import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ListingList } from "@/components/marknad/ListingList";
import styles from "@/components/marknad/marknad.module.css";
import { getListings, listingsEnabled } from "@/lib/marknad-server";
import { isTestHost } from "@/lib/mode";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Annonser",
  description:
    "Gotlandskaniner och mellerudskaniner från föreningens uppfödare.",
};

export default async function ListingsPage() {
  if (!(await listingsEnabled())) notFound();
  const listings = await getListings();
  return (
    <div className={`${styles.page} ${styles.stack}`}>
      <h1 className={styles.title}>Annonser</h1>
      <p>Gotlandskaniner och mellerudskaniner från föreningens uppfödare.</p>
      <ListingList
        listings={listings}
        onTestHost={isTestHost(await headers())}
      />
      <Link href="/annonser/regler" className={styles.link}>
        Regler för annonser
      </Link>
    </div>
  );
}
