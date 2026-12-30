import { readFile } from "node:fs/promises";
import path from "node:path";
import { adSections } from "./adSections";
import { siteListingsEnabled } from "./marknad-server";

// The manual and its screenshots live together in public/, so the page, the
// raw file on GitHub and the Docker image all read the same copy.
export const MANUAL_IMAGE_URL = "/stamboken/manual/";
export const MANUAL_DIR = path.join(process.cwd(), "public", MANUAL_IMAGE_URL);

/** The manual as a visitor may read it: the sections about the ads follow the ads' switch (#60). */
export async function readManual(): Promise<string> {
  const [markdown, ads] = await Promise.all([
    readFile(path.join(MANUAL_DIR, "USER_MANUAL.md"), "utf8"),
    siteListingsEnabled(),
  ]);
  return adSections(markdown, ads);
}
