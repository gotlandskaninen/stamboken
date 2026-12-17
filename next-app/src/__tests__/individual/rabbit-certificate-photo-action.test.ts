import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { revalidatePath } from "next/cache";

vi.mock("next/headers", () => ({
  cookies: async () => {
    const all = [
      { name: "session", value: "test" },
      { name: "sb_mode", value: "prod" },
    ];
    return {
      get: (name: string) => all.find((c) => c.name === name),
      getAll: () => all,
    };
  },
  headers: async () => new Headers(),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const send = vi.fn<typeof fetch>();
beforeEach(() => {
  vi.stubGlobal("fetch", send);
  vi.stubEnv("API_INTERNAL_URL", "http://api:9090");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

// Opus r2 (#532): a refreshed page would be the rabbit that has the number now, and the dialog would go with the
// refusal unread. A refusal leaves the page as it is, so its text stands in the dialog.
it("refreshes the page after a sent photo, not after a refusal", async () => {
  const { uploadRabbitCertificatePhoto } = await import(
    "@/app/(app)/stamboken/(dashboard)/individ/[number]/actions"
  );
  const detail =
    "Numret gäller en annan kanin sedan sidan laddades. Ladda om sidan.";
  send.mockResolvedValueOnce(
    Response.json({ status: 409, title: "Conflict", detail }, { status: 409 }),
  );
  expect(
    await uploadRabbitCertificatePhoto("G1-2401", new FormData(), "prod"),
  ).toEqual({ success: false, error: detail });
  expect(revalidatePath).not.toHaveBeenCalled();
  send.mockResolvedValueOnce(
    Response.json({ item_id: 1, document_id: 2 }, { status: 201 }),
  );
  expect(
    (await uploadRabbitCertificatePhoto("G1-2401", new FormData(), "prod"))
      .success,
  ).toBe(true);
  expect(revalidatePath).toHaveBeenCalledWith("/stamboken/individ/G1-2401");
});
