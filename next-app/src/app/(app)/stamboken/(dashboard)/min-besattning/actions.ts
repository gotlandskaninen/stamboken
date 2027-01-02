"use server";
import { revalidatePath } from "next/cache";
import { fetchApi, ApiError } from "@/lib/api";
import type {
  CorrectionValues,
  RegistrationStatus,
} from "@/components/individual/RegistrationBox";
import {
  markDeadOf,
  type MarkDeadBody,
  type MarkDeadOffer,
} from "@/lib/markDead";
import type { Mode } from "@/lib/mode";
import type { AuditLogResponse } from "@/app/(app)/stamboken/(dashboard)/individ/[number]/audit-types";

interface Breeding {
  id: number;
  mother: string;
  mother_name?: string | null;
  father: string;
  father_name?: string | null;
  registration_closed?: RegistrationClosed;
  breeding_herd: string;
  breed_date: string | null;
  birth_date: string | null;
  [key: string]: unknown;
}

export type RegistrationClosed =
  | "litter_size"
  | "ceiling"
  | "no_litter_number"
  | null;

interface Herd {
  herd: string;
  herd_name: string;
  [key: string]: unknown;
}

type ActionResult<T = void> =
  | { success: true; data: T }
  | {
      success: false;
      error: string;
      status?: number;
      title?: string;
      type?: string;
    };

export async function registerBreeding(
  data: {
    mother: string;
    father: string;
    date: string;
    notes?: string;
    breeding_herd: string;
  },
  env: Mode,
): Promise<ActionResult<Breeding>> {
  try {
    const breeding = await fetchApi<Breeding>("/v2/breeding", {
      method: "POST",
      body: JSON.stringify(data),
      expectedMode: env,
    });
    revalidatePath("/stamboken/min-besattning");
    return { success: true, data: breeding };
  } catch (e) {
    if (e instanceof ApiError) {
      return { success: false, error: e.detail };
    }
    console.error("registerBreeding failed:", e);
    return { success: false, error: "unexpected_error" };
  }
}

export async function registerBirth(
  breedingId: number,
  data: {
    date: string;
    litter_size: number;
    litter_size6w?: number | null;
    notes?: string;
    /** Chosen in "Är det årets första kull?" (#513); without it the litter takes the lowest number that fits. */
    litter_number?: number;
    /** The mating's parents as the form showed them (#484): a mating corrected since is a 409 */
    parents?: { mother: string; father: string | null };
  },
  env: Mode,
): Promise<ActionResult<Breeding>> {
  try {
    const breeding = await fetchApi<Breeding>(
      `/v2/breeding/${breedingId}/birth`,
      {
        method: "POST",
        body: JSON.stringify(data),
        expectedMode: env,
      },
    );
    revalidatePath("/stamboken/min-besattning");
    return { success: true, data: breeding };
  } catch (e) {
    if (e instanceof ApiError) {
      return { success: false, error: e.detail };
    }
    console.error("registerBirth failed:", e);
    return { success: false, error: "unexpected_error" };
  }
}

export async function updateBreeding(
  breedingId: number,
  data: Record<string, unknown>,
  env: Mode,
): Promise<
  ActionResult<Breeding> | { success: false; error: string; field: string }
> {
  try {
    const breeding = await fetchApi<Breeding>(`/v2/breeding/${breedingId}`, {
      method: "PATCH",
      body: JSON.stringify(data),
      expectedMode: env,
    });
    revalidatePath("/stamboken/min-besattning");
    return { success: true, data: breeding };
  } catch (e) {
    if (e instanceof ApiError) {
      if (typeof e.extensions.field === "string") {
        return { success: false, error: e.detail, field: e.extensions.field };
      }
      return { success: false, error: e.detail };
    }
    console.error("updateBreeding failed:", e);
    return { success: false, error: "unexpected_error" };
  }
}

/** What "Lås upp kullnumret" shows (#490): the numbers that keep the year in birth order, and who may change it. */
export interface LitterNumberInfo {
  litter_number: number | null;
  /** where the litter is, for Numrera om's explanation when no number fits (#484 step 5) */
  herd?: string;
  birth_date?: string | null;
  low: number;
  high: number | null;
  registered: number;
  /** The registered rabbits whose numbers follow the litter: one moved in keeps its own. */
  renumbered: number;
  may_change: boolean;
  /** Why not, when a rabbit of a genebank the user does not manage follows the litter: the admin does it */
  renumber_info?: string;
}

export async function getLitterNumber(
  breedingId: number,
): Promise<ActionResult<LitterNumberInfo>> {
  try {
    const info = await fetchApi<LitterNumberInfo>(
      `/v2/breeding/${breedingId}/litter-number`,
    );
    return { success: true, data: info };
  } catch (e) {
    if (e instanceof ApiError) return { success: false, error: e.detail };
    return { success: false, error: "unexpected_error" };
  }
}

/** The litter a first-litter question is about: its own row, or the parents whose litter or open mating it is. */
export type FirstLitterOf =
  | { breeding_id: number }
  | { mother: string; father: string };

