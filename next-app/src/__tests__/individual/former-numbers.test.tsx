import React from "react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { ApiError, fetchApi } from "@/lib/api";
import { notFound, redirect } from "next/navigation";
import "@/i18n";
import IndividualPage from "@/app/(app)/stamboken/(dashboard)/individ/[number]/page";
import VerifieraPage from "@/app/(app)/stamboken/verifiera/[uuid]/page";
import { IdentitySection } from "@/components/individual/IdentitySection";
import type { Individual } from "@/redux/api/apiSlice";

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return { ...actual, fetchApi: vi.fn() };
});
// As Next's: both end the render by throwing
vi.mock("next/navigation", () => ({
  notFound: vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
  redirect: vi.fn(() => {
    throw new Error("NEXT_REDIRECT");
  }),
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => ({ value: "prod" }) }),
}));
vi.mock("@/app/(app)/stamboken/(dashboard)/min-besattning/actions", () => ({
  getColors: vi.fn().mockResolvedValue(null),
}));
vi.mock("@/components/tyck-till/TyckTillDialog.client", () => ({
  TyckTillLink: () => null,
}));

const mockedFetch = vi.mocked(fetchApi);
const missing = () =>
  Promise.reject(new ApiError({ status: 404, title: "Not Found", detail: "" }));

/** The API: `rabbits` by today's number, and where an old number leads today. */
function api(
  rabbits: Record<string, Partial<Individual>>,
  leads: Record<string, string>,
) {
  mockedFetch.mockReset();
  mockedFetch.mockImplementation(((path: string) => {
    const lookup = path.match(/^\/v2\/individual\/([^/]+)\/lookup$/);
    if (lookup) {
      const now = leads[decodeURIComponent(lookup[1])];
      return now ? Promise.resolve({ number: now }) : missing();
    }
    const page = path.match(/^\/v2\/individual\/([^/?]+)$/);
    if (page) {
      const rabbit = rabbits[decodeURIComponent(page[1])];
      return rabbit ? Promise.resolve(rabbit) : missing();
    }
    return Promise.resolve(null);
  }) as typeof fetchApi);
}

function open(number: string, tidigare?: string) {
  return IndividualPage({
    params: Promise.resolve({ number }),
    searchParams: Promise.resolve(tidigare ? { tidigare } : {}),
  });
}

async function renamedFrom(number: string, tidigare: string) {
  const element = (await open(number, tidigare)) as React.ReactElement<{
    children: React.ReactElement<{
      children: React.ReactElement<{ renamedFrom: string | null }>;
    }>;
  }>;
  return element.props.children.props.children.props.renamedFrom;
}

afterEach(() => {
  cleanup();
  vi.mocked(redirect).mockClear();
  vi.mocked(notFound).mockClear();
});

describe("the rabbit page with an old number (#484)", () => {
  const rabbit = { id: 7, number: "G1-2635" };

  test("sends the old number on to the rabbit's page and says where it came from", async () => {
    api({ "G1-2635": rabbit }, { "G1-2622": "G1-2635" });
    await expect(open("G1-2622")).rejects.toThrow("NEXT_REDIRECT");
    expect(redirect).toHaveBeenCalledWith(
      "/stamboken/individ/G1-2635?tidigare=G1-2622",
    );
    expect(await renamedFrom("G1-2635", "G1-2622")).toBe("G1-2622");
  });

  test("is not found when the number leads nowhere the reader may go", async () => {
    api({}, {});
    await expect(open("G1-2622")).rejects.toThrow("NEXT_NOT_FOUND");
    expect(redirect).not.toHaveBeenCalled();
  });

  test("lets a failing lookup reach the error page, not say the number is missing", async () => {
    api({}, {});
    const failing = mockedFetch.getMockImplementation()!;
    mockedFetch.mockImplementation(((path: string, options?: RequestInit) =>
      path.endsWith("/lookup")
        ? Promise.reject(
            new ApiError({ status: 500, title: "Error", detail: "" }),
          )
        : failing(path, options)) as typeof fetchApi);
    await expect(open("G1-2622")).rejects.toMatchObject({ status: 500 });
    expect(notFound).not.toHaveBeenCalled();
  });

  test("says nothing when the old number leads elsewhere now, or was never the rabbit's", async () => {
    api({ "G1-2635": rabbit }, { "G1-2622": "G1-2622" }); // passed to another rabbit since the redirect
    expect(await renamedFrom("G1-2635", "G1-2622")).toBeNull();
    api({ "G1-2635": rabbit }, {});
    expect(await renamedFrom("G1-2635", "G1-2699")).toBeNull();
  });
});

describe("Tidigare nummer on the rabbit page", () => {
  test("lists the former numbers and links another rabbit only when the reader may see it", () => {
    const individual = {
      number: "G1-2621",
      former_numbers: [
        { number: "G1-2625", other_rabbit: false, other_number: null },
        { number: "G1-2611", other_rabbit: true, other_number: "G1-2635" },
        { number: "G1-2612", other_rabbit: true, other_number: null },
      ],
    } as unknown as Individual;
    render(
      <IdentitySection
        individual={individual}
        isEditing={false}
        formData={{}}
        onFieldChange={() => {}}
      />,
    );
    expect(screen.getByText("Tidigare nummer:")).toBeDefined();
    expect(screen.queryByText(/G1-2621/)).toBeNull();
    const link = screen.getByRole("link", { name: "G1-2635" });
    expect(link.getAttribute("href")).toBe("/stamboken/individ/G1-2635");
    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(
      screen.getAllByText(/numret har också använts för en annan kanin/),
    ).toHaveLength(2);
  });
});

describe("the check page of a certificate", () => {
  const verified = {
    verified: true,
    certificate_type: "pedigree",
    individual_name: "Lisa",
    individual_number: "G1-2627",
    genebank: "Gotland",
    digital_certificate: 100001,
    issued_at: "2026-03-01T10:00:00",
    is_current: true,
    revoked_at: null,
    replaced_by_date: null,
    attested_by: "Uppfödaren",
    transferred: [],
  };

  test("shows the number the certificate has when the rabbit has another today", async () => {
    for (const former of ["G1-2625", null]) {
      mockedFetch.mockReset();
      mockedFetch.mockResolvedValue({ ...verified, former_number: former });
      render(await VerifieraPage({ params: Promise.resolve({ uuid: "u" }) }));
      expect(screen.queryByText("Tidigare nummer") !== null).toBe(!!former);
      expect(screen.queryByText("G1-2625") !== null).toBe(!!former);
      cleanup();
    }
  });
});
