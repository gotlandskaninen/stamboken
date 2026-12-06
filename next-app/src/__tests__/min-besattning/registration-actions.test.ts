import { beforeEach, expect, it, vi } from "vitest";
import { fetchApi } from "@/lib/api";
import {
  promoteBunny,
  registerIndividual,
} from "@/app/(app)/stamboken/(dashboard)/min-besattning/actions";

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>();
  return { ...actual, fetchApi: vi.fn() };
});
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const answer = { individual: {}, certificate: null, certificate_error: null };

beforeEach(() => {
  vi.mocked(fetchApi).mockReset().mockResolvedValue(answer);
});

// The certificate is signed inside the request, which can outlast fetchApi's 10 s default.
it("registerIndividual waits 60 s for the signing", async () => {
  await registerIndividual(
    {
      breeding_id: 1,
      sex: "female",
      color: "viltgrå",
      certificate_type: "digital",
    } as Parameters<typeof registerIndividual>[0],
    "prod",
  );
  expect(fetchApi).toHaveBeenCalledWith(
    "/v2/individual",
    expect.objectContaining({ timeout: 60000 }),
  );
});

it("promoteBunny waits 60 s for the signing", async () => {
  await promoteBunny(
    7,
    { certificate_type: "digital" } as Parameters<typeof promoteBunny>[1],
    "prod",
  );
  expect(fetchApi).toHaveBeenCalledWith(
    "/v2/bunny/7/promote",
    expect.objectContaining({ timeout: 60000 }),
  );
});
