// @vitest-environment node
import { mkdirSync, mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { describe, expect, it, vi } from "vitest";
import { GET } from "@/app/(app)/stamboken/version.json/route";
import { config } from "../../middleware";

describe("/stamboken/version.json (#679)", () => {
  it("answers with the build in .next and is never cached", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "build-id-"));
    mkdirSync(path.join(root, ".next"));
    writeFileSync(path.join(root, ".next", "BUILD_ID"), "bygge-7\n");
    const cwd = vi.spyOn(process, "cwd").mockReturnValue(root);
    const res = GET();
    cwd.mockRestore();
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.json()).toEqual({ version: "bygge-7" });
  });

  // The middleware can ask Flask for the user, and Flask calls hold a deploy back.
  it("is left alone by the middleware", () => {
    const matches = (path: string) =>
      new RegExp(`^${config.matcher[0]}$`).test(path);
    expect(matches("/stamboken/min-besattning")).toBe(true);
    expect(matches("/stamboken/version.json")).toBe(false);
  });
});
