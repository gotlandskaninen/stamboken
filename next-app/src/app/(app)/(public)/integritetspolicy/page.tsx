import Link from "next/link";
import { Box, Typography } from "@mui/material";
import { PageHeader } from "@/components/public/PageHeader";
import { TEXT_MAX_WIDTH, TEXT_ROW } from "@/components/blocks/textColumn";
import { siteListingsEnabled } from "@/lib/marknad-server";
import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = { title: "Integritetspolicy" };

const CONTACT = "dataskydd@gotlandskaninen.se";

// Same grid as the CMS text pages: the heading in the margin column.
function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Box
      component="section"
      sx={{
        ...TEXT_ROW,
        rowGap: 3,
        py: { xs: 7, md: 9 },
        borderTop: "1px solid var(--sb-line)",
        "&:first-of-type": { pt: 0, borderTop: 0 },
      }}
    >
      <Typography
        variant="h4"
        component="h2"
        sx={{ m: 0, fontWeight: 400, fontSize: { xs: "24px", md: "26px" } }}
      >
        {title}
      </Typography>
      <Box sx={{ minWidth: 0, "& > :first-child": { mt: 0 } }}>{children}</Box>
    </Box>
  );
}

const contactLink = <a href={`mailto:${CONTACT}`}>{CONTACT}</a>;

