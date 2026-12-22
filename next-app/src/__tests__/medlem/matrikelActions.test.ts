import { describe, it, expect, beforeEach, vi } from "vitest";

const { fetchApiMock, revalidatePathMock } = vi.hoisted(() => ({
  fetchApiMock: vi.fn(),
  revalidatePathMock: vi.fn(),
}));

vi.mock("@/lib/api", () => ({ fetchApi: fetchApiMock }));
vi.mock("next/cache", () => ({ revalidatePath: revalidatePathMock }));

import {
  addPerson,
  anonymizePerson,
  createGrant,
  createMembership,
  createMembershipHerd,
  getPendingApplications,
  removePerson,
  renewGrant,
  retireMembership,
  revokeGrant,
  setMainMember,
  linkMembershipHerd,
  linkPersonUser,
  unlinkPersonUser,
  updateMembership,
  updatePerson,
} from "@/app/(app)/medlem/matrikel/actions";

beforeEach(() => {
  fetchApiMock.mockReset();
  revalidatePathMock.mockReset();
  fetchApiMock.mockResolvedValue({});
});

describe("matrikel server actions", () => {
  it("getPendingApplications hands the dialog only name, e-mail and time (#362)", async () => {
    const application = {
      id: 5,
      first_name: "Anna",
      last_name: "Ek",
      email: "anna@example.com",
      created_at: "2026-12-01T09:30:00",
    };
    fetchApiMock.mockResolvedValue({
      items: [{ ...application, phone: "000" }],
    });
    expect(await getPendingApplications()).toEqual([application]);
    expect(fetchApiMock).toHaveBeenCalledWith(
      "/v2/member-applications?status=pending",
    );
    expect(revalidatePathMock).not.toHaveBeenCalled();
  });

  it("getPendingApplications answers null when they cannot be read", async () => {
    fetchApiMock.mockRejectedValue(new Error("nere"));
    expect(await getPendingApplications()).toBeNull();
  });

  it("updateMembership PATCHes /v2/memberships/<id> and revalidates list + detail", async () => {
    const result = await updateMembership(
      5,
      { membership_status: "inactive", member_number: 42 },
      "prod",
    );
    expect(result).toEqual({ ok: true });
    expect(fetchApiMock).toHaveBeenCalledWith("/v2/memberships/5", {
      method: "PATCH",
      expectedMode: "prod",
      body: JSON.stringify({
        membership_status: "inactive",
        member_number: 42,
      }),
      headers: { "Content-Type": "application/json" },
    });
    expect(revalidatePathMock).toHaveBeenCalledWith("/medlem/matrikel/5");
    expect(revalidatePathMock).toHaveBeenCalledWith("/medlem/matrikel");
  });

  it("createMembership POSTs the address trio verbatim to /v2/memberships, returns the new id, revalidates the list", async () => {
    fetchApiMock.mockResolvedValue({ id: 77 });
    const input = {
      first_name: "Ny",
      last_name: "Medlem",
      address: "Gatan 1",
      postal_code: "623 55",
      city: "Visby",
      allocate: true,
    };
    const result = await createMembership(input, "prod");
    expect(result).toEqual({ ok: true, id: 77 });
    expect(fetchApiMock).toHaveBeenCalledWith("/v2/memberships", {
      method: "POST",
      expectedMode: "prod",
      body: JSON.stringify(input),
      headers: { "Content-Type": "application/json" },
    });
    expect(revalidatePathMock).toHaveBeenCalledWith("/medlem/matrikel");
  });

  it("retireMembership DELETEs /v2/memberships/<id> and revalidates list + detail", async () => {
    const result = await retireMembership(5, "prod");
    expect(result).toEqual({ ok: true });
    expect(fetchApiMock).toHaveBeenCalledWith("/v2/memberships/5", {
      method: "DELETE",
      expectedMode: "prod",
    });
    expect(revalidatePathMock).toHaveBeenCalledWith("/medlem/matrikel/5");
    expect(revalidatePathMock).toHaveBeenCalledWith("/medlem/matrikel");
  });

  it("addPerson POSTs to /v2/memberships/<id>/persons and surfaces the duplicate-email flag", async () => {
    fetchApiMock.mockResolvedValue({ duplicate_contact_email: true });
    const result = await addPerson(
      5,
      {
        first_name: "Bo",
        last_name: "Ek",
        email: "bo@example.com",
        phone: null,
        role: "familjemedlem",
      },
      "demo",
    );
    expect(result).toEqual({ ok: true, duplicateContactEmail: true });
    expect(fetchApiMock).toHaveBeenCalledWith(
      "/v2/memberships/5/persons",
      expect.objectContaining({ method: "POST", expectedMode: "demo" }),
    );
  });

  it("updatePerson PATCHes /v2/persons/<id>", async () => {
    const result = await updatePerson(
      5,
      9,
      { first_name: "Bo", last_name: "Ek" },
      "prod",
    );
    expect(result).toEqual({ ok: true });
    expect(fetchApiMock).toHaveBeenCalledWith("/v2/persons/9", {
      method: "PATCH",
      expectedMode: "prod",
      body: JSON.stringify({ first_name: "Bo", last_name: "Ek" }),
      headers: { "Content-Type": "application/json" },
    });
  });

  it("removePerson DELETEs /v2/persons/<id>", async () => {
    const result = await removePerson(5, 9, "prod");
    expect(result).toEqual({ ok: true });
    expect(fetchApiMock).toHaveBeenCalledWith("/v2/persons/9", {
      method: "DELETE",
      expectedMode: "prod",
    });
  });

  it("anonymizePerson POSTs /v2/persons/<id>/anonymize", async () => {
    const result = await anonymizePerson(5, 9, "prod");
    expect(result).toEqual({ ok: true });
    expect(fetchApiMock).toHaveBeenCalledWith("/v2/persons/9/anonymize", {
      method: "POST",
      expectedMode: "prod",
    });
  });

  it("setMainMember POSTs person_id to /v2/memberships/<id>/main-member", async () => {
    const result = await setMainMember(5, 9, "prod");
    expect(result).toEqual({ ok: true });
    expect(fetchApiMock).toHaveBeenCalledWith("/v2/memberships/5/main-member", {
      method: "POST",
      expectedMode: "prod",
      body: JSON.stringify({ person_id: 9 }),
      headers: { "Content-Type": "application/json" },
    });
  });

  it("createGrant POSTs herd_id and valid_until to /v2/persons/<id>/grants", async () => {
    const result = await createGrant(
      5,
      9,
      { herd_id: 3, valid_until: "2027-07-11" },
      "prod",
    );
    expect(result).toEqual({ ok: true });
    expect(fetchApiMock).toHaveBeenCalledWith("/v2/persons/9/grants", {
      method: "POST",
      expectedMode: "prod",
      body: JSON.stringify({ herd_id: 3, valid_until: "2027-07-11" }),
      headers: { "Content-Type": "application/json" },
    });
  });

  it("renewGrant POSTs /v2/grants/<id>/renew", async () => {
    const result = await renewGrant(5, 3, "prod");
    expect(result).toEqual({ ok: true });
    expect(fetchApiMock).toHaveBeenCalledWith("/v2/grants/3/renew", {
      method: "POST",
      expectedMode: "prod",
    });
  });

  it("revokeGrant DELETEs /v2/grants/<id>", async () => {
    const result = await revokeGrant(5, 3, "prod");
    expect(result).toEqual({ ok: true });
    expect(fetchApiMock).toHaveBeenCalledWith("/v2/grants/3", {
      method: "DELETE",
      expectedMode: "prod",
    });
  });

  it("surfaces RFC 9457 detail on failure", async () => {
    fetchApiMock.mockRejectedValue({
      detail: "Sista aktiva huvudmedlemmen kan inte tas bort",
    });
    const result = await removePerson(5, 9, "prod");
    expect(result).toEqual({
      ok: false,
      error: "Sista aktiva huvudmedlemmen kan inte tas bort",
    });
  });
});

