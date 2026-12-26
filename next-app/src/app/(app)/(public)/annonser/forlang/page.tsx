import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LinkActions } from "@/components/marknad/LinkActions.client";
import styles from "@/components/marknad/marknad.module.css";
import { listingsEnabled } from "@/lib/marknad-server";

export const metadata: Metadata = { title: "Din annons" };

/** The link in the reminder mail, /annonser/forlang#<token>: no login. */
export default async function LinkPage() {
  if (!(await listingsEnabled())) notFound();
  return (
    <div className={`${styles.page} ${styles.stack} ${styles.narrow}`}>
      <h1 className={styles.title}>Din annons</h1>
      <LinkActions />
    </div>
  );
}