export default async function IntegritetspolicyPage() {
  // What the policy says about the ads shows from the day they are switched on (#60).
  const ads = await siteListingsEnabled();
  return (
    <>
      <PageHeader
        section="Integritetspolicy"
        title="Integritetspolicy"
        lede="Så behandlar Föreningen Gotlandskaninen dina personuppgifter: vilka uppgifter vi har, varför vi har dem, vilka som ser dem och vad du kan begära av oss."
      />
      <Box component="section" sx={{ p: { xs: "40px 24px", md: "80px 56px" } }}>
        <Box
          sx={{
            maxWidth: TEXT_MAX_WIDTH,
            fontSize: "17px",
            lineHeight: 1.65,
            color: "ink.2",
            "& p": { m: 0, mt: 4 },
            "& ul": { m: 0, mt: 3, pl: 6 },
            "& li": { mt: 1.5 },
            "& a": {
              color: "inherit",
              "@media (pointer: coarse)": {
                display: "inline-block",
                minHeight: 44,
                lineHeight: "44px",
              },
            },
          }}
        >
          <Section title="Vem ansvarar för uppgifterna">
            <p>
              Föreningen Gotlandskaninen, organisationsnummer 834001-9549, är
              personuppgiftsansvarig för uppgifterna i medlemsregistret, i
              Stamboken Online och på den här webbplatsen. Medlemsregistret och
              Stamboken Online är två delar av samma system. Har du frågor om
              hur vi behandlar dina uppgifter, eller vill du använda någon av
              dina rättigheter, mejla {contactLink}. Du kan lika gärna skriva
              till genbanksansvarig för rasen, som också kan ge dig den här
              texten på papper.
            </p>
          </Section>

          <Section title="När du besöker webbplatsen">
            <p>
              Webbplatsen mäter inte besök och har inga kakor för statistik
              eller reklam. Våra egna sidor sätter inga kakor förrän du öppnar
              inloggningssidan{ads && " eller svarar på en annons"}.
            </p>
            <ul>
              <li>
                Servern loggar varje besök: din IP-adress, tidpunkten, adressen
                du hämtade och vilken webbläsare du använder. Loggarna behövs
                för felsökning och säkerhet (berättigat intresse) och sparas i
                högst 90 dagar på servern. Säkerhetsloggar, till exempel besök,
                inloggningar och nekad åtkomst, sparas dessutom i upp till 12
                månader i ett skyddat arkiv hos Safespring i Stockholm, så att
                vi kan utreda ett intrång som upptäcks sent. Under de första 90
                dagarna går de inte att radera.
              </li>
              {ads && (
                <li>
                  Får du en kod i ett mejl för att svara på en annons sätts en
                  kaka (svar_kod) i tio minuter, så att koden bara kan användas
                  i din webbläsare.
                </li>
              )}
              <li>
                På inloggningssidan laddas Googles inloggningstjänst. Google får
                då din IP-adress och uppgifter om din webbläsare, och tjänsten
                kan sätta en kaka (g_state), även om du inte loggar in.
              </li>
              <li>
                När du loggar in sätts två kakor som tjänsten behöver: en som
                håller dig inloggad tills du loggar ut eller har varit inaktiv i
                31 dagar, och en som minns om du arbetar i riktiga stamboken
                eller i testmiljön.
              </li>
              <li>
                Vissa val och utkast sparas i din egen webbläsare, till exempel
                att du har stängt en informationsruta eller påbörjat en
                registrering av en parning eller kull. De skickas inte till oss
                förrän du sparar.
              </li>
              <li>
                En film från YouTube eller Vimeo som visas på en sida hämtas
                först när du klickar på den. Då kan tjänsten sätta egna kakor.
              </li>
            </ul>
          </Section>

          <Section title="När du ansöker om medlemskap">
            <p>
              I ansökan lämnar du namn och e-postadress. Telefon, postadress,
              fakturaadress och det du berättar om dig själv är frivilligt, men
              utan postadress kan vi inte skicka medlemstidningen Koharen.
            </p>
            <p>
              Vi använder uppgifterna för att behandla ansökan och för att lägga
              in dig i medlemsregistret när du blir medlem. Det behövs för att
              du ska kunna bli medlem (avtal). Ansökan läses av dem som sköter
              medlemsregistret, av genbanksansvariga och av föreningens
              systemansvarig. De antecknar beslutet och, vid avslag, skälet.
            </p>
            <p>Blir du inte medlem tar vi bort ansökan inom 12 månader.</p>
          </Section>

          <Section title="När du är medlem">
            <p>
              I medlemsregistret finns ditt medlemsnummer, namn, adress, telefon
              och e-postadress, när du gick med, om avgiften är betald och en
              eventuell fakturaadress. Den som sköter registret kan också skriva
              en anteckning om medlemskapet, till exempel om en betalning.
            </p>
            <p>
              Vi använder uppgifterna för att ta emot medlemsavgiften, skicka
              Koharen, kalla till årsmöte och kunna nå dig i föreningens arbete.
              Det behövs för medlemskapet (avtal). Uppgifter om betalningar som
              ingår i bokföringen sparar vi i sju år efter det år de gäller,
              eftersom bokföringslagen kräver det (rättslig förpliktelse).
            </p>
            <ul>
              <li>
                Hela medlemsregistret kan läsas av dem som sköter det, av
                genbanksansvariga och av föreningens systemansvarig. Du ser
                själv uppgifterna om ditt eget medlemskap. Ändringar i registret
                loggas med vem som gjorde dem och när.
              </li>
              <li>
                Tryckeriet får namn, adress och medlemsnummer för att kunna
                skicka Koharen. Till årets två första nummer får tryckeriet
                också veta vilka som inte har betalat medlemsavgiften, så att en
                påminnelse kan följa med.
              </li>
              <li>
                I listan över aktiva besättningar i Koharen står bara de
                innehavare som har sagt ja, i årsrapporten eller i sin profil
                (samtycke). Då står namn och besättningsnummer, och dessutom de
                kontaktuppgifter innehavaren har godkänt: postnummer och ort,
                telefonnummer och e-postadress. Svaret gäller tills det ändras,
                och den som aldrig har svarat publiceras inte. Du kan ändra ditt
                svar när som helst i Stamboken Online eller hos
                genbanksansvarig. Det som redan är tryckt går inte att ta
                tillbaka.
              </li>
            </ul>
            <p>
              Vi sparar uppgifterna så länge du är medlem. När medlemskapet
              upphör tar vi bort eller anonymiserar uppgifterna inom 12 månader.
              Har du kvar en genbanksbesättning eller ett uppdrag i föreningen
              behåller vi dem så länge det varar. Äldre medlemsförteckningar som
              finns kvar som filer eller på papper tar vi bort efter två år.
            </p>
          </Section>

          <Section title="När du får Koharen utan att vara medlem">
            <p>
              Föreningen skickar Koharen gratis till bland andra bibliotek,
              föreningar och tidskrifter som byter tidning med oss. Får du
              Koharen själv, eller står du som kontaktperson för en
              organisation, sparar vi ditt namn och din postadress, och e-post
              eller telefon bara om vi behöver nå dig om tidningen. Att du får
              Koharen gör dig inte till medlem och ger ingen inloggning i
              Stamboken Online.
            </p>
            <p>
              Vi använder uppgifterna för att skicka tidningen och sprida
              kunskap om arbetet med att bevara raserna (berättigat intresse).
              Har du själv avtalat med oss om att byta tidning använder vi det
              som behövs för avtalet (avtal). Uppgifterna finns i
              medlemsregistret och kan läsas av dem som sköter det, av
              genbanksansvariga och av föreningens systemansvarig. Tryckeriet
              får namn och adress för att kunna skicka tidningen.
            </p>
            <p>
              Ber du själv om tidningen får du den här informationen då. Har vi
              fått din adress från någon annan berättar vi varifrån och hur vi
              använder den, senast en månad efter att vi fick den och innan den
              går till tryckeriet. Uppgifterna sparas så länge du får tidningen,
              och vi går igenom listan en gång om året.
            </p>
            <p>
              Du kan när som helst säga att du inte vill ha tidningen längre,
              till exempel till {contactLink}. Då stryker vi dig direkt från
              utskickslistan och tar bort eller anonymiserar dina uppgifter utan
              onödigt dröjsmål.
            </p>
          </Section>

          <Section title="När någon annan har lämnat dina uppgifter">
            <p>
              En huvudmedlem kan lägga in familjemedlemmar och personer som
              sköter kaninerna i sitt medlemskap, och kan ange en annan
              mottagare för fakturan. Då har vi fått ditt namn och dina
              kontaktuppgifter från huvudmedlemmen och inte från dig. Vi
              använder dem på samma sätt och lika länge som medlemmens egna
              uppgifter (berättigat intresse), och du har samma rättigheter. Har
              du lagts in i ett medlemskap och vi har fått din e-postadress
              mejlar vi dig inom en månad och berättar det. Står du bara som
              mottagare av fakturan använder vi dina uppgifter enbart för
              fakturan.
            </p>
          </Section>

          <Section title="När du har en genbanksbesättning">
            <p>
              I Stamboken Online finns besättningens nummer och namn,
              kontaktperson, adress, telefon, e-postadress, eventuell webbplats
              och koordinater. Där finns också dina kaniner, parningar och
              kullar, foton du laddar upp, och dina årsrapporter med dina val om
              vad som får publiceras. Vid varje rapporterad händelse står vem
              som rapporterade den. Rapporterar du på papper skickar du
              blanketten till genbanksansvarig för rasen, som för in ändringarna
              för dina kaniner i Stamboken Online och sammanställer övriga
              uppgifter i årsrapporten. Pappersblanketter och papperskopior av
              genbanksintyg förvaras hos genbanksansvarig och förstörs efter tio
              år. Äldre kopior av intyg kan innehålla köparens namn och adress.
              Sammanställningen av årsrapporterna, med bankkonton för
              utbetalningen, förvaras hos genbanksansvarig och i en låst mapp i
              föreningens Google Drive, som bara genbanksansvariga och
              systemansvarig kommer åt. Den sparas i sju år, som underlag för
              utbetalningarna. Genbankskontraktet sparar vi så länge
              genbanksbesättningen finns och i tio år därefter.
            </p>
            <p>
              Uppgifterna behövs för genbanksavtalet mellan dig och föreningen
              (avtal) och för att raserna ska kunna bevaras, vilket kräver att
              varje kanins härstamning går att följa (berättigat intresse).
            </p>
            <ul>
              <li>
                Du själv, de som har fått åtkomst till besättningen (till
                exempel en skötare), genbanksansvarig för rasen och föreningens
                systemansvarig ser alla uppgifter om besättningen.
              </li>
              <li>
                Andra inloggade medlemmar ser besättningens nummer och namn och
                dina kaniner. Kontaktuppgifterna är dolda för dem från början.
                De visas bara om fältet har ställts in som synligt, av dig eller
                av genbanksansvarig.
              </li>
              <li>
                Har du rätt till stöd lägger du in ett bankkonto för
                utbetalningen. Det visas aldrig för andra medlemmar. Hela
                kontonumret ses av dig och dem du har gett åtkomst till
                besättningen, av dem som sköter medlemsregistret och betalar ut
                stödet, och av föreningens systemansvarig. Genbanksansvariga och
                deras hjälpare ser bankens namn och de två sista siffrorna i
                kontonumret. Skickar du in en blankett med kontonumret, på
                papper eller som foto, ser den som tar emot den hela numret.
                Underlaget för utbetalningen sparas så att det kan visas för
                Jordbruksverket vid en kontroll.
              </li>
              <li>
                Ändringar av kaniner, parningar, kullar, besättningar och konton
                loggas med användare, tidpunkt, IP-adress och det gamla och det
                nya värdet, så att fel kan spåras och rättas (berättigat
                intresse). IP-adressen tar vi bort efter 12 månader. Resten av
                loggen sparas tills vidare och behåller de gamla värdena, också
                sedan en uppgift har ändrats eller tagits bort.
              </li>
              <li>
                Testmiljön är en kopia av den riktiga stamboken, så att du kan
                öva utan att ändra något på riktigt. Kopian innehåller samma
                uppgifter, utom köpare utanför föreningen, inskickade ärenden
                och mejl, som inte kopieras dit. Alla som har ett föreningskonto
                kan logga in i testmiljön, också den vars konto ännu inte är
                godkänt för den riktiga stamboken, och ser där det som andra
                inloggade medlemmar ser.
              </li>
            </ul>
            <p>
              Uppgifterna om kaninerna och deras härstamning sparas så länge
              stamboken finns, tillsammans med besättningens nummer.
              Kontaktuppgifterna tar vi bort inom 12 månader efter att
              genbanksbesättningen har avslutats, och bankkontot när det sista
              stödet är utbetalt.
            </p>
          </Section>

          <Section title="Bilder på kaniner">
            <p>
              När du lägger till bilder på en kanins sida sparar vi bilderna,
              vem som laddade upp dem och när. Skriver du fotografens namn
              sparas det också. Uppgifter som telefonen har lagt in i bilden,
              till exempel var den är tagen, tas bort. Den som får se kaninens
              sida ser också bilderna.{" "}
              {ads && (
                <>
                  När du annonserar en kanin eller en kull väljer du vilka
                  bilder som ska vara med, och alla kan se dem i annonsen. Har
                  du sålt en kanin till en annan besättning i föreningen kan den
                  nya ägaren också välja bilder som du har laddat upp, även om
                  du inte har kryssat för att föreningen får använda dem
                  (berättigat intresse). Vill du inte det kan du mejla{" "}
                  {contactLink}, så tar vi bort bilden. På hemsidan visas
                  fotografens namn bara för inloggade medlemmar,
                  genbanksansvariga och administratörer. Är bilden med i Koharen
                  står namnet också i tidningen, så att alla som läser den ser
                  det.{" "}
                </>
              )}
              Profilbilden kan ses av alla som har bildens webbadress.
            </p>
            <p>
              Kryssar du i rutan{" "}
              <strong>Föreningen får använda bilderna</strong> får vi använda
              dem, till exempel på hemsidan, i Koharen, i kalendern och i
              sociala medier (samtycke). Vi sparar att du sa ja, när du gjorde
              det och vilken text du sa ja till. Genbanksansvariga och
              administratörer kan ladda ned bilderna, och varje nedladdning
              loggas. Du kan ta tillbaka ditt ja när du vill: ta bort krysset
              vid bilden eller mejla oss. Då använder vi inte bilden igen, men
              det som redan är tryckt finns kvar.
            </p>
            <p>
              Vi tar inte bort några bilder när kaninen säljs. De ligger kvar på
              kaninens sida i Stamboken.{" "}
              <strong>Säljer du till en besättning i föreningen</strong> tar den
              nya ägaren över bilderna och kan ta bort dem.{" "}
              <strong>Säljer du till en medlem utan besättning</strong> händer
              det först om medlemmen startar en besättning och kaninen flyttas
              dit. <strong>Säljer du till någon utanför föreningen</strong> får
              köparen inga bilder av oss. Du kan ta tillbaka ditt ja till att
              föreningen använder bilderna även efter försäljningen. Raderas
              ditt konto kan bilderna finnas kvar, men utan ditt namn,
              fotografens namn och ditt ja.
            </p>
          </Section>

          <Section title="När du köper en kanin av en medlem">
            <p>
              Köper du en genbankskanin av en medlem fyller ni i ett
              försäljningsbevis, och ägarbytet registreras i Stamboken Online.
              Har du själv en genbanksbesättning registreras kaninen på den. Det
              som följer gäller dig som köper utan att ha en genbanksbesättning,
              också om du inte är medlem.
            </p>
            <ul>
              <li>
                Ditt namn och din postadress sparar vi tills kaninen är åtta år,
                och minst fem år från köpet (berättigat intresse). Med dem vet
                vi var genbankens kaniner finns och kan nå dig, till exempel när
                en kanin med viktiga gener behövs tillbaka i en
                genbanksbesättning, eller när smitta behöver spåras vid ett
                utbrott av en smittsam djursjukdom. De gör också att kaninerna
                följer med om du startar en egen besättning. Vet vi att kaninen
                har dött tar vi bort dem tidigare. Uppgifterna kan komma från
                dig eller från säljaren. Utan namn och postadress skrivs inget
                bevis.
              </li>
              <li>
                Din e-postadress och ditt telefonnummer sparar vi bara om du har
                kryssat ja på beviset (samtycke), och bara tills kaninen byter
                ägare igen. När e-postadressen tas bort sparar vi ett krypterat
                avtryck av den, inte själva adressen, så länge köpet finns i
                registret. Det använder vi för att kunna ta bort alla dina
                uppgifter när du ber om det.
              </li>
              <li>
                Har du kryssat ja till att föreningen får kontakta dig om
                medlemskap sparar vi det vi behöver för att nå dig i högst 12
                månader, även om kaninen säljs vidare (samtycke).
              </li>
              <li>
                Är köparen under 18 år skrivs vårdnadshavaren in som köpare. Vi
                sparar inget om barnet.
              </li>
            </ul>
            <p>
              Uppgifterna ses av genbanksansvariga och deras hjälpare för rasen
              och av föreningens systemansvarig. Ett inskickat foto av beviset
              kan ses av genbanksansvariga och hjälpare för båda raserna,
              eftersom de delar på inkorgen. Andra medlemmar ser bara att
              kaninen är såld utanför genbanken. Vi kan lämna uppgifterna till
              en myndighet som begär dem med stöd av lag, till exempel vid ett
              utbrott av en smittsam djursjukdom.
            </p>
            <p>
              Skickas beviset in som foto sparas bilden i högst 12 månader efter
              det senaste beskedet i ärendet, och den tas bort tidigare om
              kaninen säljs vidare. Har vi din e-postadress mejlar vi dig när
              ägarbytet är registrerat och berättar vad vi har sparat.
            </p>
            <p>
              Såldes kaninen utan försäljningsbevis, till exempel på ett äldre
              intyg, registrerar vi dig som köpare bara om vi får din
              e-postadress, på intyget eller från säljaren. Det gäller också om
              köpet registreras senare och efter 2027. Vi mejlar dig inom en
              månad vad vi har sparat och varför, och e-postadressen sparar vi
              inte i köparregistret efter det. Står den på ett foto av intyget
              finns den kvar där tills fotot tas bort (se Föreningens gemensamma
              inkorg). En kopia av mejlet finns kvar i föreningens e-post i
              ungefär en månad till. Namn och postadress sparar vi lika länge
              som ovan. Kommer mejlet inte fram tar vi bort dina uppgifter. Får
              vi ingen e-postadress till dig registrerar vi dig inte som köpare,
              bara att kaninen är såld utanför genbanken. Från 2027 anger
              säljaren också varför beviset saknas, med ett av några färdiga
              val. Orsaken innehåller inget om dig och sparas med försäljningen.
            </p>
            <p>
              Du kan när som helst ta tillbaka ditt ja, och du kan invända mot
              att vi sparar ditt namn och din postadress. Mejla {contactLink}.
              Tar vi bort dina uppgifter står försäljningen kvar i stamboken,
              utan ditt namn.
            </p>
          </Section>

          {ads && (
            <Section title="När du annonserar eller svarar på en annons">
              <p>
                <strong>Du som annonserar.</strong> Alla kan läsa din annons på
                hemsidan: texten, orten, bilderna och uppgifterna om kaninerna.
                Inloggade medlemmar, genbanksansvariga och administratörer ser
                också kaninernas nummer. Andra ser dem bara om du kryssar för
                det. Vi visar annonsen för att du har bett oss om det. Att få
                annonsera ingår i medlemskapet (avtal).
              </p>
              <ul>
                <li>
                  Ditt telefonnummer och din e-postadress visas bara om du
                  kryssar för det (samtycke). De visas för dem du säljer till
                  och för genbanksansvariga och administratörer. Säljer du till
                  alla kan vem som helst se dem, även utan att logga in. I en
                  sökes-annons ser bara inloggade medlemmar dem. Du kan ta bort
                  krysset när du vill.
                </li>
                <li>
                  Kryssar du för <strong>Koharen</strong> får vi trycka annonsen
                  i medlemstidningen (samtycke). Då trycks också ditt namn och
                  de kontaktuppgifter du har valt att visa. Säljer du en kanin
                  trycks dessutom ditt besättningsnummer och kaninens nummer och
                  födelsedatum, även om du inte har kryssat för att andra ska se
                  numret, och föräldrarnas namn. Saknar en förälder namn trycks
                  numret i stället. Säljer du en kull trycks ditt
                  besättningsnummer, mor och far, när ungarna är födda, hur
                  många de var och ungarnas namn eller märkning, kön och färg.
                  Genbanksansvariga och administratörer laddar ned annonserna
                  till tidningen, och varje nedladdning loggas. Filerna raderas
                  när tidningen är tryckt. Du kan ta bort krysset när du vill,
                  men det som redan är tryckt finns kvar.
                </li>
                <li>
                  Annonsen visas i 90 dagar, om du inte förlänger den eller tar
                  bort den tidigare. 30 dagar efter sitt slutdatum, eller efter
                  att den har tagits bort, raderar vi den. Annonsen kan sluta
                  visas tidigare, till exempel när kaninen är såld. Har
                  föreningen tagit bort annonsen sparar vi den i 90 dagar, för
                  att kunna svara på frågor. Ett utkast som du inte har ändrat
                  på 30 dagar raderas också. Sökmotorer kan ha kvar uppgifter
                  från annonsen en tid efter att vi har tagit bort den.
                </li>
              </ul>
              <p>
                <strong>Du som svarar på en annons.</strong> Vi mejlar ditt
                meddelande och din e-postadress till annonsören, för att ni ska
                kunna få kontakt (berättigat intresse). Är du medlem skickar vi
                också ditt medlemsnummer och numren på de besättningar du har
                eller sköter. Du ser vad annonsören får veta innan du skickar.
                Är du inte inloggad som medlem, eller saknar vi en e-postadress
                till dig som går att använda, mejlar vi först en kod, så att
                ingen annan kan skriva i ditt namn. Skriver du inte in koden
                raderas meddelandet inom två dygn.
              </p>
              <p>
                <strong>Du som anmäler en annons.</strong> Anmälan mejlas till
                genbanksansvariga (berättigat intresse). Du väljer själv om du
                vill lämna din e-postadress. Är du inloggad sparar vi också
                vilket konto och medlemskap anmälan kom från. Det står inte i
                mejlet till genbanksansvariga.
              </p>
              <p>
                Meddelanden och anmälningar raderas efter 30 dagar. Då flyttar
                vi också vår kopia av mejlet till papperskorgen. Mejlet som
                annonsören har fått finns kvar hos annonsören. Genbanksansvariga
                raderar mejlet om en anmälan senast 90 dagar efter att anmälan
                är avgjord.
              </p>
              <p>
                Annonsen visar också namn och färg på kaninens mor och far. Står
                föräldern i din besättning visas även en bild. Står föräldern
                någon annanstans visas bilden bara om den har krysset Föreningen
                får använda bilderna (samtycke). Inloggade medlemmar,
                genbanksansvariga och administratörer ser också föräldrarnas
                nummer, som visar vilken besättning de kommer från. Vi gör det
                för att köparen ska kunna se kaninens härstamning (berättigat
                intresse). Vill du inte att uppgifter om din kanin visas kan du
                mejla {contactLink}.
              </p>
            </Section>
          )}

          <Section title="Ditt konto i Stamboken Online">
            <p>
              Kontot innehåller användarnamn, namn, e-postadress, vad du får
              läsa och ändra, och när du senast använde tjänsten. Loggar du in
              med Google sparas också namnet, e-postadressen och länken till
              profilbilden från ditt föreningskonto. Du kan ladda upp en egen
              profilbild. Lösenord sparas aldrig i klartext.
            </p>
            <p>
              Du kan logga in med e-postadressen i medlemsregistret. Då får du
              en engångskod och en länk. Båda gäller i tio minuter och fungerar
              bara i den webbläsare där du bad om dem. Själva koden sparar vi
              aldrig i Stamboken Online, men mejlet med koden finns kvar som
              kopia i föreningens e-post i ungefär en månad (se Föreningskonto,
              e-post och forum). Enligt föreningens beslut får uppgifterna om en
              kod sparas i högst ett dygn. I dag raderas de vid den första
              nattliga gallringen efter det dygnet.
            </p>
            <p>
              När du byter e-postadress skickar vi ett besked till den tidigare
              adressen. Den kan normalt användas för inloggning i sju dagar från
              det senaste bytet. Byter matrikelansvarig adressen i
              medlemsregistret slutar den tidigare adressen att gälla direkt.
              För att beskedet ska hinna fram sparar vi adressen i två dygn
              efter att den har slutat gälla och tar sedan bort den vid nästa
              nattliga gallring.
            </p>
            <p>
              När du skapar ditt konto med engångskod sparar vi när du godkände{" "}
              <Link href="/kontoregler">kontoreglerna</Link> och en kopia av den
              text du godkände. Föreningens systemansvarig ser hela
              användarlistan. Genbanksansvariga kan se alla användare utom dem
              som är systemansvariga. De som sköter medlemsregistret kan söka
              efter aktiva konton med användarnamn eller e-postadress för att
              koppla ett konto till en medlem.
            </p>
            <p>
              Kontot behövs för att du ska kunna använda Stamboken Online och
              för att bara rätt person ska se och ändra uppgifter (avtal). Det
              finns kvar så länge du är medlem eller har en genbanksbesättning.
            </p>
            <p>
              Upptäcker du en incident eller misstänker att någon annan har
              kommit åt ett konto, mejla {contactLink}.
            </p>
          </Section>

          <Section title="Digitala genbanksintyg">
            <p>
              På ett digitalt genbanksintyg står uppfödarens namn. Alla som har
              intygets QR-kod eller länk kan öppna en kontrollsida som visar att
              intyget är äkta, kaninens namn och nummer, ras, intygsnummer och
              datum. Uppfödarens namn visas där bara om uppfödaren själv har
              valt det, annars står det bara Uppfödare. Har kaninen sålts visas
              det med månad och år, aldrig med namn på säljare eller köpare. Det
              gör vi för att en köpare ska kunna kontrollera att intyget är äkta
              (berättigat intresse).
            </p>
          </Section>

          <Section title="Föreningskonto, e-post och forum">
            <p>
              Har du ett uppdrag i föreningen kan du få ett föreningskonto hos
              Google Workspace med en e-postadress på gotlandskaninen.se. Med
              det kan du logga in i Stamboken Online och i medlemsforumet. När
              uppdraget upphör stänger föreningen kontot.
            </p>
            <p>
              När du mejlar föreningen lagras mejlet hos Google och läses av den
              funktionär som har adressen, för att vi ska kunna svara dig
              (berättigat intresse). I forumet sparas ditt användarnamn, din
              e-postadress och det du skriver.{" "}
              {ads
                ? "Forumet är stängt för nya inlägg. Det som redan står där går att läsa tills forumet stängs helt, tre månader efter att annonserna öppnade. Vi berättar i förväg innan konton och inlägg tas bort."
                : "Det fristående forumet ska ersättas av en motsvarande funktion i Stamboken Online. Vi berättar i förväg om konton och inlägg flyttas dit eller tas bort."}
            </p>
            <p>
              Mejl som Stamboken Online skickar sparas som en kopia i
              föreningens e-post hos Google, med mottagarens adress, ämne och
              text, också länkar, koder och bilagor. Stamboken Online loggar
              dessutom vilken sorts mejl som gick till vem och när, men inte
              texten. Kopiorna ses bara av den som har tillgång till Stambokens
              brevlåda, i dag föreningens systemansvarig. Loggen ses av
              systemansvarig och genbanksansvariga. Mejl som hör till ett ärende
              i föreningens gemensamma inkorg syns också för dem som arbetar i
              inkorgen. Vi använder dem för att kunna se vad vi har skickat och
              när, till exempel om någon säger att ett mejl inte var till dem
              (berättigat intresse). Loggen tas bort 13 månader efter det
              senaste försöket att skicka. Kopian flyttas till papperskorgen
              efter 13 månader, och i regel tidigare när Stamboken Online
              glömmer mottagarens adress: kodmejl natten efter det första
              dygnet, mejl till en köpare när köparens e-postadress tas bort,
              och mejl till den som anonymiseras, vars ansökan gallras eller som
              har mejlat inläsningen. I papperskorgen ligger kopian i 30 dagar
              innan den raderas.
            </p>
          </Section>

          <Section title="Föreningens gemensamma inkorg">
            <p>
              Foton av genbanksintyg som du laddar upp eller mejlar kommer till
              föreningens gemensamma inkorg. Där ses de av genbanksansvariga och
              deras hjälpare för båda raserna och av föreningens systemansvarig.
              De kontrollerar uppgifterna och för in dem i Stamboken Online
              (berättigat intresse). Behöver vi fråga någon om intyget, till
              exempel uppfödaren, kan vi mejla en del av fotot dit.
            </p>
            <p>
              Stambokens egen server läser av fotot automatiskt, med
              textigenkänning (OCR) eller en lokal bildmodell (AI), och föreslår
              uppgifterna. Någon som arbetar i inkorgen kontrollerar dem alltid
              innan de sparas. Vi använder också fotona för att kontrollera och
              förbättra avläsningen (berättigat intresse). Det görs på samma
              server, och ingen modell tränas på fotona.
            </p>
            <p>
              Fotot i inkorgen tar vi normalt bort efter 12 månader. Tiden
              räknas från det som hände sist: att fotot kom in, att någon
              svarade i ärendet eller att vi noterade att något saknas. Hör
              fotot till en kull som väntar i årsrapporten sparas det längre,
              normalt i högst 12 månader efter att väntan eller rapportperioden
              är slut.
            </p>
            <p>
              På kaninens sida kan vi spara en kopia av intyget så länge
              stamboken finns. Vi döljer säljarens och köparens uppgifter i den,
              men uppfödarens kan synas. Kopian ses av den som har kaninen och
              av uppfödaren, av dem som har fått tillgång till deras
              besättningar, av genbanksansvariga för rasen och av
              systemansvarig.
            </p>
            <p>
              De som arbetar i inkorgen kan skriva interna anteckningar i ett
              ärende, till exempel om vad du eller någon annan har berättat i
              telefon. Det gör de för att kunna sköta ärendet och lämna över det
              till varandra (berättigat intresse). Anteckningarna ses bara av
              dem som kan arbeta med ärendet, och de tas bort 12 månader efter
              att de skrevs.
            </p>
          </Section>

          <Section title="När du tycker till om Stamboken">
            <p>
              Med Tyck till, i kanten på webbplatsen och i Stamboken Online, kan
              du berätta vad som inte fungerar eller vad du önskar. Det du
              skriver blir ett ärende på GitHub, där vi samlar arbetet med
              Stamboken. Du väljer själv vem som får läsa det. Väljer du Alla
              läggs hela texten ut öppet, precis som du skrev den, men utan ditt
              namn. Väljer du Bara föreningen, eller skickar du utan att vara
              inloggad, kan bara de som utvecklar Stamboken läsa den.
            </p>
            <p>
              Bilder och ditt konto-id hamnar aldrig på GitHub, och inte heller
              ditt namn och din e-postadress. De mejlas till föreningen, så att
              vi kan se vilket konto som hade problemet och svara dig. Skickar
              du när du är inloggad i Stamboken eller medlemsregistret följer
              namnet på ditt konto och din e-postadress i medlemsregistret
              alltid med. Finns ingen adress där använder vi den på kontot. I
              bilden som Stamboken tar döljs det du har skrivit i formulär, och
              köparens namn och adress i rutorna för köp och försäljning. Annan
              text på sidan kan synas i bilden. Du ser bilden innan du skickar
              den och kan ta bort den. I bilder som du bifogar själv döljs
              ingenting. Mejlet sparas i tolv månader efter att vi har svarat
              eller avslutat ärendet, och kopian på vår server tas bort efter 30
              dagar. Kopian i Stambokens skickade mejl tas bort efter 13
              månader. Ärendena på GitHub sparas som en del av Stambokens
              historik. Vi gör detta för att kunna rätta fel och förbättra
              Stamboken (berättigat intresse).
            </p>
          </Section>

          <Section title="När vi rättar och förbättrar Stamboken">
            <p>
              Vi kan använda det du skriver in, skickar eller laddar upp i
              Stamboken Online för att hitta och rätta fel, och för att
              kontrollera och förbättra de funktioner där uppgifterna används
              (berättigat intresse). Vi använder bara de uppgifter som behövs.
              Kopior som vi gör för arbetet sparar vi så länge de behövs för
              det, och minst en gång om året går vi igenom vilka som kan tas
              bort. Vi använder aldrig uppgifterna för reklam, och vi tränar
              inga AI-modeller på dem.
            </p>
          </Section>

          <Section title="Vilka som får dina uppgifter">
            <p>
              Vi säljer aldrig personuppgifter och lämnar inte ut dem för
              reklam. De här får uppgifter för att föreningen ska kunna sköta
              sitt arbete:
            </p>
            <ul>
              <li>
                Google, som levererar föreningens e-post, föreningskonton,
                inloggning och delade dokument. Google kan behandla uppgifter
                utanför EU och EES. Överföringen till USA stöds av
                EU-kommissionens beslut om att skyddet där är tillräckligt
                (EU–US Data Privacy Framework) och av EU:s standardavtal för
                överföring av personuppgifter, som ingår i vårt avtal med
                Google.
              </li>
              <li>
                Safespring, som tillhandahåller servrar och lagring för
                Stamboken Online i datacenter i Stockholm.
              </li>
              <li>
                GitHub, där föreningens kod och ärenden om driften ligger,
                liksom synpunkter som skickats med Tyck till. Där finns namn och
                roller för funktionärer, men inga medlemsregister. Överföringen
                till USA stöds av EU-kommissionens beslut om att skyddet där är
                tillräckligt och av EU:s standardavtal.
              </li>
              <li>
                Tryckeriet som trycker och skickar ut Koharen. Det får
                adresserna och tidningens innehåll.
              </li>
              <li>
                Det bolag som sköter drift och utveckling av Stamboken Online åt
                föreningen. Det får de uppgifter som behövs för uppdraget.
                Bolaget använder i sin tur leverantörer av utvecklingsverktyg,
                som kan behandla uppgifter i USA med stöd av EU:s standardavtal
                för överföring av personuppgifter.
              </li>
              <li>
                Jordbruksverket, om myndigheten begär att få se underlaget för
                stödet vid en kontroll.
              </li>
            </ul>
            <p>
              Vill du ha en kopia av de skyddsåtgärder som gäller för en
              överföring till USA kan du mejla {contactLink}.
            </p>
            <p>
              Säkerhetskopiorna är krypterade och lagras hos Safespring i
              Stockholm och i föreningens Google Drive. De sparas i upp till 12
              månader. En uppgift som vi har tagit bort kan därför finnas kvar i
              en säkerhetskopia under den tiden.
            </p>
          </Section>

          <Section title="Dina rättigheter">
            <p>Du har rätt att:</p>
            <ul>
              <li>få veta vilka uppgifter vi har om dig och få en kopia</li>
              <li>få felaktiga uppgifter rättade</li>
              <li>
                begära att få uppgifter raderade; i vissa fall behöver vi
                behålla dem, till exempel när en lag kräver det
              </li>
              <li>begära att vi begränsar behandlingen</li>
              <li>
                få ut de uppgifter du själv har lämnat, när vi behandlar dem med
                stöd av avtal eller samtycke, i ett format som går att flytta
              </li>
              <li>
                ta tillbaka ett samtycke när du vill; det påverkar inte det vi
                redan har gjort med stöd av samtycket.
              </li>
            </ul>
            <p>
              Du har också rätt att invända mot behandling som vi stöder på
              berättigat intresse. Då prövar vi om våra skäl väger tyngre än
              dina.
            </p>
            <p>
              Vi fattar inga beslut om dig med enbart automatik. Mejla{" "}
              {contactLink} om du vill använda en rättighet. Vi svarar inom en
              månad. Du kan också när som helst klaga direkt hos{" "}
              <a href="https://www.imy.se">Integritetsskyddsmyndigheten</a>.
            </p>
          </Section>

          <p>
            Styrelsen antog integritetspolicyn den 22 november 2026. Texten
            ändrades senast den 30 december 2026.
          </p>
        </Box>
      </Box>
    </>
  );
}
