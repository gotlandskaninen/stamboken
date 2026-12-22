import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

const { fetchApi, stub } = vi.hoisted(() => ({
  fetchApi: vi.fn(),
  stub: (name: string) => () => ({ [name]: () => null }),
}));
vi.mock("@/lib/api", () => ({ fetchApi, ApiError: class extends Error {} }));
vi.mock("@/lib/auth", () => ({
  requireUser: async () => ({ email: "m@example.invalid" }),
}));
vi.mock("@/components/shell/Masthead", () => ({ Masthead: () => null }));
vi.mock(
  "@/app/(app)/stamboken/(dashboard)/profil/KontoCard",
  stub("KontoCard"),
);
vi.mock(
  "@/app/(app)/stamboken/(dashboard)/profil/MedlemskapCard",
  stub("MedlemskapCard"),
);
// Keeps what it was first shown with, as the form does.
vi.mock("@/app/(app)/stamboken/(dashboard)/profil/KontaktClient", () => ({
  KontaktClient: ({ initial }: { initial: { phone: string } }) => (
    <p>Telefon {useState(initial.phone)[0]}</p>
  ),
}));
vi.mock(
  "@/app/(app)/stamboken/(dashboard)/profil/PersonerClient",
  stub("PersonerClient"),
);
vi.mock(
  "@/app/(app)/stamboken/(dashboard)/profil/NotisClient",
  stub("NotisClient"),
);
vi.mock(
  "@/app/(app)/stamboken/(dashboard)/profil/IntygareClient",
  stub("IntygareClient"),
);
vi.mock(
  "@/app/(app)/stamboken/(dashboard)/profil/BevisKontaktClient",
  stub("BevisKontaktClient"),
);
vi.mock("@/app/(app)/stamboken/(dashboard)/profil/PubliceringClient", () => ({
  PubliceringClient: () => <p>Koharen-frågan</p>,
}));

import ProfilPage from "@/app/(app)/stamboken/(dashboard)/profil/page";

afterEach(cleanup);

const page = (hasActiveHerd: boolean, ja = false, person = {}) => {
  const membership = { id: 1 };
  const me = {
    id: 5,
    phone: "070-1",
    ...person,
    role: "huvudmedlem",
    membership,
    has_active_herd: hasActiveHerd,
    publication_consent: {
      name: ja,
      phone: false,
      email: false,
      address: false,
    },
  };
  fetchApi.mockImplementation(async (path: string) =>
    path === "/v2/members/me"
      ? me
      : path === "/v2/my-membership"
        ? { membership: { ...membership, persons: [], herds: [] } }
        : null,
  );
  return ProfilPage();
};
const show = async (hasActiveHerd: boolean, ja = false) =>
  render(await page(hasActiveHerd, ja));

it("shows the new person's contact when the page is read again after a change of login", async () => {
  const { rerender } = await show(true);
  expect(screen.getByText("Telefon 070-1")).toBeTruthy();
  rerender(await page(true, false, { id: 6, phone: "070-2" }));
  expect(screen.getByText("Telefon 070-2")).toBeTruthy();
});

describe("ProfilPage's Koharen card", () => {
  it("asks about the herd when the membership has an active one", async () => {
    await show(true);
    expect(screen.getByText("Koharen-frågan")).toBeTruthy();
  });

  it("is not shown without an active herd in a genebank", async () => {
    await show(false);
    expect(screen.queryByText("Koharen-frågan")).toBeNull();
  });

  it("is shown without an active herd while a Ja stands, so it can be withdrawn", async () => {
    await show(false, true);
    expect(screen.getByText("Koharen-frågan")).toBeTruthy();
  });
});
