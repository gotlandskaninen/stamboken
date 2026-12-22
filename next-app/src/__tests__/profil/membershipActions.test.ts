import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock next/cache
vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

// Mock @/lib/api (actions only import fetchApi)
vi.mock("@/lib/api", () => ({
  fetchApi: vi.fn(),
}));

// Mock next/headers (defensive, matches profil/actions.test.ts precedent)
vi.mock("next/headers", () => ({
  cookies: vi.fn(() => ({
    getAll: () => [{ name: "session", value: "test-session" }],
    get: () => ({ name: "session", value: "test-session" }),
  })),
  headers: vi.fn(() => ({
    get: () => null,
  })),
}));

import { revalidatePath } from "next/cache";
import { fetchApi } from "@/lib/api";
import {
  addMyPerson,
  cancelEmailCode,
  createMyGrant,
  removeMyPerson,
  renewMyGrant,
  revokeMyGrant,
  updateConsent,
  updateContact,
  verifyEmailCode,
} from "@/app/(app)/stamboken/(dashboard)/profil/actions";

// PATCH /v2/members/me/contact answers with the whole /me row.
const me = {
  phone: "070",
  email: "a@b.example.com",
  membership: { address: null, postal_code: "623 55", city: "Visby" },
  email_code_sent: false,
};
const contact = {
  phone: "070",
  email: "a@b.example.com",
  address: "",
  postal_code: "623 55",
  city: "Visby",
};

const apiError = (detail: string) =>
  Object.assign(new Error(detail), { detail });

