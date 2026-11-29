import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getUser } from "@/lib/auth";
import { fetchApi } from "@/lib/api";
import type { MyReport } from "../arsrapport/lib";
import { hasAnyVisible } from "../admin/_components/navConfig";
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
  if (user && !params.herd && !user.is_owner?.length) {
    redirect(
      hasAnyVisible(user) ? "/stamboken/admin" : "/stamboken/alla-kaniner",
    );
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
  const [herdResult, breedingResult, reportsResult] = await Promise.allSettled([
    fetchApi(`/herd/${userHerdNumber}`),
    fetchApi<{ breedings: any[] }>(`/breeding/${userHerdNumber}`),
    fetchApi<{ reports: MyReport[] }>("/v2/arsrapport/mina"),
  ]);
  // An open round whose report is not submitted: a to-do on the overview.
  const reportTodo =
    (reportsResult.status === "fulfilled"
      ? reportsResult.value.reports.find(
          (r) =>
            r.herd === userHerdNumber && r.open && r.status !== "submitted",
        )
      : null) ?? null;

  const herd = herdResult.status === "fulfilled" ? herdResult.value : null;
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
      <MinBesattningContent
        herd={herd}
        breedings={breedings}
        herdNumber={userHerdNumber}
        initialTab={initialTab}
        reportTodo={reportTodo}
      />
    </Suspense>
  );
}
