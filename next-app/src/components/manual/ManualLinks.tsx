import Link from "next/link";
import type { ManualLink } from "@/lib/manualQuestions";
import styles from "./ManualStart.module.css";

/** Links into the manual, one on each row. */
export function ManualLinks({
  links,
  className = "",
}: {
  links: ManualLink[];
  className?: string;
}) {
  return (
    <ul className={`${styles.links} ${className}`}>
      {links.map(({ text, href }) => (
        <li key={text}>
          {href.startsWith("#") ? (
            // on this page: a plain link moves the keyboard's focus along
            <a href={href}>{text}</a>
          ) : (
            <Link href={href} prefetch={false}>
              {text}
            </Link>
          )}
        </li>
      ))}
    </ul>
  );
}
