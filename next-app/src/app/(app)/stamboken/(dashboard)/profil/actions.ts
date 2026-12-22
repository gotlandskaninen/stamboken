"use server";

import { revalidatePath } from "next/cache";
import { fetchApi, ApiError } from "@/lib/api";
import type { Mode } from "@/lib/mode";
import {
  contactOf,
  type Consent,
  type Contact,
  type ContactPatch,
  type Me,
} from "./types";

// Legacy /api/profile returns 200 {"status": "error"} on failures —
// no proper HTTP status codes. Must check response body.
interface ProfileResponse {
  status: string;
  message?: string;
}

export async function updateProfilePicture(formData: FormData, env: Mode) {
  try {
    const result = await fetchApi<ProfileResponse>("/profile", {
      method: "PATCH",
      body: formData,
      expectedMode: env,
    });
    if (result.status === "error") {
      return {
        success: false as const,
        error: result.message || "Upload failed",
      };
    }
    revalidatePath("/stamboken/profil");
    return { success: true as const };
  } catch (e) {
    if (e instanceof ApiError) {
      return { success: false as const, error: e.detail };
    }
    console.error("updateProfilePicture failed:", e);
    return { success: false as const, error: "unexpected_error" };
  }
}

export async function updateSettings(
  data: { use_google_picture: boolean },
  env: Mode,
) {
  try {
    const result = await fetchApi<ProfileResponse>("/profile", {
      method: "PATCH",
      body: JSON.stringify(data),
      expectedMode: env,
    });
    if (result.status === "error") {
      return {
        success: false as const,
        error: result.message || "Update failed",
      };
    }
    revalidatePath("/stamboken/profil");
    return { success: true as const };
  } catch (e) {
    if (e instanceof ApiError) {
      return { success: false as const, error: e.detail };
    }
    console.error("updateSettings failed:", e);
    return { success: false as const, error: "unexpected_error" };
  }
}

// --- Medlemskap self-service (ported from the deleted member profile actions, Phase 19) ---

type Result = { ok: true } | { ok: false; error: string };

// The merged row the backend wrote under the membership lock — the client
// re-bases its next partial update on it.
type ConsentResult =
  | { ok: true; consent: Consent; answered: boolean }
  | { ok: false; error: string };

type AddPersonResult =
  | { ok: true; duplicateEmail: boolean }
  | { ok: false; error: string };

// A new e-mail address is not saved by the PATCH: the API sends a code to it
// (codeSent), and verifyEmailCode makes the change. The test environment
// refuses the change and saves the rest (emailRefused). `contact` is the row as
// saved: the client re-bases its next partial update on it. `nothingSaved`: the
// API refused the PATCH; otherwise the row may be saved although the answer failed.
type ContactResult =
  | { ok: true; contact: Contact; codeSent: boolean; emailRefused?: string }
  | { ok: false; error: string; nothingSaved?: boolean };

export async function updateContact(
  patch: ContactPatch,
  env: Mode,
): Promise<ContactResult> {
  try {
    const me = await fetchApi<
      Me & { email_code_sent: boolean; email_refused?: string }
    >("/v2/members/me/contact", {
      expectedMode: env,
      method: "PATCH",
      body: JSON.stringify(patch),
      headers: { "Content-Type": "application/json" },
    });
    revalidatePath("/stamboken/profil");
    return {
      ok: true,
      contact: contactOf(me),
      codeSent: me.email_code_sent,
      emailRefused: me.email_refused,
    };
  } catch (err) {
    const status = (err as { status?: number } | null)?.status ?? 500;
    return {
      ok: false,
      error: describe(err),
      // 408 is fetchApi's own timeout. The API's 503 (no codes now) rolls back.
      nothingSaved: (status < 500 && status !== 408) || status === 503,
    };
  }
}

// Avbryt: the session's pending code stops working on the server too.
export async function cancelEmailCode(env: Mode): Promise<Result> {
  try {
    await fetchApi("/v2/members/me/contact/kod", {
      method: "DELETE",
      expectedMode: env,
    });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: describe(err) };
  }
}

// The change ends every session of the account, this one too: no revalidate,
// the form asks the member to sign in again.
export async function verifyEmailCode(
  code: string,
  env: Mode,
): Promise<Result> {
  try {
    await fetchApi("/v2/members/me/contact/verifiera", {
      expectedMode: env,
      method: "POST",
      body: JSON.stringify({ code }),
      headers: { "Content-Type": "application/json" },
    });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: describe(err) };
  }
}

