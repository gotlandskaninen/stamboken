"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { EMAIL_CHANGE_HREF } from "@/lib/inkorg";
import { useOptionalMode } from "@/lib/mode-context";
import type { UserContext } from "@/lib/user-context";

// What the server can mail (utils.mail._normalize).
const MAILABLE = /^[^@\s<>,;"']+@[^@\s<>,;"']+$/;

/** As the server's user_address (mail.py): the matrikel's address before the account's own, "" without either. */
export function mailAddress(user: UserContext): string {
  const own = user.email.trim();
  return user.register_email || (MAILABLE.test(own) ? own : "");
}

/** "Vi mejlar dig på …", with the way to change it where it can be changed: never in testmiljön. */
export function MailAddressLine({
  user,
  newTab = false,
}: {
  user: UserContext;
  newTab?: boolean;
}) {
  const mode = useOptionalMode();
  const [reread, setReread] = useState<UserContext | null>(null);
  const canChange = user.can_change_email && mode === "prod";
  // The address may have been changed in the other tab since the page was read. Signed out by the change, the old
  // one stays until login.
  useEffect(() => {
    if (!newTab || !canChange) return;
    let latest: AbortController | undefined; // a slow answer from before the change must not come last
    const read = async () => {
      if (document.visibilityState !== "visible") return;
      latest?.abort();
      latest = new AbortController();
      try {
        const res = await fetch("/api/user", { signal: latest.signal });
        if (res.ok) setReread((await res.json()) as UserContext);
      } catch {
        // No answer: the receipt names the address used.
      }
    };
    read();
    document.addEventListener("visibilitychange", read);
    window.addEventListener("focus", read); // two windows side by side are both visible all along
    return () => {
      latest?.abort();
      document.removeEventListener("visibilitychange", read);
      window.removeEventListener("focus", read);
    };
  }, [newTab, canChange]);
  const address = mailAddress(reread?.id === user.id ? reread : user);
  if (!address) return null;
  return (
    <>
      Vi mejlar dig på{" "}
      <strong style={{ overflowWrap: "anywhere" }}>{address}</strong>
      {canChange && (
        <>
          {" "}
          <Link
            href={EMAIL_CHANGE_HREF}
            className="sb-link"
            {...(newTab && { target: "_blank", rel: "noopener" })}
          >
            Byt adress
          </Link>
        </>
      )}
    </>
  );
}
