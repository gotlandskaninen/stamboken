"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { fetchApi, ApiError } from "@/lib/api";
import {
  markDeadOf,
  type MarkDeadBody,
  type MarkDeadOffer,
} from "@/lib/markDead";
import type { Mode } from "@/lib/mode";
import type { CertificateChange } from "@/redux/api/apiSlice";
import type { GenebankHerd } from "@/utils/saleRules";
import type {
  CorrectionAnswer,
  CorrectionBody,
  CorrectionLitter,
  CorrectionProblem,
  CorrectionResult,
} from "./correction-types";

interface Individual {
  id: number;
  number: string;
  name: string | null;
  genebank_id: number;
  [key: string]: unknown;
}

export async function updateIndividual(
  number: string,
  data: Record<string, unknown>,
  expectedMode: Mode, // the page's environment: a form left open never saves in the other one
) {
  try {
    const updated = await fetchApi<Individual>(
      `/individual/${encodeURIComponent(number)}`,
      {
        method: "PATCH",
        body: JSON.stringify(data),
        expectedMode,
      },
    );
    revalidatePath(`/stamboken/individ/${number}`);
    return { success: true as const, individual: updated };
  } catch (e) {
    if (e instanceof ApiError) {
      // A conflict means the rabbit changed (a certificate issued, #368): show the page as it is now.
      if (e.status === 409) revalidatePath(`/stamboken/individ/${number}`);
      return { success: false as const, error: e.detail };
    }
    // nosemgrep: javascript.lang.security.audit.unsafe-formatstring.unsafe-formatstring
    console.error("updateIndividual failed:", number, e);
    return { success: false as const, error: "unexpected_error" };
  }
}

/** Herds of a genebank (code + name only) — picker data for "Sälj". */
export async function getGenebankHerds(genebankId: number) {
  try {
    const data = await fetchApi<{ herds: GenebankHerd[] }>(
      `/v2/genebank/${genebankId}/herds`,
    );
    return { success: true as const, herds: data.herds };
  } catch (e) {
    if (e instanceof ApiError) {
      return { success: false as const, error: e.detail };
    }
    // nosemgrep: javascript.lang.security.audit.unsafe-formatstring.unsafe-formatstring
    console.error("getGenebankHerds failed:", genebankId, e);
    return { success: false as const, error: "unexpected_error" };
  }
}

type HtActionResult =
  | { success: true }
  | { success: false; error: string; rows?: number[] };

function htFailure(
  e: unknown,
  label: string,
  ...context: unknown[]
): HtActionResult {
  if (e instanceof ApiError) {
    // A 409 names the conflicting rows; pass their ids on so the
    // correction dialog can add them to the same correction.
    const rows = Array.isArray(e.extensions.rows)
      ? e.extensions.rows
          .map((r) => (r as { id?: unknown })?.id)
          .filter((id): id is number => typeof id === "number")
      : [];
    return rows.length
      ? { success: false, error: e.detail, rows }
      : { success: false, error: e.detail };
  }
  // nosemgrep: javascript.lang.security.audit.unsafe-formatstring.unsafe-formatstring
  console.error(`${label} failed:`, ...context, e);
  return { success: false, error: "unexpected_error" };
}

/** Void one herd-tracking row — also "Ångra försäljning" (spec 999.5). */
export async function voidHerdTracking(
  number: string,
  htId: number,
  reason: string,
  operationId: string,
  env: Mode,
): Promise<HtActionResult> {
  try {
    await fetchApi(`/v2/herd-tracking/${htId}/void`, {
      method: "POST",
      expectedMode: env,
      body: JSON.stringify({ reason, operation_id: operationId }),
    });
    revalidatePath(`/stamboken/individ/${number}`);
    return { success: true };
  } catch (e) {
    return htFailure(e, "voidHerdTracking", number, htId);
  }
}

/** Manager correction. */
export async function correctHerdTracking(
  number: string,
  payload: {
    operation_id: string;
    void_ids: number[];
    events: unknown[];
    reason: string;
  },
  env: Mode,
): Promise<HtActionResult> {
  try {
    await fetchApi(
      `/v2/individual/${encodeURIComponent(number)}/herd-tracking/corrections`,
      {
        method: "POST",
        body: JSON.stringify(payload),
        expectedMode: env,
      },
    );
    revalidatePath(`/stamboken/individ/${number}`);
    return { success: true };
  } catch (e) {
    return htFailure(e, "correctHerdTracking", number);
  }
}

/** Undo a whole herd-tracking operation (manager/admin). */
export async function undoHerdTrackingOperation(
  number: string,
  operationId: string,
  reason: string,
  undoOperationId: string,
  env: Mode,
): Promise<HtActionResult> {
  try {
    const data = await fetchApi<{ individuals?: { number: string }[] }>(
      `/v2/herd-tracking/operations/${encodeURIComponent(operationId)}/undo`,
      {
        method: "POST",
        body: JSON.stringify({ reason, operation_id: undoOperationId }),
        expectedMode: env,
      },
    );
    // An operation can span several rabbits (bulk attestations).
    const numbers = new Set([
      number,
      ...(data?.individuals ?? []).map((i) => i.number),
    ]);
    for (const n of numbers) revalidatePath(`/stamboken/individ/${n}`);
    return { success: true };
  } catch (e) {
    return htFailure(e, "undoHerdTrackingOperation", number, operationId);
  }
}

