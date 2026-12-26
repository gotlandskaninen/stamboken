import { cache } from "react";
import { ApiError, fetchApi } from "./api";
import type { Listing, Sender, Viewer } from "./marknad";
import type { UserContext } from "./user-context";

// Every call to marknad is byHost: the host, never sb_mode, says which database.

/** The public ads, newest first. */
export async function getListings(): Promise<Listing[]> {
  const { ads } = await fetchApi<{ ads: Listing[] }>("/v2/marknad", {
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

/** The server's ANNONSER flag; throws when it does not answer. */
export const listingsStatus = () =>
  fetchApi<{ enabled: boolean }>("/v2/marknad/status", {
    byHost: true,
    timeout: 2500,
  }).then((status) => status.enabled === true);

/** For menus and buttons: off when the server does not answer. One call per request. */
export const listingsEnabled = cache(() => listingsStatus().catch(() => false));

/** Who is signed in of the host's database, where the ads are; null for nobody. */
export function getAccount(): Promise<UserContext | null> {
  return fetchApi<UserContext>("/user", { byHost: true }).catch((error) => {
    if (error instanceof ApiError && error.status === 401) return null;
    throw error;
  });
}

/** The account as POST /<id>/svar wants to hear it: the one the form was shown to. */
export const accountKey = (user: UserContext | null) =>
  user ? `konto-${user.id}` : "ingen";

export function getSender(id: number) {
  return fetchApi<Sender>(`/v2/marknad/${id}/avsandare`, { byHost: true });
}
