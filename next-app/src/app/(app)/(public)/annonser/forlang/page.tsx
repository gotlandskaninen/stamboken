import type { Metadata } from "next";
import { LinkActions } from "@/components/marknad/LinkActions.client";
import styles from "@/components/marknad/marknad.module.css";

export const metadata: Metadata = { title: "Din annons" };

/** The link in the reminder mail, /annonser/forlang#<token>: no login. */
export default async function LinkPage() {
  return (
    <div className={`${styles.page} ${styles.stack} ${styles.narrow}`}>
      <h1 className={styles.title}>Din annons</h1>
      <LinkActions />
    </div>
  );
}