/** Whether to ask "Är det årets första kull?" (#513), and the highest number the litter may take (null: no limit). */
export async function askFirstLitter(
  herd: string,
  birthDate: string,
  litter: FirstLitterOf,
): Promise<ActionResult<{ ask: boolean; high: number | null }>> {
  const query = new URLSearchParams({
    herd,
    birth_date: birthDate,
    ...("breeding_id" in litter
      ? { breeding_id: String(litter.breeding_id) }
      : litter),
  });
  try {
    const data = await fetchApi<{ ask: boolean; high: number | null }>(
      `/v2/breeding/first-litter?${query}`,
    );
    return { success: true, data };
  } catch (e) {
    if (e instanceof ApiError)
      return { success: false, error: e.detail, status: e.status };
    return { success: false, error: "unexpected_error" };
  }
}

export async function changeLitterNumber(
  breedingId: number,
  litterNumber: number,
  env: Mode,
  // the rabbits the warning named: a rabbit registered since is a 409, nothing changed
  expectedRenumbered?: number,
): Promise<ActionResult<{ litter_number: number }>> {
  try {
    const result = await fetchApi<{ litter_number: number }>(
      `/v2/breeding/${breedingId}/litter-number`,
      {
        method: "PATCH",
        body: JSON.stringify({
          litter_number: litterNumber,
          expected_renumbered: expectedRenumbered,
        }),
        expectedMode: env,
      },
    );
    revalidatePath("/stamboken/min-besattning");
    return { success: true, data: result };
  } catch (e) {
    if (e instanceof ApiError) return { success: false, error: e.detail };
    return { success: false, error: "unexpected_error" };
  }
}

// "Bekräfta antalet": clears "preliminärt" on a litter added from the yearly report.
export async function confirmLitterCount(
  breedingId: number,
  count: number,
  env: Mode,
): Promise<ActionResult<Breeding>> {
  if (!Number.isSafeInteger(breedingId) || breedingId <= 0) {
    return { success: false, error: "Kullen finns inte." };
  }
  try {
    const breeding = await fetchApi<Breeding>(
      `/v2/breeding/${breedingId}/antal`,
      {
        method: "POST",
        body: JSON.stringify({ litter_size6w: count }),
        expectedMode: env,
      },
    );
    revalidatePath("/stamboken/min-besattning");
    return { success: true, data: breeding };
  } catch (e) {
    if (e instanceof ApiError) {
      return { success: false, error: e.detail };
    }
    console.error("confirmLitterCount failed:", e);
    return { success: false, error: "unexpected_error" };
  }
}

export interface DeleteBreedingOptions {
  onlyOpen?: boolean;
  roster?: number;
  mating?: "keep" | "delete";
  born?: string | null;
}

export async function deleteBreeding(
  breedingId: number,
  env: Mode,
  // only a mating without a birth: the API decides under the row lock (#352)
  onlyOpen = false,
  { roster, mating, born }: DeleteBreedingOptions = {},
): Promise<ActionResult> {
  const query = new URLSearchParams();
  if (onlyOpen) query.set("only_open", "1");
  if (roster !== undefined) query.set("roster", String(roster));
  if (mating) query.set("mating", mating);
  if (born) query.set("born", born);
  try {
    await fetchApi(
      `/v2/breeding/${breedingId}${query.size ? `?${query}` : ""}`,
      {
        method: "DELETE",
        expectedMode: env,
      },
    );
    revalidatePath("/stamboken/min-besattning");
    return { success: true, data: undefined };
  } catch (e) {
    if (e instanceof ApiError) {
      return {
        success: false,
        error: e.detail,
        title: e.title,
        status: e.status,
      };
    }
    console.error("deleteBreeding failed:", e);
    return { success: false, error: "unexpected_error" };
  }
}

export async function updateHerd(
  herdId: string,
  data: Record<string, unknown>,
  env: Mode,
): Promise<ActionResult<Herd>> {
  try {
    const herd = await fetchApi<Herd>(
      `/v2/herd/${encodeURIComponent(herdId)}`,
      {
        method: "PATCH",
        body: JSON.stringify(data),
        expectedMode: env,
      },
    );
    revalidatePath("/stamboken/min-besattning");
    return { success: true, data: herd };
  } catch (e) {
    if (e instanceof ApiError) {
      return {
        success: false,
        error: e.detail,
        status: e.status,
        type: e.type,
      };
    }
    console.error("updateHerd failed:", e);
    return { success: false, error: "unexpected_error" };
  }
}

/** The litter of a registration: an existing one, or ("Lägg till kanin") the
 *  parents and birth of a litter the API reuses or creates. */
export type RegisterLitter =
  | { breeding_id: number }
  | { mother: string; father: string; birth_date: string; litter_size: number };

// The API's certificate_error is an RFC-9457 dict; the dialogs show a string.
function problemText(raw: unknown): string | null {
  if (typeof raw === "object" && raw !== null) {
    const p = raw as { detail?: string; title?: string };
    return p.detail ?? p.title ?? JSON.stringify(raw);
  }
  return (raw as string | null) ?? null;
}

/** The paper certificate's individual number against Stamboken's (POST
 *  /v2/individual/number-check, and the 409 number_conflict of a registration). */
