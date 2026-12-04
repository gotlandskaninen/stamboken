"use server";

import { revalidatePath } from "next/cache";
import { ApiError, fetchApi } from "@/lib/api";
import type { ActionResult } from "../actions";
import type { InboxItem, Rect } from "../lib";

const isId = (n: unknown): n is number =>
  Number.isSafeInteger(n) && (n as number) > 0;

/** Who the question goes to: the item's sender (…/svara), or the certificate's breeder (…/fraga). */
export type AskTo = "avsandaren" | "innehavaren";

/**
 * "Svara avsändaren" (POST …/svara) and "Fråga uppfödaren" (POST …/fraga,
 * docs/inkorg.md): the question to `to`, and the framed part of a document's
 * photo when there is one, with the rotation and straighten it was drawn in:
 * the API refuses it when the photo has been turned since. "Fråga uppfödaren"
 * names the `document` whose breeder is asked. Two routes, so an older API
 * refuses a reply to the sender rather than mail the holder.
 */
export async function askBreeder(
  id: number,
  text: string,
  part: {
    document: number;
    crop: Rect;
    rotation: number;
    straighten: number;
  } | null = null,
  to: AskTo = "innehavaren",
  document: number | null = null,
): Promise<ActionResult<InboxItem>> {
  if (
    !isId(id) ||
    typeof text !== "string" ||
    (part && !isId(part.document)) ||
    (document !== null && !isId(document))
  )
    return {
      ok: false,
      problem: {
        status: 400,
        title: "Ogiltig begäran",
        detail: "Skriv frågan.",
      },
    };
  const body = part
    ? {
        text,
        document: part.document,
        crop: part.crop,
        rotation: part.rotation,
        straighten: part.straighten,
      }
    : document !== null
      ? { text, document }
      : { text };
  try {
    const path = to === "avsandaren" ? "svara" : "fraga";
    const data = await fetchApi<InboxItem>(`/v2/inkorg/${id}/${path}`, {
      method: "POST",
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