it("forwards the herd preview and only revalidates after confirmation", async () => {
  const confirmation = { preview: { herd: { id: 3 } }, confirm_token: "hash" };
  fetchApiMock.mockRejectedValueOnce({
    status: 409,
    type: "confirm-required",
    extensions: confirmation,
  });
  expect(await linkMembershipHerd(5, 3, "prod")).toEqual({
    ok: false,
    confirmRequired: confirmation,
  });
  const request = {
    method: "POST",
    expectedMode: "prod",
    headers: { "Content-Type": "application/json" },
  };
  expect(fetchApiMock).toHaveBeenCalledWith("/v2/memberships/5/herds", {
    ...request,
    body: JSON.stringify({ herd_id: 3 }),
  });
  expect(revalidatePathMock).not.toHaveBeenCalled();
  expect(await linkMembershipHerd(5, 3, "prod", "hash")).toEqual({ ok: true });
  expect(fetchApiMock).toHaveBeenLastCalledWith("/v2/memberships/5/herds", {
    ...request,
    body: JSON.stringify({ herd_id: 3, confirm_token: "hash" }),
  });
  expect(revalidatePathMock).toHaveBeenCalledWith("/medlem/matrikel/5");
});

it("creates a new herd in the tab's environment through the same preview", async () => {
  const herd = {
    genebank_id: 2,
    herd_number: "40",
    herd_name: null,
    start_date: "2026-12-01",
  };
  const confirmation = { preview: { herd: { id: null } }, confirm_token: "ny" };
  fetchApiMock.mockRejectedValueOnce({
    status: 409,
    type: "confirm-required",
    extensions: confirmation,
  });
  expect(await createMembershipHerd(5, herd, "demo")).toEqual({
    ok: false,
    confirmRequired: confirmation,
  });
  expect(revalidatePathMock).not.toHaveBeenCalled();
  expect(await createMembershipHerd(5, herd, "demo", "ny")).toEqual({
    ok: true,
  });
  expect(fetchApiMock).toHaveBeenLastCalledWith("/v2/memberships/5/new-herd", {
    method: "POST",
    expectedMode: "demo",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...herd, confirm_token: "ny" }),
  });
  expect(revalidatePathMock).toHaveBeenCalledWith("/medlem/matrikel/5");
  revalidatePathMock.mockReset();
  // a retry after a lost answer: the herd is already linked here
  fetchApiMock.mockRejectedValueOnce({
    status: 409,
    type: "herd-exists",
    detail: "M40 finns redan och är kopplad till detta medlemskap.",
    extensions: { linked_here: true },
  });
  expect(await createMembershipHerd(5, herd, "demo", "ny")).toEqual({
    ok: false,
    error: "M40 finns redan och är kopplad till detta medlemskap.",
    resetSelection: false,
  });
  expect(revalidatePathMock).toHaveBeenCalledWith("/medlem/matrikel/5");
});

