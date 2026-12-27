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
  const [changing, setChanging] = useState(false);
  const [reread, setReread] = useState<UserContext | null>(null);
  // Back from the other tab: the address may be another. Signed out by the change, the old one stays until login.
  useEffect(() => {
    if (!changing) return;
    const read = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const res = await fetch("/api/user");
        const me = res.ok ? ((await res.json()) as UserContext) : null;
        if (me?.id === user.id) setReread(me);
      } catch {
        // No answer: the receipt names the address used.
      }
    };
    document.addEventListener("visibilitychange", read);
    return () => document.removeEventListener("visibilitychange", read);
  }, [changing, user.id]);
  const address = mailAddress(reread ?? user);
  if (!address) return null;
  return (
    <>
      Vi mejlar dig på{" "}
      <strong style={{ overflowWrap: "anywhere" }}>{address}</strong>
      {user.can_change_email && mode === "prod" && (
        <>
          {" "}
          <Link
            href={EMAIL_CHANGE_HREF}
            className="sb-link"
            {...(newTab && {
              target: "_blank",
              rel: "noopener",
              onClick: () => setChanging(true),
            })}
          >
            Byt adress
          </Link>
        </>
      )}
    </>
  );
}
