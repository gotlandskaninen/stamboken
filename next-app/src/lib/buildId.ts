import { readFileSync } from "fs";
import path from "path";

/** The id Next gave this build, the one its client router compares too; `next dev` has none. */
export function buildId(): string {
  try {
    return readFileSync(
      path.join(/* turbopackIgnore: true */ process.cwd(), ".next", "BUILD_ID"),
      "utf8",
    ).trim();
  } catch {
    return "dev";
  }
}
