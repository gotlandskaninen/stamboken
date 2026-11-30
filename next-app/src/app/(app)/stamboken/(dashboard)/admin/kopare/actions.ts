"use server";

import { revalidatePath } from "next/cache";
import { fetchApi, ApiError } from "@/lib/api";
import { requireAdminProdMode } from "../_lib/requireAdminProdMode";

/** Tar bort köparens uppgifter (ADR-0016). Försäljningen står kvar. */
export async function eraseBuyer(
  contactId: number,
): Promise<{ error: string } | void> {
  await requireAdminProdMode(); // MUST be the first line.
  try {
    await fetchApi(`/v2/buyer-contacts/${contactId}`, {
      method: "DELETE",
      forceProd: true,
    });
  } catch (e) {
    if (e instanceof ApiError) return { error: e.detail };
    throw e;
  }
  revalidatePath("/stamboken/admin/kopare");
}
