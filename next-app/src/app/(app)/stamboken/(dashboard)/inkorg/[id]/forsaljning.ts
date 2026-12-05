"use server";

import { revalidatePath } from "next/cache";
import { ApiError, fetchApi } from "@/lib/api";
import type { Mode } from "@/lib/mode";
import type { ActionResult } from "../actions";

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
