import { describe, expect, test, vi } from "vitest";
import { fetchApi } from "@/lib/api";
import IndividualPage from "@/app/(app)/stamboken/(dashboard)/individ/[number]/page";

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return { ...actual, fetchApi: vi.fn() };
});
vi.mock("next/navigation", () => ({ notFound: vi.fn() }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => ({ value: "prod" }) }),
}));

const mockedFetch = vi.mocked(fetchApi);

describe("individual page data loading", () => {
  test("fetches history and audit in parallel, each degrading to null", async () => {
    let releaseHistory: (value: unknown) => void = () => {};
    mockedFetch.mockImplementation((path: string) => {
      if (path.startsWith("/v2/individual/") && path.includes("herd-tracking"))
        return new Promise((resolve) => {
          releaseHistory = resolve;
        });
      if (path.startsWith("/v2/individual/"))
        return Promise.resolve({ id: 7, number: "G1-2401" });
      if (path.startsWith("/audit-log/"))
        return Promise.reject(new Error("403"));
      return Promise.resolve(null);
    });
    const page = IndividualPage({
      params: Promise.resolve({ number: "G1-2401" }),
    });
    await vi.waitFor(() =>
      expect(mockedFetch).toHaveBeenCalledWith("/audit-log/individual/7"),
    );
    releaseHistory(null);
    const element = (await page) as React.ReactElement<{
      children: React.ReactElement<{
        mode: string;
        children: React.ReactElement<{
          history: unknown;
          auditEntries: unknown;
        }>;
      }>;
    }>;
    const provider = element.props.children; // RequireMode: the environment the rabbit was read from (#373)
    const detail = provider.props.children;
    expect(detail.props.history).toBeNull();
    expect(detail.props.auditEntries).toEqual([]);
    // A new environment mounts a new form: the demo copy has the same rabbit id.
    expect([provider.props.mode, detail.key]).toEqual(["prod", "prod-7"]);
  });

  test("renders the paper certificate only when the API has a copy", async () => {
    for (const has of [true, false]) {
      mockedFetch.mockReset();
      mockedFetch.mockImplementation((path: string, options?: RequestInit) => {
        if (path.endsWith("/paper-certificate")) {
          expect(options?.method).toBe("HEAD");
          return has ? Promise.resolve(undefined) : Promise.reject(new Error());
        }
        if (
          path.startsWith("/v2/individual/") &&
          !path.includes("herd-tracking")
        )
          return Promise.resolve({ id: 7, number: "G1-2401" });
        return Promise.resolve(null);
      });
      const element = (await IndividualPage({
        params: Promise.resolve({ number: "G1-2401" }),
      })) as React.ReactElement<{
        children: React.ReactElement<{
          children: React.ReactElement<{ hasPaperCertificate: boolean }>;
        }>;
      }>;
      const detail = element.props.children.props.children; // inside RequireMode
      expect(detail.props.hasPaperCertificate).toBe(has);
    }
  });

  // eunuch: the legacy sex of a castrated male
  test.each([
    [{ castration_date: "2026-01-02", sex: "male" }, false],
    [{ castration_date: null, sex: "eunuch" }, false],
    [{ sex: "male", birth_date: "2012-05-01" }, false],
    [{ sex: "male", birth_date: "2099-01-01" }, true],
    [{ castration_date: null, sex: "male", birth_date: null }, true],
  ])(
    "tells the genetics summary if the rabbit is breedable: %o",
    async (rabbit, is) => {
      mockedFetch.mockReset();
      mockedFetch.mockImplementation((path: string) =>
        Promise.resolve(
          path === "/v2/individual/G1-2401"
            ? { id: 7, number: "G1-2401", ...rabbit }
            : null,
        ),
      );
      const element = (await IndividualPage({
        params: Promise.resolve({ number: "G1-2401" }),
      })) as React.ReactElement<{
        children: React.ReactElement<{
          children: React.ReactElement<{
            geneticsSlot: React.ReactElement<{
              children: React.ReactElement<{ breedable: boolean }>;
            }>;
          }>;
        }>;
      }>;
      const detail = element.props.children.props.children; // inside RequireMode
      expect(detail.props.geneticsSlot.props.children.props.breedable).toBe(is);
    },
  );

  test("drops another rabbit's offspring when the number passed to it meanwhile", async () => {
    for (const [id, shown] of [
      [7, true],
      [8, false],
    ] as const) {
      const offspring = { individual_id: id };
      mockedFetch.mockReset();
      mockedFetch.mockImplementation((path: string) => {
        if (path.endsWith("/offspring")) return Promise.resolve(offspring);
        if (path === "/v2/individual/G1-2401")
          return Promise.resolve({ id: 7, number: "G1-2401" });
        return Promise.resolve(null);
      });
      const element = (await IndividualPage({
        params: Promise.resolve({ number: "G1-2401" }),
      })) as React.ReactElement<{
        children: React.ReactElement<{
          children: React.ReactElement<{ offspring: unknown }>;
        }>;
      }>;
      const detail = element.props.children.props.children; // inside RequireMode
      expect(detail.props.offspring).toEqual(shown ? offspring : null);
    }
  });
});
