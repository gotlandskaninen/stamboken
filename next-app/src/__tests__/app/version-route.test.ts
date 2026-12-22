// @vitest-environment node
import { describe, expect, it } from "vitest";
import { GET } from "@/app/(app)/stamboken/version.json/route";
import { config } from "../../middleware";

describe("/stamboken/version.json (#679)", () => {
  it("answers with the build and is never cached", async () => {
    const res = GET();
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.json()).toEqual({ version: expect.any(String) });
  });

  // The middleware can ask Flask for the user, and Flask calls hold a deploy back.
  it("is left alone by the middleware", () => {
    const matches = (path: string) =>
      new RegExp(`^${config.matcher[0]}$`).test(path);
    expect(matches("/stamboken/min-besattning")).toBe(true);
    expect(matches("/stamboken/version.json")).toBe(false);
  });
});
