import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Mode } from "@/lib/mode";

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
});

// A tab still running the code from before the environment was sent: its queue retries with number and photo only.
it("refuses a photo from a tab that does not name its environment", async () => {
  const { uploadPhoto } = await import(
    "@/app/(app)/stamboken/(dashboard)/individ/[number]/photo-upload-action"
  );
  const old = uploadPhoto as unknown as (
    number: string,
    formData: FormData,
    env?: Mode,
    individualId?: number,
  ) => ReturnType<typeof uploadPhoto>;
  expect((await old("G1-2401", new FormData(), undefined, 7)).success).toBe(
    false,
  );
  expect(send).not.toHaveBeenCalled();
});

it("rejects a photo missing its rabbit id and forwards the displayed id with the file", async () => {
  const { uploadPhoto } = await import(
    "@/app/(app)/stamboken/(dashboard)/individ/[number]/photo-upload-action"
  );
  const data = new FormData();
  data.set("file", new Blob(["photo"]), "photo.jpg");
  // @ts-expect-error a queued call from the previous client
  expect((await uploadPhoto("G1-2401", data, "prod")).success).toBe(false);
  expect(send).not.toHaveBeenCalled();
  send.mockResolvedValueOnce(Response.json({ filename: "G1-2401.jpg" }));
  expect((await uploadPhoto("G1-2401", data, "prod", 7)).success).toBe(true);
  expect((send.mock.calls[0][1]?.body as FormData).get("individual_id")).toBe(
    "7",
  );
});