export interface NumberCheckHolder {
  number: string | null;
  herd: string;
  breeding_id: number | null;
  litter_number: number | null;
  litter: string | null;
  contactable?: boolean;
  /** A position no rabbit has: the kullista row that holds it (its Nr), or free */
  row?: number;
  label?: string | null;
  free?: boolean;
}

export interface NumberCheck {
  stamboken_number: string | null;
  paper_number: string;
  status: "match" | "conflict" | "uncomputable";
  conflicts: {
    kind: string;
    paper: string | null;
    stamboken: string | null;
    holder: NumberCheckHolder | null;
    /** The holder has no such number yet: its certificate is wrong and waits to be corrected (#870) */
    to_correct?: boolean;
  }[];
  choices: ("use_stamboken_number" | "paper_is_right")[];
  actions: {
    kind: string;
    text: string;
    self_service: string | null;
    manager_message: string | null;
  }[];
}

/** The breeder's choice after a number conflict, sent with the registration again. */
export interface NumberResolution {
  expected_number: string | null;
  choice: "use_stamboken_number" | "paper_is_right";
}

// A 409 number_conflict carries the dry-run fields; its status is check_status.
function numberConflict(e: ApiError): NumberCheck | undefined {
  if (e.status !== 409 || e.title !== "number_conflict") return undefined;
  const { check_status, ...fields } = e.extensions as Record<string, unknown>;
  return {
    ...(fields as Omit<NumberCheck, "status">),
    status: check_status as NumberCheck["status"],
  };
}

export async function checkIndividualNumber(
  data: (
    | { breeding_id: number }
    | { mother: string; father: string; birth_date: string }
  ) & {
    paper_number: string;
    individual_id?: number;
    paper_certificate?: string;
    /** A correction that explicitly chose a free position without a roster row. */
    position?: number;
    /** A row of the litter list: Stamboken's number is that row's */
    bunny_id?: number;
  },
  env: Mode,
): Promise<ActionResult<NumberCheck>> {
  try {
    const result = await fetchApi<NumberCheck>("/v2/individual/number-check", {
      method: "POST",
      body: JSON.stringify(data),
      expectedMode: env,
    });
    return { success: true, data: result };
  } catch (e) {
    if (e instanceof ApiError) {
      return { success: false, error: e.detail };
    }
    console.error("checkIndividualNumber failed:", e);
    return { success: false, error: "unexpected_error" };
  }
}

/** The photo of a paper certificate (POST /v2/individual/intygsfoto, field `file`): it goes to the genebank
 *  manager's queue, and the registration names it by `photo_item_id`. */
export async function uploadCertificatePhoto(
  herd: string,
  data: FormData,
  env: Mode,
): Promise<ActionResult<{ item_id: number; document_id: number }>> {
  try {
    const result = await fetchApi<{ item_id: number; document_id: number }>(
      `/v2/individual/intygsfoto?herd=${encodeURIComponent(herd)}`,
      { method: "POST", body: data, timeout: 60000, expectedMode: env },
    );
    return { success: true, data: result };
  } catch (e) {
    if (e instanceof ApiError) {
      return { success: false, error: e.detail, status: e.status };
    }
    console.error("uploadCertificatePhoto failed:", e);
    return { success: false, error: "unexpected_error" };
  }
}

export type CorrectionBody = {
  shown: CorrectionValues;
  values: CorrectionValues & {
    resolution?: NumberResolution;
    expected_number?: string;
    expected_row?: number;
  };
  reason?: string;
};

export async function correctRegistration(
  individualId: number,
  body: CorrectionBody,
  env: Mode,
) {
  try {
    const { individual } = await fetchApi<{ individual: { number: string } }>(
      `/v2/individual/${individualId}/correct-registration`,
      {
        method: "POST",
        body: JSON.stringify(body),
        expectedMode: env,
        timeout: 60000,
      },
    );
    for (const number of new Set([body.shown.number, individual.number])) {
      revalidatePath(`/stamboken/individ/${encodeURIComponent(number)}`);
    }
    revalidatePath("/stamboken/min-besattning");
    return { success: true as const, number: individual.number };
  } catch (e) {
    return {
      success: false as const,
      error: e instanceof ApiError ? e.detail : "unexpected_error",
      numberCheck: e instanceof ApiError ? numberConflict(e) : undefined,
    };
  }
}

export async function getCorrectionLitters(herd: string, env: Mode) {
  const { breedings } = await fetchApi<{ breedings: Breeding[] }>(
    `/breeding/${encodeURIComponent(herd)}`,
    { expectedMode: env },
  );
  return breedings
    .filter((b) => b.birth_date)
    .map((b) => ({
      id: b.id,
      mother: b.mother,
      father: b.father,
      mother_name: b.mother_name,
      father_name: b.father_name,
      registration_closed: b.registration_closed,
      birth_date: b.birth_date,
      litter_number:
        typeof b.litter_number === "number" ? b.litter_number : null,
      litter_size: typeof b.litter_size === "number" ? b.litter_size : null,
      litter_size6w:
        typeof b.litter_size6w === "number" && !b.litter_size6w_preliminary
          ? b.litter_size6w
          : null,
    }));
}

