"use server";

import { revalidatePath } from "next/cache";
import { fetchApi, ApiError } from "@/lib/api";
import type { Mode } from "@/lib/mode";

export type Photo = {
  id: string;
  first: boolean;
  allowed: boolean;
  photographer: string | null;
  large: boolean;
  may_tick: boolean;
  may_untick: boolean;
};

export type Photos = {
  individual_id: number;
  photos: Photo[];
  may_edit: boolean;
  max: number;
};

/** status 0: the API was never reached. The page words the failure (photoError). */
export type PhotoResult<T> =
  | { ok: true; data: T }
  | { ok: false; status: number; detail: string };

async function call<T>(run: () => Promise<T>): Promise<PhotoResult<T>> {
  try {
    return { ok: true, data: await run() };
  } catch (e) {
    return e instanceof ApiError
      ? { ok: false, status: e.status, detail: e.detail }
      : { ok: false, status: 0, detail: "" };
  }
}

const list = (number: string) =>
  `/v2/individual/${encodeURIComponent(number)}/foton`;
const one = (id: string) => `/v2/foton/${encodeURIComponent(id)}`;

export async function listPhotos(number: string, env: Mode) {
  return call(() => fetchApi<Photos>(list(number), { expectedMode: env }));
}

export async function addPhoto(number: string, data: FormData, env: Mode) {
  return call(() =>
    fetchApi<Photo>(list(number), {
      method: "POST",
      body: data,
      timeout: 60000, // a ticked photo is large, and the server cuts three sizes of it
      expectedMode: env,
    }),
  );
}

export async function changePhoto(
  id: string,
  change: { allowed?: boolean; photographer?: string; first?: true },
  env: Mode,
) {
  // 204, no body, when the caller cannot see the photo and only took the tick back
  return call(() =>
    fetchApi<Photo | undefined>(one(id), {
      method: "PATCH",
      body: JSON.stringify(change),
      expectedMode: env,
    }),
  );
}

export async function removePhoto(id: string, env: Mode) {
  return call(() =>
    fetchApi<void>(one(id), { method: "DELETE", expectedMode: env }),
  );
}

/** The header's photo is rendered on the server: once after a change or a batch of uploads. */
export async function refreshRabbitPage(number: string) {
  revalidatePath(`/stamboken/individ/${number}`);
}
