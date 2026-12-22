import { Suspense } from "react";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { MODE_COOKIE, parseMode } from "@/lib/mode";
import { RequireMode } from "@/lib/mode-context";
import { fetchApi, ApiError } from "@/lib/api";
import type { Individual, PedigreeNode } from "@/redux/api/apiSlice";
import type { HerdTrackingHistory } from "@/lib/herdTracking";
import type { RegistrationStatus } from "@/components/individual/RegistrationBox";
import type { AuditLogResponse } from "./audit-types";
import {
  IndividualGenetics,
  GeneticsSkeleton,
} from "@/components/individual/IndividualGenetics";
import type { OffspringData } from "@/components/individual/OffspringSection";
import { IndividualDetail } from "./individual-detail";

export const dynamic = "force-dynamic"; // Never statically generate — user-specific data

/** Past the backend's MAX_RABBIT_AGE_DAYS: probably dead without a report. An unknown birth date is not too old. */
const tooOldToBreed = (birth: string | null) =>
  !!birth && Date.now() - Date.parse(birth) > 8 * 365 * 86400000;

/** Where a number leads today (#484): the number of the rabbit that has it, or had it last; null if none or hidden.
 * Other errors throw: a valid old number must not look missing. */
async function lookup(number: string): Promise<string | null> {
  try {
    const found = await fetchApi<{ number: string }>(
      `/v2/individual/${encodeURIComponent(number)}/lookup`,
    );
    return found.number;
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return null;
    throw e;
  }
}

export default async function IndividualPage({
  params,
  searchParams,
}: {
  params: Promise<{ number: string }>;
  searchParams?: Promise<{ tidigare?: string | string[] }>;
}) {
  const { number } = await params;
  // Auth is handled by (dashboard)/layout.tsx — requireUser() runs there.
  // v2 GET returns RFC 9457 404 for missing individuals.
  // Use 30s timeout — dev-mode compilation can be slow on first load.
  let individual: Individual | null = null;
  try {
    individual = await fetchApi<Individual>(
      `/v2/individual/${encodeURIComponent(number)}`,
      { timeout: 30000 },
    );
  } catch (e) {
    if (!(e instanceof ApiError && e.status === 404)) throw e; // 500s, timeouts, etc. → error.tsx boundary
  }
  if (individual === null) {
    // An old number, from an old certificate or the short address: on to the rabbit's page. 307, not 308: the
    // number may pass to another rabbit. Outside the try, which would catch redirect's signal.
    const now = await lookup(number);
    if (now === null || now === number) notFound();
    redirect(
      `/stamboken/individ/${encodeURIComponent(now)}?tidigare=${encodeURIComponent(number)}`,
    );
  }
  const { tidigare } = (await searchParams) ?? {};
  const earlier =
    typeof tidigare === "string" && tidigare !== individual.number
      ? tidigare
      : null;

  // Pedigree tree — fails gracefully (403/500 → null)
  const pedigreeData = await fetchApi<PedigreeNode>(
    `/individual/${encodeURIComponent(number)}/pedigree?generations=4`,
  ).catch(() => null);

  const [
    history,
    auditData,
    hasPaperCertificate,
    status,
    earlierNow,
    offspring,
  ] = await Promise.all([
    // Herd-tracking history (spec 999.5) — voided rows included; the section's
    // "Visa ångrade" toggle decides what is shown. Fails gracefully (null).
    fetchApi<HerdTrackingHistory>(
      `/v2/individual/${encodeURIComponent(number)}/herd-tracking?include_voided=1`,
    ).catch(() => null),
    // Audit history — manager/admin only, fails gracefully for non-managers (403 → null)
    fetchApi<AuditLogResponse>(`/audit-log/individual/${individual.id!}`).catch(
      () => null,
    ),
    // The masked copy of the paper certificate: shown only when the API has one
    // (404 none, 403 not for this user), asked here so no broken image is rendered.
    fetchApi(`/v2/individual/${encodeURIComponent(number)}/paper-certificate`, {
      method: "HEAD",
    }).then(
      () => true,
      () => false,
    ),
    fetchApi<RegistrationStatus>(
      `/v2/individual/${individual.id}/registration`,
    ).catch(() => null),
    // "X är nu Y." only while X still leads here: X may have passed to another rabbit since the redirect
    earlier ? lookup(earlier).catch(() => null) : null,
    // Litters and offspring (#53): the section says so when they cannot be read,
    // or when the number passed to another rabbit since this one was read
    fetchApi<OffspringData>(
      `/v2/individual/${encodeURIComponent(number)}/offspring`,
    ).then(
      (data) => (data?.individual_id === individual.id ? data : null),
      () => null,
    ),
  ]);

  const mode = parseMode((await cookies()).get(MODE_COOKIE)?.value);
  return (
    <Suspense>
      {/* Keyed by the rabbit: a number that passes to another rabbit leaves no form, draft or dialog of the old one.
          And by the environment this rabbit was read from: the demo copy has the same rabbit (#373). */}
      <RequireMode mode={mode}>
        <IndividualDetail
          key={`${mode}-${individual.id}`}
          individual={individual}
          pedigree={pedigreeData}
          history={history}
          registration={status}
          auditEntries={auditData?.data ?? []}
          auditRefs={auditData?.refs}
          withoutPhoto={auditData?.without_photo ?? null}
          offspring={offspring}
          hasPaperCertificate={hasPaperCertificate}
          renamedFrom={earlierNow === individual.number ? earlier : null}
          geneticsSlot={
            <Suspense fallback={<GeneticsSkeleton />}>
              <IndividualGenetics
                number={number}
                // eunuch: a legacy value
                breedable={
                  !individual.castration_date &&
                  individual.sex !== "eunuch" &&
                  !tooOldToBreed(individual.birth_date)
                }
              />
            </Suspense>
          }
        />
      </RequireMode>
    </Suspense>
  );
}