export async function getReceiptRegistration(id: number, env: Mode) {
  return fetchApi<RegistrationStatus>(`/v2/individual/${id}/registration`, {
    expectedMode: env,
  });
}

export async function registerIndividual(
  data: RegisterLitter & {
    sex: string | null;
    color: string;
    name?: string;
    color_note?: string;
    eye_color?: string;
    claw_color?: string;
    belly_color?: string;
    hair_notes?: string;
    rex?: boolean;
    certificate_type: "paper" | "digital";
    paper_certificate?: string;
    paper_number?: string;
    resolution?: NumberResolution;
    litter_size6w?: number | null;
    position?: number | null;
    without_photo_reason?: string;
    /** Chosen in "Är det årets första kull?" (#513), for a digital certificate */
    litter_number?: number;
    /** Papper (#463): the uploaded photo of the certificate, and that the member has checked the entries against it */
    photo_item_id?: number;
    attested?: boolean;
    /** What does not match the paper and what is right, for the one who checks the photo */
    photo_note?: string;
    /** Lägg till kanin: the open mating the dialog named, null for none (#352) */
    open_mating_id?: number | null;
    /** One per registration: a retry after a lost answer finds its rabbit instead of making another */
    registration_key?: string;
    /** The kullista row (bunny id, 0 for none) the dialog thinks holds the number: another one is a 409 row_changed */
    expected_row?: number;
    /** That row's details as the dialog showed them: others are a 409 row_changed too (#548) */
    expected_row_details?: {
      fate: string;
      label: string | null;
      observed_sex: string | null;
      observed_color: string | null;
    };
    /** The number the dialog showed (paper: in the question about the row); another one is a 409 number_changed */
    expected_number?: string;
    /** The kits of the kullista the dialog told it marks as dead (#931) */
    mark_dead?: MarkDeadBody;
  },
  env: Mode,
): Promise<
  | {
      success: true;
      /** The server answered a known registration_key with the rabbit it made (200, not 201) */
      replayed: boolean;
      data: {
        individual: Record<string, unknown>;
        certificate: string | null;
        certificate_error: string | null;
        litter_full: boolean;
      };
    }
  | {
      success: false;
      error: string;
      errorTitle?: string;
      numberCheck?: NumberCheck;
      /** The HTTP status; none when no answer came (timeout, network) */
      errorStatus?: number;
      /** registration_key_reused: the number of the rabbit the key already made */
      errorNumber?: string;
      /** The field a refusal is about ("photo", "attested", "without_photo_reason") */
      errorField?: string;
      /** The kits too many in the kullista: sent back, they are marked as dead (#931) */
      markDead?: MarkDeadOffer | null;
    }
> {
  try {
    let status = 201;
    const result = await fetchApi<{
      individual: Record<string, unknown>;
      certificate: string | null;
      certificate_error: unknown;
      litter_full: boolean;
    }>("/v2/individual", {
      onStatus: (s) => (status = s),
      method: "POST",
      body: JSON.stringify(data),
      timeout: 60000, // signing the certificate follows the write
      expectedMode: env,
    });
    revalidatePath("/stamboken/min-besattning");
    return {
      success: true,
      replayed: status === 200,
      data: {
        ...result,
        certificate_error: problemText(result.certificate_error),
      },
    };
  } catch (e) {
    if (e instanceof ApiError) {
      return {
        success: false,
        error: e.detail,
        errorTitle: e.title,
        numberCheck: numberConflict(e),
        errorStatus: e.status,
        errorNumber:
          typeof e.extensions.number === "string"
            ? e.extensions.number
            : undefined,
        errorField:
          typeof e.extensions.field === "string"
            ? e.extensions.field
            : undefined,
        markDead: markDeadOf(e),
      };
    }
    console.error("registerIndividual failed:", e);
    return { success: false, error: "unexpected_error" };
  }
}

export interface IndividualNumberSuggestion {
  suggested: string | null;
  suggested_position: number | null;
  used_positions: number[];
  available_positions: number[];
  current_count: number;
  max_count: number;
  limited_by: "ceiling" | "litter_size";
  can_register: boolean;
  certified_count: number;
  certified_max_count: number | null;
  past_6w: boolean;
  can_issue_certificate: boolean;
  certificate_blocked_reason:
    | "litter_size6w_required"
    | "certificate_quota_exceeded"
    | null;
  /** The litter the number belongs to; null for a litter not created yet. */
  breeding_id: number | null;
  litter_number: number | null;
  /** The number the litter would get: it has none yet, and its first certificate gives it (#490). */
  litter_number_pending?: boolean;
  /** Lägg till kanin: the parents' open mating that will get the birth (#352). */
  open_mating?: { id: number; breed_date: string };
  /** Correction previews distinguish a fully occupied roster from a litter without rows. */
  has_roster?: boolean;
  /** Unregistered kullista rows that hold a number; `row` is the row's Nr */
  rows?: {
    /** The bunny id of the row */
    id: number;
    position: number;
    row: number;
    label: string | null;
    observed_sex: string | null;
    observed_color: string | null;
    fate: RosterBunny["fate"];
  }[];
}

