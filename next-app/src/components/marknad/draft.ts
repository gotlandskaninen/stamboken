import type { Mode } from "@/lib/mode";

// What someone has written and not yet published or saved (an ad, a note in the inbox): in the tab only (sessionStorage), per account and
// database, so that it is back after a new sign-in and another account never gets it.

/**
 * `ad`: an ad's id; `kanin` and `kull`: a rabbit's and a litter's, before there is an ad; neither: a new wanted ad.
 * The series of ids overlap.
 */
export const draftKey = (
  account: number,
  host: Mode,
  of: { ad: number } | { kanin: number } | { kull: number } | { wanted: true },
) =>
  `marknad:${account}:${host}:${"ad" in of ? of.ad : "kanin" in of ? `kanin${of.kanin}` : "kull" in of ? `kull${of.kull}` : "sok"}`;

/** An internal note on a case in the inbox (#743). */
export const noteKey = (account: number, host: Mode, item: number) =>
  `inkorg:${account}:${host}:${item}`;

/** An answer to a colleague's question, by the note that asked (#409). */
export const answerKey = (
  account: number,
  host: Mode,
  item: number,
  question: number,
) => `inkorg:${account}:${host}:${item}:svar${question}`;

/** The questions on the case that the tab keeps a half-written answer to. */
export function answerDrafts(account: number, host: Mode, item: number) {
  const start = answerKey(account, host, item, 0).slice(0, -1);
  try {
    return Object.keys(sessionStorage)
      .filter((key) => key.startsWith(start))
      .map((key) => Number(key.slice(start.length)));
  } catch {
    return [];
  }
}

/** A question or an answer to be mailed about a case in the inbox (#773). */
export const askKey = (account: number, host: Mode, item: number) =>
  `inkorg:${account}:${host}:${item}:mejl`;

/** What is written to the sender about a missing file, or on a request to change the sex (#868). */
export const caseKey = (
  account: number,
  host: Mode,
  item: number,
  form: "bilaga" | "kon",
) => `inkorg:${account}:${host}:${item}:${form}`;

/** What is typed in the inbox is about other people: it goes when one signs out. */
export function forgetInboxDrafts() {
  try {
    for (const key of Object.keys(sessionStorage))
      if (key.startsWith("inkorg:")) sessionStorage.removeItem(key);
  } catch {}
}

// storage may be switched off or full: then nothing is kept
export function forgetDraft(key: string) {
  try {
    sessionStorage.removeItem(key);
  } catch {}
}

export function keepDraft(key: string, value: object) {
  try {
    sessionStorage.setItem(key, JSON.stringify(value));
  } catch {}
}

export function recallDraft<T extends object>(key: string): Partial<T> | null {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(key) ?? "null");
    return value && typeof value === "object" ? (value as Partial<T>) : null;
  } catch {
    return null;
  }
}
