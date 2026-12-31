import { headers } from "next/headers";
import { cache } from "react";
import { ApiError, fetchApi } from "./api";
import {
  type Answer,
  type EditView,
  type Listing,
  type LitterListingState,
  NOT_SENT,
  type OwnListing,
  type Sender,
  type Underlag,
  type Viewer,
} from "./marknad";
import { isTestHost } from "./mode";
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

/** The server's ANNONSER flag; throws when it does not answer. The same for everyone, so asked without the session. */
export const listingsStatus = () =>
  fetchApi<{ enabled: boolean }>("/v2/marknad/status", {
    byHost: true,
    credentials: "omit",
    timeout: 2500,
  }).then((status) => status.enabled === true);

/** For menus and buttons: off when the server does not answer. One call per request. */
export const listingsEnabled = cache(() => listingsStatus().catch(() => false));

const known = new Map<boolean, { on: boolean; until: number }>();

/**
 * For the website, where every page has the links: asked once a minute and host, not once a visitor. The last answer
 * stands when the server is down, or a closed forum would open again in the menu.
 */
export const siteListingsEnabled = cache(async () => {
  const testHost = isTestHost(await headers());
  const last = known.get(testHost);
  if (last && Date.now() < last.until) return last.on;
  const keep = (on: boolean, seconds: number) => {
    known.set(testHost, { on, until: Date.now() + seconds * 1000 });
    return on;
  };
  // one visitor asks and waits; the others get the last answer meanwhile
  if (last) keep(last.on, 10);
  return listingsStatus().then(
    (on) => keep(on, 60),
    // read again: another visitor may have had an answer by now
    () => keep(known.get(testHost)?.on ?? false, 10),
  );
});

export const getLitterUnderlag = (breedingId: number) =>
  fetchApi<Underlag>(`/v2/marknad/underlag?kull=${Number(breedingId)}`, {
    byHost: true,
  });

/** The `ad` field of each litter of the herd, by breeding id. */
export const getLitterAds = (herdId: number) =>
  fetchApi<Record<string, LitterListingState>>(
    `/v2/marknad/kullar?besattning=${Number(herdId)}`,
    { byHost: true },
  );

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

/** A write for an action: a refusal is an answer with the server's own words, never a throw. */
export async function callListings<T extends object>(
  path: string,
  body: object,
  {
    method = "POST",
    credentials,
  }: { method?: "POST" | "PATCH"; credentials?: "omit" } = {},
): Promise<Answer<T>> {
  try {
    const data = await fetchApi<T>(`/v2/marknad${path}`, {
      method,
      body: JSON.stringify(body),
      byHost: true,
      ...(credentials && { credentials }),
    });
    return { ...data, ok: true };
  } catch (error) {
    if (!(error instanceof ApiError))
      return { ok: false, status: 0, error: NOT_SENT };
    const { status, detail, extensions } = error;
    const { field } = extensions;
    return {
      ok: false,
      status,
      // a fault's or a time-out's text is not for the reader; 503 is the ads' own sentence
      error:
        status === 408 || (status >= 500 && status !== 503) ? NOT_SENT : detail,
      ...(typeof field === "string" && { field }),
    };
  }
}

/** `sale`: whether the reader may advertise a rabbit, as `state` on the rabbit's page; null without a herd. */
export const getOwnListings = () =>
  fetchApi<{ ads: OwnListing[]; sale: "kan" | "ej_kopplad" | null }>(
    "/v2/marknad/mina",
    { byHost: true },
  );

export const getEditView = (id: number) =>
  fetchApi<EditView>(`/v2/marknad/${id}/redigera`, { byHost: true });

export function getUnderlag(number: string, individualId: number) {
  const query = new URLSearchParams({
    kanin: number,
    id: String(individualId),
  });
  return fetchApi<Underlag>(`/v2/marknad/underlag?${query}`, { byHost: true });
}

/** The basis of a wanted ad's form; 403 without an active membership. */
export const getWantedBasis = () =>
  fetchApi<Underlag>("/v2/marknad/underlag?typ=sok", { byHost: true });

/** For the button: the server alone knows who is a member. */
export const mayWriteWanted = () =>
  getWantedBasis().then(
    () => true,
    () => false,
  );

/** How many ads are ticked for Koharen; null when the account may not fetch them or the server did not say. */
export const getKoharenCount = () =>
  fetchApi<{ count: number }>("/v2/marknad/koharen", { byHost: true }).then(
    ({ count }) => count,
    () => null,
  );
