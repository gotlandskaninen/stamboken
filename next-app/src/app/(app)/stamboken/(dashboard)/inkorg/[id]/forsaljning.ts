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
 * waits for the seller's answer. With `decide`, genbanksansvarig registers the
 * sale at once instead, when nobody can be asked (#450); with `signed`, any
 * handler does, who has seen the seller's signature on the certificate (#734).
 */
export async function createSaleRequest(
  id: number,
  document: number,
  rabbit: string,
  seller: string,
  buyer: string,
  /** Null: nobody knows it, and the seller is asked for it (#761). */
  saleDate: string | null,
  env: Mode,
  decide = false,
  /** #617: `compared` and `registry_kept`, the table's rows the handler let the registry stand for. */
  extra: Record<string, unknown> = {},
  signed = false,
): Promise<ActionResult<{ id: number; state: string }>> {
  try {
    const data = await fetchApi<{ id: number; state: string }>(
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
          date_unknown: saleDate === null,
          decide,
          signed,
          ...extra,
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

/**
 * "Dra tillbaka begäran" (Jonas 2026-12-07): the item's handler takes back a
 * request the item made while it waits, one sent by mistake. The item goes
 * back to them, and the certificate can ask again.
 */
export async function retractSaleRequest(
  id: number,
  request: number,
  env: Mode,
): Promise<ActionResult<{ state: string }>> {
  try {
    const data = await fetchApi<{ state: string }>(
      `/v2/inkorg/${id}/forsaljningsbegaran/${request}/dra-tillbaka`,
      { method: "POST", expectedMode: env },
    );
    revalidatePath("/stamboken/inkorg");
    revalidatePath(`/stamboken/inkorg/${id}`);
    return { ok: true, data };
  } catch (e) {
    if (e instanceof ApiError) return refused(e);
    throw e;
  }
}
