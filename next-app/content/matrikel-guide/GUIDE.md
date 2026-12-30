# Guide för matrikeln

Den här guiden är för dig som sköter föreningens medlemsregister i Stamboken:
ansökningar, medlemskap, adresser, avgifter och export. Den syns bara för
matrikeladministratörer och administratörer. Allt annat i Stamboken beskrivs i
[manualen](https://gotlandskaninen.se/stamboken-online/manual).

Bilderna är tagna med påhittade personer.

## Innan du börjar

- **Rollen.** Du behöver rollen **Matrikeladministratör**. Den ger
  administratören dig på kortet **Roller** på din användarsida i adminpanelen. En
  roll kan bara ges till ett konto som loggar in med föreningskontot, alltså
  Google med en adress som slutar på @gotlandskaninen.se.
- **Logga in med föreningskontot.** Klicka **Logga in med ditt föreningskonto
  (Google)** och välj föreningskontot. Ett konto med en roll kan inte logga in
  med kod eller lösenord.
- **Riktiga stamboken.** När du loggar in hamnar du i riktiga stamboken, om
  ditt konto har tillgång till den. Ser du en gul rad överst med "Testmiljö" är
  du i testmiljön. Klicka **Byt till riktiga stamboken** i den gula raden. Finns
  ingen knapp där ber du administratören om tillgång till riktiga stamboken. Adressen sb.gotlandskaninen.se är alltid testmiljön. Vill du öva väljer du **Byt till testmiljön** i
  kontomenyn, knappen med ditt namn uppe till höger (på mobilen i menyn). Allt
  du gör i testmiljön försvinner nästa natt.
- **Hitta sidorna.** Klicka på **Administrera** i menyn högst upp. Där finns
  **Medlemsansökningar**, **Matrikel** och **Statistik**. På mobilen ligger
  de under rubriken Administrera i menyn bakom de tre strecken. Står
  det en siffra efter Medlemsansökningar väntar så många ansökningar. Överst på
  de tre sidorna finns länken **Guide** hit.

![Menyn Administrera](meny.png)

## Ansökningar

<!-- route: /medlem/ansokningar -->

Den som vill bli medlem fyller i ansökan på
[gotlandskaninen.se/ansok](https://gotlandskaninen.se/ansok) och får där veta
hur stor medlemsavgiften är och hur den betalas. Ansökan hamnar sedan under
**Medlemsansökningar**, med namn, e-post och när den skickades in.

När en ansökan kommer in mejlar Stamboken:

- **den som ansöker** ett kvitto: att ansökan har kommit in, hur
  medlemsavgiften betalas och att ansökan behandlas när avgiften har kommit in.
- **varje matrikeladministratör** att en ny ansökan väntar, med en länk till
  listan. Administratörer utan rollen Matrikeladministratör får inget mejl.

![Medlemsansökningar](ansokningar.png)

### Läsa en ansökan

<!-- route: /medlem/ansokningar/[id] -->

Klicka på namnet. Under **Uppgifter** står allt den sökande fyllt i: namn,
e-post, telefon, adress, fakturaadress om den är en annan, och vad hen har
berättat om sig själv. Under **Granskning** finns knapparna **Godkänn** och
**Avslå**.

![En ansökan](ansokan.png)

### Godkänna en ansökan

Godkänn ansökan när medlemsavgiften har kommit in. Stamboken kontrollerar inte
betalningen, det gör du.

1. Klicka **Godkänn**.
2. Stamboken frågar "Godkänna ansökan?" och säger att medlemskapet får nästa
   lediga medlemsnummer och att välkomstmejlet skickas till den sökandes
   e-postadress. Klicka **Godkänn** igen.

Medlemskapet skapas med status Aktiv, nästa lediga medlemsnummer och dagens
datum som medlem sedan. Det går inte att ångra. Stamboken mejlar den nya
medlemmen att ansökan är godkänd, att medlemsavgiften har kommit in och vilket
medlemsnummer hen har fått. Mejlet säger också att mer information kommer i
ett välkomstbrev med Postnord. Skriv sedan in betalningen i medlemskapets
**Betalningsnotering** (se [Notera betald avgift](#notera-betald-avgift)).

Den nya medlemmen är huvudmedlem. Med e-postadressen i ansökan kan hen logga in
i Stamboken med en kod och skapa sitt konto (se [E-postadressen är
inloggningsadressen](#e-postadressen-är-inloggningsadressen)).

Kan en annan person redan logga in med e-postadressen i ansökan går ansökan
inte att godkänna. Stamboken visar då "En annan medlem kan redan logga in med
e-postadressen i ansökan", och inget medlemskap skapas. Har en annan aktiv
person i matrikeln samma adress utan att logga in med den, till exempel en
familjemedlem utan konto, godkänns ansökan. Stamboken visar då en varning.
Kontrollera att personen inte redan är medlem.

![Godkänna ansökan?](ansokan-godkann.png)

### Avslå en ansökan

Klicka **Avslå**, skriv en **Motivering för avslag** (minst tre tecken) och
klicka **Avslå**. Den som ansökte får inget besked från Stamboken, så meddela
hen själv.

En ansökan som inte har lett till ett medlemskap, alltså en avslagen eller en som
fortfarande väntar, tas bort automatiskt när det har gått ett år sedan den
skickades in. Den nattliga rensningen kan ta bort den redan dagen före årsdagen,
så en väntande ansökan behöver godkännas senast två dagar före.

## Matrikeln

<!-- route: /medlem/matrikel -->

**Matrikel** listar alla medlemskap med kolumnerna **Nr**, **Status**, **G**,
**M**, **Huvudmedlem**, **Kontakt**, **Adress** och **Personer**. Under **G**
och **M** står medlemskapets aktiva besättningar i genbanken för gotlandskanin
och för mellerudskanin. För en organisation står organisationens namn under
**Huvudmedlem**. **Personer** räknar dem som inte är avslutade.

- **Söka:** skriv namn, e-post, ort eller medlemsnummer i sökrutan. Listan visar
  träffarna medan du skriver. Varje ord ska finnas med, i vilken ordning som
  helst, så du kan skriva för- och efternamn tillsammans. Träffen är
  medlemskapets rad, som visar huvudmedlemmens namn; den sökta personen står under
  **Personer** när du öppnar medlemskapet.
- **Status:** välj en status i listan. Listan ändras direkt. **Alla** visar
  alla.
- **Aktiv besättning:** välj **G – Gotlandskanin** eller **M –
  Mellerudskanin**. Då visas bara medlemskap med en aktiv besättning i den
  genbanken. **Alla** visar alla.
- **Sortering:** listan går från lägsta medlemsnummer. Välj **Nyaste först**
  för att få det högsta numret överst. Nya medlemmar får nästa lediga nummer
  och hamnar därför där. Medlemskap utan nummer ligger sist.
- **Bläddra:** **Föregående** och **Nästa** längst ner.
- **Öppna ett medlemskap:** klicka på raden.

![Matrikeln](matrikel.png)

Ett medlemskap är ett hushåll. Det har en huvudmedlem och kan ha
familjemedlemmar och skötare. Adressen hör till medlemskapet, inte till
personen.

Ett medlemskap kan också vara en organisation, till exempel en förening eller
ett företag. Då är rutan **Juridisk person (organisation)** ikryssad, och
huvudmedlemmen heter **Kontaktperson**. Kontaktpersonens namn får vara tomt.
Organisationens namn står som rubrik på medlemskapets sida.

Statusarna:

| Status | Betyder |
|---|---|
| Aktiv | Medlem. |
| Inaktiv | Inte medlem. Status Inaktiv avslutar inte personerna; det gör **Avsluta medlemskap**. |
| Väntar | Inlagt men ännu inte aktivt. |
| Friexemplar | Får Koharen utan att vara medlem, till exempel tidningsutbyten. Räknas inte i medlemsantalen. |

### Lägga in ett medlemskap utan ansökan

Använd det här för den som har blivit medlem på annat sätt än via
ansökningsformuläret. Har personen skickat in en ansökan som väntar, godkänn
den i stället, så blir det inte två medlemskap.

1. Klicka **Nytt medlemskap** uppe till höger.
2. Är medlemmen en organisation, kryssa i **Juridisk person (organisation)**.
   Fyll i **Organisationsnamn** och vid behov **Organisationsnummer** (format
   NNNNNN-NNNN). Namnfälten heter då **Kontaktpersonens förnamn** och
   **Kontaktpersonens efternamn**, och de får vara tomma.
3. Fyll i **Förnamn** och **Efternamn** (måste fyllas i), och gärna **E-post**,
   **Telefon**, **Gatuadress**, **Postnummer** och **Postort**. Har en
   väntande ansökan samma för- och efternamn eller samma e-postadress står det
   under **E-post**, med när ansökan skickades in och länken **Godkänn den i
   stället** till den. Står det att det inte gick att kontrollera, klicka
   **Försök igen**.
4. Välj **Status**.
5. Låt **Tilldela medlemsnummer automatiskt** vara ikryssad så får medlemskapet
   nästa lediga nummer. Kryssar du ur den får medlemskapet inget nummer. Ett
   nummer kan du skriva in senare på medlemskapets sida. Lägger du in ett
   friexemplar, kryssa ur rutan: då får det nummer 0 i exporten, som i den
   gamla matrikelfilen.
6. Klicka **Skapa**. Står det **Kontrollerar...** på knappen läser Stamboken de
   väntande ansökningarna; vänta tills det är klart.

Personen blir huvudmedlem i det nya medlemskapet, eller kontaktperson om det
är en organisation. Adressen i **E-post** blir hens inloggningsadress, utom
för ett friexemplar (se [E-postadressen är
inloggningsadressen](#e-postadressen-är-inloggningsadressen)).

![Nytt medlemskap](nytt-medlemskap.png)

## Ett medlemskap

<!-- route: /medlem/matrikel/[id] -->

Överst på medlemskapets sida står status, huvudmedlem och sedan när hushållet
är medlem. Raden under visar **Betalningsnotering**, vad som får **Publiceras i
Koharen**, hushållets **Besättningar** och hur många personer som har ett
konto i Stamboken (**Kopplade konton**).

Varje besättning står med nummer, namn och om den är aktiv eller inaktiv, till
exempel "G1274 — Namn · aktiv". Är du administratör, eller genbanksansvarig för
besättningens genbank, kan du klicka på den och komma till besättningens sida i
adminpanelen. Under besättningarna finns knappen **Koppla besättning**, och för
administratör och genbanksansvarig också **Ny besättning** (se
[Koppla en besättning](#koppla-en-besättning)).

Därunder finns **Personer**, **Medlemskap** och **Historik**. **Historik** visar
de tio senaste ändringarna av medlemskapet och dess personer: när, vem och vad.
Klicka **Visa ändringen** för värdena före och efter.
Administratören når hela listan med **Visa hela historiken**.

![Ett medlemskap](medlemskap.png)

### Ändra adress

1. Skriv den nya adressen i **Gatuadress**, **Postnummer** och **Postort** under
   **Medlemskap**. Postnumret ska vara fem siffror.
2. Klicka **Spara**.

Ska fakturan till en annan mottagare, till exempel en djurpark eller ett
företag, kryssa i **Annan fakturaadress** och fyll i **Fakturamottagare**,
**Fakturaadress**, **Fakturapostnummer**, **Fakturapostort** och vid behov
**E-post för faktura** och **Fakturareferens**. Kryssar du ur rutan och sparar
tas fakturaadressen bort, och fakturan går till postadressen.

Är huvudmedlemmens konto kopplat till medlemskapet (se [Koppla ett
konto](#koppla-ett-konto)) kan huvudmedlemmen själv ändra hushållets adress
under **Profil** i Stamboken. Ändringen syns då här. Andra personer i hushållet
ser adressen men kan inte ändra den. Sin egen e-post och telefon ändrar varje
person själv under **Profil**, om personens konto är kopplat.

![Medlemskap](medlemskap-formular.png)

### Notera betald avgift

**Betalningsnotering** är ett fritt textfält, som kolumnen för betalning i den
gamla matrikelfilen. Skriv till exempel "Betalt 2026-11-16 Swish" och klicka
**Spara**. Noteringen syns överst på medlemskapets sida och följer med i
exporten.

Stamboken har inget eget fält för om avgiften är betald eller inte. Det är bara
den här texten. Skriv alltid med året: adresslistan till tryckeriet sätter
"Betala nu" när det senaste året i noteringen är före i år.

**Anteckningar** är för annat du vill komma ihåg om medlemskapet.

### Status och medlemsnummer

Under **Medlemskap** kan du byta **Status** och skriva in eller ändra
**Medlemsnummer**. Klicka **Spara**. Alla ändringar sparas i en logg. Skriver
du ett nummer som är högre än något som har delats ut, fortsätter nästa
automatiska nummer efter det. Detsamma gäller när du skapar en besättning med ett högre
nummer med **Ny besättning** på medlemskapets sida, men inte när besättningen skapas i
adminpanelen. Ge inte ett nummer som har använts tidigare:
Stamboken kontrollerar bara att inget annat medlemskap har numret just nu.

Under **Medlemskap** finns också rutan **Juridisk person (organisation)**.
Kryssa i den för en organisation och fyll i **Organisationsnamn** och vid
behov **Organisationsnummer**. Kryssar du ur rutan måste kontaktpersonen ha
förnamn och efternamn under **Personer** innan du kan spara.

### Personer i medlemskapet

Under **Personer** står hushållets personer med roll, kontakt, konto och
åtkomster till besättningar.

- **Lägga till en familjemedlem:** klicka **Lägg till person**, fyll i
  **Förnamn** och **Efternamn**, gärna **E-post** och **Telefon**, välj **Roll**
  (**Familjemedlem** eller **Skötare**) och klicka **Spara**. Har personen en
  e-postadress mejlar Stamboken hen att hen har lagts in, vem som är
  huvudmedlem och var föreningens dataskyddspolicy finns.
- **Ändra en person:** klicka **Redigera** på personens rad. Där kan du också
  byta **Roll** mellan **Familjemedlem** och **Skötare**, och rutan säger vad
  rollen innebär. Huvudmedlem byts med **Gör till huvudmedlem**. Ska du ändra
  **E-post**, läs först [E-postadressen är
  inloggningsadressen](#e-postadressen-är-inloggningsadressen).
- **Fler åtgärder:** klicka **⋯** på personens rad:
  - **Ge åtkomst** låter personen sköta en av hushållets besättningar i
    Stamboken. Välj **Besättning** och vid behov **Giltig till**. Lämnas datumet
    tomt gäller åtkomsten tills vidare för en familjemedlem och ett år för en
    skötare. Har personen redan åtkomst till besättningen står datumet i listan,
    och **Ändra åtkomst** byter det. Huvudmedlemmen i ett aktivt medlemskap har
    inget **Ge åtkomst**, för alla hushållets besättningar följer med rollen.
  - **Gör till huvudmedlem** byter huvudmedlem i hushållet. Svaret om Koharen nollställs, så
    den nya huvudmedlemmen svarar själv.
  - **Avsluta** avslutar personen i medlemskapet och drar in hens åtkomster.
    Raden finns kvar i historiken. Hushållets huvudmedlem går inte att
    avsluta; byt huvudmedlem först.
  - **Återaktivera** finns för en avslutad person som inte är anonymiserad,
    när medlemskapet inte är inaktivt. Personen blir aktiv igen med den
    roll som står på raden, men åtkomsterna kommer inte tillbaka. Har personen ett
    kopplat konto kopplar du bort det först. En huvudmedlem går bara att
    återaktivera när hushållet inte har någon annan aktiv huvudmedlem.
  - **Anonymisera** ersätter personens namn med en platshållare, tar bort
    kontaktuppgifterna och drar in åtkomsterna. Personens konto töms: namn,
    e-post, Google-uppgifter, profilbild och roller tas bort, och kontot kan inte
    längre logga in. Har kontot rollen administratör, matrikeladministratör eller
    genbanksansvarig går det inte att anonymisera personen förrän rollen är
    borttagen. Ansökningar med personens namn
    och e-post anonymiseras också, och en sådan ansökan som väntar avslås.
    Intyg och bevis i inkorgen som är kopplade till personen förlorar sina
    original. Ett inskick som inkorgen har kopplat till personen som avsändare,
    och som inte har använts på någon kanin, försvinner helt med meddelande och
    bilagor. Delar familjen e-postadress kan det gälla mejl som en annan
    familjemedlem har skickat. Personens annonser
    tas bort, liksom meddelanden som
    personen har skickat om andras annonser, både inloggad och utan att logga
    in. Utan inloggning känns personen igen på e-postadressen i matrikeln eller
    på kontots Google-adress, och på en tidigare inloggningsadress de närmaste
    dagarna efter ett byte. Står adressen också på någon annan i matrikeln, eller
    på någon annans konto, blir meddelandena kvar tills de raderas efter 30
    dagar. En anmälan av en annons som är skickad utan inloggning blir kvar, men
    utan adressen.
    Är ingen i hushållet kvar
    efteråt töms hushållets adress, fakturaadress, anteckningar, organisationsuppgifter och
    kontot för stödet direkt, även om medlemskapet redan är avslutat. Inget av det går att ångra.
- **Åtkomster:** i kolumnen **Åtkomster** drar **Återkalla** in en åtkomst, och
  **Förnya** förlänger en tidsbegränsad åtkomst till ett år från i dag. Det som
  huvudmedlemmen har genom rollen står som till exempel "G1274 (huvudmedlem)"
  och går inte att återkalla. Har huvudmedlemmen dessutom en åtkomst som någon
  har gett kan den återkallas utan att åtkomsten genom rollen försvinner.

![Lägg till person](lagg-till-person.png)

![Fler åtgärder för en person](person-atgarder.png)

### E-postadressen är inloggningsadressen

Huvudmedlemmen och den som har ett konto i Stamboken kan logga in med en kod
som skickas till e-postadressen i matrikeln. Det kan också en familjemedlem eller skötare
utan konto, om ingen annan har samma adress. Därför är adressen under
**E-post** också personens inloggningsadress. Inloggning med kod fungerar inte
för en person som är avslutad, eller vars medlemskap är inaktivt eller ett
friexemplar.

- Ändrar du adressen gäller den nya genast, och den gamla slutar fungera för
  inloggning. Den gamla adressen får ett mejl om bytet, men inte när personen är
  familjemedlem eller skötare utan konto. Berätta själv för hen.
- Byter du till en annan adress gör det personens oanvända koder ogiltiga.
  Har personen ett konto kopplat till sin rad loggas kontot också ut överallt
  där det är inloggat, också ett konto som loggar in med föreningskontot. Det
  gäller inte en avslutad person och inte ett friexemplar. Ändrar du bara stora
  eller små bokstäver händer inget av det. Vill du logga ut ett konto i de
  fallen ber du administratören om **Logga ut överallt**.
- En adress kan bara vara inloggningsadress för en person. Kan en annan person
  redan logga in med adressen går ändringen inte att spara för en huvudmedlem
  eller någon med konto. Stamboken visar då
  "En annan medlem kan redan logga in med e-postadressen". En familjemedlem eller
  skötare utan konto kan däremot få samma adress som någon annan, men kan då inte
  logga in med kod. Samma slags besked
  kan komma när du lägger in ett nytt medlemskap, byter huvudmedlem eller
  kopplar ett konto.

### Koppla ett konto

En person i matrikeln och ett konto i Stamboken är två olika saker. Klicka
**Koppla konto…** på personens rad. I rutan **Koppla användarkonto** söker du
fram kontot under **Sök användare** och klickar **Koppla konto**. Får kontot åtkomst till en
besättning genom kopplingen visas en varning, och du klickar **Koppla konto** en gång till. Då ser
personen medlemskapet under **Profil**. Är personen huvudmedlem kan hen där
också ändra hushållets adress och vad som får publiceras i Koharen. Sin egen
e-post och telefon ändrar varje person där, också familjemedlemmar och skötare.
**Koppla bort** tar bort kopplingen.

Den som skapar sitt konto efter att ha loggat in med en kod kopplas till sin rad i
matrikeln av sig själv.

### Koppla en besättning

Med **Koppla besättning** knyter du en besättning som redan finns till
medlemskapet. Med **Ny besättning** skapar du en ny och kopplar den direkt.
Knapparna finns under **Besättningar** överst på medlemskapets sida. Medlemskapet måste
ha en huvudmedlem, annars kopplas eller skapas ingen besättning.

| Roll | Koppla besättning | Ny besättning |
| --- | --- | --- |
| Administratör | alla genbanker | alla genbanker |
| Matrikeladministratör | alla genbanker | nej |
| Genbanksansvarig | den egna genbanken | den egna genbanken |

1. Klicka **Koppla besättning** och välj **Genbank**. Får du bara använda en genbank
   väljs den åt dig.
2. Välj besättningen i listan. Du kan skriva en del av numret eller namnet i
   **Sök besättningsnummer eller namn**. En besättning som redan är kopplad
   till ett medlemskap går inte att välja.
3. Klicka **Visa vad kopplingen ger**. Stamboken visar vad som händer:
   - **Åtkomst som tillkommer:** till exempel att huvudmedlemmens konto blir
     besättningens innehavare och får ändra, sälja och flytta kaniner.
   - **Åtkomst som finns kvar:** konton som redan har en gammal ägarroll eller
     ett aktivt skötartillstånd på besättningen.
   - **Kontaktuppgifter:** vad som händer med besättningens namn, e-post,
     mobil och adress när de jämförs med matrikeln.
4. Läs igenom och klicka **Koppla**. Stamboken visar "Besättning kopplad".

**Ny besättning** fungerar på samma sätt, men i stället för att välja i listan
fyller du i:

1. Klicka **Ny besättning**. Har du bara en genbank väljs den åt dig, annars
   väljer du **Genbank**.
2. Skriv **Besättningsnummer**: bara siffrorna, högst nio och utan nolla först.
   Genbankens bokstav läggs till automatiskt. Skriv gärna **Besättningsnamn** och
   **Startdatum**.
3. Klicka **Visa vad kopplingen ger**, läs igenom och klicka **Skapa och koppla**.
   Stamboken visar "Besättning skapad". Besättningen blir aktiv, och
   kontaktuppgifterna hämtas från matrikeln. Finns numret redan skapas ingen
   besättning.

Är medlemskapet inte aktivt börjar åtkomsten först när det blir aktivt. Har
något ändrats medan du läste visar Stamboken "Underlaget har ändrats. Granska
den nya förhandsvisningen innan du kopplar." Läs igen och klicka **Koppla**.

### Avsluta ett medlemskap

Avsluta medlemskapet bara när hela medlemskapet ska sluta. Slutar en person men
andra är kvar väljer du **Avsluta** på personens rad, efter **Gör till
huvudmedlem** för efterträdaren om det är huvudmedlemmen. Har medlemmen en aktiv
besättning tas den om hand först, även om den saknar kaniner. Är en
årsrapportsrunda öppen lämnar medlemmen årsrapporten med **Jag avslutar min
besättning**. Annars registrerar medlemmen eller genbanksansvarig de dödsfall och
försäljningar som faktiskt har skett. Vänta också om ett kontobyte för stödet
väntar på bekräftelse. Rapporten avslutar inget av sig själv: genbanksansvarig gör
besättningen inaktiv och meddelar dig. Kontrollera under **Besättningar** att
ingen besättning är aktiv. När medlemskapet är avslutat når medlemmen inte
längre besättningen genom medlemskapet. Genbanksansvarig tar hand om
besättningen före dig.

Klicka **Avsluta medlemskap** under **Medlemskap** och sedan **Bekräfta**.
Medlemskapet blir inaktivt, alla aktiva personer i det avslutas med dagens datum
och deras åtkomster dras in. Ett konto med den äldre rollen **Besättningsägare**
har kvar den tills administratören tar bort den eller personen anonymiseras.
Besättningen får ingen kontaktperson ur medlemskapet, och de kontaktuppgifter
som hämtades därifrån visas inte längre. Uppgifter som besättningen har egna,
också ett eget kontaktnamn, står kvar.

Inget raderas när du bekräftar: besättningen, kaninerna, personuppgifterna och
kontona ligger kvar, och besättningen blir inte inaktiv av sig själv. Vill du
radera personuppgifter använder du **Anonymisera** på varje person.

Ett avslutat medlemskap kan inte göras aktivt igen. Kommer medlemmen tillbaka
lägger du in ett nytt medlemskap och låter Stamboken tilldela nästa nummer
automatiskt. Ett medlemsnummer som har använts ska inte ges till någon annan.
Den gamla besättningen är fortfarande kopplad till det avslutade medlemskapet och
går ännu inte att flytta till det nya.

### Anonymisering efter 12 månader

Stamboken anonymiserar personer automatiskt: namnen ersätts med en platshållare
och kontaktuppgifterna tas bort. Personens konto töms på samma sätt som vid
**Anonymisera**. Intyg och bevis i inkorgen som är kopplade
till personen förlorar sina original. Tiden räknas från när personerna avslutades, alltså från
**Avsluta medlemskap**, **Avsluta** eller **Anonymisera**. Att bara välja status
Inaktiv avslutar ingen, och då börjar ingen tid räknas.

- **Ett avslutat medlemskap** anonymiseras när det har gått 12 månader sedan den
  sista personen i det avslutades. Alla personer anonymiseras då samtidigt, och
  hushållets adress, fakturaadress, anteckningar, organisationsuppgifter och kontot för
  stödet töms. Medlemsnumret står
  kvar på medlemskapet.
- **En familjemedlem eller skötare** som har tagits bort ur ett medlemskap där
  någon annan fortfarande är kvar anonymiseras 12 månader efter att hen togs
  bort. Hushållets adress står kvar.

Stamboken hoppar över ett avslutat medlemskap där någon av personerna har
rollen administratör, matrikeladministratör eller genbanksansvarig eller äger
en aktiv besättning, eller där en av hushållets besättningar fortfarande är
aktiv. En borttagen person hoppas över om hens eget konto har en sådan roll
eller äger en aktiv besättning. Ett undantag som kommer från ett konto gäller
bara så länge kontot är kopplat till personen och har kvar rollen eller den
aktiva besättningen. När undantaget upphör anonymiseras uppgifterna vid nästa
nattliga körning. Systemansvarig kan bedöma fallen medan undantaget gäller.

När alla personer i medlemskapet har anonymiserats tas också besättningens
kontaktuppgifter bort.

![Avsluta medlemskap?](avsluta-medlemskap.png)

## Statistik

<!-- route: /medlem/statistik -->

**Statistik** visar hur många medlemskap som finns, uppdelat på aktiva, inaktiva och
väntande, hur många personer och aktiva personer, hur många friexemplar som går ut och hur många
medlemskap som är nya i år. Friexemplar ingår inte i de andra talen.

![Statistik](statistik.png)

## Exportera

Knapparna finns överst i **Matrikel** och på **Statistik**. Alla laddar ner en
CSV-fil som går att öppna i Excel.

- **Exportera MATR** ger aktiva medlemskap och friexemplar med samma kolumner
  som den gamla matrikelfilen: en rad per person, med adress, betalningsnotering
  och anteckningar på huvudmedlemmens rad och fakturaadressen och c/o sist.
  Friexemplar utan medlemsnummer får nummer 0, men ett friexemplar som har
  fått ett nummer står med det numret. Filen har ingen kolumn för status, så
  kontrollera status i matrikeln innan du följer upp avgifter. Använd filen för
  avgiftsuppföljning. Den finns kvar under en övergångstid.
- **Exportera adresslista** ger listan till tryckeriet för Koharen: en rad per
  hushåll med medlemsnummer, huvudmedlemmens namn, adress och postadress,
  sorterad på postnummer. För en organisation står organisationsnamnet och c/o
  kontaktpersonen. Aktiva medlemskap och friexemplar ingår, men inte de
  som saknar adress. Kryssa i **Med Betala nu** till årets två första nummer.
  Då står "Betala nu" hos dem vars betalningsnotering har ett år före i år.
- **Exportera Koharen** ger Koharens lista över aktiva besättningar: en rad
  per aktiv besättning i ett aktivt medlemskap vars huvudmedlem har svarat ja. Raden har besättningens
  nummer, innehavarens namn och det innehavaren har sagt ja till av telefon,
  e-post samt postnummer och ort. Gatuadressen står aldrig med. Den som har
  svarat nej eller aldrig har svarat står inte med. Huvudmedlemmen svarar under
  **Profil** eller på blanketten, och svaret syns som **Publiceras i Koharen**
  på medlemskapets sida.

Filerna innehåller personuppgifter. Spara dem inte där andra kommer åt dem, och
ta bort dem när du inte behöver dem längre. Varje uttag av MATR, adresslistan
och Koharens lista loggas med vem som tog ut den och när. I testmiljön går de
inte att ta ut.