export async function suggestIndividualNumber(
  litter: number | { mother: string; father: string; birth_date: string },
  /** Chosen in "Är det årets första kull?" (#513): the suggestion for that litter number */
  litterNumber?: number,
  individualId?: number,
): Promise<
  | { success: true; data: IndividualNumberSuggestion }
  | {
      success: false;
      error: string;
      errorTitle?: string;
      errorStatus?: number;
      openMating?: IndividualNumberSuggestion["open_mating"];
    }
> {
  const query =
    typeof litter === "number"
      ? new URLSearchParams({ breeding_id: String(litter) })
      : new URLSearchParams(litter);
  if (individualId != null) query.set("individual_id", String(individualId));
  if (litterNumber != null) query.set("litter_number", String(litterNumber));
  try {
    const result = await fetchApi<IndividualNumberSuggestion>(
      `/v2/individual/suggest-number?${query}`,
    );
    return { success: true, data: result };
  } catch (e) {
    if (e instanceof ApiError) {
      return {
        success: false,
        error: e.detail,
        errorTitle: e.title,
        errorStatus: e.status,
        openMating: e.extensions.open_mating as
          | IndividualNumberSuggestion["open_mating"]
          | undefined,
      };
    }
    console.error("suggestIndividualNumber failed:", e);
    return { success: false, error: "unexpected_error" };
  }
}

export interface LitterOrderConflict {
  breeding_id: number;
  current_litter_number: number | null; // null: a litter the renumber gives its first number
  suggested_litter_number: number;
  birth_date: string;
  mother?: string | null;
  father?: string | null;
  mother_name?: string | null;
  father_name?: string | null;
  affected_individuals?: string[];
  /** registered rabbits whose individual number changes */
  rabbits?: {
    number: string;
    new_number: string;
    digital: boolean;
    paper: boolean;
    sold: boolean;
  }[];
  /** unregistered kullista kits whose shown number changes */
  open_kits?: number;
}

export interface LitterOrderResult {
  consistent: boolean;
  conflicts: LitterOrderConflict[];
  digest: string;
  // with breedingId: the litter's own year, which the confirm renumbers
  year?: number;
  // whether this user may confirm the renumber (missing: yes)
  may_renumber?: boolean;
  // why not, when a rabbit of a genebank the user does not manage gets a new number (else: a manager may)
  renumber_info?: string;
}

// `allowGaps`: before a registration, the rule promotion applies, where a paper certificate's litter number may skip
// ahead (litter 6 after litter 1); without it, the renumber view's consecutive rule.
/**
 * The litter order of a herd's year. `breedingId`: the check before registering in that litter (#397): the server
 * decides whether it waits for a renumber, and then answers the renumber's own list.
 */
export async function checkLitterOrder(
  herd: string,
  year: number,
  allowGaps = false,
  breedingId?: number,
  include?: number,
): Promise<ActionResult<LitterOrderResult>> {
  try {
    const result = await fetchApi<LitterOrderResult>(
      `/v2/breeding/check-order?herd=${encodeURIComponent(herd)}&year=${year}${allowGaps ? "&allow_gaps=1" : ""}${breedingId != null ? `&breeding_id=${breedingId}` : ""}${include != null ? `&include=${include}` : ""}`,
    );
    return { success: true, data: result };
  } catch (e) {
    if (e instanceof ApiError) {
      return { success: false, error: e.detail };
    }
    return { success: false, error: "unexpected_error" };
  }
}

export type RenumberActionResult =
  | { success: true; data: { changes: Record<string, unknown>[] } }
  | {
      success: false;
      error: string;
      errorStatus?: number;
      errorTitle?: string;
    };

/** `expected`: the digest of the check-order list the dialog showed; another list is a 409 renumber_changed.
 *  `include`: a litter without a number that has rabbits, numbered too (#484 step 5). */
export async function renumberLitters(
  herdId: string,
  year: number,
  confirm: boolean,
  env: Mode,
  expected?: string,
  include?: number,
): Promise<RenumberActionResult> {
  try {
    const result = await fetchApi<{ changes: Record<string, unknown>[] }>(
      "/v2/breeding/renumber",
      {
        method: "POST",
        body: JSON.stringify({
          herd_id: herdId,
          year,
          confirm,
          expected,
          include,
        }),
        expectedMode: env,
      },
    );
    if (confirm) {
      revalidatePath("/stamboken/min-besattning");
    }
    return { success: true, data: result };
  } catch (e) {
    if (e instanceof ApiError) {
      return {
        success: false,
        error: e.detail,
        errorStatus: e.status,
        errorTitle: e.title,
      };
    }
    return { success: false, error: "unexpected_error" };
  }
}

// ── Litter roster (Phase 15) ─────────────────────────────────────────────────

export interface RosterBunny {
  id: number;
  breeding_id: number;
  slot_order: number;
  observed_sex: string | null;
  observed_color: string | null;
  color_note?: string | null;
  label: string | null;
  notes: string | null;
  fate:
    | "undecided"
    | "kept_unregistered"
    | "sold_unregistered"
    | "culled"
    | "died";
  provisional_number: string | null;
  individual: Record<string, unknown> | null;
}

