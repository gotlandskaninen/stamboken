import { readFile } from "node:fs/promises";
import path from "node:path";
import { adSections } from "@/lib/adSections";
import { requireQueueWorker } from "@/lib/inkorg-server";
import { siteListingsEnabled } from "@/lib/marknad-server";
import { manualSections } from "@/lib/manualSections";

// The handbook is for those who work in the intake queue (admin, genbanksansvarig,
// genbankshjälpare), so it lives outside public/ and is served only to them
// (next.config.js traces the folder into the standalone build).
export const HANDBOK_DIR = path.join(process.cwd(), "content", "handbok");
export const HANDBOK_IMAGE_URL = "/stamboken/handbok/bild/";

/** The handbook's text. Every page and address with it reads it here: 404 for anyone else. */
export async function readHandbok(): Promise<string> {
  await requireQueueWorker();
  const markdown = await readFile(path.join(HANDBOK_DIR, "HANDBOK.md"), "utf8");
  return adSections(markdown, await siteListingsEnabled());
}

export const handbokSections = async () =>
  manualSections(await readHandbok(), { parts: true });

/** What the readers of the handbook call things, beyond the members' words. */
export const HANDBOK_WORDS = [
  "roll behörighet rättighet",
  "konto användare",
  "inkorg ärende kö",
  "inaktivera spärra stänga blockera",
  "tillgång åtkomst",
  "aktivitetslogg logg historik",
  "utskick massmejl",
  "avsluta utträde uppsägning",
  "ägare huvudmedlem",
  "kullnummer numrera omnumrera",
];