type ActionResult = { success: true } | { success: false; error: string };

export async function undoRegistration(
  individualId: number,
  body: { number: string; reason?: string },
  env: Mode,
): Promise<ActionResult> {
  try {
    await fetchApi(`/v2/individual/${individualId}/undo-registration`, {
      method: "POST",
      expectedMode: env,
      body: JSON.stringify(body),
    });
  } catch (e) {
    if (e instanceof ApiError) return { success: false, error: e.detail };
    console.error("undoRegistration failed", individualId, e);
    return { success: false, error: "unexpected_error" };
  }
  revalidatePath(`/stamboken/individ/${body.number}`);
  revalidatePath("/stamboken/min-besattning");
  // the litters: the undone rabbit's row is open again there
  const params = new URLSearchParams({
    tab: "breeding",
    herd: body.number.split("-")[0],
    angrad: body.number,
  });
  redirect(`/stamboken/min-besattning?${params}`);
}

async function sexAction(
  number: string,
  path: string,
  body: unknown,
  label: string,
  request: {
    url?: string;
    method?: string;
    expectedMode?: Mode;
    timeout?: number;
  } = {},
): Promise<ActionResult & { markDead?: MarkDeadOffer | null }> {
  const {
    url = `/v2/individual/${encodeURIComponent(number)}/kon${path}`,
    method = "POST",
    expectedMode,
    timeout,
  } = request;
  try {
    await fetchApi(url, {
      method,
      body: JSON.stringify(body),
      expectedMode,
      timeout,
    });
    revalidatePath(`/stamboken/individ/${number}`);
    return { success: true };
  } catch (e) {
    if (e instanceof ApiError) {
      // 409: the rabbit or the case changed meanwhile, so show the page as it is now.
      if (e.status === 409) revalidatePath(`/stamboken/individ/${number}`);
      const markDead = markDeadOf(e);
      return {
        success: false,
        error: e.detail,
        ...(markDead ? { markDead } : {}),
      };
    }
    // nosemgrep: javascript.lang.security.audit.unsafe-formatstring.unsafe-formatstring
    console.error(`${label} failed:`, number, e);
    return { success: false, error: "unexpected_error" };
  }
}

// `expectedMode` in the actions below is the page's environment: a tab left open in demo never writes production.

/** Send a request to change the sex of a rabbit with a certificate (#368). */
export async function requestSexChange(
  number: string,
  id: number,
  sex: "female" | "male",
  expectedMode: Mode,
  reason?: string,
): Promise<ActionResult> {
  return sexAction(
    number,
    "",
    { id, sex, ...(reason ? { reason } : {}) },
    "requestSexChange",
    { expectedMode },
  );
}

/** "Skriv till genbanksansvarig" (#676): a question about the rabbit, to the genebank's queue. */
export async function askAboutRabbit(
  number: string,
  id: number,
  text: string,
  expectedMode: Mode,
): Promise<
  | { ok: true; data: { id: number } }
  | {
      ok: false;
      problem: { status: number; title: string; detail: string };
    }
> {
  try {
    const data = await fetchApi<{ id: number }>(
      `/v2/individual/${encodeURIComponent(number)}/fraga`,
      { method: "POST", body: JSON.stringify({ id, text }), expectedMode },
    );
    return { ok: true, data };
  } catch (e) {
    const { status, title, detail } =
      e instanceof ApiError
        ? e
        : {
            status: 502,
            title: "Bad Gateway",
            detail: "Det gick inte att nå servern. Försök igen.",
          };
    return { ok: false, problem: { status, title, detail } };
  }
}

/** The breeder updates the digital certificate after correcting the sex (#368); a v1 one keeps its original. */
export async function updateCertificate(
  number: string,
  individualId: number,
  expectedMode: Mode,
): Promise<ActionResult> {
  if (!Number.isSafeInteger(individualId) || individualId <= 0)
    return { success: false, error: "unexpected_error" };
  const url = `/v2/certificates/update/${encodeURIComponent(number)}`;
  return sexAction(
    number,
    "",
    { individual_id: individualId },
    "updateCertificate",
    {
      url,
      method: "PATCH",
      expectedMode,
      // A v1 original is fetched and archived, and the PDF rendered and signed; nginx gives up at 60 s.
      timeout: 50000,
    },
  );
}

/**
 * The genebank manager or admin corrects the digital certificate; the breeder stays the attester (#375). `changes`
 * and `version` are what the page showed her: the server signs only those (#593).
 */