export async function updateConsent(
  consent: Partial<Consent> & { text_version: string },
  env: Mode,
): Promise<ConsentResult> {
  try {
    const me = await fetchApi<{
      publication_consent: Consent;
      consent_answered: boolean;
    }>("/v2/members/me/consent", {
      method: "PATCH",
      body: JSON.stringify(consent),
      expectedMode: env,
      headers: { "Content-Type": "application/json" },
    });
    revalidatePath("/stamboken/profil");
    return {
      ok: true,
      consent: me.publication_consent,
      answered: me.consent_answered,
    };
  } catch (err) {
    return { ok: false, error: describe(err) };
  }
}

export async function addMyPerson(
  input: {
    first_name: string;
    last_name: string;
    email?: string;
    phone?: string;
    role: "familjemedlem" | "skotare";
  },
  env: Mode,
): Promise<AddPersonResult> {
  try {
    const data = await fetchApi<{ duplicate_contact_email?: boolean }>(
      "/v2/my-membership/persons",
      {
        method: "POST",
        body: JSON.stringify(input),
        expectedMode: env,
        headers: { "Content-Type": "application/json" },
      },
    );
    revalidatePath("/stamboken/profil");
    return { ok: true, duplicateEmail: !!data?.duplicate_contact_email };
  } catch (err) {
    return { ok: false, error: describe(err) };
  }
}

export async function removeMyPerson(
  personId: number,
  env: Mode,
): Promise<Result> {
  try {
    await fetchApi(`/v2/my-membership/persons/${personId}`, {
      method: "DELETE",
      expectedMode: env,
    });
    revalidatePath("/stamboken/profil");
    return { ok: true };
  } catch (err) {
    return { ok: false, error: describe(err) };
  }
}

export async function createMyGrant(
  personId: number,
  herdId: number,
  env: Mode,
): Promise<Result> {
  try {
    await fetchApi(`/v2/my-membership/persons/${personId}/grants`, {
      method: "POST",
      body: JSON.stringify({ herd_id: herdId }),
      expectedMode: env,
      headers: { "Content-Type": "application/json" },
    });
    revalidatePath("/stamboken/profil");
    return { ok: true };
  } catch (err) {
    return { ok: false, error: describe(err) };
  }
}

export async function renewMyGrant(
  grantId: number,
  env: Mode,
): Promise<Result> {
  try {
    await fetchApi(`/v2/my-membership/grants/${grantId}/renew`, {
      method: "POST",
      expectedMode: env,
    });
    revalidatePath("/stamboken/profil");
    return { ok: true };
  } catch (err) {
    return { ok: false, error: describe(err) };
  }
}

export async function revokeMyGrant(
  grantId: number,
  env: Mode,
): Promise<Result> {
  try {
    await fetchApi(`/v2/my-membership/grants/${grantId}`, {
      method: "DELETE",
      expectedMode: env,
    });
    revalidatePath("/stamboken/profil");
    return { ok: true };
  } catch (err) {
    return { ok: false, error: describe(err) };
  }
}

function describe(err: unknown): string {
  if (err && typeof err === "object" && "detail" in err) {
    return String((err as { detail: unknown }).detail);
  }
  return "Kunde inte spara.";
}

export async function setNameOnCheckPage(
  show: boolean,
): Promise<{ ok: true; show: boolean | null } | { ok: false; error: string }> {
  try {
    const res = await fetchApi<{ show: boolean | null }>(
      "/v2/certificates/check-page-name",
      // The QR page reads production: the choice is always saved there, also from the demo.
      { method: "PUT", body: JSON.stringify({ show }), forceProd: true },
    );
    revalidatePath("/stamboken", "layout"); // the issue dialogs' hint reads the choice from the layout
    return { ok: true, show: res.show };
  } catch (e) {
    if (e instanceof ApiError) return { ok: false, error: e.detail };
    throw e;
  }
}

export async function setContactOnBevis(
  show: boolean,
  saljare: number,
): Promise<{ ok: true; show: boolean | null } | { ok: false; error: string }> {
  try {
    const res = await fetchApi<{ show: boolean | null }>(
      "/v2/forsaljningsbevis/kontakt",
      // The certificate is printed from production: the choice is saved there, also from the demo.
      // saljare: the account the page showed; refused after a change of login in another tab
      {
        method: "PUT",
        body: JSON.stringify({ show, saljare }),
        forceProd: true,
      },
    );
    revalidatePath("/stamboken/profil");
    return { ok: true, show: res.show };
  } catch (e) {
    if (e instanceof ApiError) return { ok: false, error: e.detail };
    throw e;
  }
}

/** The main member's choice to let the household's family members print its contact on sales certificates. */
export async function setFamilyContactOnBevis(
  familj: boolean,
  saljare: number,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await fetchApi("/v2/forsaljningsbevis/kontakt", {
      method: "PUT",
      body: JSON.stringify({ familj, saljare }),
      forceProd: true,
    });
    revalidatePath("/stamboken/profil");
    return { ok: true };
  } catch (e) {
    if (e instanceof ApiError) return { ok: false, error: e.detail };
    throw e;
  }
}
