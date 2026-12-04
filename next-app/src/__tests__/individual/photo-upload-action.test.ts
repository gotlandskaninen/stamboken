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
  ) => ReturnType<typeof uploadPhoto>;
  expect((await old("G1-2401", new FormData())).success).toBe(false);
  expect(send).not.toHaveBeenCalled();
});