describe("kontokoppling server actions", () => {
  it("linkPersonUser maps a confirm-required 409 to confirmRequired with the herd list", async () => {
    const err = Object.assign(new Error("D"), {
      status: 409,
      type: "confirm-required",
      detail: "D",
      extensions: {
        conveys_herds: [{ id: 3, herd: "G1274", herd_name: "Solhaga" }],
      },
    });
    fetchApiMock.mockRejectedValue(err);
    const result = await linkPersonUser(5, 9, 42, "prod");
    expect(result).toEqual({
      ok: false,
      confirmRequired: {
        conveysHerds: [{ id: 3, herd: "G1274", herd_name: "Solhaga" }],
      },
    });
    expect(fetchApiMock).toHaveBeenCalledWith("/v2/persons/9/link-user", {
      method: "POST",
      expectedMode: "prod",
      body: JSON.stringify({ user_id: 42 }),
      headers: { "Content-Type": "application/json" },
    });
    expect(revalidatePathMock).not.toHaveBeenCalled();
  });

  it("linkPersonUser confirms with the exact herd ids and revalidates", async () => {
    fetchApiMock.mockResolvedValue({ id: 9 });
    const result = await linkPersonUser(5, 9, 42, "prod", [3]);
    expect(result).toEqual({ ok: true });
    expect(fetchApiMock).toHaveBeenCalledWith("/v2/persons/9/link-user", {
      method: "POST",
      expectedMode: "prod",
      body: JSON.stringify({
        user_id: 42,
        confirm: true,
        confirmed_herd_ids: [3],
      }),
      headers: { "Content-Type": "application/json" },
    });
    expect(revalidatePathMock).toHaveBeenCalledWith("/medlem/matrikel/5");
  });

  it("linkPersonUser surfaces a changed delta as a new confirmRequired", async () => {
    const err = Object.assign(new Error("D"), {
      status: 409,
      type: "confirm-required",
      detail: "D",
      extensions: {
        conveys_herds: [
          { id: 3, herd: "G1274", herd_name: null },
          { id: 4, herd: "G1275", herd_name: null },
        ],
      },
    });
    fetchApiMock.mockRejectedValue(err);
    const result = await linkPersonUser(5, 9, 42, "prod", [3]);
    expect(result).toMatchObject({
      ok: false,
      confirmRequired: { conveysHerds: [{ id: 3 }, { id: 4 }] },
    });
  });

  it("unlinkPersonUser DELETEs and revalidates", async () => {
    const result = await unlinkPersonUser(5, 9, "prod");
    expect(result).toEqual({ ok: true });
    expect(fetchApiMock).toHaveBeenCalledWith("/v2/persons/9/link-user", {
      method: "DELETE",
      expectedMode: "prod",
    });
    expect(revalidatePathMock).toHaveBeenCalledWith("/medlem/matrikel");
  });
});

it.each([
  [404, "about:blank", true],
  [409, "herd-unavailable", true],
  [409, "about:blank", false],
  [409, "stale", false],
  [503, "about:blank", false],
] as const)(
  "classifies herd link error %i %s",
  async (status, type, resetSelection) => {
    fetchApiMock.mockRejectedValueOnce({ status, type, detail: "Testfel" });
    expect(await linkMembershipHerd(5, 3, "prod")).toEqual({
      ok: false,
      error: "Testfel",
      resetSelection,
    });
    expect(revalidatePathMock).not.toHaveBeenCalled();
  },
);
