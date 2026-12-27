import { Suspense } from "react";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { getUser } from "@/lib/auth";
import { isTestHost, MODE_COOKIE, parseMode } from "@/lib/mode";
import { getLitterAds, listingsEnabled } from "@/lib/marknad-server";
import { RequireMode } from "@/lib/mode-context";
import { fetchApi } from "@/lib/api";
import type { MyReport } from "../arsrapport/lib";
import type { SaleRequests } from "./actions";
import { startPage } from "../admin/_components/navConfig";
import MinBesattningContent from "./min-besattning-content";

export const dynamic = "force-dynamic";

export default async function MinBesattningPage({
  searchParams,
}: {
  searchParams: Promise<{ herd?: string; tab?: string }>;
}) {
  // Auth handled by dashboard layout's requireUser() — use getUser() here
  // so SSR degrades gracefully if the API is briefly unreachable
  const [user, params] = await Promise.all([getUser(), searchParams]);

  // No herd: Min besättning has nothing to show, so land on the user's real start page.
  const mode = parseMode((await cookies()).get(MODE_COOKIE)?.value);
  if (user && !params.herd && !user.is_owner?.length) {
    redirect(startPage(user, mode !== "prod"));
  }

  const userHerdNumber = params.herd || (user?.is_owner?.[0] ?? null);
  const initialTab = params.tab || null;

  if (!user || !userHerdNumber) {
    return (
      <Suspense>
        <MinBesattningContent
          herd={null}
          breedings={null}
          herdNumber={null}
          initialTab={initialTab}
        />
      </Suspense>
    );
  }

  // Fetch herd + breeding data in parallel
  const [herdResult, breedingResult, reportsResult, salesResult] =
    await Promise.allSettled([
      fetchApi(`/herd/${userHerdNumber}`),
      fetchApi<{ breedings: any[] }>(`/breeding/${userHerdNumber}`),
      fetchApi<{ reports: MyReport[] }>("/v2/arsrapport/mina"),
      fetchApi<SaleRequests>(
        `/v2/forsaljningsbegaran?${new URLSearchParams({ herd: userHerdNumber })}`,
      ),
    ]);
  // An open round whose report is not submitted: a to-do on the overview.
  const reportTodo =
    (reportsResult.status === "fulfilled"
      ? reportsResult.value.reports.find(
          (r) =>
            r.herd === userHerdNumber && r.open && r.status !== "submitted",
        )
      : null) ?? null;

  // #374: the requests to answer as the seller and those sent as the buyer
  const saleRequests =
    salesResult.status === "fulfilled" ? salesResult.value : null;
  const herd =
    herdResult.status === "fulfilled" ? (herdResult.value as any) : null;
  // the ads are the host's (byHost): in the other mode the litters are another database's
  const host = isTestHost(await headers()) ? "demo" : "prod";
  const litterAds =
    herd && mode === host && (await listingsEnabled())
      ? await getLitterAds(herd.id).catch(() => null)
      : null;
  const breedings =
    breedingResult.status === "fulfilled"
      ? breedingResult.value.breedings
      : null;

  if (herdResult.status === "rejected") {
    console.error("SSR fetch failed for /api/herd:", herdResult.reason);
  }
  if (breedingResult.status === "rejected") {
    console.error("SSR fetch failed for /api/breeding:", breedingResult.reason);
  }

  return (
    <Suspense>
      {/* The rows are the cookie's: never shown, or acted on by id, under the other environment. */}
      <RequireMode mode={mode}>
        <MinBesattningContent
          key={userHerdNumber} // another herd starts afresh: no open form, dialog or search from the last one
          herd={herd}
          breedings={breedings}
          herdNumber={userHerdNumber}
          initialTab={initialTab}
          reportTodo={reportTodo}
          saleRequests={saleRequests}
          litterAds={litterAds}
          herdFetchFailed={herdResult.status === "rejected"}
        />
      </RequireMode>
    </Suspense>
  );
}