// unlisted: the litter's rabbits without a roster row (migrated, or added with "Lägg till kanin")
export async function getLitterRoster(breedingId: number): Promise<
  ActionResult<RosterBunny[]> & {
    unlisted?: Record<string, unknown>[];
    full?: boolean;
  }
> {
  try {
    const result = await fetchApi<{
      roster: RosterBunny[];
      unlisted: Record<string, unknown>[];
      full?: boolean;
    }>(`/v2/breeding/${breedingId}/roster`);
    return {
      success: true,
      data: result.roster,
      unlisted: result.unlisted,
      full: !!result.full,
    };
  } catch (e) {
    if (e instanceof ApiError) {
      return { success: false, error: e.detail };
    }
    return { success: false, error: "unexpected_error" };
  }
}

export async function addBunnies(
  breedingId: number,
  env: Mode,
  count?: number,
  fields?: {
    observed_sex?: string;
    observed_color?: string;
    color_note?: string;
    label?: string;
    notes?: string;
  },
): Promise<ActionResult<RosterBunny[]> & { errorTitle?: string }> {
  try {
    const result = await fetchApi<{ bunnies: RosterBunny[] }>(
      `/v2/breeding/${breedingId}/bunnies`,
      {
        method: "POST",
        body: JSON.stringify({ count, ...fields }),
        expectedMode: env,
      },
    );
    revalidatePath("/stamboken/min-besattning");
    return { success: true, data: result.bunnies ?? [] };
  } catch (e) {
    if (e instanceof ApiError) {
      return { success: false, error: e.detail, errorTitle: e.title };
    }
    return { success: false, error: "unexpected_error" };
  }
}

export async function getAuditHistory(
  tableName: string,
  recordId: number,
): Promise<Pick<AuditLogResponse, "data" | "refs">> {
  try {
    return await fetchApi<AuditLogResponse>(
      `/audit-log/${tableName}/${recordId}`,
    );
  } catch {
    // 403 for non-managers — the history section simply stays hidden
    return { data: [] };
  }
}

export async function deleteBunny(
  bunnyId: number,
  env: Mode,
): Promise<ActionResult> {
  try {
    await fetchApi(`/v2/bunny/${bunnyId}`, {
      method: "DELETE",
      expectedMode: env,
    });
    revalidatePath("/stamboken/min-besattning");
    return { success: true, data: undefined };
  } catch (e) {
    if (e instanceof ApiError) {
      return { success: false, error: e.detail };
    }
    return { success: false, error: "unexpected_error" };
  }
}

export async function reorderRoster(
  breedingId: number,
  order: number[],
  env: Mode,
  /** The ids of the registered rows the client shows: another set is a 409 roster_changed */
  seenRegistered?: number[],
  /** Apply the order as sent: registered rows are not pinned (undo of a delete) */
  restore?: boolean,
): Promise<ActionResult<RosterBunny[] | null> & { errorTitle?: string }> {
  try {
    const result = await fetchApi<{ roster: RosterBunny[] }>(
      `/v2/breeding/${breedingId}/roster/reorder`,
      {
        method: "POST",
        body: JSON.stringify({
          order,
          seen_registered: seenRegistered,
          ...(restore ? { restore: true } : {}),
        }),
        expectedMode: env,
      },
    );
    return {
      success: true,
      data: Array.isArray(result?.roster) ? result.roster : null,
    };
  } catch (e) {
    if (e instanceof ApiError) {
      return { success: false, error: e.detail, errorTitle: e.title };
    }
    return { success: false, error: "unexpected_error" };
  }
}

export async function patchBunny(
  bunnyId: number,
  fields: {
    observed_sex?: string | null;
    observed_color?: string | null;
    color_note?: string | null;
    label?: string | null;
    notes?: string | null;
    slot_order?: number;
    fate?:
      | "undecided"
      | "kept_unregistered"
      | "sold_unregistered"
      | "culled"
      | "died";
  },
  env: Mode,
): Promise<ActionResult<Record<string, unknown>> & { errorTitle?: string }> {
  try {
    const result = await fetchApi<Record<string, unknown>>(
      `/v2/bunny/${bunnyId}`,
      {
        method: "PATCH",
        body: JSON.stringify(fields),
        expectedMode: env,
      },
    );
    revalidatePath("/stamboken/min-besattning");
    return { success: true, data: result };
  } catch (e) {
    if (e instanceof ApiError) {
      return { success: false, error: e.detail, errorTitle: e.title };
    }
    return { success: false, error: "unexpected_error" };
  }
}

export interface PromotePayload {
  /** The number the dialog showed: the server refuses (number_changed) if the row's number moved */
  expected_number?: string | null;
  certificate_type: "paper" | "digital";
  paper_certificate?: string;
  paper_number?: string;
  resolution?: NumberResolution;
  litter_size?: number;
  litter_size6w?: number;
  /** Chosen in "Är det årets första kull?" (#513), for a digital certificate */
  litter_number?: number;
  registration_key?: string;
  photo_item_id?: number;
  attested?: boolean;
  photo_note?: string;
  mark_dead?: MarkDeadBody;
  sex?: string;
  name?: string;
  color?: string;
  color_note?: string;
  eye_color?: string;
  claw_color?: string;
  belly_color?: string;
  hair_notes?: string;
  rex?: boolean;
}

