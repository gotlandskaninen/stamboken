"use server";

import { revalidatePath } from "next/cache";
import { ApiError, fetchApi } from "@/lib/api";
import type { Mode } from "@/lib/mode";
import type { ActionResult } from "../actions";
import type { HeldElsewhere } from "../lib";

function refused(e: ApiError) {
  return {
    ok: false as const,
    problem: {
      status: e.status,
      title: e.title,
      detail: e.detail,
      extensions: e.extensions,
    },
  };
}

/**
 * "Köpt kanin" (#374): the rabbit of the item's genebank that `query` names,
 * its number or its certificate's, and the herd holding it, the seller.
 */
export async function findSaleRabbit(
  id: number,
  query: string,
  env: Mode,
): Promise<ActionResult<HeldElsewhere>> {
  try {
    const data = await fetchApi<HeldElsewhere>(
      `/v2/inkorg/${id}/forsaljningsbegaran/kanin?q=${encodeURIComponent(query)}`,
      { expectedMode: env },
    );
    return { ok: true, data };
  } catch (e) {
    if (e instanceof ApiError) return refused(e);
    throw e;
  }
}

/**
 * "Skapa försäljningsbegäran" (#374): the item's handler asks `seller`, the
 * herd the item showed holding `rabbit`, the one `document`'s certificate is of, to
 * sell it to `buyer`, the item's herd as the form showed it. The item then
 * waits for the seller's answer.
 */
export async function createSaleRequest(
  id: number,
  document: number,
  rabbit: string,
  seller: string,
  buyer: string,
  saleDate: string,
  env: Mode,
): Promise<ActionResult<{ id: number }>> {
  try {
    const data = await fetchApi<{ id: number }>(
      `/v2/inkorg/${id}/forsaljningsbegaran`,
      {
        method: "POST",
        expectedMode: env,
        body: JSON.stringify({
          document,
          number: rabbit,
          seller,
          buyer,
          sale_date: saleDate,
        }),
      },
    );
    revalidatePath("/stamboken/inkorg");
    revalidatePath(`/stamboken/inkorg/${id}`);
    return { ok: true, data };
  } catch (e) {
    if (e instanceof ApiError) return refused(e);
    throw e;
  }
}
