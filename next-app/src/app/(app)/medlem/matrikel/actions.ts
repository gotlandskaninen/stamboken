"use server";

import { revalidatePath } from "next/cache";
import { fetchApi } from "@/lib/api";
import type { Mode } from "@/lib/mode";
import type { MembershipStatus } from "@/lib/membershipStatus";
import type {
  BillingAddress,
  HerdLinkConfirmation,
  Organization,
  PendingApplication,
} from "./types";

export type ActionResult = { ok: true } | { ok: false; error: string };

export type AddPersonResult =
  | { ok: true; duplicateContactEmail: boolean }
  | { ok: false; error: string };

export type MembershipPatch = Partial<BillingAddress & Organization> & {
  membership_status?: MembershipStatus;
  member_number?: number;
  address?: string | null;
  postal_code?: string | null;
  city?: string | null;
  payment_note?: string | null;
  notes?: string | null;
};

export type PersonInput = {
  first_name: string;
  last_name: string;
  email?: string | null;
  phone?: string | null;
  role?: string;
};

export type MembershipCreateInput = Partial<Organization> & {
  first_name: string;
  last_name: string;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  postal_code?: string | null;
  city?: string | null;
  membership_status?: MembershipStatus;
  allocate?: boolean;
};

function extractError(err: unknown): string {
  if (err && typeof err === "object" && "detail" in err) {
    return String((err as { detail: unknown }).detail);
  }
  return err instanceof Error ? err.message : "Ett fel uppstod.";
}

function revalidateMatrikel(membershipId: number) {
  revalidatePath(`/medlem/matrikel/${membershipId}`);
  revalidatePath("/medlem/matrikel");
}

const JSON_HEADERS = { "Content-Type": "application/json" };

/** For the warning in Nytt medlemskap (#362). null: they could not be read. */
export async function getPendingApplications(): Promise<
  PendingApplication[] | null
> {
  try {
    const { items } = await fetchApi<{ items: PendingApplication[] }>(
      "/v2/member-applications?status=pending",
    );
    return items.map(({ id, first_name, last_name, email, created_at }) => ({
      id,
      first_name,
      last_name,
      email,
      created_at,
    }));
  } catch {
    return null;
  }
}

export async function updateMembership(
  id: number,
  patch: MembershipPatch,
  env: Mode,
): Promise<ActionResult> {
  try {
    await fetchApi(`/v2/memberships/${id}`, {
      method: "PATCH",
      expectedMode: env,
      body: JSON.stringify(patch),
      headers: JSON_HEADERS,
    });
    revalidateMatrikel(id);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: extractError(err) };
  }
}

export async function createMembership(
  input: MembershipCreateInput,
  env: Mode,
): Promise<ActionResult & { id?: number }> {
  try {
    const data = await fetchApi<{ id: number }>("/v2/memberships", {
      method: "POST",
      expectedMode: env,
      body: JSON.stringify(input),
      headers: JSON_HEADERS,
    });
    revalidatePath("/medlem/matrikel");
    return { ok: true, id: data.id };
  } catch (err) {
    return { ok: false, error: extractError(err) };
  }
}

export async function retireMembership(
  id: number,
  env: Mode,
): Promise<ActionResult> {
  try {
    await fetchApi(`/v2/memberships/${id}`, {
      method: "DELETE",
      expectedMode: env,
    });
    revalidateMatrikel(id);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: extractError(err) };
  }
}

export async function addPerson(
  membershipId: number,
  person: PersonInput,
  env: Mode,
): Promise<AddPersonResult> {
  try {
    const data = await fetchApi<{ duplicate_contact_email?: boolean }>(
      `/v2/memberships/${membershipId}/persons`,
      {
        method: "POST",
        expectedMode: env,
        body: JSON.stringify(person),
        headers: JSON_HEADERS,
      },
    );
    revalidateMatrikel(membershipId);
    return {
      ok: true,
      duplicateContactEmail: Boolean(data?.duplicate_contact_email),
    };
  } catch (err) {
    return { ok: false, error: extractError(err) };
  }
}

export async function updatePerson(
  membershipId: number,
  personId: number,
  patch: Partial<PersonInput>,
  env: Mode,
): Promise<ActionResult> {
  try {
    await fetchApi(`/v2/persons/${personId}`, {
      method: "PATCH",
      expectedMode: env,
      body: JSON.stringify(patch),
      headers: JSON_HEADERS,
    });
    revalidateMatrikel(membershipId);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: extractError(err) };
  }
}

export async function removePerson(
  membershipId: number,
  personId: number,
  env: Mode,
): Promise<ActionResult> {
  try {
    await fetchApi(`/v2/persons/${personId}`, {
      method: "DELETE",
      expectedMode: env,
    });
    revalidateMatrikel(membershipId);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: extractError(err) };
  }
}

export async function reactivatePerson(
  membershipId: number,
  personId: number,
  env: Mode,
): Promise<ActionResult> {
  try {
    await fetchApi(`/v2/persons/${personId}/reactivate`, {
      method: "POST",
      expectedMode: env,
    });
    revalidateMatrikel(membershipId);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: extractError(err) };
  }
}

export async function anonymizePerson(
  membershipId: number,
  personId: number,
  env: Mode,
): Promise<ActionResult> {
  try {
    await fetchApi(`/v2/persons/${personId}/anonymize`, {
      method: "POST",
      expectedMode: env,
    });
    revalidateMatrikel(membershipId);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: extractError(err) };
  }
}

export async function setMainMember(
  membershipId: number,
  personId: number,
  env: Mode,
): Promise<ActionResult> {
  try {
    await fetchApi(`/v2/memberships/${membershipId}/main-member`, {
      method: "POST",
      expectedMode: env,
      body: JSON.stringify({ person_id: personId }),
      headers: JSON_HEADERS,
    });
    revalidateMatrikel(membershipId);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: extractError(err) };
  }
}

