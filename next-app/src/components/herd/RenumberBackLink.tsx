"use client";

import React from "react";
import Link from "next/link";
import { getIndividualNumber } from "@/app/(app)/stamboken/(dashboard)/min-besattning/actions";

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
  return back && /^\/stamboken\/(?!\/)/.test(back) ? (
    <Link href={back}>Tillbaka till registreringen</Link>
  ) : null;
}
