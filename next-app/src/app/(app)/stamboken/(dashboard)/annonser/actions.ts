"use server";

import type { EditView, ListingFields, Preview } from "@/lib/marknad";
import { callListings, getEditView } from "@/lib/marknad-server";

// The seller's writes (#60). The server decides what each may do: see marknad-server.ts.

/** `konto`: the account the form was made for; another one that has signed in since gets a 409. */
export async function createListing(konto: string, fields: ListingFields) {
  return callListings<EditView & { id: number }>("", { ...fields, konto });
}

export async function updateListing(
  id: number,
  fields: ListingFields,
  seenUpdatedAt: string,
) {
  return callListings<EditView>(
    `/${Number(id)}`,
    { ...fields, seen_updated_at: seenUpdatedAt },
    { method: "PATCH" },
  );
}

export async function previewListing(id: number, fields: ListingFields) {
  return callListings<Preview>(`/${Number(id)}/forhandsgranska`, fields);
}

export async function publishListing(id: number, seenUpdatedAt: string) {
  return callListings<EditView>(`/${Number(id)}/publicera`, {
    seen_updated_at: seenUpdatedAt,
  });
}

export async function extendListing(id: number) {
  return callListings<EditView>(`/${Number(id)}/forlang`, {});
}

/** Asked after a refused "Publicera": the answer to an earlier one may have been lost. */
export async function isPublished(id: number, sent: ListingFields) {
  // as sent: another tab may have published something else
  const same = (saved: ListingFields) =>
    Object.entries(saved).every(([key, value]) => {
      const mine: unknown = sent[key as keyof ListingFields];
      // a photo gone since is no difference; one the saved ad shows that `sent` does not is
      return key === "photos"
        ? Object.entries(value as Record<string, boolean>).every(
            ([id, on]) =>
              ((mine ?? {}) as Record<string, boolean>)[id] === on || !on,
          ) &&
            Object.entries((mine ?? {}) as Record<string, boolean>).every(
              ([id, on]) =>
                ((value as Record<string, boolean>)[id] ?? on) === on,
            )
        : comparable(value) === comparable(mine);
    });
  return getEditView(Number(id)).then(
    ({ state, fields }) =>
      (state === "publik" || state === "vilar") && same(fields),
    () => false,
  );
}

const comparable = (value: unknown) =>
  Array.isArray(value) ? [...value].sort().join() : String(value ?? "").trim();
