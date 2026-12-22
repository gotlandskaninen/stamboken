import Link from "next/link";
import { ApiError } from "@/lib/api";
import ds from "@/styles/ds-admin.module.css";
import styles from "./medlem.module.css";

/** What a page of the matrikel shows a reader without rights to it (#474). */
export function NoAccess() {
  return (
    <div className={styles.container}>
      <p className={ds["ad-hint"]}>
        Du har ingen behörighet till matrikeln.{" "}
        <Link href="/stamboken">Till Stamboken</Link>
      </p>
    </div>
  );
}

/** For `.catch()` on a page's first read: 403 gives null, the rest is thrown on. */
export function nullOn403(err: unknown): null {
  if (err instanceof ApiError && err.status === 403) return null;
  throw err;
}