describe("my-membership actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("addMyPerson POSTs the person and surfaces the duplicate-email flag", async () => {
    vi.mocked(fetchApi).mockResolvedValue({
      id: 7,
      duplicate_contact_email: true,
    });
    const input = {
      first_name: "Kim",
      last_name: "Karlsson",
      email: "kim@example.com",
      role: "familjemedlem" as const,
    };
    const result = await addMyPerson(input, "prod");
    expect(result).toEqual({ ok: true, duplicateEmail: true });
    expect(fetchApi).toHaveBeenCalledWith("/v2/my-membership/persons", {
      method: "POST",
      expectedMode: "prod",
      body: JSON.stringify(input),
      headers: { "Content-Type": "application/json" },
    });
    expect(revalidatePath).toHaveBeenCalledWith("/stamboken/profil");
  });

  it("addMyPerson returns duplicateEmail=false when the flag is absent", async () => {
    vi.mocked(fetchApi).mockResolvedValue({ id: 8 });
    const result = await addMyPerson(
      {
        first_name: "Sam",
        last_name: "Svensson",
        role: "skotare",
      },
      "prod",
    );
    expect(result).toEqual({ ok: true, duplicateEmail: false });
  });

  it("addMyPerson returns the RFC 9457 detail on failure", async () => {
    vi.mocked(fetchApi).mockRejectedValue(
      apiError("Endast huvudmedlem får hantera personer."),
    );
    const result = await addMyPerson(
      {
        first_name: "A",
        last_name: "B",
        role: "skotare",
      },
      "prod",
    );
    expect(result).toEqual({
      ok: false,
      error: "Endast huvudmedlem får hantera personer.",
    });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("removeMyPerson DELETEs the person and revalidates", async () => {
    vi.mocked(fetchApi).mockResolvedValue(undefined);
    const result = await removeMyPerson(5, "prod");
    expect(result).toEqual({ ok: true });
    expect(fetchApi).toHaveBeenCalledWith("/v2/my-membership/persons/5", {
      method: "DELETE",
      expectedMode: "prod",
    });
    expect(revalidatePath).toHaveBeenCalledWith("/stamboken/profil");
  });

  it("createMyGrant POSTs herd_id to the person's grants endpoint", async () => {
    vi.mocked(fetchApi).mockResolvedValue({ id: 9 });
    const result = await createMyGrant(5, 3, "prod");
    expect(result).toEqual({ ok: true });
    expect(fetchApi).toHaveBeenCalledWith(
      "/v2/my-membership/persons/5/grants",
      {
        method: "POST",
        expectedMode: "prod",
        body: JSON.stringify({ herd_id: 3 }),
        headers: { "Content-Type": "application/json" },
      },
    );
    expect(revalidatePath).toHaveBeenCalledWith("/stamboken/profil");
  });

  it("renewMyGrant POSTs to the renew endpoint", async () => {
    vi.mocked(fetchApi).mockResolvedValue({ id: 9 });
    const result = await renewMyGrant(9, "prod");
    expect(result).toEqual({ ok: true });
    expect(fetchApi).toHaveBeenCalledWith("/v2/my-membership/grants/9/renew", {
      method: "POST",
      expectedMode: "prod",
    });
  });

  it("revokeMyGrant DELETEs the grant", async () => {
    vi.mocked(fetchApi).mockResolvedValue(undefined);
    const result = await revokeMyGrant(9, "prod");
    expect(result).toEqual({ ok: true });
    expect(fetchApi).toHaveBeenCalledWith("/v2/my-membership/grants/9", {
      method: "DELETE",
      expectedMode: "prod",
    });
  });

  it("revokeMyGrant surfaces the error detail and skips revalidation", async () => {
    vi.mocked(fetchApi).mockRejectedValue(apiError("Åtkomsten finns inte."));
    const result = await revokeMyGrant(9, "prod");
    expect(result).toEqual({ ok: false, error: "Åtkomsten finns inte." });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("updateContact PATCHes the structured address and revalidates the profil", async () => {
    vi.mocked(fetchApi).mockResolvedValue(me);
    const patch = {
      person_id: 5,
      phone: "070",
      postal_code: "623 55",
      city: "Visby",
    };
    const result = await updateContact(patch, "prod");
    // The saved row comes back so the client can re-base its next diff.
    expect(result).toEqual({ ok: true, contact, codeSent: false });
    expect(fetchApi).toHaveBeenCalledWith("/v2/members/me/contact", {
      method: "PATCH",
      expectedMode: "prod",
      body: JSON.stringify(patch),
      headers: { "Content-Type": "application/json" },
    });
    expect(revalidatePath).toHaveBeenCalledWith("/stamboken/profil");
  });

  it("updateContact says when a code went to a new address", async () => {
    vi.mocked(fetchApi).mockResolvedValue({ ...me, email_code_sent: true });
    expect(
      await updateContact({ person_id: 5, email: "ny@example.org" }, "prod"),
    ).toEqual({
      ok: true,
      contact,
      codeSent: true,
    });
  });

  it("updateContact passes on the test environment's refusal", async () => {
    vi.mocked(fetchApi).mockResolvedValue({
      ...me,
      email_refused: "E-postadressen kan inte bytas i testmiljön.",
    });
    expect(
      await updateContact({ person_id: 5, email: "ny@example.org" }, "prod"),
    ).toEqual({
      ok: true,
      contact,
      codeSent: false,
      emailRefused: "E-postadressen kan inte bytas i testmiljön.",
    });
  });

  it.each([
    [400, true],
    [409, true],
    [503, true],
    [408, false],
    [500, false],
    [undefined, false],
  ])(
    "updateContact after status %s: nothingSaved is %s",
    async (status, nothingSaved) => {
      vi.mocked(fetchApi).mockRejectedValue(
        Object.assign(apiError("Nej."), { status }),
      );
      expect(
        await updateContact({ person_id: 5, phone: "070" }, "prod"),
      ).toEqual({ ok: false, error: "Nej.", nothingSaved });
      expect(revalidatePath).not.toHaveBeenCalled();
    },
  );

  it("cancelEmailCode DELETEs the session's pending code", async () => {
    vi.mocked(fetchApi).mockResolvedValue(undefined);
    expect(await cancelEmailCode("prod")).toEqual({ ok: true });
    expect(fetchApi).toHaveBeenCalledWith("/v2/members/me/contact/kod", {
      method: "DELETE",
      expectedMode: "prod",
    });
  });

  it("verifyEmailCode POSTs the code and leaves the ended session alone", async () => {
    vi.mocked(fetchApi).mockResolvedValue({});
    expect(await verifyEmailCode("0482 7195", "prod")).toEqual({ ok: true });
    expect(fetchApi).toHaveBeenCalledWith("/v2/members/me/contact/verifiera", {
      method: "POST",
      expectedMode: "prod",
      body: JSON.stringify({ code: "0482 7195" }),
      headers: { "Content-Type": "application/json" },
    });
    expect(revalidatePath).not.toHaveBeenCalled();
    vi.mocked(fetchApi).mockRejectedValue(apiError("Koden stämmer inte."));
    expect(await verifyEmailCode("1", "prod")).toEqual({
      ok: false,
      error: "Koden stämmer inte.",
    });
  });

  it("updateConsent PATCHes the partial consent body verbatim", async () => {
    // The body carries only the keys the member changed — the
    // backend merges them onto the row it re-reads under the membership lock.
    const merged = { name: true, phone: true, email: false, address: false };
    vi.mocked(fetchApi).mockResolvedValue({
      publication_consent: merged,
      consent_answered: true,
    });
    const result = await updateConsent(
      { email: false, text_version: "v" },
      "prod",
    );
    // The merged row comes back so the client can re-base its next diff.
    expect(result).toEqual({ ok: true, consent: merged, answered: true });
    expect(fetchApi).toHaveBeenCalledWith("/v2/members/me/consent", {
      method: "PATCH",
      expectedMode: "prod",
      body: JSON.stringify({ email: false, text_version: "v" }),
      headers: { "Content-Type": "application/json" },
    });
    expect(revalidatePath).toHaveBeenCalledWith("/stamboken/profil");
  });
});
