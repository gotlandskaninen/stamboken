import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ListingList } from "@/components/marknad/ListingList";
import styles from "@/components/marknad/marknad.module.css";
import { ApiError } from "@/lib/api";
import { getAccount, getListings, mayWriteWanted } from "@/lib/marknad-server";
import { isTestHost } from "@/lib/mode";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Annonser",
  description:
    "Föreningens medlemmar säljer och söker gotlandskaniner och mellerudskaniner.",
};

export default async function ListingsPage() {
  // 404 is the feature switched off; anything else is a failure, shown by error.tsx
  const [listings, account] = await Promise.all([
    getListings().catch((error) => {
      if (error instanceof ApiError && error.status === 404) notFound();
      throw error;
    }),
    // null is nobody signed in; without an answer nobody is asked to join
    getAccount().catch(() => undefined),
  ]);
  const mayWrite = !!account && (await mayWriteWanted());
  return (
    <div className={`${styles.page} ${styles.stack}`}>
      <h1 className={styles.title}>Annonser</h1>
      <p>
        Föreningens medlemmar säljer och söker gotlandskaniner och
        mellerudskaniner.
      </p>
      {mayWrite && (
        <Link
          href="/stamboken/annonser/ny?typ=sok"
          className={`sb-btn sb-btn-secondary ${styles.button} ${styles.clear}`}
        >
          Skriv en sökes-annons
        </Link>
      )}
      <ListingList
        listings={listings}
        onTestHost={isTestHost(await headers())}
      />
      <p>
        Hittar du ingen kanin?{" "}
        <Link href="/kontakt" className={styles.link}>
          Fråga genbanksansvarig
        </Link>
        .
      </p>
      <Link href="/annonser/regler" className={styles.link}>
        Regler för annonser
      </Link>
      {account === null && (
        <section className={`${styles.stack} ${styles.panel} ${styles.one}`}>
          <h2 className={styles.h2}>Vill du också annonsera här?</h2>
          <p>
            Annonserna är en medlemsförmån. Som medlem kan du skriva vad du
            söker. Har du en besättning kan du också annonsera dina kaniner.
          </p>
          <Link href="/bli-medlem" className={`sb-btn ${styles.button}`}>
            Bli medlem
          </Link>
          <div className={styles.row}>
            <p>
              Redan medlem? Har du inget konto än skapar du ett när du loggar
              in.
            </p>
            <Link
              href="/auth/sign-in?return_to=/annonser"
              className={styles.link}
            >
              Logga in
            </Link>
          </div>
        </section>
      )}
    </div>
  );
}
