import { describe, it, expect, vi, afterEach } from "vitest";
import { fireEvent, render, screen, cleanup } from "@testing-library/react";

vi.mock("@/lib/api", () => ({
  fetchApi: vi.fn(),
  ApiError: class extends Error {},
}));
import { fetchApi } from "@/lib/api";
import { IndividualGenetics } from "@/components/individual/IndividualGenetics";

afterEach(cleanup);

describe("IndividualGenetics", () => {
  it("isolates a failure", async () => {
    vi.mocked(fetchApi).mockRejectedValueOnce(new Error("503"));
    render(await IndividualGenetics({ number: "G1-1" }));
    expect(screen.getByText("Genetiken kan inte visas just nu")).toBeTruthy();
  });

  it("passes on that the rabbit is not breedable", async () => {
    vi.mocked(fetchApi).mockResolvedValueOnce({
      inbreeding: 0.03,
      mean_kinship: 0.01,
      band: "A",
      band_reason: null,
      in_reference: true,
      alive: true,
      pedigree_completeness: 1,
      reference_size: 820,
      definition_version: 2,
      valuable: true,
      preliminary: true,
      stale: false,
    });
    render(await IndividualGenetics({ number: "G1-1", breedable: false }));
    fireEvent.click(screen.getByRole("button", { name: /Om genetiken/ }));
    expect(screen.queryByText(/värd att avla på/)).toBeNull();
  });
});
