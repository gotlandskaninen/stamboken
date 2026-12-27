"use client";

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
  const address = mailAddress(user);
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
            {...(newTab && { target: "_blank", rel: "noopener" })}
          >
            Byt adress
          </Link>
        </>
      )}
    </>
  );
}
