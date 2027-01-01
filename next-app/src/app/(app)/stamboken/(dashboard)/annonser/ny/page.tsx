import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { HostGate, Refused } from "@/components/marknad/HostGate.client";
import { ListingForm } from "@/components/marknad/ListingForm.client";
import styles from "@/components/marknad/marknad.module.css";
import { ApiError } from "@/lib/api";
import {
  getAccount,
  getLitterUnderlag,
  getOwnListings,
  getUnderlag,
  getWantedBasis,
  listingsStatus,
} from "@/lib/marknad-server";
import { isTestHost } from "@/lib/mode";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Skriv annonsen" };

/** ?kanin=<number>&id=<individual_id>, from the rabbit's page; ?kull=<id>, from a litter; ?typ=sok for a wanted ad. */
export default async function NewListingPage({
  searchParams,
}: {
  searchParams: Promise<{
    kanin?: string;
    id?: string;
    kull?: string;
    herd?: string;
    typ?: string;
  }>;
}) {
  const { kanin, id, kull, herd, typ } = await searchParams;
  const wanted = typ === "sok";
  const litter = !wanted && /^\d+$/.test(kull ?? "") ? Number(kull) : null;
  if (
    (!wanted && litter === null && (!kanin || !/^\d+$/.test(id ?? ""))) ||
    !(await listingsStatus())
  )
    notFound();
  if (wanted) {
    const own = await getOwnListings().catch(() => null);
    const draft = own?.ads.find(
      (ad) => ad.mine && ad.kind === "sok" && ad.state === "utkast",
    );
    if (draft) redirect(`/stamboken/annonser/${draft.id}`); // else every start leaves one more draft
  }
  const host = isTestHost(await headers()) ? "demo" : "prod";
  const [account, basis] = await Promise.all([
    getAccount(),
    (wanted
      ? getWantedBasis()
      : litter !== null
        ? getLitterUnderlag(litter)
        : getUnderlag(kanin!, Number(id))
    ).catch((error) => {
      // not the seller's rabbit or litter, or the rabbit's number has passed to another
      if (error instanceof ApiError && [403, 404, 409].includes(error.status))
        return error.detail;
      throw error;
    }),
  ]);
  // Back from the preview leads to a page that still offers a new ad: what was written is in the draft
  if (typeof basis !== "string" && basis.draft)
    redirect(`/stamboken/annonser/${basis.draft}`);
  return (
    <div className={styles.page}>
      <HostGate host={host}>
        {typeof basis === "string" ? (
          <Refused detail={basis} />
        ) : (
          <ListingForm
            key={`${account!.id}:${host}:${wanted ? "sok" : litter !== null ? `kull${litter}` : id}`}
            // the layout has sent a signed-out reader to sign in
            account={account!.id}
            host={host}
            underlag={basis}
            {...(wanted
              ? { wanted }
              : litter === null
                ? { rabbitId: Number(id) }
                : { backHerd: herd })}
          />
        )}
      </HostGate>
    </div>
  );
}
