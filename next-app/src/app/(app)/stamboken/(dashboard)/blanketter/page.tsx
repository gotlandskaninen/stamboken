import { cookies, headers } from "next/headers";
import { Masthead } from "@/components/shell/Masthead";
import { mayFetchForms } from "@/components/shell/nav-items";
import styles from "@/components/fargatlas/fargatlas.module.css";
import { getUser } from "@/lib/auth";
import { forwardedFor } from "@/lib/forwardedFor";
import { isTestHost } from "@/lib/mode";

export const dynamic = "force-dynamic";

export const metadata = { title: "Blanketter" };

const BLANKETTER = [
  {
    namn: "datormall",
    rubrik: "Datormallen för genbanksintyg",
    text: "För dig som skriver pappersintyg på datorn. Fyll i fälten och skriv ut sida 1 på föreningens numrerade intygspapper i verklig storlek (100 %). Sida 2 är försäljningsbeviset och skrivs ut på vanligt papper.",
  },
];

/**
 * The status of a HEAD to the download itself, which logs nothing: 200 when ops have put the file on the server,
 * 404 when not; 0 when the API did not answer.
 */
async function status(namn: string): Promise<number> {
  const base = process.env.API_INTERNAL_URL || "http://api:9090";
  try {
    const res = await fetch(`${base}/api/v2/blanketter/${namn}.pdf`, {
      method: "HEAD",
      headers: {
        Cookie: `session=${(await cookies()).get("session")?.value}`,
        // The visitor's address, so the rate limit is theirs and not the Next server's.
        ...forwardedFor(await headers()),
      },
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    return res.status;
  } catch {
    return 0;
  }
}

export default async function BlanketterPage() {
  // The download is production's, in either mode, so production's user decides.
  const [user, h] = await Promise.all([getUser(true), headers()]);
  const far = mayFetchForms(user);
  const demo = isTestHost(h);
  const blanketter =
    far && !demo
      ? await Promise.all(
          BLANKETTER.map(async (b) => ({ ...b, status: await status(b.namn) })),
        )
      : [];
  return (
    <>
      <Masthead eyebrow="Resurser" title="Blanketter" />
      <div className={styles.container}>
        {!user ? (
          <p className={styles.intro}>
            Blanketterna går inte att hämta just nu. Ladda om sidan om en stund.
          </p>
        ) : !far ? (
          <p className={styles.intro}>
            Blanketterna är för dig som har en besättning.
          </p>
        ) : demo ? (
          <p className={styles.intro}>
            Hämta blanketterna i den riktiga Stamboken, inte i testmiljön.
          </p>
        ) : (
          <>
            {blanketter.map((b) => (
              <section key={b.namn}>
                <h2>{b.rubrik}</h2>
                <p className={styles.intro}>{b.text}</p>
                <p>
                  {b.status === 200 ? (
                    <a
                      className="sb-btn"
                      href={`/api/v2/blanketter/${b.namn}.pdf`}
                      download
                    >
                      Ladda ner {b.rubrik.toLowerCase()} (PDF)
                    </a>
                  ) : b.status === 404 ? (
                    "Blanketten finns inte att ladda ner än."
                  ) : (
                    "Blanketten går inte att hämta just nu. Ladda om sidan om en stund."
                  )}
                </p>
              </section>
            ))}
            <p className={styles.intro}>
              Det tomma försäljningsbeviset är öppet för alla:{" "}
              <a href="/api/v2/blanketter/publik/forsaljningsbevis.pdf">
                ladda ner det här
              </a>
              .
            </p>
            <p className={styles.intro}>
              Skickar du något på papper med posten går det till
              genbanksansvarig för rasen.
            </p>
          </>
        )}
      </div>
    </>
  );
}
