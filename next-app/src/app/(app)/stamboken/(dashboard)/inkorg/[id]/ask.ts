"use server";

import { revalidatePath } from "next/cache";
import { ApiError, fetchApi } from "@/lib/api";
import type { Mode } from "@/lib/mode";
import type { ActionResult } from "../actions";
import type { InboxItem, Rect } from "../lib";

const isId = (n: unknown): n is number =>
  Number.isSafeInteger(n) && (n as number) > 0;

/**
 * Who the question goes to: the item's sender (…/svara), the holder of the
 * herd the handler chose (…/fraga-besattning), or the genebank's other managers.
 */
export type AskTo = "avsandaren" | "innehavaren" | "genbanksansvarig";

/** #879: what a letter about a wrong certificate was written from: refused once that has changed. */
export interface SeenPaper {
  event: number;
  rows: Record<string, unknown>;
}

const PATH: Record<AskTo, string> = {
  avsandaren: "svara",
  innehavaren: "fraga-besattning",
  genbanksansvarig: "fraga-genbanksansvarig",
};

/**
 * "Svara avsändaren" (POST …/svara), "Fråga uppfödaren" (POST …/fraga-besattning) and
 * "Fråga genbanksansvarig" (POST …/fraga-genbanksansvarig, docs/inkorg.md):
 * the question to `to`, and the framed part of a document's photo when there
 * is one, with the rotation and straighten it was drawn in: the API refuses it
 * when the photo has been turned since. "Fråga uppfödaren" names the `herd`
 * whose holder is asked. A route each, so an older API refuses a question it
 * does not know rather than mail someone else.
 */
export async function askBreeder(
  id: number,
  text: string,
  env: Mode,
  part: {
    document: number;
    crop: Rect;
    rotation: number;
    straighten: number;
  } | null = null,
  to: AskTo = "innehavaren",
  herd: string | null = null,
  /** The rabbit the letter is about, when it is to the herd that has it: refused if that is another by now. */
  heldRabbit: number | null = null,
  /** The certificate the letter asks the breeder to correct (#832). */
  newPaperFor: number | null = null,
  /** #879: which letter to the one who has the sold rabbit; #850: phoned or posted, so no mail goes. */
  how: {
    paper_letter?: "vanta" | "ratta" | "klart";
    by_hand?: true;
    seen_paper?: SeenPaper;
  } = {},
): Promise<ActionResult<InboxItem>> {
  if (
    !isId(id) ||
    typeof text !== "string" ||
    (part && !isId(part.document)) ||
    !Object.hasOwn(PATH, to) ||
    (herd !== null && (typeof herd !== "string" || herd.length > 20)) ||
    (heldRabbit !== null && !isId(heldRabbit)) ||
    (newPaperFor !== null && !isId(newPaperFor))
  )
    return {
      ok: false,
      problem: {
        status: 400,
        title: "Ogiltig begäran",
        detail:
          herd !== null && herd.length > 20
            ? "Besättningen är för lång."
            : "Skriv frågan.",
      },
    };
  const body = {
    text,
    ...(part && {
      document: part.document,
      crop: part.crop,
      rotation: part.rotation,
      straighten: part.straighten,
    }),
    ...(herd !== null && { herd }),
    ...(heldRabbit !== null && { held_rabbit: heldRabbit }),
    ...(newPaperFor !== null && { new_paper_for: newPaperFor }),
    ...(how.paper_letter && { paper_letter: how.paper_letter }),
    ...(how.by_hand && { by_hand: true }),
    ...(how.seen_paper && { seen_paper: how.seen_paper }),
  };
  try {
    const data = await fetchApi<InboxItem>(`/v2/inkorg/${id}/${PATH[to]}`, {
      method: "POST",
      expectedMode: env,
      body: JSON.stringify(body),
    });
    revalidatePath("/stamboken/inkorg");
    revalidatePath(`/stamboken/inkorg/${id}`);
    return { ok: true, data };
  } catch (e) {
    if (e instanceof ApiError)
      return {
        ok: false,
        problem: {
          status: e.status,
          title: e.title,
          detail: e.detail,
          extensions: e.extensions,
        },
      };
    throw e;
  }
}
