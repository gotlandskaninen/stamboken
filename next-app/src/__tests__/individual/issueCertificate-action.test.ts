import { describe, it, expect, vi } from "vitest";
import { issueCertificate } from "@/app/(app)/stamboken/(dashboard)/individ/[number]/actions";
import { ApiError } from "@/lib/api";

const { fetchApi, revalidatePath } = vi.hoisted(() => ({
  fetchApi: vi.fn(),
  revalidatePath: vi.fn(),
}));
vi.mock("next/cache", () => ({ revalidatePath }));
vi.mock("@/lib/api", () => ({
  fetchApi,
  ApiError: class extends Error {
    constructor(
      public status: number,
      public detail: string,
    ) {
      super(detail);
    }
  },
}));

describe("issueCertificate (#391)", () => {
  it("posts the page's rabbit in the page's environment, and reloads on a refusal", async () => {
    fetchApi.mockRejectedValue(
      new (ApiError as never as new (s: number, d: string) => Error)(
        400,
        "nej",
      ),
    );
    expect(await issueCertificate("G1-2112", 7, "prod")).toEqual({
      success: false,
      error: "nej",
    });
    expect(fetchApi).toHaveBeenCalledWith("/v2/certificates/issue/G1-2112", {
      method: "POST",
      body: '{"id":7}',
      expectedMode: "prod",
      timeout: 50000,
    });
    expect(revalidatePath).toHaveBeenCalledWith("/stamboken/individ/G1-2112");
  });
});
