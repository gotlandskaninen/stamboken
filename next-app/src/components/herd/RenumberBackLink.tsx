"use client";

import React from "react";
import Link from "next/link";
import { getIndividualNumber } from "@/app/(app)/stamboken/(dashboard)/min-besattning/actions";

/**
 * `tillbaka` as a path inside Stamboken on this site, parsed and normalised the way the browser will follow it, or
 * null: never another site, and no `//` a later resolution could read as one (#484).
 */
export function stambokenPath(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value, window.location.origin);
    const inside =
      url.origin === window.location.origin &&
      url.pathname.startsWith("/stamboken/") &&
      !url.pathname.includes("//");
    return inside ? `${url.pathname}${url.search}${url.hash}` : null;
  } catch {
    return null;
  }
}

/**
 * "Tillbaka till <number>" after a renumber (#484): `back` is individ:<id> (the rabbit's number is read now, the
 * renumber may have changed it) or a path inside Stamboken; any other value shows nothing (no open redirect).
 */
export function RenumberBackLink({ back }: { back?: string | null }) {
  const id = /^individ:(\d+)$/.exec(back ?? "")?.[1];
  const [number, setNumber] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (!id) return;
    let current = true;
    getIndividualNumber(Number(id))
      .then((r) => {
        if (current && r.success) setNumber(r.data.number);
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [id]);
  if (id)
    return number ? (
      <Link href={`/stamboken/individ/${encodeURIComponent(number)}`}>
        Tillbaka till {number}
      </Link>
    ) : null;
  const path = stambokenPath(back);
  return path ? <Link href={path}>Tillbaka till registreringen</Link> : null;
}
