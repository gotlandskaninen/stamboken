"use server";
import { revalidatePath } from "next/cache";
import { fetchApi, ApiError } from "@/lib/api";
import type { Mode } from "@/lib/mode";

export async function uploadPhoto(
  number: string,
  formData: FormData,
  env: Mode,
  individualId: number,
) {
  if (!Number.isSafeInteger(individualId) || individualId <= 0)
    return { success: false as const, error: "missing_individual_id" };
  formData.set("individual_id", String(individualId));
  try {
    const res = await fetchApi<{ filename: string }>(
      `/v2/upload/photo/${encodeURIComponent(number)}`,
      { method: "POST", body: formData, timeout: 30000, expectedMode: env },
    );
    revalidatePath(`/stamboken/individ/${number}`);
    return { success: true as const, filename: res.filename };
  } catch (e) {
    if (e instanceof ApiError) {
      return { success: false as const, error: e.detail };
    }
    return { success: false as const, error: "network_error" };
  }
}
