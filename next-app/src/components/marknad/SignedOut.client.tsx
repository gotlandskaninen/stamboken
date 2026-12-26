import Link from "next/link";
import styles from "./marknad.module.css";

/** A session that has ended, and the way back to this page. Shown after a press, so there is a window. */
export function SignedOut({ text, link }: { text: string; link: string }) {
  const here = window.location.pathname + window.location.search;
  return (
    <>
      <p role="alert" className={styles.error}>
        {text}
      </p>
      <Link
        href={`/auth/sign-in?return_to=${encodeURIComponent(here)}`}
        className={styles.link}
      >
        {link}
      </Link>
    </>
  );
}
