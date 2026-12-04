"use server";

import { revalidatePath } from "next/cache";
import { fetchApi, ApiError } from "@/lib/api";
import type { Mode } from "@/lib/mode";

export async function markNoticesRead(
  body: { ids: number[] } | { all: true },
  env: Mode,
): Promise<{ ok: boolean }> {
  try {
    await fetchApi("/v2/inkorg/notiser/las", {
      method: "POST",
      body: JSON.stringify(body),
      expectedMode: env,
    });
    // Refresh the unread badge in the menu.
    revalidatePath("/stamboken", "layout");
    return { ok: true };
  } catch (e) {
    if (e instanceof ApiError) return { ok: false };
    throw e;
  }
}

export async function setMailNotices(
  mailEnabled: boolean,
  env: Mode,
): Promise<{ ok: true; mailEnabled: boolean } | { ok: false; error: string }> {
  try {
    const res = await fetchApi<{ mail_enabled: boolean }>(
      "/v2/inkorg/notiser/installning",
      {
        method: "PUT",
        body: JSON.stringify({ mail_enabled: mailEnabled }),
        expectedMode: env,
      },
    );
    return { ok: true, mailEnabled: res.mail_enabled };
  } catch (e) {
    if (e instanceof ApiError) return { ok: false, error: e.detail };
    throw e;
  }
}

export async function reviewBuyerEmail(
  id: number,
  review: { confirm: true } | { name: string; email: string },
  env: Mode,
) {
  try {
    await fetchApi(`/v2/buyer-contacts/${id}/review-email`, {
      method: "POST",
      body: JSON.stringify(review),
      expectedMode: env,
    });
    return { ok: true } as const;
  } catch (e) {
    if (e instanceof ApiError) return { ok: false, error: e.detail } as const;
    throw e;
  }
}
