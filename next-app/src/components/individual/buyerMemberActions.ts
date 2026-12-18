"use server";

import { fetchApi, ApiError } from "@/lib/api";

export type MemberHit = {
  member_id: number;
  name: string;
  member_number?: number;
  herds: { genebank_id: number; herd: string }[];
};

export type MemberLookup =
  | { ok: true; items: MemberHit[] }
  | { ok: false; status: number; detail: string };

/**
 * #507: the member who buys a rabbit without a herd in its genebank. A reader of the matrikel searches freely
 * (`search`); anyone else gives the member number and the surname. The API logs each lookup, never the words.
 */
export async function findBuyerMember(query: {
  genebank: number;
  search?: string;
  nummer?: string;
  efternamn?: string;
}): Promise<MemberLookup> {
  const params = new URLSearchParams({ genebank: String(query.genebank) });
  for (const key of ["search", "nummer", "efternamn"] as const)
    if (query[key]) params.set(key, query[key]);
  try {
    return {
      ok: true,
      items: (
        await fetchApi<{ items: MemberHit[] }>(
          `/v2/kopare/medlem?${params.toString()}`,
        )
      ).items,
    };
  } catch (e) {
    if (e instanceof ApiError)
      return { ok: false, status: e.status, detail: e.detail };
    return { ok: false, status: 0, detail: "" };
  }
}
