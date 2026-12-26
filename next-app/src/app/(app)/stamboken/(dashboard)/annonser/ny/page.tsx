import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { HostGate, Refused } from "@/components/marknad/HostGate.client";
import { ListingForm } from "@/components/marknad/ListingForm.client";
import styles from "@/components/marknad/marknad.module.css";
import { ApiError } from "@/lib/api";
import { getAccount, getUnderlag, listingsEnabled } from "@/lib/marknad-server";
import { isTestHost } from "@/lib/mode";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Skriv annonsen" };

/** ?kanin=<number>&id=<individual_id>, from the rabbit's page. */
export default async function NewListingPage({
  searchParams,
}: {
  searchParams: Promise<{ kanin?: string; id?: string }>;
}) {
  const { kanin, id } = await searchParams;
  if (!kanin || !/^\d+$/.test(id ?? "") || !(await listingsEnabled()))
    notFound();
  const host = isTestHost(await headers()) ? "demo" : "prod";
  const [account, basis] = await Promise.all([
    getAccount(),
    getUnderlag(kanin, Number(id)).catch((error) => {
      // not the seller's rabbit, or its number has passed to another
      if (error instanceof ApiError && [403, 404, 409].includes(error.status))
        return error.detail;
      throw error;
    }),
  ]);
  return (
    <div className={styles.page}>
      <HostGate host={host}>
        {typeof basis === "string" ? (
          <Refused detail={basis} />
        ) : (
          <ListingForm
            key={`${account!.id}:${host}:${id}`}
            // the layout has sent a signed-out reader to sign in
            account={account!.id}
            host={host}
            underlag={basis}
            rabbitId={Number(id)}
          />
        )}
      </HostGate>
    </div>
  );
}
