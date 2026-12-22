import Link from "next/link";
import ReactMarkdown from "react-markdown";
import { Masthead } from "@/components/shell/Masthead";
import styles from "@/components/fargatlas/fargatlas.module.css";
import { fetchApi } from "@/lib/api";

export const dynamic = "force-dynamic";

export const metadata = { title: "Avelsråd" };

/** The association's breeding advice; the text is on the server (PRIVATE_UPLOAD_FOLDER), never in the repo. */
export default async function AvelsradPage() {
  const data = await fetchApi<{ text: string | null }>("/v2/avelsrad").catch(
    () => null,
  );
  return (
    <>
      <Masthead eyebrow="Resurser" title="Avelsråd" />
      <div className={styles.container}>
        {!data ? (
          <p role="alert">
            Avelsråden gick inte att hämta.{" "}
            <Link href="/stamboken/avelsrad">Försök igen</Link>
          </p>
        ) : !data.text ? (
          <p className={styles.intro}>
            Avelsråden finns inte här än. Fråga genbanksansvarig för rasen, se{" "}
            <Link className="sb-link" href="/kontakt">
              kontaktsidan
            </Link>
            .
          </p>
        ) : (
          <article className={styles.text}>
            {/* skipHtml, and react-markdown drops javascript: addresses: the file cannot run anything. */}
            <ReactMarkdown
              skipHtml
              components={{
                a: ({ href, children }) => (
                  <a className="sb-link" href={href}>
                    {children}
                  </a>
                ),
              }}
            >
              {data.text}
            </ReactMarkdown>
          </article>
        )}
      </div>
    </>
  );
}
