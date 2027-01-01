import { cookies, headers } from "next/headers";
import { Masthead } from "@/components/shell/Masthead";
import { mayFetchForms } from "@/components/shell/nav-items";
import styles from "@/components/fargatlas/fargatlas.module.css";
import { getUser } from "@/lib/auth";
import { forwardedFor } from "@/lib/forwardedFor";
import { isTestHost } from "@/lib/mode";

export const dynamic = "force-dynamic";

export const metadata = { title: "Blanketter" };

const BLANKETTER: Array<{
  namn: string;
  rubrik: string;
  text: string;
  href?: string;
}> = [
  {
    namn: "arsblankett",
    rubrik: "Blanketten för årsrapporten",
    text: "För dig som rapporterar på papper. Skriv ut alla sidor, fyll i sida 2–4 och skicka hela blanketten med posten till genbanksansvarig för rasen. Adressen står på sida 1, så skriv av den på kuvertet först. Rapportera på papper eller i Stamboken, inte båda.",
    href: "/api/v2/arsrapport/blankett.pdf",
  },
  {
    namn: "datormall",
    rubrik: "Datormallen för genbanksintyg",
    text: "För dig som skriver pappersintyg på datorn. Fyll i fälten och skriv ut sida 1 på föreningens numrerade intygspapper i verklig storlek (100 %). Sida 2 är försäljningsbeviset och skrivs ut på vanligt papper.",
  },
  {
    namn: "forsaljningsbevis",
    rubrik: "Tomt försäljningsbevis",
    text: "Fylls i för hand när en kanin får ny ägare. Skriv ut i A4.",
    // The blank bevis is public: no login, so the same address as on the website.
    href: "/api/v2/blanketter/publik/forsaljningsbevis.pdf",
  },
];

/**
 * The status of a HEAD to the download itself, which logs nothing: 200 when ops have put the file on the server,
 * 404 when not; 0 when the API did not answer.
 */
async function status(path: string): Promise<number> {
  const base = process.env.API_INTERNAL_URL || "http://api:9090";
  try {
    const res = await fetch(`${base}${path}`, {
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
          BLANKETTER.map(async (b) => {
            const href = b.href ?? `/api/v2/blanketter/${b.namn}.pdf`;
            return { ...b, href, status: await status(href) };
          }),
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
                    <a className="sb-btn" href={b.href} download>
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
              Skickar du något på papper med posten går det till
              genbanksansvarig för rasen.
            </p>
          </>
        )}
      </div>
    </>
  );
}