export async function createGrant(
  membershipId: number,
  personId: number,
  grant: { herd_id: number; valid_until?: string },
  env: Mode,
): Promise<ActionResult> {
  try {
    await fetchApi(`/v2/persons/${personId}/grants`, {
      method: "POST",
      expectedMode: env,
      body: JSON.stringify(grant),
      headers: JSON_HEADERS,
    });
    revalidateMatrikel(membershipId);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: extractError(err) };
  }
}

export async function renewGrant(
  membershipId: number,
  grantId: number,
  env: Mode,
): Promise<ActionResult> {
  try {
    await fetchApi(`/v2/grants/${grantId}/renew`, {
      method: "POST",
      expectedMode: env,
    });
    revalidateMatrikel(membershipId);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: extractError(err) };
  }
}

export async function revokeGrant(
  membershipId: number,
  grantId: number,
  env: Mode,
): Promise<ActionResult> {
  try {
    await fetchApi(`/v2/grants/${grantId}`, {
      method: "DELETE",
      expectedMode: env,
    });
    revalidateMatrikel(membershipId);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: extractError(err) };
  }
}

export type LinkResult =
  | { ok: true }
  | {
      ok: false;
      confirmRequired: {
        conveysHerds: { id: number; herd: string; herd_name: string | null }[];
      };
    }
  | { ok: false; error: string };

export async function linkPersonUser(
  membershipId: number,
  personId: number,
  userId: number,
  env: Mode,
  confirmedHerdIds?: number[],
): Promise<LinkResult> {
  const body = confirmedHerdIds
    ? { user_id: userId, confirm: true, confirmed_herd_ids: confirmedHerdIds }
    : { user_id: userId };
  try {
    await fetchApi(`/v2/persons/${personId}/link-user`, {
      method: "POST",
      expectedMode: env,
      body: JSON.stringify(body),
      headers: JSON_HEADERS,
    });
    revalidateMatrikel(membershipId);
    return { ok: true };
  } catch (err) {
    // Structural check, not instanceof: the vitest mock of @/lib/api rejects a
    // plain Error carrying type/extensions, and a real ApiError has the same shape.
    const problem = err as {
      type?: unknown;
      extensions?: { conveys_herds?: unknown };
    };
    if (problem?.type === "confirm-required") {
      const raw = problem.extensions?.conveys_herds;
      const herds = (Array.isArray(raw) ? raw : []).filter(
        (h): h is { id: number; herd: string; herd_name: string | null } =>
          !!h && typeof h.id === "number" && typeof h.herd === "string",
      );
      return { ok: false, confirmRequired: { conveysHerds: herds } };
    }
    return { ok: false, error: extractError(err) };
  }
}

export async function unlinkPersonUser(
  membershipId: number,
  personId: number,
  env: Mode,
): Promise<ActionResult> {
  try {
    await fetchApi(`/v2/persons/${personId}/link-user`, {
      method: "DELETE",
      expectedMode: env,
    });
    revalidateMatrikel(membershipId);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: extractError(err) };
  }
}

export type HerdLinkResult =
  | { ok: true }
  | { ok: false; error: string; resetSelection: boolean }
  | { ok: false; confirmRequired: HerdLinkConfirmation };

export type NewHerdInput = {
  genebank_id: number;
  herd_number: string;
  herd_name: string | null;
  start_date: string | null;
};

/** A 409 confirm-required carries the preview to confirm; anything else is an error. */
function herdLinkProblem(err: unknown): HerdLinkResult {
  const problem = err as {
    status?: number;
    type?: string;
    extensions?: Partial<HerdLinkConfirmation>;
  };
  const data = problem?.extensions;
  if (
    problem?.status === 409 &&
    problem.type === "confirm-required" &&
    data?.preview &&
    typeof data.confirm_token === "string"
  ) {
    return {
      ok: false,
      confirmRequired: {
        preview: data.preview,
        confirm_token: data.confirm_token,
      },
    };
  }
  return {
    ok: false,
    error: extractError(err),
    resetSelection:
      problem?.status === 404 ||
      (problem?.status === 409 && problem.type === "herd-unavailable"),
  };
}

export async function linkMembershipHerd(
  membershipId: number,
  herdId: number,
  env: Mode,
  confirmToken?: string,
): Promise<HerdLinkResult> {
  try {
    await fetchApi(`/v2/memberships/${membershipId}/herds`, {
      method: "POST",
      expectedMode: env,
      body: JSON.stringify({ herd_id: herdId, confirm_token: confirmToken }),
      headers: JSON_HEADERS,
    });
    revalidateMatrikel(membershipId);
    return { ok: true };
  } catch (err) {
    return herdLinkProblem(err);
  }
}

/** A new herd linked to the membership: the same preview and confirmation as a link, and nothing is saved before. */
export async function createMembershipHerd(
  membershipId: number,
  herd: NewHerdInput,
  env: Mode,
  confirmToken?: string,
): Promise<HerdLinkResult> {
  try {
    await fetchApi(`/v2/memberships/${membershipId}/new-herd`, {
      method: "POST",
      expectedMode: env,
      body: JSON.stringify({ ...herd, confirm_token: confirmToken }),
      headers: JSON_HEADERS,
    });
    revalidateMatrikel(membershipId);
    return { ok: true };
  } catch (err) {
    // A retry after a lost answer: the herd is already here, so the page must show it.
    const linkedHere = (err as { extensions?: { linked_here?: boolean } })
      ?.extensions?.linked_here;
    if (linkedHere) revalidateMatrikel(membershipId);
    return herdLinkProblem(err);
  }
}
