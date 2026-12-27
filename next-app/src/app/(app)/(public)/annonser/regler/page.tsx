import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import styles from "@/components/marknad/marknad.module.css";
import { MOVE_WEEKS } from "@/lib/marknad";
import { listingsStatus } from "@/lib/marknad-server";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Regler för annonser" };

export default async function RulesPage() {
  if (!(await listingsStatus())) notFound();
  return (
    <div className={`${styles.page} ${styles.narrow} ${styles.stack}`}>
      <Link href="/annonser" className={styles.link}>
        Alla annonser
      </Link>
      <h1 className={styles.title}>Regler för annonser</h1>

      <h2 className={`${styles.h2} ${styles.ruleHeading}`}>
        Vem får annonsera
      </h2>
      <p>
        Annonserna är en medlemsförmån. Du får annonsera om du är medlem och har
        rätt till besättningen: ägare, familjemedlem eller skötare med åtkomst.
      </p>
      <p>
        En sökes-annons, om vad du söker, får du skriva som medlem också utan
        besättning. Bara medlemmar kan svara på den. Alla kan läsa den.
      </p>

      <h2 className={`${styles.h2} ${styles.ruleHeading}`}>Koharen</h2>
      <p>
        Du kan kryssa för att annonsen också ska vara med i tidningen Koharen.
        Du måste då visa ditt telefonnummer eller din e-post. En tryckt annons
        går inte att ta tillbaka.
      </p>

      <h2 className={`${styles.h2} ${styles.ruleHeading}`}>
        Vilka kaniner får annonseras
      </h2>
      <p>
        Gotlandskaniner och mellerudskaniner som finns i din besättning i
        Stamboken. En kanin kan bara finnas i en annons åt gången.
      </p>
      <p>
        Bara kaniner med genbanksintyg får annonseras. En kanin utan intyg kan
        inte säljas till en besättning. Den kan enbart säljas utanför genbanken.
      </p>
      <p>
        En kull får annonseras innan ungarna har intyg. Ungarna får intyg innan
        de säljs.
      </p>
      <p>
        En unge får flytta från mamman tidigast när den är {MOVE_WEEKS} veckor.
        Föreningen rekommenderar runt 8 veckor.
      </p>

      <h2 className={`${styles.h2} ${styles.ruleHeading}`}>
        Vad du inte får skriva eller visa
      </h2>
      <p>
        Skriv inte telefonnummer, e-postadress, individnummer eller
        besättningsnummer i texten. Vill du visa telefon eller e-post kryssar du
        för det i stället.
      </p>
      <p>
        Visa inte andras personuppgifter. Lägg därför inte intyget bland
        bilderna.
      </p>

      <h2 className={`${styles.h2} ${styles.ruleHeading}`}>
        Hur länge en annons ligger uppe
      </h2>
      <p>
        En annons ligger uppe i 90 dagar. En vecka innan får du ett mejl, om
        föreningen har din e-postadress, och då kan du förlänga den.
      </p>

      <h2 className={`${styles.h2} ${styles.ruleHeading}`}>Vad tas bort</h2>
      <p>
        En kanin som säljs eller dör försvinner ur annonsen. En unge försvinner
        också när den registreras. Du kan alltid ta bort din annons. Gäller
        annonsen kaniner kan också andra med rätt till besättningen ta bort den.
        En sökes-annons kan andra i familjen inte ta bort.
      </p>
      <p>
        Genbanksansvarig och föreningens administratör kan ta bort en annons. Då
        får annonsören motiveringen i ett mejl.
      </p>

      <h2 className={`${styles.h2} ${styles.ruleHeading}`}>
        Så anmäler du en annons
      </h2>
      <p>
        Tryck på Anmäl annonsen på annonsen och skriv vad som är fel.
        Genbanksansvarig läser anmälan. Du behöver inte lämna din e-post, men
        gör du det kan genbanksansvarig svara dig.
      </p>
    </div>
  );
}