export interface PromoteResult {
  individual: Record<string, unknown>;
  certificate: string | null;
  certificate_error: string | null;
}

export type PromoteActionResult =
  | { success: true; replayed: boolean; data: PromoteResult }
  | {
      success: false;
      error: string;
      errorTitle?: string;
      numberCheck?: NumberCheck;
      errorStatus?: number;
      errorNumber?: string;
      errorField?: string;
      markDead?: MarkDeadOffer | null;
    };

export async function promoteBunny(
  bunnyId: number,
  payload: PromotePayload,
  env: Mode,
): Promise<PromoteActionResult> {
  try {
    let status = 201;
    const resp = await fetchApi<{
      individual: Record<string, unknown>;
      certificate: string | null;
      certificate_error: unknown;
    }>(`/v2/bunny/${bunnyId}/promote`, {
      onStatus: (s) => (status = s),
      method: "POST",
      body: JSON.stringify(payload),
      timeout: 60000, // signing the certificate follows the write
      expectedMode: env,
    });
    revalidatePath("/stamboken/min-besattning");
    return {
      success: true,
      replayed: status === 200,
      data: {
        individual: resp.individual,
        certificate: resp.certificate,
        certificate_error: problemText(resp.certificate_error),
      },
    };
  } catch (e) {
    if (e instanceof ApiError) {
      return {
        success: false,
        error: e.detail,
        errorTitle: e.title,
        numberCheck: numberConflict(e),
        errorStatus: e.status,
        errorNumber:
          typeof e.extensions.number === "string"
            ? e.extensions.number
            : undefined,
        errorField:
          typeof e.extensions.field === "string"
            ? e.extensions.field
            : undefined,
        markDead: markDeadOf(e),
      };
    }
    return { success: false, error: "unexpected_error" };
  }
}

export interface ColorOption {
  id: number;
  name: string;
  comment: string | null;
}

export async function getColors(): Promise<Record<
  string,
  ColorOption[]
> | null> {
  try {
    return await fetchApi<Record<string, ColorOption[]>>("/colors");
  } catch {
    return null;
  }
}

export async function unpromoteBunny(
  bunnyId: number,
  env: Mode,
): Promise<ActionResult> {
  try {
    await fetchApi(`/v2/bunny/${bunnyId}/unpromote`, {
      method: "POST",
      expectedMode: env,
    });
    revalidatePath("/stamboken/min-besattning");
    return { success: true, data: undefined };
  } catch (e) {
    if (e instanceof ApiError) {
      return { success: false, error: e.detail };
    }
    return { success: false, error: "unexpected_error" };
  }
}

// #374: a buyer asks the herd holding a rabbit to sell it to the buyer's herd; the seller answers.
export interface SaleRequest {
  id: number;
  number: string;
  name: string | null;
  /** Null: the queue's handler asked without one, and the seller gives it (#761). */
  sale_date: string | null;
  state: "vantar" | "godkand" | "avvisad";
  reason: string | null;
  /** The other party's herd: the buyer's for the seller, the seller's for the buyer */
  herd: string;
  /** The buyer herd's main member, shown to the seller only */
  holder_name: string | null;
  created_at: string;
  /** It waits for genbanksansvarig, who may answer in the seller's place (#374) */
  escalated: boolean;
}

export interface SaleRequests {
  to_answer: SaleRequest[];
  sent: SaleRequest[];
}

export interface SaleRabbit {
  number: string;
  name: string | null;
  herd: string;
}

async function saleRequestCall<T>(
  path: string,
  init: { method?: string; body?: unknown },
  env: Mode,
): Promise<ActionResult<T> & { field?: string }> {
  try {
    const data = await fetchApi<T>(`/v2/forsaljningsbegaran${path}`, {
      method: init.method,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      expectedMode: env,
    });
    if (init.method === "POST") revalidatePath("/stamboken/min-besattning");
    return { success: true, data };
  } catch (e) {
    if (e instanceof ApiError) {
      const field = e.extensions.field;
      return {
        success: false,
        error: e.detail,
        status: e.status,
        ...(typeof field === "string" ? { field } : {}),
      };
    }
    console.error("saleRequest failed:", path, e);
    return { success: false, error: "Det gick inte just nu. Försök igen." };
  }
}

export async function findSaleRabbit(herd: string, number: string, env: Mode) {
  const query = new URLSearchParams({ herd, number });
  return saleRequestCall<SaleRabbit>(`/kanin?${query}`, {}, env);
}

export async function sendSaleRequest(
  herd: string,
  number: string,
  seller: string, // the herd the buyer was shown: a different holder by now is refused
  saleDate: string,
  env: Mode,
) {
  return saleRequestCall<{ id: number; escalated: boolean }>(
    "",
    { method: "POST", body: { herd, number, seller, sale_date: saleDate } },
    env,
  );
}

