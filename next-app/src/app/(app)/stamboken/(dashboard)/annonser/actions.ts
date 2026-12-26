"use server";

import type { EditView, ListingFields, Preview } from "@/lib/marknad";
import { callListings } from "@/lib/marknad-server";

// The seller's writes (#60). The server decides what each may do: see marknad-server.ts.

export async function createListing(fields: ListingFields) {
  return callListings<EditView & { id: number }>("", fields);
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
