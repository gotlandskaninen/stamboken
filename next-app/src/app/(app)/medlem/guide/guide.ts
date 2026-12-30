import { readFile } from "node:fs/promises";
import path from "node:path";
import { notFound } from "next/navigation";
import { getUser } from "@/lib/auth";
import { manualSections } from "@/lib/manualSections";
import type { UserContext } from "@/lib/user-context";

// The matrikel guide is for the people who keep the member register, so it
// lives outside public/ and is served only to them (next.config.js traces the
// folder into the standalone build).
export const GUIDE_DIR = path.join(process.cwd(), "content", "matrikel-guide");
export const GUIDE_IMAGE_URL = "/medlem/guide/bild/";

export function canReadGuide(user: UserContext | null): boolean {
  return Boolean(user?.is_admin) || Boolean(user?.is_matrikel_admin);
}

/** The guide's text. Every page and address with it reads it here. */
export async function readGuide(): Promise<string> {
  // Not a 403: everyone else should not learn the page exists.
  if (!canReadGuide(await getUser())) notFound();
  return readFile(path.join(GUIDE_DIR, "GUIDE.md"), "utf8");
}

export const guideSections = async () =>
  manualSections(await readGuide(), { parts: true });

/** What the readers of the guide call things, beyond the members' words. */
export const GUIDE_WORDS = [
  "avgift medlemsavgift betalning betalat betala",
  "avsluta utträde uppsägning lämna",
  "anonymisera gallra radera",
  "exportera export excel csv lista",
  "statistik siffror antal",
  "ansökan medlemsansökan",
  "neka avslå",
  "godkänna anta",
];
