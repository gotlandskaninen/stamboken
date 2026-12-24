"use server";

import { revalidatePath } from "next/cache";
import { fetchApi, ApiError } from "@/lib/api";
import { requireAdminProdMode } from "../_lib/requireAdminProdMode";

/** Takes the tick back for someone who asked the association to. The photo stays on the rabbit. */
export async function withdrawPermission(
  photoId: string,
): Promise<{ error: string } | void> {
  await requireAdminProdMode(); // MUST be the first line.
  try {
    await fetchApi(`/v2/foton/${encodeURIComponent(photoId)}`, {
      method: "PATCH",
      body: JSON.stringify({ allowed: false }),
      forceProd: true,
    });
  } catch (e) {
    if (e instanceof ApiError) return { error: e.detail };
    throw e;
  }
  revalidatePath("/stamboken/admin/bilder");
}