export async function correctCertificate(
  number: string,
  token: string, // the certificate the page showed: a renumber or a second click replaces nothing
  changes: CertificateChange[],
  version: number,
  register: string | null, // the fingerprint of what the register would print, as the page was shown
  expectedMode: Mode,
): Promise<ActionResult> {
  const url = `/v2/certificates/correct/${encodeURIComponent(number)}`;
  const body = { verification_token: token, changes, version, register };
  const result = await sexAction(number, "", body, "correctCertificate", {
    url,
    expectedMode,
    timeout: 50000, // the PDF is rendered and signed, as in updateCertificate
  });
  // A timed-out correction may still finish: show the page as it is now, as issueCertificate does.
  if (!result.success) revalidatePath(`/stamboken/individ/${number}`);
  return result;
}

/** Undo the correction that made the certificate the page shows (#593): the one it replaced is current again. */
export async function undoCertificateCorrection(
  number: string,
  token: string,
  version: number, // certificate_changes.version: a correction and its undo in between change it
  reason: string | null, // needed unless it is her own correction within 7 days
  expectedMode: Mode,
): Promise<ActionResult> {
  const url = `/v2/certificates/correct/${encodeURIComponent(number)}/undo`;
  const body = {
    verification_token: token,
    version,
    ...(reason ? { reason } : {}),
  };
  return sexAction(number, "", body, "undoCertificateCorrection", {
    url,
    expectedMode,
  });
}

/** The breeder issues the first digital certificate of a registered rabbit (#391). */
export async function issueCertificate(
  number: string,
  id: number, // the rabbit the page showed: a number can move to another one
  expectedMode: Mode,
  mark_dead?: MarkDeadBody, // the kits of the kullista the page told it marks as dead (#931)
): Promise<ActionResult & { markDead?: MarkDeadOffer | null }> {
  const url = `/v2/certificates/issue/${encodeURIComponent(number)}`;
  const result = await sexAction(
    number,
    "",
    { id, mark_dead },
    "issueCertificate",
    {
      url,
      expectedMode,
      timeout: 50000, // the PDF is rendered and signed, as in updateCertificate
    },
  );
  // "Finns redan" is a 400, and a timed-out issuance may still finish: show the page as it is now.
  if (!result.success) revalidatePath(`/stamboken/individ/${number}`);
  return result;
}

/** The genebank manager approves or rejects a sex request; a rejection needs a reason. */
export async function decideSexChange(
  number: string,
  itemId: number,
  approve: boolean,
  reason: string | undefined,
  expectedMode: Mode,
): Promise<ActionResult> {
  const body = approve ? { approve } : { approve, reason };
  return sexAction(number, `/${itemId}`, body, "decideSexChange", {
    expectedMode,
  });
}

/** Correct a rabbit's number (#484): the probe, the preview (confirm false) and the save (confirm true) share one route. */
export async function correctIndividualNumber(
  individualId: number,
  body: CorrectionBody,
  env: Mode,
): Promise<CorrectionResult> {
  try {
    const data = await fetchApi<CorrectionAnswer>(
      `/v2/individual/${individualId}/correction`,
      { method: "POST", expectedMode: env, body: JSON.stringify(body) },
    );
    // No revalidatePath: it would redraw the page under the open receipt, at the old address.
    return { success: true, data };
  } catch (e) {
    if (e instanceof ApiError) {
      const { field, answer, litter, use_date, explanation, errors } =
        e.extensions;
      return {
        success: false,
        problem: {
          status: e.status,
          title: e.title,
          detail: e.detail,
          field: typeof field === "string" ? field : undefined,
          answer: answer as CorrectionAnswer | undefined,
          litter: litter as CorrectionLitter | undefined,
          use_date: typeof use_date === "string" ? use_date : undefined,
          explanation: explanation as CorrectionProblem["explanation"],
          errors: Array.isArray(errors) ? errors.map(String) : undefined,
        },
      };
    }
    // nosemgrep: javascript.lang.security.audit.unsafe-formatstring.unsafe-formatstring
    console.error("correctIndividualNumber failed:", individualId, e);
    return {
      success: false,
      problem: {
        status: 0,
        title: "unexpected_error",
        detail: "unexpected_error",
      },
    };
  }
}

/** Ladda upp intyg on the rabbit's page (#532): the photo of its paper certificate, with the member's tick and
 *  note, bound to the rabbit for the genebank manager's queue. The page then says that it waits. */
export async function uploadRabbitCertificatePhoto(
  number: string,
  data: FormData,
  expectedMode: Mode,
): Promise<{ success: true } | { success: false; error: string }> {
  try {
    await fetchApi(`/v2/individual/${encodeURIComponent(number)}/intygsfoto`, {
      method: "POST",
      body: data,
      timeout: 60000,
      expectedMode,
    });
    revalidatePath(`/stamboken/individ/${number}`);
    return { success: true };
  } catch (e) {
    // A refusal leaves the page as it is: refreshed, it could be the rabbit that has the number now, and the
    // dialog would go with its text unread. The text says to reload.
    if (e instanceof ApiError) return { success: false, error: e.detail };
    // nosemgrep: javascript.lang.security.audit.unsafe-formatstring.unsafe-formatstring
    console.error("uploadRabbitCertificatePhoto failed:", number, e);
    return { success: false, error: "unexpected_error" };
  }
}
