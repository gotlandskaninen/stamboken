"use server";

import { cookies } from "next/headers";
import { fetchApi, ApiError } from "@/lib/api";
import type { Mode } from "@/lib/mode";

export type TyckTillResult =
  | {
      ok: true;
      issueUrl: string | null;
      visibility: "publik" | "privat";
      images: number;
      replyTo: string | null;
    }
  | { ok: false; status: number; error: string; field?: string };

// Not forceProd: a logged-in tester in the testmiljö reaches api-test, whose
// issues get the label `testmiljö`. 30 s: the images are encoded and GitHub
// may take up to ten seconds (docs/tyck-till.md).
// A page without an environment (the public site) routes by the cookie as before: an anonymous visitor goes
// to production. A signed-in one is isolated to the test environment like every other write.
export async function sendTyckTill(
  formData: FormData,
  env: Mode,
  pageHasEnvironment: boolean,
): Promise<TyckTillResult> {
  try {
    const res = await fetchApi<{
      issue_url: string | null;
      visibility: "publik" | "privat";
      images: number;
      reply_to: string | null;
    }>("/v2/tyck-till", {
      method: "POST",
      body: formData,
      timeout: 30000,
      expectedMode: env,
      isolateDemo:
        pageHasEnvironment || !!(await cookies()).get("session")?.value,
    });
    return {
      ok: true,
      issueUrl: res.issue_url,
      visibility: res.visibility,
      images: res.images,
      replyTo: res.reply_to,
    };
  } catch (e) {
    if (e instanceof ApiError) {
      const field = e.extensions?.field;
      return {
        ok: false,
        status: e.status,
        error: e.detail,
        ...(typeof field === "string" ? { field } : {}),
      };
    }
    return { ok: false, status: 0, error: "" };
  }
}
