import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import styles from "@/components/marknad/marknad.module.css";
import { MyListings } from "@/components/marknad/MyListings.client";
import { ApiError } from "@/lib/api";
import {
  getAccount,
  getKoharenCount,
  getOwnListings,
  mayWriteWanted,
} from "@/lib/marknad-server";
import { isTestHost } from "@/lib/mode";
import { genebanksFor } from "@/components/shell/nav-items";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Mina annonser" };

// Outside HostGate: who is in the testmiljö must still be able to remove their ad.
export default async function MyListingsPage() {
  // 404 is the feature switched off
  const [account, listings] = await Promise.all([
    getAccount(),
    getOwnListings().catch((error) => {
      if (error instanceof ApiError && [401, 404].includes(error.status))
        return null;
      throw error;
    }),
  ]);
  if (!account || !listings) notFound();
  // Koharen's editors are the genebank managers and admin
  const [mayWrite, koharen] = await Promise.all([
    mayWriteWanted(),
    genebanksFor(account).length ? getKoharenCount() : null,
  ]);
  return (
    <div className={styles.page}>
      <MyListings
        listings={listings}
        account={account.id}
        hasHerd={!!account.is_owner?.length}
        mayWrite={mayWrite}
        koharen={koharen}
        host={isTestHost(await headers()) ? "demo" : "prod"}
      />
    </div>
  );
}
