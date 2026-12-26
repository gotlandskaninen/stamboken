"use server";

import { randomUUID } from "node:crypto";
import { cookies } from "next/headers";
import { accountKey, callListings, getAccount } from "@/lib/marknad-server";
import { sessionCookieOptions } from "@/lib/mode";

// Contact, report, removal and the reminder's link (#60). Every call is byHost: see marknad-server.ts.

/** The browser's own secret, which a code is bound to. */
const BROWSER = "svar_kod";

export async function sendReply(
  id: number,
  message: {
    konto: string;
    body: string;
    email: string;
    webbplats: string;
    /** A new code for a message that waits for one. */
    igen?: boolean;
  },
) {
  const jar = await cookies();
  const browser = jar.get(BROWSER)?.value ?? randomUUID();
  const answer = await callListings<{
    message_id: number;
    code_required: boolean;
    reply_to: string;
  }>(`/${Number(id)}/svar`, { ...message, browser });
  // Only now: a cookie set in an action renders the page again, and after a refusal the ad may be gone and the
  // written message with it. Set again each time, so that it lasts as long as the newest code.
  if (answer.ok && answer.code_required)
    jar.set(BROWSER, browser, { ...sessionCookieOptions, maxAge: 10 * 60 });
  return answer;
}

export async function confirmCode(id: number, messageId: number, code: string) {
  const browser = (await cookies()).get(BROWSER)?.value ?? "";
  return callListings(`/${Number(id)}/svar/kod`, {
    message_id: messageId,
    code,
    browser,
  });
}

export async function contactDetails(id: number) {
  return callListings<{ phone: string | null; email: string | null }>(
    `/${Number(id)}/kontaktuppgifter`,
    {},
  );
}

export async function reportListing(
  id: number,
  report: { body: string; email: string; webbplats: string },
) {
  return callListings(`/${Number(id)}/anmal`, report);
}

export async function removeListing(id: number, note: string) {
  return callListings(`/${Number(id)}/avsluta`, { note });
}

/** Asked after a 409: another account may have signed in from another tab. */
export async function currentAccount() {
  return accountKey(await getAccount());
}

// The reminder's link: the token alone speaks, in the body and never in an address.

export async function lookUpLink(token: string) {
  return callListings<{
    id: number;
    title: string;
    expires_at: string;
    may_extend: boolean;
    reason: string | null;
  }>("/lank/visa", { token }, { credentials: "omit" });
}

export async function extendByLink(token: string) {
  return callListings<{ expires_at: string }>(
    "/lank/forlang",
    { token },
    { credentials: "omit" },
  );
}

export async function endByLink(token: string) {
  return callListings("/lank/avsluta", { token }, { credentials: "omit" });
}
