import { cache } from "react";
import { fetchApi } from "./api";
import type { Listing, Viewer } from "./marknad";

// Every call to marknad is byHost: the host, never sb_mode, says which database.

/** The public ads, newest first; `ras` is a genebank's id. */
export async function getListings(ras?: number): Promise<Listing[]> {
  const query = ras === undefined ? "" : `?ras=${ras}`;
  const { ads } = await fetchApi<{ ads: Listing[] }>(`/v2/marknad${query}`, {
    byHost: true,
  });
  return ads;
}

/** Throws ApiError 404 for an ad this reader cannot see. `anonymous` asks as someone not signed in. */
export function getListing(id: number, { anonymous = false } = {}) {
  return fetchApi<Listing & { viewer: Viewer }>(`/v2/marknad/${id}`, {
    byHost: true,
    ...(anonymous && { credentials: "omit" }),
  });
}

/** The server's ANNONSER flag, off when it does not answer. One call per request. */
export const listingsEnabled = cache(() =>
  fetchApi<{ enabled: boolean }>("/v2/marknad/status", {
    byHost: true,
    timeout: 2500,
  })
    .then((status) => status.enabled === true)
    .catch(() => false),
);
