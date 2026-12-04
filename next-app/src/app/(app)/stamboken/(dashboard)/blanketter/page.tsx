import { headers } from "next/headers";
import { Masthead } from "@/components/shell/Masthead";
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

export default async function BlanketterPage() {
  // The download is production's, in either mode, so production's user decides.
  const [user, h] = await Promise.all([getUser(true), headers()]);
  const far = !!(user?.is_owner?.length || user?.is_manager || user?.is_admin);
  const demo = isTestHost(h);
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
            {BLANKETTER.map((b) => (
              <section key={b.namn}>
                <h2>{b.rubrik}</h2>
                <p className={styles.intro}>{b.text}</p>
                <p>
                  <a
                    className="sb-btn"
                    href={`/api/v2/blanketter/${b.namn}.pdf`}
                    download
                  >
                    Ladda ner {b.rubrik.toLowerCase()} (PDF)
                  </a>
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