// `manager`: the queue's answer in the seller's place, also by a genbanksansvarig holding the seller herd (#542)
export async function approveSaleRequest(
  id: number,
  saleDate: string,
  env: Mode,
  manager = false,
) {
  return saleRequestCall<{ state: string }>(
    `/${id}/godkann`,
    { method: "POST", body: { sale_date: saleDate, manager } },
    env,
  );
}

export async function rejectSaleRequest(
  id: number,
  reason: string,
  env: Mode,
  manager = false,
) {
  return saleRequestCall<{ state: string }>(
    `/${id}/avvisa`,
    { method: "POST", body: { reason, manager } },
    env,
  );
}

export async function retractSaleRequest(id: number, env: Mode) {
  return saleRequestCall<{ state: string }>(
    `/${id}/dra-tillbaka`,
    { method: "POST", body: {} },
    env,
  );
}

// ── Renumber explanation and help (#484 step 4) ─────────────────────────────

export interface RenumberExplanationLitter {
  breeding_id: number | null;
  current_litter_number: number | null;
  suggested_litter_number: number;
  birth_date: string;
  mother: string | null;
  mother_name?: string | null;
  father: string | null;
  father_name?: string | null;
  rabbits: {
    number: string;
    new_number: string;
    digital: boolean;
    paper: boolean;
    sold: boolean;
  }[];
  open_kits: number;
  affected_individuals: number;
}

export type RenumberExplanation =
  | { blocked: false }
  | {
      blocked: true;
      title: string;
      why: string;
      litters: RenumberExplanationLitter[];
      summary: string;
      taken: string[];
      /** The litter's parents by number */
      mother: string | null;
      father: string | null;
      manager: boolean;
      may_renumber: boolean;
      /** Why not, when a rabbit of a genebank the user does not manage gets a new number: the admin does it */
      renumber_info?: string;
      link: // include: a litter without a number that Numrera om takes along (#484 step 5)
      | { herd: string; year: number; renumber: true; include?: number }
        // Hela kullen: the litter's new date is changed in its card first, then Numrera om
        | {
            herd: string;
            year: number;
            breeding: number;
            from_date: string;
            birth_date: string;
          }
        | {
            herd: string;
            year: number;
            mother: number | null;
            father: number | null;
            birth_date: string;
            litter_size: number | null;
            mating: number | null;
          };
    };

/** The litter whose registration waits for a renumber: an existing one (`breedingId`) or one to create. */
export interface RenumberLitterRef {
  herd: string;
  birthDate: string;
  breedingId?: number | null;
  mother?: string | null;
  father?: string | null;
  litterSize?: number | null;
}

export async function getRenumberExplanation(
  l: RenumberLitterRef,
): Promise<ActionResult<RenumberExplanation>> {
  const q = new URLSearchParams({ herd: l.herd, birth_date: l.birthDate });
  if (l.breedingId != null) q.set("breeding_id", String(l.breedingId));
  else {
    if (l.mother) q.set("mother", l.mother);
    if (l.father) q.set("father", l.father);
    if (l.litterSize != null) q.set("litter_size", String(l.litterSize));
  }
  try {
    const data = await fetchApi<RenumberExplanation>(
      `/v2/breeding/renumber-explanation?${q}`,
    );
    return { success: true, data };
  } catch (e) {
    if (e instanceof ApiError) {
      return { success: false, error: e.detail, status: e.status };
    }
    return { success: false, error: "unexpected_error" };
  }
}

/** The number a rabbit has now (the renumber may have changed it); 404 when not visible. */
export async function getIndividualNumber(
  id: number,
): Promise<ActionResult<{ id: number; number: string; name: string | null }>> {
  if (!Number.isSafeInteger(id) || id < 1)
    return { success: false, error: "invalid_id" };
  try {
    const data = await fetchApi<{
      id: number;
      number: string;
      name: string | null;
    }>(`/v2/individual/${id}/nummer`);
    return { success: true, data };
  } catch (e) {
    if (e instanceof ApiError) {
      return { success: false, error: e.detail, status: e.status };
    }
    return { success: false, error: "unexpected_error" };
  }
}

/** "Få hjälp" at a registration: an inbox item for the genebank's manager (the user gets a receipt mail). */
export async function askRegistrationHelp(
  body: {
    herd: string;
    birth_date: string;
    mother?: string | null;
    father?: string | null;
    text?: string;
  },
  env: Mode,
): Promise<
  | { ok: true; data: { id: number } }
  | {
      ok: false;
      problem: { status: number; title: string; detail: string };
    }
> {
  try {
    const data = await fetchApi<{ id: number }>("/v2/individual/hjalp", {
      method: "POST",
      body: JSON.stringify(body),
      expectedMode: env,
    });
    return { ok: true, data };
  } catch (e) {
    if (e instanceof ApiError) {
      return {
        ok: false,
        problem: { status: e.status, title: e.title, detail: e.detail },
      };
    }
    return {
      ok: false,
      problem: {
        status: 502,
        title: "Bad Gateway",
        detail: "Det gick inte att nå servern. Försök igen.",
      },
    };
  }
}
