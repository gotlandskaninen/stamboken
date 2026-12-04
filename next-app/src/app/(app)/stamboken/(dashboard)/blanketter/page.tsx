import { cookies, headers } from "next/headers";
import { Masthead } from "@/components/shell/Masthead";
import { mayFetchForms } from "@/components/shell/nav-items";
import styles from "@/components/fargatlas/fargatlas.module.css";
import { getUser } from "@/lib/auth";
import { isTestHost } from "@/lib/mode";

export const dynamic = "force-dynamic";

export const metadata = { title: "Blanketter" };

const BLANKETTER = [
  {
    namn: "datormall",
    rubrik: "Datormallen för genbanksintyg",
    text: "För dig som skriver pappersintyg på datorn. Fyll i fälten och skriv ut sida 1 på föreningens numrerade intygspapper i verklig storlek (100 %). Sida 2 är försäljningsbeviset och skrivs ut på vanligt papper.",
  },
  {
    namn: "forsaljningsbevis",
    rubrik: "Tomt försäljningsbevis",
    text: "Fylls i för hand när en kanin får ny ägare. Skriv ut i A4.",
  },
];

/** Whether ops have put the file on the server: a HEAD to the download itself, which logs nothing. */
async function finns(namn: string): Promise<boolean> {
  const base = process.env.API_INTERNAL_URL || "http://api:9090";
  try {
    const res = await fetch(`${base}/api/v2/blanketter/${namn}.pdf`, {
      method: "HEAD",
      headers: { Cookie: `session=${(await cookies()).get("session")?.value}` },
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    return res.status !== 404;
  } catch {
    return true; // unknown: keep the link, the download answers for itself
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
          BLANKETTER.map(async (b) => ({ ...b, finns: await finns(b.namn) })),
        )
      : [];
  return (
    <>
      <Masthead eyebrow="Resurser" title="Blanketter" />
      <div className={styles.container}>
        {!far ? (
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
                  {b.finns ? (
                    <a
                      className="sb-btn"
                      href={`/api/v2/blanketter/${b.namn}.pdf`}
                      download
                    >
                      Ladda ner {b.rubrik.toLowerCase()} (PDF)
                    </a>
                  ) : (
                    "Blanketten finns inte att ladda ner än."
                  )}
                </p>
              </section>
            ))}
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
