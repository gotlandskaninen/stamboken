import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { HostGate, Refused } from "@/components/marknad/HostGate.client";
import { ListingForm } from "@/components/marknad/ListingForm.client";
import styles from "@/components/marknad/marknad.module.css";
import { ApiError } from "@/lib/api";
import { getAccount, getEditView, listingsEnabled } from "@/lib/marknad-server";
import { isTestHost } from "@/lib/mode";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Ändra annonsen" };

export default async function EditListingPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  if (!/^\d+$/.test(id) || !(await listingsEnabled())) notFound();
  const host = isTestHost(await headers()) ? "demo" : "prod";
  const [account, view] = await Promise.all([
    getAccount(),
    getEditView(Number(id)).catch((error) => {
      if (error instanceof ApiError && error.status === 403)
        return error.detail;
      if (error instanceof ApiError && error.status === 404) notFound();
      throw error;
    }),
  ]);
  // an ended ad is not shown again
  if (
    typeof view !== "string" &&
    (view.state === "borttagen" || view.state === "nekad")
  )
    notFound();
  return (
    <div className={styles.page}>
      <HostGate host={host}>
        {typeof view === "string" ? (
          <Refused detail={view} />
        ) : (
          <ListingForm
            key={`${account!.id}:${host}:${id}`}
            // the layout has sent a signed-out reader to sign in
            account={account!.id}
            host={host}
            underlag={view.underlag}
            ad={{
              id: Number(id),
              state: view.state,
              updated_at: view.updated_at,
              fields: view.fields,
            }}
          />
        )}
      </HostGate>
    </div>
  );
}
