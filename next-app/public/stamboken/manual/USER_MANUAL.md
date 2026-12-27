# Användarmanual – Stamboken Online

> **Gäller:** nya Stamboken på föreningens webbplats.
> **Senast kontrollerad mot gränssnittet:** 2026-12-22.
> Skärmbilderna är tagna i en testmiljö med påhittade kaniner och besättningar.

Är du ny i Stamboken, börja med sidan [Kom igång](https://gotlandskaninen.se/stamboken-online/kom-igang).
Läs del 0 först och sedan del 1 om du är uppfödare. Varje del börjar med **Så gör du**
(numrerade steg med knapparnas namn som de står på skärmen) och slutar med **Skärmarna**
(vad varje sida innehåller). Genbanksansvariga, genbankshjälpare och administratörer har
en egen handbok inne i Stamboken, se [Handböcker](#handböcker).

## Innehåll

- [Del 0 – Komma igång](#del-0--komma-igång)
  - [Logga in](#logga-in)
  - [Hitta i Stamboken](#hitta-i-stamboken), [Visa runt](#visa-runt), [Tyck till](#tyck-till), [När Stamboken uppdateras](#när-stamboken-uppdateras)
  - [Testmiljön och riktiga stamboken](#testmiljön-och-riktiga-stamboken)
  - [Ordlista](#ordlista)
- [Del 1 – Uppfödare](#del-1--uppfödare)
  - Så gör du: [parning](#registrera-en-parning), [kull](#registrera-en-kull), [årets första kull](#är-det-årets-första-kull),
    [kullistan](#föra-kullistan), [registrera unge och utfärda intyg](#registrera-en-unge-och-utfärda-intyg),
    [ångra eller rätta en registrering](#ångra-eller-rätta-en-registrering),
    [kanin utan kull](#lägga-till-en-kanin-utan-registrerad-kull), [pappersintygets nummer](#när-pappret-och-stamboken-har-olika-individnummer),
    [kullnummer](#när-kullnumren-inte-stämmer), [bilder](#lägg-till-bilder-på-en-kanin), [pappersintyget för en kanin](#ladda-upp-pappersintyget-för-en-kanin-i-stamboken), [ladda upp intyg](#ladda-upp-intyg),
    [ändra uppgifter](#ändra-en-kanins-uppgifter), [död](#rapportera-en-kanin-som-död), [gamla kaniner](#se-över-gamla-kaniner),
    [annonsera](#annonsera-en-kanin), [skriv vad du söker](#skriv-vad-du-söker),
    [annonser i Koharen](#ta-med-annonsen-i-koharen), [köpa genom en annons](#köpa-en-kanin-genom-en-annons),
    [sälja](#sälja-eller-flytta-en-kanin), [begära en köpt kanin](#begära-en-kanin-du-har-köpt), [provpara](#provpara),
    [besättningsuppgifter](#uppdatera-besättningsuppgifter), [profil](#uppdatera-din-profil),
    [familjemedlem eller skötare](#lägg-till-en-familjemedlem-eller-skötare)
  - Skärmarna: [Min besättning](#min-besättning), [En annan medlems besättning](#en-annan-medlems-besättning),
    [Kaninens sida](#kaninens-sida), [Mina annonser](#mina-annonser), [Skriv annonsen](#skriv-annonsen), [Alla kaniner](#alla-kaniner), [Provparning](#provparning),
    [Avelsråd](#avelsråd), [Färgatlas](#färgatlas), [Blanketter](#blanketter), [Min profil](#min-profil),
    [Mina inskick](#mina-inskick), [Ladda upp intyg](#ladda-upp-intyg-skärmen),
    [Årsrapport](#årsrapport), [Årsrapport för en besättning](#årsrapport-för-en-besättning),
    [Notiser](#notiser),
    [Kontrollera köparens e-postadress](#kontrollera-köparens-e-postadress),
    [Verifiera intyg](#verifiera-intyg), [Ta bort köparens uppgifter](#ta-bort-köparens-uppgifter)
- [Bilagor](#bilagor): [felmeddelanden](#felmeddelanden-och-vad-de-betyder), [kontakt](#kontakt),
  [handböcker](#handböcker), [vad är på gång](#vad-är-på-gång), [om manualen](#om-manualen)

---

## Del 0 – Komma igång

### Logga in

<!-- route: /auth/sign-in -->

Klicka på **Logga in** uppe till höger på föreningens webbplats, på mobilen i menyn. Är
du inte inloggad kommer du till inloggningssidan.
Där finns tre sätt att logga in:

- **Med en kod i ett mejl.** Du skriver den e-postadress som står i föreningens
  matrikel och får en kod dit. Det fungerar för den som står med en egen
  e-postadress i matrikeln: huvudmedlemmen, familjemedlemmar och skötare.
- **Med föreningskontot (Google)**, om du har en adress som slutar på
  @gotlandskaninen.se.
- **Med användarnamn och lösenord**, samma uppgifter som i gamla Stamboken.

Är du genbanksansvarig, genbankshjälpare, matrikeladministratör eller
administratör loggar du in med föreningskontot. Kod och lösenord fungerar inte
för de kontona.

Du hamnar på Min besättning i riktiga stamboken. Saknar ditt konto tillgång
till riktiga stamboken hamnar du i [testmiljön](#testmiljön-och-riktiga-stamboken):
mejla då <stamboken@gotlandskaninen.se>.

![Inloggningssidan](logga-in-desktop.png)

#### Logga in med kod

1. Skriv din adress i fältet **E-postadress i matrikeln** och klicka **Skicka kod**.
2. Finns adressen i matrikeln får du ett mejl med en kod på åtta siffror. Det
   brukar komma inom en minut. Sidan visar samma besked vare sig adressen finns
   eller inte.
3. Skriv koden i fältet **Engångskod** och klicka **Logga in med kod**. Koden
   gäller i tio minuter och bara i webbläsaren där du bad om den.

Saknar matrikeln din adress, eller är du familjemedlem eller skötare och har
någon annan i matrikeln samma adress, kommer inget mejl. Mejla då
<stamboken@gotlandskaninen.se>. Huvudmedlemmen lägger till familjemedlemmar och skötare
med deras egna adresser, se
[Lägg till en familjemedlem eller skötare](#lägg-till-en-familjemedlem-eller-skötare).

![Fältet för engångskoden](logga-in-kod-desktop.png)

Kom inget mejl? Titta i skräpposten. Klicka sedan **Begär en ny kod** och
kontrollera att adressen är rätt stavad. Du kan få fem koder per dygn. Är ett
annat konto redan inloggat i webbläsaren frågar sidan om du vill byta konto:
klicka **Byt konto och logga in**.

#### Logga in med länken i mejlet

<!-- route: /auth/kod -->

Mejlet med koden har också en länk. Öppna den i samma webbläsare som du bad om
koden i. Sidan **Logga in med länk** visar vem du loggar in som, och du klickar
**Logga in här**. I en annan webbläsare eller på en annan dator fungerar länken
inte. Skriv då koden på inloggningssidan i stället.

![Sidan Logga in med länk](logga-in-lank-desktop.png)

#### Skapa ditt konto första gången

<!-- route: /auth/skapa-konto -->

Har du inget konto i Stamboken kommer du efter koden till sidan
**Skapa mitt konto**:

1. Läs **Regler för ditt konto** på sidan.
2. Kryssa i rutan **Jag har läst reglerna och följer dem.**
3. Klicka **Skapa mitt konto**. Du hamnar på Min besättning.

Du har 15 minuter på dig efter koden. Har tiden gått ut går du till
inloggningen och ber om en ny kod. Reglerna kan du läsa igen när du vill på
sidan [Regler för ditt konto](https://gotlandskaninen.se/kontoregler).

![Sidan Skapa mitt konto](skapa-konto-desktop.png)

#### Med föreningskontot eller lösenord

1. Klicka **Logga in med ditt föreningskonto (Google)** och välj föreningskontot
   i Googles kontoväljare. Ett privat Gmail-konto fungerar inte.
2. Eller skriv ditt **Användarnamn** och **Lösenord** och klicka **Logga in**.

Glömt lösenordet till föreningskontot? Använd Googles återställning, och mejla
administratören om den inte fungerar. Glömt lösenordet till Stamboken? Logga in
med en kod i stället, eller mejla <stamboken@gotlandskaninen.se>. Adressen står
också under lösenordsfältet. Du får ett nytt tillfälligt lösenord.

Under formuläret leder länken **Kom igång** till introduktionen för nya användare och
**Bli medlem** till ansökan om medlemskap.

#### Felmeddelanden vid inloggning

| Text                                                                             | Betyder                                                                                                                                               |
| -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Koden kunde inte godkännas. …                                                    | Fel siffror, koden är äldre än tio minuter, eller du använder en annan webbläsare än den där du bad om koden.                                         |
| Länken fungerar bara i webbläsaren där du bad om koden. …                        | Skriv koden på inloggningssidan i stället, eller be om en ny.                                                                                         |
| Ett annat konto är inloggat i den här webbläsaren. Vill du byta konto?           | Klicka **Byt konto och logga in**. Annars klickar du **Begär en ny kod**, eller **Till inloggningen** på sidan för länken.                            |
| Tiden för att skapa kontot har gått ut. …                                        | Mer än 15 minuter har gått sedan koden. Be om en ny kod.                                                                                              |
| Reglerna har uppdaterats. …                                                      | Reglerna ändrades medan du läste. Läs dem igen och kryssa i rutan.                                                                                    |
| Det finns redan ett konto som kan vara ditt. …                                   | Logga in med det kontot, eller mejla <stamboken@gotlandskaninen.se>.                                                                                  |
| Tjänsten är tillfälligt otillgänglig. Försök igen senare.                        | Tillfälligt fel i tjänsten.                                                                                                                           |
| Felaktigt användarnamn eller lösenord                                            | Kontrollera stavning och versaler. Är du genbanksansvarig, genbankshjälpare, matrikeladministratör eller administratör fungerar bara föreningskontot. |
| För många inloggningsförsök. Vänta en minut och försök igen.                     | Fem försök per minut är gränsen.                                                                                                                      |
| Inloggning misslyckades. Försök igen senare.                                     | Tillfälligt fel i tjänsten.                                                                                                                           |
| Endast @gotlandskaninen.se-konton kan användas för Google-inloggning. …          | Du valde ett privat Google-konto. Välj föreningskontot.                                                                                               |
| Ditt föreningskonto är inte kopplat till Stamboken än. Kontakta administratören. | Föreningskontot finns men har inget konto i Stamboken. Mejla <stamboken@gotlandskaninen.se>.                                                          |

### Hitta i Stamboken

Högst upp finns menyn med länkarna **Min besättning**, **Alla kaniner**,
**Provparning**, **Annonser** (när annonserna har öppnat) och **Årsrapport**. Genbanksansvariga och administratörer har också
**Genetik**. Arbetar du med inläsningen av intyg finns också **Inkorg**. Under
**Resurser** finns **Färgatlas** och **Avelsråd**. Har du en besättning, eller är
genbanksansvarig eller administratör, finns också **Blanketter** där. Har du en roll i
föreningen finns **Administrera**, med **Registrera kanin** och **Handbok** (om du arbetar i
inkorgen), **Adminpanel** (om du har rollen) och **Medlemsansökningar**, **Matrikel** och
**Statistik** (om du hanterar medlemsregistret).

Logotypen **Stamboken** tar dig till din startsida, samma sida som du kommer till när du
loggar in: Min besättning. Har du ingen besättning syns inte Min besättning, och
startsidan är Adminpanelen om du når den, annars Alla kaniner. I testmiljön är den då
alltid Alla kaniner.

Till höger finns:

- **SV / EN** – byter språk.
- Klockan **Notiser** – meddelanden från systemet medan du arbetar, till exempel
  bekräftelser och fel.
- Knappen med ditt namn (på skärmar smalare än 1440 pixlar bara dina initialer) –
  kontomenyn med **Profil**, **Notiser** (sidan med dina
  notiser, se [Notiser](#notiser)), **Mina inskick**, **Manual** (den här manualen),
  **Visa runt** (en [rundtur](#visa-runt)), **Tyck till**, **Byt till testmiljön** /
  **Byt till riktiga stamboken** och **Logga ut**.

På mobilen och på skärmar smalare än 1280 pixlar finns allt i en enda meny bakom
menyknappen (tre streck) längst till vänster:
först sidorna, sedan **Resurser**, **Administrera** och **Hjälp och konto**, där det som
annars finns i kontomenyn ligger. Menyn stängs när du väljer något, när du trycker
utanför den och med **✕**.

Har du olästa notiser står antalet på knappen med ditt namn, vid **Notiser** i
kontomenyn och på menyknappen på mobilen. Arbetar du med inläsningen står det också vid
**Inkorg**.

#### Visa runt

Rundturen pekar ut de viktigaste delarna av sidan du är på, en i taget. Varje steg har
en kort text. De flesta steg har också en länk **Läs mer** hit till manualen, till handboken
eller till guiden för matrikeln. Du startar rundturen med **Visa runt** i kontomenyn (på mobilen i menyn), eller i rutan
"Kom igång med din besättning" på Min besättning.

- **Nästa** och **Tillbaka** flyttar mellan stegen.
- **Klar** på sista steget, krysset **Stäng rundturen** eller Esc avslutar.
- Rundturen visar bara det som finns på sidan. Starta den på Min besättning för att se
  flikarna, och på en kanins sida för att se **Ändra uppgifter**, bilder och intyg.

Första gången du kommer till din startsida (Min besättning, eller utan besättning
Adminpanelen eller Alla kaniner) frågar Stamboken om du vill se rundturen.
Svarar du **Nej tack**, eller har du redan sett rundturen, frågar den inte igen. Valet
sparas i webbläsaren.

#### Tyck till

Fungerar något inte, eller saknar du något? Klicka **Tyck till**. Fliken **Tyck till**
sitter på högra kanten av sidan. I mobilen finns fliken inte när du är inne i Stamboken,
så att den inte täcker knappar. Öppna då menyn och välj **Tyck till**. Valet finns också
i kontomenyn och längst ned på sidan.

Du kan tycka till även när en ruta är öppen, till exempel **Lägg till kanin**. I
mobilen finns **Tyck till** då på en egen rad längst ned i rutan. Det du har skrivit i
rutan finns kvar när du stänger Tyck till.

1. Välj under **Vad gäller det?**: **Något fungerar inte** eller **Jag önskar något**.
2. Skriv i rutan **Beskriv med egna ord**.
3. Vill du visa hur det ser ut: klicka **Ta bild av sidan**. Då tar Stamboken en bild av
   det som syns i fönstret bakom Tyck till, också en öppen ruta. Rulla så att felet syns
   innan du öppnar Tyck till. Vill du ta en ny bild klickar du **Ta om bilden**.

   Vill du hellre visa en viss sak: klicka **Peka på sidan**, tryck på det som är fel och
   klicka **Använd**. Då blir bilden av området runt det du pekade på, från sidan eller från
   rutan om en är öppen.

   Det du har skrivit i fälten syns inte i bilden: där står bara "ifyllt". Köparens namn
   och adress i rutorna för köp och försäljning syns inte heller. Annan text på sidan kan
   synas, så titta på bilden innan du skickar. Vill du visa vad du skrev, skriv det i
   texten. Med **Bifoga bild** lägger du till en egen bild. Du kan skicka högst fyra
   bilder. Bilderna mejlas bara till föreningen och läggs aldrig ut öppet.

4. Välj under **Vem får läsa det du skriver?**:
   - **Bara föreningen** – de som utvecklar Stamboken läser den.
   - **Alla** – texten läggs ut öppet på GitHub, utan ditt namn. Skriv inte andras
     namn eller individnummer.
5. Klicka **Skicka**. Rutan "Tack! Vi har fått din synpunkt." visas, med adressen som
   föreningen skriver till om den behöver svara. Valde du **Alla** finns där en länk till
   texten på GitHub.

Skickar du inifrån Stamboken eller medlemsregistret får föreningen alltid ditt namn och din
e-postadress, så att den kan svara dig. De läggs aldrig ut på GitHub. Svaret går till din
e-postadress i matrikeln. Formuläret visar den efter "Vi mejlar dig på", och **Byt adress** öppnar
din [profil](#uppdatera-din-profil) i en ny flik. Länken visas inte i testmiljön, där adressen inte
går att byta. Finns ingen adress i matrikeln går svaret till
adressen på ditt konto, och har kontot heller ingen kan du skriva en i
**Din e-postadress (frivillig)**. På den publika
webbplatsen, inloggningssidorna, intygens kontrollsida och felsidorna frågar formuläret
efter din e-postadress, också när du är inloggad.

Är du inte inloggad finns inget val om vem som får läsa. Det du skriver går bara till
föreningen. Skriv **Din e-postadress**, så att föreningen kan svara dig.

#### När Stamboken uppdateras

Ibland uppdateras Stamboken medan du har en sida öppen. Har du inte skrivit eller klickat
på något laddas sidan om av sig själv inom några minuter. Annars syns en rad överst:
"Stamboken har uppdaterats. Ladda om sidan innan du fortsätter. Kopiera först text som du vill
ha kvar." Klicka **Ladda om** när du har kopierat det du behöver.

Sparar du från den gamla sidan utan att ladda om går det oftast inte igenom. Då kan det stå
"Stamboken har uppdaterats, och det senaste du gjorde sparades inte." Klicka **Ladda om**
och försök igen. Det du skrev på sidan kan du behöva fylla i en gång till.

### Testmiljön och riktiga stamboken

Stamboken finns i två utgåvor med samma utseende:

- **Riktiga stamboken** – det som gäller. Allt du sparar syns för alla.
- **Testmiljön** – en kopia där du kan öva. Skrivs över varje natt med riktiga
  stambokens innehåll, så inget du gör där finns kvar nästa dag. Sidan är rosa. En gul
  rad högst upp, "Testmiljö. Här kan du öva fritt. Allt återställs varje natt.", visar att
  du är där. Raden ligger kvar överst när du rullar på sidan. Menyn
  rullar med sidan, så rulla upp för att nå den.

När du loggar in hamnar du i riktiga stamboken. Vill du prova något utan att ändra på
riktigt byter du till testmiljön:

1. Klicka **Byt till testmiljön**. Knappen finns på Min besättning, vid besättningens
   namn. Valet finns också i kontomenyn, på mobilen i menyn.
2. Bekräfta med **Ja, byt till testmiljön**.

Så kommer du tillbaka:

1. Klicka **Byt till riktiga stamboken** i den gula raden högst upp. Valet finns också i
   kontomenyn, på mobilen i menyn.
2. Bekräfta med **Ja, byt till riktiga stamboken**.

Har ditt konto inte tillgång till riktiga stamboken ser du ingen knapp för att byta.

Står det "Det gick inte att byta" är du kvar där du var. Klicka på knappen en gång till.

Bytet gäller alla flikar i webbläsaren. Har du Stamboken öppen i en flik till står det
överst i den att du har bytt i en annan flik. Kopiera först text som du vill ha kvar.
Klicka sedan **Ladda om sidan** innan du fortsätter där. Går du till en annan sida i den
fliken följer den med till det läge du bytte till.

Tre val under **Profil** gäller på riktigt också när du gör dem i testmiljön: om ditt namn
visas på intygens kontrollsida, om dina kontaktuppgifter står på försäljningsbevis och om
familjemedlemmar får skriva ut dem. Det står i rutorna där du väljer.

Testmiljön har en egen adress, sb.gotlandskaninen.se. Där hamnar du alltid i
testmiljön, och **Byt till riktiga stamboken** tar dig till gotlandskaninen.se.

Ett nytt konto läggs in i testmiljön automatiskt första gången du går dit, med läsrätt och
din koppling till medlemskapet som i riktiga stamboken, men utan andra roller. Är dina medlemsuppgifter nyare än testmiljöns kopia går
det inte, och sidan "Ditt konto finns inte i testmiljön ännu" visas. Klicka **Byt till
riktiga stamboken** för att komma tillbaka. Vill du komma in i testmiljön mejlar du
<stamboken@gotlandskaninen.se>.

Ser du "Ditt konto har inte tillgång till riktiga stamboken än" i stället för en sida,
har Stamboken inte hunnit avgöra var ditt konto hör hemma. Tryck **Gå till testmiljön**.

Intyg som du laddar upp i testmiljön stannar där och läses inte in i Stamboken, och
**Mina inskick** i testmiljön visar inte det du har skickat in i riktiga stamboken. Båda
sidorna säger det överst.

Adminpanelen finns bara i riktiga stamboken. Öppnar du den från testmiljön får du
knappen **Byt till riktiga stamboken**.

### Ordlista

**Genbank** – hela populationen av en ras i bevarandeprogrammet. Föreningen driver två:
gotlandskanin (besättningsnummer som börjar på G) och mellerudskanin (M).

**Besättning** – din del av genbanken: dina registrerade kaniner och dina ungar.
Varje besättning har ett **besättningsnummer**, till exempel G1274. Det är samma som
ditt medlemsnummer med rasens bokstav framför.

**Individnummer** – kaninens unika nummer, till exempel G1274-2301. Första delen är
besättningen där kaninen föddes, sedan två siffror för födelseår, kullnummer och
kaninens plats i kullen.

**Kullnummer** – kullens ordningsnummer i besättningen under ett år. Första kullen
som föds under året är kull 1. Kullnumret ingår i ungarnas individnummer, så kullar
ska registreras i den ordning de föds.

**Kullista** – listan över ungarna i en kull innan de registrerats. Här för du kön,
färg och vad som hänt med varje unge.

**Registrerad kanin** – en unge som skrivits in i stamboken med intyg (papper eller
digitalt) och därmed fått sitt individnummer. **Oregistrerad unge** – en rad i kullistan
som ännu inte skrivits in.

**Intyg** – beviset på att kaninen är registrerad. **Pappersintyg** är det tryckta
dokument som skickats med posten. **Digitalt intyg** är en signerad PDF som Stamboken
utfärdar; den har en QR-kod som vem som helst kan skanna för att kontrollera äktheten.

**GX1 och MX1** – "besättningarna" för kaniner som sålts ut ur genbanken, till exempel
till någon som håller kanin som sällskapsdjur. GX1 för gotlandskanin, MX1 för mellerudskanin.

**Aktiv kanin** – registrerad med intyg, levande och inte kastrerad, i en aktiv besättning i
genbanken (inte GX1 eller MX1). Den ska också
ha fötts, bytt besättning, årsrapporterats eller fått sitt första intyg i Stamboken, på papper
eller digitalt, de senaste 13 månaderna. **Inaktiv** – allt annat som inte är dött.

**Årsrapport** – den årliga bekräftelsen att kaninen finns kvar hos dig. När föreningen
öppnar en runda gör du den under **Årsrapport** i menyn, se [Årsrapport](#årsrapport),
eller på pappersblanketten.

**Päls** – **Normal** eller **Rex**. Du väljer päls när du registrerar en kanin, och
**Normal** är förvalt. **Hårlag** (i registreringen **Avvikande hårlag**) är ett eget
fritextfält och används inte för valet.

**Uppfödare** (besättningsägare), **genbanksansvarig** och **administratör** – rollerna
som manualen och handboken handlar om. Dessutom kan ett konto ha **läsrätt** till en genbank
och se allt i den utan att ändra. Det finns också **skötare**, som får sköta en annan
medlems besättning och då gör samma sak som ägaren, utom att ändra medlemskapets
uppgifter, och **matrikeladministratör**, som hanterar medlemsregistret.
Matrikeladministratören har en egen guide inne i medlemsregistret (**Guide** överst på
sidorna), som bara syns för den rollen och för administratörer.

---

## Del 1 – Uppfödare

Du som äger en besättning gör allt i del 1 under **Min besättning** och på kaninernas
egna sidor. Allt fungerar på mobilen, och bilderna visar mobilvyn där det är den vanligaste.

### Registrera en parning

En parning registreras när honan parats. Då räknar Stamboken dräktigheten och
påminner dig när kullen borde ha fötts.

1. Öppna **Min besättning** och fliken **Kullar och parningar**.
2. Klicka **Ny parning**.
3. Välj **Mor** (dina honor) och **Far** (hanar i hela genbanken). Skriv början
   av namnet eller numret och välj i listan.
4. Ange **Parningsdatum**. Dagens datum är förvalt. Skriv gärna en rad i
   **Parningsanteckningar**.
5. Vill du först se avkommans inavelsgrad: klicka **Provpara först**. Formuläret sparas
   så länge och finns kvar när du kommer tillbaka.
6. Klicka **Registrera parning**. Bekräftelsen "Parning registrerad!" visas och kortet
   hamnar under **Pågående parningar** med en stapel "dag N av 31".

Får du "Parningen är redan registrerad" finns samma par med samma datum redan. Står det
"Parningen … är redan registrerad i besättning …" är det besättningen som sålde honan som
har registrerat den. En kull som föddes innan honan flyttade registreras där.
"Honan har en parning … utan registrerad födsel" betyder att honan har en annan parning
vars dräktighet överlappar; registrera födseln på den eller ta bort den först. Står det en
besättning efter parningens datum är det säljaren som registrerade parningen, och bara den
besättningen kan ta bort den. "Honan var
dräktig från parningen …" betyder att datumet ligger mellan en tidigare parning och kullen
den gav. En hona kan paras samma dag som hon föder, så tidigast den dagen.

![Registrera ny parning](ny-parning-mobil.png)

### Registrera en kull

Det finns två vägar. Har du registrerat parningen använder du **Registrera födsel**
på parningens kort. Annars registrerar du kullen direkt med **+ Ny kull**; Stamboken
skapar då parningen åt dig med parningsdatum 31 dagar före födseln, eller samma dag
som honans förra kull om den föddes närmare.

En kull registreras i den besättning där honan stod på födelsedagen. Det gäller för alla,
också för genbanksansvarig. Har du köpt honan måste köpet alltså vara registrerat först,
med rätt datum. Köpte du en dräktig hona som fick sina ungar hos dig, hör kullen till din
besättning. Registrera den med **+ Ny kull**, **+ Lägg till kanin** eller **Lägg till kull** i
årsrapporten. Har säljaren registrerat parningen, med samma hane och 26–38 dagar före
födseln, läggs kullen på den, och parningen flyttas till din besättning. Säljarens
parningsanteckningar följer inte med. I stället står det "Parad i besättning … före
flytten. Kontakta den besättningen för eventuella detaljer."
Dog modern enligt Stamboken före födseln, eller fadern mer än 38 dagar före, sparas inte kullen.

**Från en registrerad parning**

1. Öppna **Min besättning**, fliken **Kullar och parningar**, och fäll ut parningens kort
   med pilen **Detaljer**.
2. Klicka **Registrera födsel**.
3. Fyll i **Födelsedatum**, **Antal födda** och, om du vet det, **Antal vid 6 veckor**.
   Visas frågan **Är det årets första kull?** svarar du på den, se
   [Är det årets första kull?](#är-det-årets-första-kull).
4. Klicka **Spara**. Bekräftelsen "Kull registrerad!" visas.

**Direkt, utan parning**

1. Öppna **Min besättning** och fliken **Kullar och parningar**.
2. Klicka **+ Ny kull**.
3. Välj **Mor** och **Far**.
4. Fyll i **Födelsedatum**, **Antal födda** och gärna **Antal vid 6 veckor** och
   **Anteckningar**. **Antal vid 6 veckor** kan du fylla i senare med **Redigera** på
   kortet, men det måste finnas innan intyg kan utfärdas. Visas frågan **Är det årets
   första kull?** svarar du på den, se
   [Är det årets första kull?](#är-det-årets-första-kull).
5. Klicka **Registrera kull**. Bekräftelsen "Kull registrerad!" visas och kortet
   hamnar under rätt år med märket **Kull N**.

När kullen registrerats skapar Stamboken en rad i kullistan för varje född unge.

Formuläret sparas i webbläsaren medan du skriver, så du kan stänga sidan och fortsätta
senare. Knappen **Registrera kull** är grå tills mor, far, datum och antal är ifyllda och
du har svarat på frågan om årets första kull, när den visas.

#### Är det årets första kull?

Kullnumren följer födelsedatumen under året: den första kullen är kull 1, den andra kull 2. Registrerar du augustikullen först vet Stamboken inte om det fötts kullar tidigare i
år. Därför frågar Stamboken **Är det årets första kull?** innan kullen får sitt nummer.

- **Ja, det är kull 1** – kullen får nummer 1.
- **Nej, det finns tidigare kullar** – skriv vilken kull i ordningen det är. Är det årets
  tredje kull skriver du 3. Under fältet står "Kull 3 lämnar plats för 2 tidigare
  kullar." Dem kan du registrera senare, i vilken ordning du vill.

Räkna alla kullar som är födda i besättningen det året, också dem du inte har registrerat
än. Finns det bara plats för en kull till före den som redan är registrerad står det "Då
blir den kull 2." i stället för fältet.

Frågan visas bara när den behövs: när ingen kull som är född tidigare samma år har
kullnummer, och kullen kan få både nummer 1 och ett högre. Annars väljer Stamboken numret.
Väljer du **Papper** som intyg frågar Stamboken inte, för då står numret på pappret.

När en unge i kullen har fått intyg kan bara genbanksansvarig ändra kullens föräldrar och födelsedatum. Antal födda och anteckningar kan du fortfarande ändra själv.
Mor och far ändras inte här. Har kullen registrerade kaniner ber du genbanksansvarig rätta
kullen. Annars tar du bort den och registrerar den igen. Skriv först av kullistan, för
ungarna och anteckningarna där försvinner. Frågar Stamboken om parningen väljer du **Ta bort
parningen också**, annars ligger parningen med fel föräldrar kvar.

Är du varken ägare eller skötare av besättningen och ändrar födelsedatum på en kull med
registrerade kaniner, fyller du i **Anledning**. Skriv inga personuppgifter. Anledningen
visas i ändringshistoriken.

Ändrar du födelsedatumet till ett annat år för en kull som har kullnummer, får kullen
numret efter årets sista kull och kaninerna får nya individnummer; ska den stå i
födelseordning numrerar du om, se [När kullnumren inte stämmer](#när-kullnumren-inte-stämmer).
Har någon kanin i
kullen intyg gör genbanksansvarig eller administratör ändringen. Bara genbanksansvarig
(inom sin genbank) eller administratör kan flytta en kull till en annan besättning, och
då byts numren på samma sätt. **Antal födda** kan inte sättas lägre än antalet ungar i
kullistan och registrerade kaniner, och antal levande vid sex veckor inte lägre än
antalet registrerade kaniner som levde då.

![Registrera ny kull](ny-kull-mobil.png)

### Föra kullistan

Kullistan är ungarnas lista från födsel till registrering. Fäll ut kullens kort med
**Detaljer** så ligger den under rubriken **Kullista** med antalet
"(tillagda av födda)". Listan har en rad per född unge, med kolumnerna **Nr**,
**Nummer**, **Namn** och **Öde**. En registrerad kanin har sitt nummer som länk till
kaninens sida och ödet **Registrerad**. Raden har ingen penna eller meny och går inte
att flytta.

- **Lägga till ungar**: ungar som inte lagts till i listan står som rader med texten
  "Inte tillagd i kullistan". Klicka **+ Lägg till N** på den första raden. Saknar
  kullen uppgift om antal födda finns i stället fältet **Antal** och knappen **+ Lägg
  till ungar**. Högst nio ungar kan registreras per kull.
- **Fylla i uppgifter**: klicka pennan **Redigera ungens uppgifter**. I dialogen
  **Redigera unge** finns **Namn/märkning**, **Kön** (Okänt, Hona, Hane), **Färg**,
  **Färganteckning**, **Anteckningar** och **Öde**. Klicka **Spara**.
- **Färg i kullistan**: välj ur genbankens färglista, på samma sätt som när du
  registrerar. **Visa färgen** och, för gotlandskanin, **Hjälp mig välja** öppnar
  Färgatlasen. Är du osäker kan du lämna fältet tomt, och krysset i fältet tar bort en
  vald färg. Egna ord, till exempel "ljus, med fläck i nacken", skriver du i
  **Färganteckning**. Raden visar färgens nummer och namn och anteckningen. När du
  registrerar ungen är **Färg** och **Färganteckning** redan ifyllda från raden.
- **Markera öde**: öppna pennan och välj **Öde** i dialogen **Redigera unge**. Valen är
  **Obestämd**, **Behålls oreg.**, **Såld utan intyg** (såld som sällskapsdjur utan
  intyg, kan inte registreras senare), **Slaktad** och **Död**. Ungar med Slaktad eller
  Död kan inte registreras. Listan visar ödet som text.
- **Individnumret hör till raden.** Det slutar med radens nummer: rad 4 får …4. Numret
  ligger fast när ungen är registrerad. En unge med ett annat öde än Obestämd
  registreras inte, och dess nummer står överstruket med "används inte". Det blir då
  ett hål i numreringen, och det går bra.
- **Ändra ordning**: dra i handtaget ⋮⋮. En unge som flyttas till en annan rad byter
  individnummer. Har ungen redan uppgifter (namn, kön, färg, färganteckning eller anteckning) frågar
  Stamboken **Individnumret ändras** och visar vilka nummer som byts. Klicka **Ja,
  flytta** eller **Nej, behåll ordningen**. Registrerade ungar står kvar där de är.
- **Byt nummer med**: öppna pennan och välj en annan oregistrerad unge i **Byt nummer
  med**. När du klickar **Spara** byter de två ungarna plats, och därmed nummer.
- **När en unge får ett öde** (till exempel Död) frågar Stamboken **Flytta upp ungarna
  under?** om det skulle ändra numret på någon öppen unge under. Klicka **Ja, flytta
  upp** om du inte märkt ungarna än. Har du redan märkt dem med numren de har klickar du
  **Nej, behåll numren**. Stamboken frågar varje gång.
- **Ta bort en unge**: öppna pennan och klicka **Ta bort ungen**, bekräfta med
  **Ja, ta bort**. Du har sex sekunder på dig att klicka **Ångra** i meddelandet
  "Ungen togs bort".

Märket till höger om rubriken visar om kullen är gammal nog: **Registrering öppnar om N
dagar** eller **6 veckor passerade — kan registreras**. Gränsen är 42 dagar efter
födseln.

Under **Att göra** på fliken **Översikt** påminner Stamboken om kullar som passerat
sex veckor men är yngre än ett år, och bara när något saknas: antalet levande vid 6 veckor är inte ifyllt eller
är bara preliminärt, eller någon unge i kullistan är obestämd. Raden säger vilket, och
för ett preliminärt antal ber den dig bekräfta det (knappen **Bekräfta antalet** på kullens kort). Hur många
kaniner du har registrerat spelar ingen roll. Klicka raden, så öppnas kullens kort.

![Kullistan](kullista-mobil.png)

### Registrera en unge och utfärda intyg

Från sex veckors ålder registrerar du ungen, det vill säga skriver in den i stamboken
så att den får sitt individnummer. Samtidigt väljer du intyg; utan intyg går ungen inte
att registrera. Det finns en dialog för att registrera en kanin, och den öppnas från
tre ställen: **Registrera** på ungens rad i kullistan, **Registrera kanin** på kullens
kort och **+ Lägg till kanin** för en kanin vars kull inte finns i Stamboken (se
[Lägga till en kanin utan registrerad kull](#lägga-till-en-kanin-utan-registrerad-kull)).
Digitalt intyg kan utfärdas från alla tre. Knappen på kullens kort öppnar dialogen för
kullens första unge som inte är registrerad och inte har fått något öde; finns ingen
sådan unge registreras kaninen direkt i kullen. **Registrera** på ungens rad finns på
varje öppen unge, så ungarna kan registreras i vilken ordning som helst.
Knappen saknas när kullen inte kan ta fler kaniner.
**Registrera kanin** är avstängd om kullen är full eller har kaniner men saknar
kullnummer, och skälet står under knappen.

1. Öppna **Min besättning**, fliken **Kullar och parningar**, och fäll ut kullens kort
   med **Detaljer**.
2. I kullistan: klicka **Registrera** på ungens rad, eller **Registrera kanin** på
   kullens kort. Dialogen öppnas med ungens nummer i kullistan i rubriken, till
   exempel **Registrera unge 2 – Lilla**, och ungens individnummer visas i dialogen. Har
   numret hunnit ändras när du klickar **Registrera** (till exempel för att någon flyttat
   raden) svarar Stamboken att numret har ändrats, och dialogen står kvar. Har kullen
   inga fler nummer visar en obestämd unges rad **Kullen är full** i stället för ett
   nummer.
3. Välj **Kön** (Hona eller Hane) och **Färg** ur genbankens färglista. I listan står
   färgens nummer före namnet, och under namnet ibland en kommentar, till exempel andra
   namn på färgen. Sökningen träffar också kommentaren. Saknas färgen i listan kontaktar du genbanksansvarig. Välj **Päls**:
   **Normal** (förvalt) eller **Rex**. Fyll gärna i **Namn**; **Färganteckning**,
   **Ögonfärg**, **Klofärg**, **Bukfärg** och **Avvikande hårlag** är frivilliga.
4. Välj **Intyg**. Intyg krävs; **Digitalt** är förvalt.
   - **Digitalt** – Stamboken utfärdar en signerad PDF direkt. Under fältet står "Ditt
     namn står som intygare på intyget." Har du inte valt om ditt namn ska stå på
     intygets kontrollsida står det också, med länken **Välj under Min profil**, se
     [Uppdatera din profil](#uppdatera-din-profil).
   - **Papper** – skriv numret från det tryckta intyget i **Intygsnummer** och
     individnumret som står på pappret i **Individnummer på pappret**. Först då visar
     dialogen Stambokens individnummer. Är de olika, se
     [När pappret och Stamboken har olika individnummer](#när-pappret-och-stamboken-har-olika-individnummer).
     Fotografera också pappersintyget med **Ta foto av intyget** (eller **Välj en fil**)
     och bocka i **Uppgifterna jag har fyllt i stämmer med pappersintyget**; utan
     foto och bock kan du inte registrera. Står något fel på intyget eller i Stamboken,
     till exempel farfar, skriver du i **Stämmer något inte? (frivilligt)** vad som är fel och vad som
     är rätt. Genbanksansvarig kontrollerar intyget mot fotot, läser det du skrev, och
     kopian visas på kaninen när kontrollen är gjord. Kan du inte
     fotografera intyget skickar du det med post.
5. Saknar kullen uppgift om antal levande vid sex veckor, eller är den bara preliminär, visas
   fältet **Levande i kullen efter 6 veckor**, och saknas antal födda visas **Antal födda**. Fyll i dem;
   uppgifterna sparas på kullen först när registreringen lyckas. Har kullen inget
   kullnummer än, till exempel för att den lades till i årsrapporten, kan frågan
   [Är det årets första kull?](#är-det-årets-första-kull) visas.
6. Klicka **Registrera**. Rutan "Namn registrerad som G1274-2531" visas. Tappas svaret
   (till exempel vid ett nätfel) och du klickar **Registrera** igen, hittar Stamboken
   kaninen som redan registrerades i stället för att skapa en till.
7. Välj **Registrera en till i kullen** för nästa unge eller **Stäng** för att avsluta.
   När ingen mer kan registreras visas **Klar**. Länken **Visa kanin** öppnar kaninens
   sida och **Visa intyg** öppnar det digitala intyget i en ny flik. Under **Blev det
   fel?** kan du välja **Ångra** eller **Rätta**.

Har kullen ett annat kullnummer, till exempel på pappersintyget, kan du ändra det när
du registrerar direkt i kullen (inte från en rad i kullistan). Klicka
**Lås upp kullnumret** under individnumret. Rutan **Lås upp kullnumret?** visar vilka
nummer kullen kan få så att årets kullar står i födelseordning, och vilket
individnummer kaninen då får. Klicka **Ändra kullnumret** för att spara, eller
**Nej, behåll kull 1** för att låta det vara. Har kullen registrerade kaniner får de
nya individnummer, och då kan bara genbanksansvarig ändra kullnumret.

Den som utfärdar ett digitalt intyg står som intygare med sitt eget namn, och intygar
att uppgifterna stämmer med kaninen. Därför kan bara de som har tillgång till kaninens
ursprungsbesättning utfärda och uppdatera digitala intyg. Genbanksansvarig utfärdar
inte intyg åt dig, men kan rätta ett intyg när du inte kan eller får göra det. Du
står då kvar som intygare, se [Ändra en kanins uppgifter](#ändra-en-kanins-uppgifter).

Intyget går att verifiera av vem som helst genom QR-koden på PDF:en, se
[Verifiera intyg](#verifiera-intyg).

Meddelanden som stoppar registreringen:

| Text                                                                                | Betyder                                                                                                                                |
| ----------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Kan registreras om N dag(ar)                                                        | Kullen är yngre än 42 dagar.                                                                                                           |
| Fyll i hur många kaniner som var levande efter 6 veckor innan du kan utfärda intyg. | Fyll i fältet i steg 5 eller **Antal vid 6 veckor** på kullen.                                                                         |
| Kullen har … levande i kullistan men … levande vid 6 veckor. …                      | Markera de ungar som dog med öde **Död** först. Knappen **Välj kaniner att markera som döda** hjälper till.                            |
| Kullen har inga fler intyg kvar: …                                                  | Antalet intyg begränsas av antalet levande vid sex veckor. Är det antalet fel, rätta det under **Kullar och parningar**, **Redigera**. |
| Kullen är full: högst 9 kaniner per kull kan få individnummer.                      | Fler ungar än nio kan inte registreras i samma kull.                                                                                   |
| Intyget kunde inte skapas: …                                                        | Kaninen är registrerad men intyget misslyckades. Försök igen senare eller kontakta genbanksansvarig.                                   |

![Registrera kanin](registrera-kanin-mobil.png)

### Ångra eller rätta en registrering

Huvudmedlemmen, familjemedlemmar och skötare i besättningen kan ångra och rätta
inom sju dagar från den första registreringen. En rättelse startar ingen ny period.
Knapparna finns på kvittot direkt efter registreringen. På kaninens sida finns de
under **Registreringen**, där du också ser sista dagen. Under **Mer** överst
på samma sida heter valen **Ångra registreringen** och **Rätta registreringen**.

- **Rätta** när du vill ändra något på samma kanin. Formuläret är redan
  ifyllt. Under **Fler uppgifter** kan du ange färganteckning, ögonfärg, klofärg,
  bukfärg och avvikande hårlag. Fälten visas direkt om något av dem är ifyllt.
  Rättar du bara uppgifter om kaninen behåller den sitt nummer. Under **Kull och rad**
  ser du den nuvarande kullen, raden och numret. Ligger kaninen på fel rad, välj
  **Byt rad eller kull** och sedan rätt rad under **Rad i kullistan**. Hör kaninen
  till en annan kull, välj först rätt **Kull**. Vid bytet ser du föräldrarna, födelsedatumet
  och det nya numret. Kaninens uppgifter följer med, liksom bilder och anteckningar.
  Vid kullar som inte går att välja står **(kullen är full)** eller **(saknar kullnummer)**.
  Under **Kullens tal (gäller alla ungar i kullen)** ser du antal födda och levande
  efter sex veckor. Är intygskvoten full eller saknas antalet levande, visar texten
  vid **Kull** vilken kull det gäller. Du kan rätta antalet under **Kullar och
  parningar**, **Redigera**. När numret ändras står **Numret blir …** vid **Spara
  rättelsen**. Har kaninen ett digitalt intyg står där också **Intyget ersätts.**
  Har kaninen ett pappersintyg och du får utfärda intyg kan du byta **Intyg** till **Digitalt**.
  Klicka **Spara rättelsen** när uppgifterna stämmer.
- **Ångra** när kaninen ska tas bort ur stamboken. Läs vad som händer och bekräfta
  med **Ångra**. Individnumret blir ledigt. Raden i kullistan står kvar på samma
  plats och går att registrera igen med samma nummer. Ett digitalt intyg återkallas.
  Har kaninen pappersintyg kan du använda pappersintygets nummer igen.
  Kaninens bilder tas bort för gott.

En kull som fanns före registreringen står kvar. Skapades kullen vid registreringen
tas den bort om den är tom och oförändrad. Finns det andra kaniner, rader i kullistan
eller en ny födelseanteckning står kullen kvar. Om registreringen lade till födseln
på en parning blir parningen öppen igen när kullen är tom och födseln är oförändrad.
Saknas rätt kull, välj **Ångra** och registrera sedan kaninen med rätt föräldrar och
födelsedatum.

En försäljning, en inskickad årsrapport eller en kull eller parning där kaninen är förälder
kan spärra både ångra och rättelse. Det gör också en köpbegäran, ett försäljningsförslag eller
ett ärende om kön som väntar på svar. Spärren gäller också genbanksansvarig.
För registreringar från gamla appen eller från tiden innan funktionen infördes
saknas båda knapparna. Sådana registreringar går inte att ångra. Ändra det du kan
under **Ändra uppgifter** på kaninens sida. Kontakta genbanksansvarig om du behöver hjälp.

### Lägga till en kanin utan registrerad kull

Registrerar du inte parningar och kullar kan du lägga till en enda kanin, till exempel
när den ska säljas. Stamboken skapar då kullen åt dig, och väljer du digitalt intyg
utfärdas det direkt.

1. Öppna **Min besättning** och fliken **Kaniner**.
2. Klicka **+ Lägg till kanin**. Dialogen **Lägg till kanin** öppnas.
3. Välj **Mor** (honor i din besättning) och **Far** (hanar i hela genbanken). Fyll i
   **Födelsedatum**, **Antal födda** och **Levande i kullen efter 6 veckor**. Rubriken
   visar sedan kaninens individnummer, till exempel **Registrera kanin — G1274-2531**.
   Visas frågan **Är det årets första kull?** svarar du på den först, se
   [Är det årets första kull?](#är-det-årets-första-kull).
   Finns kullen redan, med samma mor, far och födelsedatum, står det "Kullen finns redan
   (kull N)" och kaninen läggs till i den. Har du registrerat parningen men inte
   födseln, och parningen ligger 26–38 dagar före födelsedatumet, står det "Det finns en
   parning från … utan födsel". Födseln registreras då på parningen, och knappen heter
   **Registrera födsel och kanin**.
4. Välj **Kön** (**Hona** är förvalt) och **Färg**, och **Päls** om kaninen är rex. Fyll gärna i **Namn**;
   övriga fält är frivilliga.
5. Välj **Intyg**. **Digitalt** är förvalt och utfärdas direkt. Väljer du **Papper**
   skriver du numret från det tryckta intyget i **Intygsnummer** och individnumret som
   står på pappret i **Individnummer på pappret**.
   Fotografera pappersintyget med **Ta foto av intyget** och bocka i **Uppgifterna jag
   har fyllt i stämmer med pappersintyget**. Står något fel på intyget eller i
   Stamboken skriver du i **Stämmer något inte? (frivilligt)** vad som är fel och vad som är rätt.
   Genbanksansvarig kontrollerar intyget mot fotot, läser det du skrev, och kopian visas
   på kaninen när kontrollen är gjord.
6. Klicka **Registrera**. Rutan "Namn registrerad som G1274-2531" visas.
7. Välj **Registrera en till i kullen** för ett syskon eller **Stäng** för att
   avsluta. Är kullen full visas **Klar**. Länkarna **Visa kanin** och **Visa intyg**
   leder till kaninens sida och det digitala intyget. Under **Blev det fel?** kan
   du välja **Ångra** eller **Rätta**.

Med digitalt intyg kan du byta numret med **Lås upp** vid individnumret. Välj ett annat nummer bara om
kaninen redan är märkt med det. Nummer som redan är registrerade går inte att välja.
Hör numret till en rad i kullens kullista läggs kaninen på den raden. Har raden andra
uppgifter (ett annat kön eller en annan färg, eller ett öde som Död) frågar Stamboken
**Raden i kullistan har andra uppgifter**. Klicka **Registrera ändå** om kaninen ska
ersätta radens kön och färg, annars **Avbryt**. Har kaninens nummer, rad eller radens
uppgifter ändrats medan frågan var öppen registreras inget. Kontrollera då numret som
Stamboken visar och klicka **Registrera** igen. Kan Stamboken inte hämta numret heter
knappen **Försök igen**. Klicka på den, så hämtas numret och det du har fyllt i står kvar.

En ny kull får parningsdatum 31 dagar före födseln, eller samma dag som honans förra
kull om den föddes närmare, och ett kullnummer som passar födelsedatumet (se
[När kullnumren inte stämmer](#när-kullnumren-inte-stämmer)). Den syns
sedan under **Kullar och parningar** som andra kullar. Passar inget ledigt kullnummer
födelseordningen kan kaninen inte läggas till så, se tabellen.

Meddelanden som stoppar registreringen:

| Text                                                                                                | Betyder                                                                                                                                                                                                                                                                                                                                                                                          |
| --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Inget ledigt kullnummer passar kullens födelsedatum…                                                | Kullarna som är födda före och efter den nya kullen har nummer i följd, till exempel 1 och 2. Registrera kullen med **+ Ny kull** och numrera om, se [När kullnumren inte stämmer](#när-kullnumren-inte-stämmer).                                                                                                                                                                                |
| Honan har en kull som föddes …. Kullar av samma hona måste födas med minst 26 dagars mellanrum.     | Honan har en annan kull nära det datumet. Kontrollera datumet, eller registrera kaninen från den kullen under **Kullar och parningar**.                                                                                                                                                                                                                                                          |
| Fadern måste vara registrerad i samma genbank som modern.                                           | Välj en hane av samma ras.                                                                                                                                                                                                                                                                                                                                                                       |
| Du får inte registrera kaniner i den här kullen.                                                    | Honan har sålts eller finns i en annan besättning.                                                                                                                                                                                                                                                                                                                                               |
| Parningen … är registrerad i besättning … (eller i en annan besättning). Kontakta genbanksansvarig. | Parningen är registrerad i en besättning som inte sålde honan direkt till dig, till exempel för att hon har sålts två gånger. Eller så köpte säljaren själv honan efter parningen, eller så finns det redan kaniner i parningen.                                                                                                                                                                 |
| Honan har en parning … utan registrerad födsel, eller Honan har en parning … inom dräktighetstiden  | Honan har en parning utan födsel inom dräktighetstiden (38 dagar), men den ligger inte 26–38 dagar före födelsedatumet. Kontrollera datumen. Blev parningen ingen kull, ta bort den under **Kullar och parningar** först. Står det en besättning efter datumet registrerade säljaren parningen: kontrollera också fadern, och be den besättningen ta bort parningen om den inte blev någon kull. |
| Kaninen måste vara minst 42 dagar gammal för att registreras.                                       | Vänta tills kullen är sex veckor.                                                                                                                                                                                                                                                                                                                                                                |

### När pappret och Stamboken har olika individnummer

Stamboken räknar fram individnumret ur besättningen, kullens födelseår, kullnumret och
platsen i kullen. Ett pappersintyg skrivs för hand och kan ha en annan siffra. Skiljer
sig numret på pappret från Stambokens visas rutan **Individnumret på pappret stämmer
inte med Stamboken** när du klickar **Registrera**. Inget sparas förrän du väljer.

En ny kull får kullnumret på pappret när det är ledigt och passar födelseordningen, så
då visas ingen ruta. Rutan visar vad pappret säger, vad Stamboken säger och varför, till
exempel vilken kull som redan har kullsiffran. Inget val är förvalt.

- **Pappret rättas** – kaninen registreras med Stambokens nummer. Stryk numret på
  pappret och skriv det rätta. Valet och numret du skrev in loggas för
  kaninen, så att det går att se i efterhand vad som hände.
- **Pappret stämmer** – inget sparas. Stamboken visar vad du behöver göra: en länk till
  det du kan rätta själv (till exempel kullens födelsedatum eller en kull som saknas) och,
  när kullar måste numreras om eller flyttas, ett färdigt **Meddelande till
  genbanksansvarig** som du kopierar med **Kopiera meddelandet**. Skriv i meddelandet
  varför pappret stämmer; utan det kan genbanksansvarig inte hjälpa. Du kan registrera
  kaninen igen när det är rättat.
- **Tillbaka** – du kommer tillbaka till formuläret med allt du har fyllt i, till exempel
  om du skrev fel nummer. Telefonens bakåtknapp gör samma sak.

Är besättningen eller året på pappret ett annat än kullens, eller passar inget ledigt
kullnummer kullen, går bara **Pappret stämmer**.

### När kullnumren inte stämmer

Kullnumren följer födelsedatumen: en kull som är född tidigare har ett lägre nummer.
Du kan registrera kullarna i vilken ordning som helst. Finns kull 3 från augusti och du
registrerar en kull från mars, får den ett ledigt lägre nummer. Står numret på ett
pappersintyg får kullen det numret om det passar. Utan papper frågar Stamboken
[Är det årets första kull?](#är-det-årets-första-kull); svarar du ja blir marskullen kull 1,
och en kull från maj får sedan kull 2. Ett nummer som passar behöver ingen omnumrering. Stamboken frågar om kullarna ska
numreras om i tre lägen:

- **Du tar bort en kull som har kullnummer.** Står kullarna sedan till exempel 1, 3, 4
  frågar Stamboken direkt **Numrera om kullarna 2026?**, med raden "Kull 2 är borttagen.
  Kullarna 3 och 4 blir 2 och 3."
- **Du vill numrera om själv.** Klicka **Numrera om** vid årtalet i listan. Står kullarna
  redan i födelseordning står det "Kullarna 2026 står redan i födelseordning."
- **Inget ledigt kullnummer passar kullen du registrerar,** till exempel en kull från
  april när kull 1 är från mars och kull 2 från maj. Med **Registrera födsel** eller
  **+ Ny kull** sparas kullen ändå, med numret efter årets sista. Efter **Registrera födsel**
  öppnas dialogen direkt, med rubriken **Numrera om kullarna 2026**. Efter **+ Ny kull** säger
  en ruta vilket nummer kullen fick och varför. Dialogen **Numrera om kullarna 2026?** visas
  sedan när du försöker registrera en unge, med raden "Innan ungen kan registreras behöver
  kullarna numreras i födelseordning."

Registrerar du en kanin i en kull som inte finns än, eller i en kull utan kullnummer, och
kullen behöver ett nummer som är taget, förklarar Stamboken det i registreringen i stället
för att spara. Rubriken säger vilket nummer kullen ska ha, till exempel "Kullen ska ha
nummer 2, och kullarna efter den får nya nummer". Under **Varför** står mellan vilka kullar
den är född, och under **Vad som ändras** varje kull som får nytt nummer och varje
registrerad kanin, till exempel "G1-2521 blir G1-2531". Vad du gör sedan beror på vem du är:

- **Genbanksansvarig, eller uppfödaren när ingen registrerad kanin får nytt nummer:**
  klicka **Öppna Kullar och parningar för** och besättningen. Kullen är ifylld under
  **+ Ny kull**; spara den och välj **Numrera om**, som visar hela listan innan något
  sparas. Finns kullen redan öppnas **Numrera om** direkt. När kullarna är omnumrerade
  leder **Tillbaka till registreringen** (eller **Tillbaka till** och kaninens nummer)
  tillbaka, och du registrerar kaninen.
- **Uppfödaren när registrerade kaniner får nya nummer:** "Det gör genbanksansvarig,
  eftersom registrerade kaniner får nya nummer." Klicka **Få hjälp**. Kullen står redan i
  frågan, med födelsedatum, mor och far; skriv gärna en rad under **Din fråga** och klicka
  **Skicka**. Frågan hamnar i genbankens **Inkorg**, och du får ett kvitto via mejl. Du kan
  fråga högst fem gånger om samma kull.
- **Genbankshjälparen i Inkorg:** hjälparen numrerar inte om. Lämna posten med
  **Lämna till genbanksansvarig**.

Tabellen visar varje kull som får nytt nummer: **Nu**, **Blir**, **Född** och
**Mor × Far**, med föräldrarnas namn och individnumren under. Under tabellen står vad
omnumreringen betyder:

- Ungar i kullistan som inte är registrerade får nya nummer, till exempel
  "G1-263… blir G1-262…". Har du redan märkt ungarna väljer du **Nej, behåll numren**.
- Registrerade kaniner får nya individnummer. Varje kanin står på en rad, till exempel
  "G1-2631 blir G1-2621 (pappersintyg)". Under **När kullarna är omnumrerade:** står en
  gång vad som ska göras: ett digitalt intyg uppdateras med **Uppdatera intyget** på
  kaninens sida, på ett pappersintyg stryker du det gamla numret och skriver det nya, och
  finns kaninen i en annan besättning, till exempel för att den är såld, behöver den som
  har kaninen få det nya numret.

1. Kontrollera att födelsedatumen är rätt. Är de fel: klicka **Nej, behåll numren**
   (**Nej, avbryt** när du registrerar en unge), rätta datumet med **Redigera** på
   kortet och försök igen.
2. Är datumen rätt: klicka **Ja, numrera om**. När du registrerar en unge heter knappen
   **Ja, numrera om och registrera**, och sedan fortsätter registreringen.

Fick registrerade kaniner nya nummer står dialogen kvar med rubriken **Kullarna 2026 är
omnumrerade** och listan under **Gör nu så här:**. **Kopiera listan** kopierar den, och
**Klar** stänger dialogen (när du registrerar en unge fortsätter registreringen). Berördes
inga registrerade kaniner stängs dialogen och Stamboken säger "Kullarna 2026 är
omnumrerade."

Berör omnumreringen registrerade kaniner gör genbanksansvarig den. Dialogen säger då
"Omnumreringen berör registrerade kaniner, så genbanksansvarig gör den." och visar ett
färdigt **Meddelande till genbanksansvarig**. Klicka **Mejla genbanksansvarig**: ditt
mejlprogram öppnar ett mejl till <stamboken@gotlandskaninen.se> med meddelandet ifyllt.
Du kan också klicka **Kopiera meddelandet** och skicka det på annat sätt. Går det inte att kopiera markerar du
texten i rutan och kopierar den själv.

### Lägg till bilder på en kanin

En kanin kan ha högst åtta bilder.

1. Öppna kaninens sida (klicka kaninen under **Kaniner** eller i **Alla kaniner**).
2. Klicka **Lägg till bilder** under **Bilder**. Välj en eller flera bilder i JPEG, PNG, WebP eller HEIC,
   högst 25 MB var. Väljer du en enda bild kan du klicka **Beskär bilden** först.
3. Får föreningen använda bilderna? Kryssa då i **Föreningen får använda bilderna**. Skriv gärna vem som har
   tagit dem under **Fotograf (om du vill)**.
4. Klicka **Ladda upp**. Bekräftelsen "3 bilder är uppladdade." visas.

Går en bild inte att ladda upp står det varför vid den. Finns knappen **Försök igen** klickar du på den. Saknas
knappen är det fel på filen: välj en annan bild. De andra bilderna är sparade.

**Vad krysset betyder.** Med krysset får föreningen använda bilderna, till exempel på hemsidan, i Koharen, i
kalendern och i sociala medier. Kryssa bara om du har tagit bilderna själv eller har fotografens tillåtelse, och de
som syns på dem har sagt ja. Du kan lägga till bilder utan att kryssa. Ångrar du dig trycker du på bilden och tar
bort krysset. Då använder föreningen inte bilden igen, men det som redan är tryckt finns kvar. Bara den som laddade
upp bilden kan kryssa i rutan. För äldre bilder, där Stamboken inte vet vem som laddade upp dem, är det
besättningen som hade kaninen när rutan infördes. Den som får ändra kaninens bilder kan också ta bort krysset.

**Välja profilbild.** Profilbilden visas bredvid kaninens namn och först bland bilderna. Tryck på en av de små
bilderna och klicka **Gör till profilbild**.

**Ta bort en bild.** Tryck på den stora bilden, klicka **Ta bort bilden** och sedan **Ja, ta bort bilden**. Det går
inte att ångra. Bilden försvinner också ur kaninens annons.

**I en annons** kan alla se bilderna. Fotografens namn ser bara inloggade medlemmar. Intyget kommer aldrig med.

**När kaninen säljs** ligger alla bilder kvar på kaninens sida.

- **Till en besättning i föreningen:** den nya ägaren tar över bilderna och kan ta bort dem och välja profilbild.
  Ta bort dem du inte vill lämna över innan du säljer.
- **Till en medlem utan besättning:** bilderna väntar på kaninens sida. Startar medlemmen en besättning och kaninen
  flyttas dit följer de med.
- **Till någon utanför föreningen:** köparen får inte bilderna. Vill du ha bort någon efter försäljningen, hör av dig
  till genbanksansvarig.

Du kan ta bort ditt eget kryss för föreningen också när kaninen är såld.

**Intyget** ligger sist bland bilderna för den som får se det: ägaren, uppfödaren och genbanksansvarig. Det går inte
att ta bort, för det hör till kaninen.

### Ladda upp pappersintyget för en kanin i Stamboken

Finns kaninen redan i Stamboken med ett pappersintyg kan du skicka ett foto av intyget från
kaninens sida. Fotot hamnar direkt på rätt kanin. Det kan den som har kaninen och den som
födde upp den.

1. Öppna kaninens sida och klicka **Ladda upp intyg** på raden **Intyg**.
2. Rutan visar kaninens rader i Stamboken: individnummer, intygsnummer, födelsedatum, kön,
   namn, färg, mor och far. Jämför dem med pappret.
3. Klicka **Ta foto av intyget**, eller **Välj en fil** för en bild eller en PDF.
4. Stämmer raderna med pappret, kryssa i **Raderna stämmer med pappersintyget**. Stämmer något
   inte, skriv vad som är fel och vad som är rätt under **Stämmer något inte?** Du behöver göra
   det ena eller det andra.
5. Klicka **Skicka**. "Fotot är skickat. Genbanksansvarig kontrollerar intyget." visas.

Kan du inte fotografera intyget kan du skicka det med post till genbanksansvarig.

Medan fotot väntar står "Fotot av intyget väntar på kontroll hos genbanksansvarig." i stället
för knappen. När genbanksansvarig har jämfört fotot med Stamboken och dolt säljarens och
köparens uppgifter hamnar kopian på kaninen. Stämmer intyget får kaninen märkningen
**Intyget kontrollerat**, och då försvinner knappen. Har kaninen ett digitalt intyg, eller
inget intygsnummer, finns ingen knapp.

### Ladda upp intyg

Har du pappersintyg för kaniner som inte finns i Stamboken än, till exempel köpta
kaniner, kan du fotografera dem och skicka in fotona. De som arbetar med inläsningen
lägger in kaninerna åt dig. Sidan säger det i en mening överst. Du kommer direkt till den
via [Ladda upp intyg](https://gotlandskaninen.se/stamboken/inskick/ny).

1. Klicka **Ladda upp intyg** under fliken **Kaniner** på Min besättning, eller i rutan
   **Köpta kaniner** på fliken **Översikt**. Du hittar knappen också på sidan
   [**Mina inskick**](https://gotlandskaninen.se/stamboken/inskick), som du når i kontomenyn, på mobilen i menyn under
   **Hjälp och konto**.
2. Välj **Besättning**. Har du bara en är den redan vald. Har du flera står de med
   genbankens namn, till exempel "G660 – Gotlandskanin". Kommer du från Min besättning är
   den besättning vald som du hade där. Annars är den vald som du skickade för senast. Är
   ingen vald står det **Välj besättning** när du klickar **Skicka**. Arbetar du med inläsningen
   är **Besättning** ett sökfält där du kan välja vilken besättning som helst.
3. Klicka **Ta foto eller välj filer**. På telefonen kan du välja kameran eller
   bildbiblioteket. Du kan också välja en PDF. Du kan välja flera bilder på en gång, eller en
   i taget: när du har valt en fil heter knappen **Lägg till fler bilder**. Valda filer
   står i en lista med en liten bild, **Bild 1**, **Bild 2** och så vidare med filens namn under i grått (en PDF heter
   **PDF 1**), och över listan står hur många som är valda. Inget skickas förrän du
   klickar **Skicka**. Med **Ta bort** tar du bort en fil ur listan. Högst 10 bilder, 25 MB per fil och 48 MB
   tillsammans per inskick; en PDF räknas sida för sida.
4. Vill du hjälpa till kan du skriva av intyget. Klicka **Skriv av eller kommentera intyget
   (frivilligt)** under bilden. Vet du att något är fel, på intyget eller i Stamboken, skriver du
   det under **Stämmer något inte?** Skriv vad som är fel och vad som är rätt. Till exempel: Farfar
   står fel på intyget, det ska vara G1274-2401. Under det kan du skriva det du ser:
   individnummer, intygsnummer, födelsedatum, kön, namn, färg, föräldrarna och antalet ungar. Du behöver inte fylla i allt,
   och du kan hoppa över det helt. Den som lägger in kaninen ser det du skrev och jämför det med
   bilden. Det du skriver ger ingen rätt att registrera kaninen. Det gör fortfarande de som
   arbetar med inläsningen.
5. Skriv ett **Meddelande** om du vill (valfritt).
6. Klicka **Skicka**. Saknas besättning eller bild säger sidan **Välj besättning** eller
   **Välj minst en bild** vid fältet i stället för att skicka.

Bilderna förminskas i telefonen till högst 3000 pixlar på längsta sidan innan de
skickas, och fotot hålls upprätt. Bilderna skickas en gång. Ser en bild suddig, för mörk, för
ljus eller för liten ut sparas inget, och en varning visas, till exempel "Bilden ser suddig ut. Ta om
den?". Klicka **Ta om** för att ta ett nytt foto, eller **Skicka ändå** om bilden duger;
då skickas bilderna igen och sparas. Tappar telefonen nätet mitt i står "Uppladdningen
avbröts. Försök igen." och de valda bilderna ligger kvar. Direkt efteråt får du ett mejl med
ärendenumret i ämnet (om du inte har stängt av mejl). Svarar du på det mejlet från din
egen adress kommer svaret till ärendet. Vill du skicka fler bilder till ett ärende du har
mejlat in, svara på ditt eget mejl. Du kan också lägga till en kommentar under
[**Mina inskick**](https://gotlandskaninen.se/stamboken/inskick) (se nedan). Inskicket hittar du där.
Är det klart får du en notis och ett mejl.

### Ändra en kanins uppgifter

Du kan ändra namnet, könet, färguppgifterna och anteckningarna på dina kaniner,
också när kaninen har intyg. En kanin som är förälder i en kull byter inte kön.
Nummer, föräldrar och födelsedatum rättas av genbanksansvarig.

1. Öppna kaninens sida och klicka på kaninens namn eller på **Ändra uppgifter** under det.
   Rubriken blir **Ändra uppgifter**, och namnet ändrar du i rutan **Namn**.
2. Ändra i **Namn**, **Kön** (**Hona** eller **Hane**), **Färg**, **Ögonfärg**, **Klofärg**, **Bukfärg**, **Päls** (**Normal** eller
   **Rex**), **Hårlag**, **Färganteckning** och **Anteckningar**.
3. Klicka **Spara** längst ned. **Spara** går att klicka när du har ändrat något,
   och då står det "Ändringar som inte är sparade" bredvid i stället för "Inga ändringar än".
   Bekräftelsen "G1274-2117 har uppdaterats." visas. **Avbryt** stänger
   redigeringen, och frågar först om du har ändrat något.

Vill du ångra: klicka **Avbryt** och sedan **Kasta bort** i frågan "Kasta bort
ändringar?". **Fortsätt redigera** tar dig tillbaka. Utkast sparas i webbläsaren, så en
påbörjad redigering öppnas igen nästa gång du besöker sidan, med texten "Du har ändringar
som inte är sparade. Tryck på Spara eller Avbryt."

Medan du ändrar visar sidan bara rutorna. Trycker du på bakåtknappen i telefonen eller
webbläsaren stängs formuläret på samma sätt som med **Avbryt**. Bakåt stänger också en
öppen ruta, och du är kvar på kaninens sida.

Under **Går inte att ändra här** står numret, födelsedatumet, föräldrarna och intygets
nummer. Är något av det fel klickar du **Skriv till genbanksansvarig**, skriver vad som är
fel och vad som är rätt och klickar **Skicka**. Du får ett ärendenummer, och
genbanksansvarig svarar via mejl. Frågan står också under **Mina inskick**. Samma knapp finns längst ned på kaninens sida. Du kan
skicka högst fem frågor om samma kanin. Är du genbanksansvarig har du i stället
**Rätta nummer, kull eller föräldrar**.

Har kaninen ett intyg och du har ändrat något som står på det, kommer en påminnelse när du
har sparat:

- **Ändra på pappersintyget också**: skriv samma sak på pappret. Saknar pappret en ruta för
  det behöver du inte göra något. Fyller du i en färganteckning, ögonfärg, klofärg, färg på
  buken, hårlag eller övrigt som var tomt kommer ingen påminnelse om pappret.
- **Vill du uppdatera intyget också?**: är du uppfödaren klickar du **Uppdatera intyget**, så
  får kaninen ett nytt digitalt intyg. Med **Inte nu** gäller det gamla tills vidare.
- **Intyget visar de gamla uppgifterna**: bara uppfödaren kan uppdatera intyget.

Är du uppfödaren kan du också uppdatera intyget senare med **Uppdatera intyget** på raden
**Intyg** på kaninens sida.

Har kaninen ett intyg står könet på intyget. Finns kaninen kvar i besättningen där
den föddes ändrar du könet direkt.

Har kaninen bytt besättning sparas inte det nya könet direkt, utan ändringen
skickas som ett ärende till genbanksansvarig. Skriv gärna varför i rutan **Varför?
(frivilligt)**. Under **Ändra uppgifter** står vid **Kön** att ändringen väntar, och ärendet syns under **Mina inskick**. När
genbanksansvarig har godkänt eller avslagit ändringen får du en notis och ett mejl, och under
**Mina inskick** står beslutet, med skälet om ändringen avslogs.

Du får också ett mejl som kvitto när ärendet har skickats. Det säger vilken kanin och vilken ändring det
gäller, och att könet inte är ändrat än. Har genbanksansvarig en fråga får du den med mejl. Svara på mejlet,
eller skriv en kommentar vid ärendet under **Mina inskick**.

Är du genbanksansvarig ändrar du könet direkt. Ett ärende om kön avgör du i **Inkorg** eller på
kaninens sida. På kaninens sida klickar du
**Godkänn**, eller **Avslå**, skriver varför och klickar **Skicka avslag**.

Kan eller får uppfödaren inte uppdatera intyget, till exempel efter ett godkänt
könsbyte på en såld kanin eller när uppfödaren har slutat, rättar du som genbanksansvarig
intyget. Knappen **Rätta intyget** finns under intyget när en uppgift som står på
intyget har ändrats i registret efter att intyget utfärdades, med texten "Registret har
ändrats sedan intyget utfärdades." Stämmer intyget med registret finns ingen knapp.

1. Klicka **Rätta intyget**. Under rubriken "Det här ändras på intyget" står varje
   ändrad uppgift med det gamla värdet överstruket och det nya bredvid.
2. Klicka **Spara rättat intyg**, eller **Avbryt**.

Kaninen får ett nytt intyg med uppgifterna som de är nu. Uppfödaren står kvar under
**Intygas av**, och under det står "Rättat av" med ditt namn och datum och vilket intyg
det ersätter. Det gamla intyget slutar gälla. Knappen finns bara för ett digitalt intyg
som har kontrollsidan. Har uppgifterna ändrats medan du hade sidan öppen sparas inget,
och du laddar om sidan. Står det "Intyget kan inte jämföras med registret" kan intyget
inte rättas här; kontakta administratören.

Blev rättelsen fel klickar du **Ångra rättelsen** under intyget och sedan **Ångra
rättelsen** igen. Det tidigare intyget gäller igen, och raden "Rättat av" försvinner.
Har någon annan rättat intyget, eller har det gått mer än 7 dagar, skriver du en
**Anledning** först. Har uppfödaren uppdaterat intyget efter rättelsen går rättelsen
inte att ångra.

![Ändra uppgifter](individ-redigera-mobil.png)

### Rapportera en kanin som död

1. Öppna kaninens sida och klicka **Rapportera död**.
2. Ange **Dödsdatum** (dagens datum är förvalt) och gärna **Dödsorsak**. Vet du inte
   datumet, kryssa i **Datum okänt** och skriv året i **År, om du vet det** om du vet
   det. Utan dödsorsak sparas då "Död, datum okänt" eller "Slaktad, datum okänt", med
   året först om du har angett det.
3. Kryssa i **Kaninen har slaktats (t.ex. för kött, pga platsbrist)** om det gäller.
4. Klicka **Bekräfta dödsrapportering**. Bekräftelsen "Namn har rapporterats som
   död." visas och kaninens status blir Död eller Slaktad. Knappen går inte att
   klicka utan ett datum eller **Datum okänt**.

Dödsdatumet kan inte ligga före födelsen, i framtiden eller före den dag då kaninen
enligt Stamboken levde: ett köp, en kull som honan fått eller en årsrapport. Då sparas
inget, och dialogen säger vilken dag det gäller. Kontrollera datumet. Är det i stället
uppgiften i Stamboken som är fel, kontakta genbanksansvarig.

Har du skickat årsrapporten och sedan ser att kaninen dog senast den 31 december: ändra
kaninens svar i årsrapporten i stället. Rapporten säger att den finns kvar den dagen.

Blev det fel: klicka **Ångra dödsrapportering** på kaninens sida. Finns knappen inte framme ligger valet under **Mer**. Kaninen blir levande
igen direkt, utan fråga. Kom dödsfallet från en årsrapport står i stället **Ändra i
årsrapporten** i menyn. Det öppnar årsrapporten där dödsfallet står.

![Rapportera död](rapportera-dod-mobil.png)

### Se över gamla kaniner

Många gamla kaniner står kvar som levande i Stamboken, fast ingen har sett dem på
flera år. Bara du vet vad som hände med dem. Listan finns i Gotlandsbesättningar.

1. Öppna **Min besättning**, fliken **Kaniner**, och välj **Att se över (N)**. Du kan
   också följa länken **Se över dem under Min besättning** i årsrapporten.
   Listan visar kaniner som Stamboken inte har hört något om sedan året före
   årsrapportens år och som inte finns i årsrapporten. Vid varje kanin står kön,
   födelsedatum, när den senast fanns i Stamboken och om den saknar intyg.
2. Kryssa i kaninerna, eller **Markera alla (N)**. Vet du inte vad som hände med en
   kanin, låt den vara.
3. Välj vad som gäller. Valet sparas direkt.
   - **Död, datum okänt**: kryssa i **Slaktad** om det gäller och skriv året i **År,
     om du vet det** om du vet det. Klicka **Spara**. Kaninen blir död utan datum. Det
     går att ångra på kaninens sida med **Ångra dödsrapportering**.
   - **Lever**: kaninen sparas som levande i dag. Raden som visas efteråt säger om den
     kommer med i årsrapporten: det gör den bara om den har intyg. Blev det fel kan du som
     sparade ångra i kaninens historik inom sju dagar, om inget nyare står där.
   - **Såld utanför genbanken**: ange **År** och **Månad**, och **Dag** om du vet den.
     Ingenting sparas om köparen. Gäller försäljningen 2027 eller senare väljer du
     också varför försäljningsbeviset saknas. Klicka **Spara**.
4. Kaninerna som sparades försvinner ur listan, och en rad säger hur många de var.
   Kunde en kanin inte sparas står skälet vid kaninen, till exempel att året är före
   kaninens födelse, att kaninen levde senare enligt Stamboken eller att någon annan
   har ändrat kaninen under tiden.

En kanin som är såld till en besättning i genbanken säljer du på kaninens sida, se
[Sälja eller flytta en kanin](#sälja-eller-flytta-en-kanin). Länken **Kaninens sida**
står vid varje kanin.

### Annonsera en kanin

Annonserna är inte öppna än. Föreningen säger till när de öppnar.

Du kan annonsera en levande kanin med intyg i din besättning. Det gäller dig som är medlem
och har rätt till besättningen: ägare, familjemedlem eller skötare med åtkomst. Alla kan läsa
annonsen på webben, också de som inte är medlemmar.

1. Öppna kaninens sida och klicka **Annonsera Namn**. Har kaninen inget namn står numret
   på knappen. Har du ett utkast heter knappen **Fortsätt på annonsen**. Saknar kaninen
   intyg står det **Kaninen behöver ett intyg innan du kan annonsera den.** Klicka då på
   **Utfärda digitalt intyg** på samma sida. Finns inte knappen hjälper genbanksansvarig dig.
2. Under **Det här hämtas från Stamboken** ser du kaninen. Vill du ha med fler i samma
   annons klickar du **Lägg till fler kaniner**, kryssar i dem och klickar **Klar**. En kanin
   som redan är med i en annan annons är grå, med texten **Finns redan i en annan annons**.
   En kanin utan intyg är också grå, med texten **Saknar intyg**.
3. **Bilder.** Alla kaninens bilder visas i annonsen, för vem som helst. Ta bort dem du
   inte vill visa. Lägg inte intyget bland bilderna, för där kan andras namn och adresser
   stå. Ändringar av bilderna gäller direkt, redan innan du har sparat annonsen. Se [Lägg till bilder på en kanin](#lägg-till-bilder-på-en-kanin).
4. Berätta om kaninen, högst 2 000 tecken. Skriv gärna hur stor kullen var och vilka
   egenskaper föräldrarna har. Skriv inte telefonnummer, e-post, individnummer eller
   besättningsnummer i texten. Klistrar du in en längre text blir räknaren röd, och
   du får korta texten.
5. Välj **Ort**, eller skriv orten eller postnumret. Bara orten visas, aldrig din adress. Skriv **Pris i kronor (om du vill)**.
   Priset 0 betyder att kaninen skänks.
6. **Vem vill du sälja till?** Det styr vem som får kontakta dig, inte vem som får läsa.
   Genbanksansvarig och administratören kan alltid kontakta dig.
   - **Genbanksbesättningar**: den som har en aktiv besättning med samma ras.
   - **Medlemmar**: alla medlemmar i föreningen.
   - **Alla**: vem som helst.

   Står inget valt när du kommer tillbaka till ett utkast väljer du igen.

7. **Individnumret.** Medlemmar ser alltid numret. Kryssa i **Visa individnumret för alla**
   om andra också ska se det. Numret visar vilken besättning kaninen kommer från.
8. **Köparen skriver till dig genom Stamboken.** Du får meddelandet som ett mejl. Vill du
   också visa **Mitt telefonnummer** eller **Min e-post** kryssar du i det. Uppgifterna
   hämtas ur dina medlemsuppgifter. Har föreningen ingen e-postadress till dig måste du
   visa telefonnumret, och du får ingen påminnelse innan annonsen går ut.
9. Klicka **Förhandsgranska**. Under **Visa annonsen för** kan du se hur annonsen ser ut
   **Utan konto**, som **Medlem** och som **Besättning**, när det är någon skillnad.
10. Klicka **Publicera**. Vill du ändra något först klickar du **Ändra**. Ingen annan ser
    annonsen förrän du har publicerat den.

**Märket Verifierad** visas när kaninen har ett digitalt intyg, eller ett pappersintyg som
är kontrollerat. Märket gäller intyget. Det säger inget om kaninens hälsa.

**Ändra.** Klicka **Ändra annonsen** på kaninens sida, eller **Ändra** under **Mina
annonser**. Klicka **Förhandsgranska** och sedan **Spara ändringarna**. Står det **Du har
ändringar som inte är sparade.** finns din text kvar från förra gången. Klicka **Ta bort
ändringarna** om du hellre vill ha den sparade annonsen. Står det **Annonsen har ändrats
sedan du skrev det här. Sparar du ersätts den.** har annonsen ändrats eller förlängts efter
att du skrev.

**Förlänga.** En annons ligger uppe i 90 dagar. En vecka innan får du ett mejl med en länk,
om föreningen har din e-postadress.
Där klickar du **Förläng 90 dagar** eller **Ta bort annonsen**, utan att logga in. Du kan
också klicka **Förläng 90 dagar** under **Mina annonser**. De 90 dagarna räknas från den
dag du förlänger. Knappen visas inte när kaninen är såld, död, saknar
intyg eller är med i en nyare annons.

**Ta bort.** Klicka **Ta bort annonsen** på kaninens sida, i annonsen eller under **Mina
annonser**. Klicka **Ta bort annonsen** en gång till. Det går inte att ångra.

**När någon svarar** får du ett mejl med meddelandet och vad Stamboken vet om avsändaren.
Vill du svara, svara på mejlet. Då ser köparen din e-postadress.

**När kaninen är såld** registrerar du försäljningen, se
[Sälja eller flytta en kanin](#sälja-eller-flytta-en-kanin). Länken **Registrera
försäljningen** finns också i din annons. Kaninen försvinner då ur annonsen. Fanns bara
den kaninen visas annonsen inte längre, och din annons säger **Kaninen är såld. Ingen
annan ser annonsen.** Samma sak gäller en kanin som har dött eller inte längre har något
intyg. Är du i testmiljön byter du
först till den riktiga stamboken; annonsen har en knapp för det.

### Skriv vad du söker

Annonserna är inte öppna än. Föreningen säger till när de öppnar.

Söker du en kanin kan du skriva en sökes-annons. Det kan alla medlemmar, också utan
besättning. Alla kan läsa annonsen. Bara medlemmar kan svara på den.

1. Klicka **Annonser** i menyn i Stamboken och sedan **Skriv en sökes-annons**. Knappen
   finns också på gotlandskaninen.se/annonser när du är inloggad.
2. Skriv en rubrik under **Vad söker du?**, högst 80 tecken.
3. Välj **Ras**: gotlandskanin, mellerudskanin eller båda raserna.
4. Skriv under **Berätta mer**. Skriv inte telefonnummer eller e-post i texten.
5. Välj **Ort** och kryssa för det du vill visa: telefonnummer eller e-post.
6. Klicka **Förhandsgranska** och sedan **Publicera**.

Har du ett utkast kvar öppnas det när du klickar **Skriv en sökes-annons**. Du ändrar, förlänger och tar bort sökes-annonsen som andra annonser. Den visas så länge
ditt medlemskap är aktivt.

### Ta med annonsen i Koharen

Under kontaktuppgifterna finns **Ta med annonsen i Koharen också**. Kryssa i det om
annonsen ska tryckas i tidningen Koharen. Du måste då visa ditt telefonnummer eller din
e-post, för den som läser tidningen kan inte skriva till dig genom Stamboken.
Genbanksansvarig hämtar annonserna när nästa nummer görs. Då trycks ditt namn, orten och de
kontaktuppgifter du har kryssat för. För en kanin du säljer trycks också besättningsnumret
och kaninens nummer, födelsedatum och föräldrar. Bilderna, med fotografens namn, är med om
föreningen får använda dem. Det kryssar du för vid bilderna. Tar du bort krysset eller annonsen innan dess kommer den inte med. Det som
redan är tryckt går inte att ta tillbaka.

### Köpa en kanin genom en annons

Annonserna är inte öppna än. Föreningen säger till när de öppnar.

Annonserna finns på gotlandskaninen.se/annonser. Klicka **Annonser** i menyn på hemsidan.
Du behöver inget konto för att läsa dem. Du kan välja **Alla**, **Säljes** eller **Sökes**,
och ras. Längst ned finns **Vill du också annonsera här?** med **Bli medlem** och **Logga
in**. Rutan visas bara när du inte är inloggad. Redan medlem? Har du inget konto än skapar
du ett när du loggar in.

En sökes-annons kan bara medlemmar svara på. Under **Kontakta annonsören** skriver du ditt
meddelande, som i stegen nedan.

1. Öppna annonsen. Under **Kontakta säljaren** skriver du ett **Meddelande**.
2. Är du inloggad medlem ser du vad säljaren får veta om dig. Klicka **Skicka**.
3. Annars skriver du **Din e-post** och klickar **Fortsätt**. Du får en kod i ett mejl.
   Det kan ta någon minut. Titta i skräpposten om den inte kommer.
4. Skriv koden i fältet **Kod** och klicka **Skicka meddelandet**. Koden gäller i tio
   minuter. Kom den inte fram klickar du **Skicka koden igen**. Då får du en ny kod, och den
   gamla gäller inte längre. Laddas sidan om efter tio minuter finns ditt meddelande kvar
   i en timme, och du skickar det igen.
5. Sidan visar **Meddelandet är skickat**. Säljaren svarar till din e-post.

Koden loggar inte in dig. Den visar bara att adressen är din.

Du kan skicka högst tre meddelanden om samma annons. Vill säljaren visa telefon eller
e-post finns en knapp, till exempel **Visa telefonnummer**. Säljer säljaren bara till
medlemmar eller besättningar står det i stället för formuläret.

Träffa kaninen innan du betalar, och be att få se intyget. Är något fel med annonsen
klickar du **Anmäl annonsen**. Genbanksansvarig läser anmälan.

### Sälja eller flytta en kanin

När en kanin byter besättning registrerar säljaren försäljningen. Kaninen försvinner
från din besättning och dyker upp hos köparen. Efter försäljningen kan du inte längre
ändra kaninens uppgifter eller utfärda intyg för den. Har kaninen en annons tas den bort
ur annonsen. Samma väg används när kaninen flyttar utan att säljas.

1. Öppna kaninens sida, klicka **Sälj eller flytta**.
   Dialogen **Sälj Namn** öppnas.
2. Välj **Ny besättning**. Skriv besättningsnummer eller namn och välj i listan.
   Har du sålt kaninen till någon utanför genbanken väljer du **GX1** (gotlandskanin)
   eller **MX1** (mellerudskanin), som ligger först i listan.
   En kanin utan intyg kan bara säljas utanför genbanken, till GX1/MX1.
   Överst i dialogen står att försäljningsbeviset skrivs ut före försäljningen och fylls
   i medan köparen är hos dig, och att köparen som använder Stamboken inte behöver
   något bevis. Knappen **Skriv ut försäljningsbevis** öppnar
   dialogen **Försäljningsbevis**, se nedan.
   Väljer du GX1 eller MX1 frågar dialogen efter köparen. Vilka val du får beror på
   året för **Säljdatum**.
   - För en försäljning från 2026 frågar dialogen **Fick köparen
     försäljningsbeviset?** Du väljer **Ja**, **Nej, men köparen har e-post** eller
     **Nej, och köparen har ingen e-post: såld utanför genbanken**. Vägen utan bevis
     finns kvar också efter 2027, för köp på äldre intyg. Före 2026 frågar
     den i stället **Har köparen e-post?** med **Ja** eller **Nej, såld utanför
     genbanken**.
   - **Ja** på **Fick köparen försäljningsbeviset?**: skriv
     **Köparens namn**, **Ort** och **Postadress**. Namn och ort måste fyllas i, och
     postadressen också om du inte är administratör eller genbanksansvarig för
     kaninens genbank. Kryssa i **Köparen har kryssat ja: föreningen får spara e-post och
     telefon så länge köparen har kaninen** och **Köparen har kryssat ja: föreningen får
     kontakta köparen om medlemskap** bara om köparen har sagt ja. Först då visas
     **E-post** och **Telefon**. De är frivilliga. Ge köparen försäljningsbeviset.
     Där står föreningens information till köparen.
   - **Nej, men köparen har e-post** (eller **Ja** på **Har köparen e-post?**):
     fyll i **Köparens namn**, **Ort**, **Postadress** och **E-post**. Alla fyra måste
     fyllas i. Föreningen mejlar köparen vad som sparas och varför, och e-postadressen
     sparas inte efter det.
   - **Nej, och köparen har ingen e-post: såld utanför genbanken**: inget mer om köparen
     fylls i. Föreningen sparar inget om köparen.
   - Är köparen medlem i föreningen men har ingen besättning i kaninens genbank väljer du
     **Medlem utan besättning** under **Köparen är**, oavsett år. Matrikelläsare
     (administratör, matrikeladministratör och genbanksansvarig) söker medlemmen i
     **Namn eller medlemsnummer**. Alla andra fyller i **Medlemsnummer** och
     **Efternamn** och klickar **Hitta medlemmen**; då visas bara förnamn och initial, och
     bor flera med samma efternamn i hushållet väljer du rätt person. Hittas ingen står
     "Ingen medlem hittades med de uppgifterna." Medlemmen får inte ha en besättning i
     kaninens genbank: då står "Köparen har besättningen …" och du väljer besättningen i
     stället. Köparen sparas som medlem. Namnet ser bara den som läser matrikeln och de som
     hör till köparens medlemskap. Kaninen står under Externa djur. Valet finns inte i årsrapportens länk utan
     inloggning.
   - För en försäljning från 1 januari 2027 utan bevis (båda **Nej**-valen) väljer du
     också **Varför saknas försäljningsbeviset?**: **Sålde på ett äldre intyg**,
     **Köparen ville inte lämna uppgifter**, **Beviset skrevs aldrig** eller **Annan
     orsak**. **Köparen ville inte lämna uppgifter** finns bara när köparen har ingen
     e-post: har du fyllt i köparens uppgifter kan den inte vara orsaken, och
     Stamboken visar den inte. Du kan inte gå vidare utan orsak. Den sparas med försäljningen, och
     genbanksansvarig ser den i kaninens historik. Genbanksansvarig som lägger in
     försäljningen från ett papper eller i en rättelse har också **Framgår inte av
     underlaget**.
3. Kontrollera **Säljdatum**. Dagens datum är förvalt. Datumet får inte ligga
   i framtiden och inte före "Tidigast …" som står under fältet (43 dagar efter
   födseln, eller dagen efter den senaste händelsen i kaninens historik, till exempel en
   försäljning eller **Finns kvar** i årsrapporten).
   Har kaninen bilder står det också vad som händer med dem, se
   [Lägg till bilder på en kanin](#lägg-till-bilder-på-en-kanin).
4. Läs rutan **Från / Till / Datum** och kryssa i **Jag har tagit del av informationen
   och vill ta bort kaninen från min besättning.**
5. Klicka **Bekräfta försäljning**. Knappen är grå tills allt ovan är ifyllt.
   Bekräftelsen "Namn är såld till G1398 – …" visas.

**Ångra en försäljning.** Blev det fel kan du som registrerade försäljningen ångra den inom
sju dagar, så länge inget annat registrerats på kaninen efteråt, inte heller en parning eller
kull. Direkt efter försäljningen finns knappen
**Ångra försäljning** i rutan högst upp på sidan; senare hittar du den under
**Mer**. Skriv en **Anledning** (inte köparens namn eller kontaktuppgifter)
och klicka **Ångra försäljning**. Har Stamboken sparat uppgifter om en köpare utanför
föreningen frågar dialogen inte efter någon anledning. Bekräftelsen "Försäljningen är ångrad." visas.
Efter sju dagar hjälper genbanksansvarig dig.

Knappen **Sälj eller flytta** saknas när kaninen är död. Den saknas också när du inte har åtkomst till
besättningen kaninen står i. En kanin i GX1/MX1 kan bara genbanksansvarig och
administratören flytta. En familjemedlem
eller skötare med åtkomst säljer på samma sätt som huvudmedlemmen.

**Skriva ut försäljningsbeviset.** Beviset skrivs ut före försäljningen och fylls i
medan köparen är hos dig. Du kan öppna dialogen **Försäljningsbevis** med **Skriv ut
försäljningsbevis** i säljdialogen eller under **Mer** på kaninens sida. Knappen
finns när du får sälja kaninen och den inte står i GX1/MX1.

1. Kryssa i kaninerna köparen tar under **Kaniner på beviset**. Kaninen du kom från är
   förvald. Du kan ta med högst 30 av besättningens levande kaniner med nummer. Varje
   bevis rymmer två kaniner, fler blir fler bevis. Skriv ut alla sidor i PDF:en.
2. Står dina kontaktuppgifter på beviset? Har du inte valt under **Min profil** frågar
   dialogen **Vill du att dina kontaktuppgifter står med på det här beviset?** Svara
   **Ja** eller **Nej**. Är medlemmen en organisation står dess kontaktuppgifter alltid
   med. Säljer en familjemedlem från hushållets besättning avgör huvudmedlemmen.
3. Svara på **Vet du köparens namn och adress?** Med **Ja** fyller du i **Köparens
   namn**, **Postadress (gata, postnummer och ort)** och, om det finns, **Medl./bes.nr,
   om sådant finns**. Med **Nej** blir det rutor att skriva i för hand.
4. Svara på **Vet du säljdagen?** Med **Ja** fyller du i **Säljdatum**, med **Nej**
   skriver ni datumet för hand.
5. Klicka **Ladda ner försäljningsbevis (PDF)** och skriv ut. Köparen kryssar själv i
   de rutor hen vill och skriver e-post och telefon bara om hen har kryssat ja. Ni
   skriver båda under.

Säljer du till köparens besättning i genbanken behövs inget bevis; då registrerar du bara
försäljningen. En försäljning till GX1/MX1 följer reglerna för säljåret ovan.
Beviset går inte att skriva ut i testmiljön. Där står "Skriv ut försäljningsbeviset i den
riktiga Stamboken, inte i testmiljön."

![Sälj eller flytta](salj-individ-mobil.png)

### Begära en kanin du har köpt

Har du köpt en kanin som säljaren inte har registrerat i Stamboken, kan du be säljaren
göra det. Besättningen som har kaninen i dag får frågan och godkänner eller avvisar.

1. Gå till **Min besättning**, fliken **Översikt**, och klicka **Begär en kanin du har köpt**
   i rutan **Köpta kaniner**.
2. Skriv kaninens **Individnummer** och klicka **Sök**. Dialogen visar kaninens namn och
   besättningen den står i, så att du ser att det är rätt kanin. Finns kaninen inte i
   Stamboken klickar du **Ladda upp intyg** under fliken **Kaniner** på Min besättning
   och skickar ett foto av intyget, se [Ladda upp intyg](#ladda-upp-intyg), eller går direkt
   till [Ladda upp intyg](https://gotlandskaninen.se/stamboken/inskick/ny).
   Genbanksansvarig lägger sedan in kaninen i din besättning.
3. Fyll i **Säljdatum**, dagen du köpte kaninen, och klicka **Skicka begäran**.

Kaninen måste ha intyg och vara registrerad som levande. Säger Stamboken något annat, kontakta
genbanksansvarig. Har honan fått en kull i en annan besättning kan säljdatumet inte vara före kullens födelse.

Säljaren får en notis och ett mejl. Under tiden står begäran i rutan **Köpta kaniner** med
"väntar på svar från säljaren", och du kan klicka **Dra tillbaka**. Säljaren får då veta att hen
inte behöver göra något. När försäljningen är avgjord
får du en notis och ett mejl. Godkänd står kaninen i din besättning. Avvisad visas
skälet i rutan i 14 dagar. Säljer säljaren kaninen till dig med **Sälj eller flytta** under tiden,
blir begäran godkänd. Säljs den till en annan besättning blir begäran inte godkänd. Du får
ett mejl i båda fallen. Säger säljaren nej går begäran först till genbanksansvarig, som
avgör den. Du får inget mejl förrän genbanksansvarig har svarat, och rutan visar
"hos genbanksansvarig".

Svarar säljaren inte får hen en påminnelse efter 7 dagar. Efter 14 dagar går begäran till
genbanksansvarig, och rutan visar "hos genbanksansvarig". Dit går den också direkt när säljaren
inte kan få frågan i Stamboken, till exempel när säljaren saknar e-post eller kaninen står utanför
genbanken, eller när säljaren har svarat att kaninen finns kvar på säljdatumet eller senare, till
exempel med **Finns kvar** den 31 december i årsrapporten. Genbanksansvarig godkänner
eller avvisar i säljarens ställe. Säljarens huvudmedlem får ett mejl om beslutet, om hen har
en e-postadress i matrikeln.

**Du är säljaren.** Begäran visas under **Att göra** med märket **Försäljning**, till
exempel "G9001 (Anna Andersson) ber dig godkänna försäljningen av G9002-2512 Kanel."
Klicka raden. Kontrollera **Säljdatum**, som köparen har fyllt i, och rätta det om det är
fel. Klicka **Godkänn försäljningen**, så registreras en vanlig försäljning till köparens
besättning med samma regler som under [Sälja eller flytta en kanin](#sälja-eller-flytta-en-kanin).
Stämmer det inte, klicka **Avvisa**, skriv ett **Skäl** (genbanksansvarig får läsa det) och
klicka **Avvisa begäran**. Begäran går då till genbanksansvarig, som avgör försäljningen, och
raden säger att du har avvisat den. Har du svarat **Finns kvar** för kaninen den 31 december i
årsrapporten, och säljdatumet är tidigare, går begäran också till genbanksansvarig när du
godkänner. En familjemedlem eller skötare med åtkomst svarar på samma sätt. Har begäran gått
till genbanksansvarig säger raden det, men du kan fortfarande svara.

Har du skickat ett intyg på en kanin som står i en annan besättning, kan den som handlägger
intyget skicka samma fråga åt dig. Du får då ett mejl om att frågan är skickad, och begäran syns i
rutan **Köpta kaniner**. Har säljaren redan undertecknat försäljningen på intyget kan den
registreras direkt. Då får du ett mejl om att kaninen är registrerad i din besättning, och säljaren
får besked utan att behöva svara.

### Provpara

Innan du parar kan du se vilken inavelsgrad avkomman skulle få.

1. Klicka **Provparning** i menyn.
2. Välj **Hona** och **Hane** genom att skriva namn eller nummer. Har du fler kandidater:
   **Lägg till en hane till** (upp till tio).
3. Resultatet räknas ut direkt, ett kort per hane: avkommans **F** i procent, omdömet
   **Bra**, **Utred närmare** eller **Hög inavel**, en varning om djuren är nära släkt,
   och listan **Gemensamma förfäder**. **Visa släktträd** ritar den tänkta avkommans
   stamtavla med gemensamma förfäder markerade.

Varje ras har sina egna gränser för omdömet, och de står under resultatet. Har rasen ingen övre
gräns blir omdömet aldrig **Hög inavel**, utan **Utred närmare** för allt över den första gränsen.
Genbanksansvarig ställer in gränserna.

Är honan eller hanen ännu inte registrerad klickar du **Honan är inte registrerad än**
respektive **Hanen är inte registrerad än** och väljer djurets mor och far i stället.

Länken till sidan innehåller ditt val, så du kan skicka den till någon annan.
Från kaninens sida kommer du hit med **Mer** → **Provpara**.

![Provparning](provparning-mobil.png)

### Uppdatera besättningsuppgifter

På **Min besättning**, fliken **Översikt**, finns två kort: **Din besättning** och
**Kontakt för besättningen**. Andra uppfödare ser det du väljer att visa. För varje
uppgift väljer du **Endast genbanksansvarig** eller **Inloggade besättningar**.

**Din besättning** gäller platsen där kaninerna finns.

1. Klicka **Redigera** vid **Din besättning**.
2. Fyll i **Besättningens namn**, **Ort**, **Hemsida** och **Fast telefon**, och välj
   vem som ser orten, hemsidan och den fasta telefonen.
3. Klicka **Spara**. Bekräftelsen "Besättningsuppgifter sparade" visas.

**Kontakt för besättningen** visar kontaktpersonen och kontaktens **E-post**, **Mobil**
och **Adress**. De hämtas från medlemskapet, så en rättelse där gäller överallt. En rad
kan i stället ha en egen uppgift som bara gäller besättningen.

1. Klicka **Redigera** vid **Kontakt för besättningen**.
2. Välj **Kontaktperson** bland personerna i medlemskapet, eller **Annan kontakt, som
   inte finns i matrikeln**. Bara huvudmedlemmen, genbanksansvarig och admin byter
   kontaktperson.
3. Välj för en rad **Från medlemskapet** eller **Egen**. En egen uppgift skriver du i
   fältet.
4. Välj vem som ser varje uppgift och klicka **Spara**. Bekräftelsen "Kontaktuppgifter
   sparade" visas.

**Stämmer det?** Den frågan ställer kortet när en egen uppgift skiljer sig från
medlemskapets eller inte går att jämföra med den. Klicka **Ja, behåll** om uppgiften
stämmer för besättningen. Skiljer den sig från medlemskapets kan du i stället klicka
**Använd medlemskapets**.

En egen uppgift rättar du på kortet. En uppgift från medlemskapet rättas där den finns:
kontaktpersonen ändrar själv sin e-post och mobil under [Min profil](#uppdatera-din-profil). Kan
kontaktpersonen inte logga in rättar matrikeladministratören dem. Adressen gäller hela
hushållet och ändras av huvudmedlemmen.

Har uppgifterna ändrats sedan du öppnade kortet sparas ingenting. Kortet läses om, och
du kontrollerar och sparar igen.

![Besättningsuppgifter](besattningsuppgifter-mobil.png)

### Uppdatera din profil

Under **Profil** finns ditt konto och, om ditt konto är kopplat till en medlemspost,
medlemskapets uppgifter.

- **Profilbild**: klicka **Ladda upp bild**, välj en bild (gärna minst 128 × 128 pixlar,
  högst 5 MB) och klicka **Spara**. Loggar du in med föreningskontot (Google) kan du i
  stället slå på **Använd Google-profilbild**.
- **Konto**: under "Vi mejlar dig på" står adressen som mejl från Stamboken går till. **Byt adress**
  leder till **Kontaktuppgifter**.
- **Kontaktuppgifter**: fyll i **Telefon**, **E-post**, **Gatuadress**, **Postnummer**
  och **Postort**, klicka **Spara**. Uppgifterna används i medlemsmatrikeln och för
  föreningens utskick. Mejl från Stamboken går till e-postadressen här, också om du
  loggar in med en annan adress. Byter du e-postadress får den nya adressen en kod. Skriv koden
  under **Kod** och klicka **Byt adress**. Sedan loggas du ut och loggar in igen.
  E-postadressen går att byta men inte att ta bort, och den byts i riktiga stamboken, inte i
  testmiljön. Har gatuadressen, postnumret eller
  postorten ändrats sedan du öppnade sidan sparas ingenting. Ladda då om sidan och ändra igen.
  Familjemedlemmar och skötare ändrar sin egen telefon och e-post på samma sätt. Postadressen
  gäller hela hushållet och ändras av huvudmedlemmen.
- **Publicering i Koharen**: svara **Ja** eller **Nej** på om besättningen får stå med i
  Koharens lista över aktiva besättningar. Svarar du **Ja** står namn och besättningsnummer
  med. Kryssa i **telefonnummer**, **e-postadress** och **postnummer och ort** om de också får
  stå med. Klicka **Spara**. Kortet visas när medlemskapet har en aktiv besättning, eller när
  svaret redan är ja.
- **Notiser**: slå på eller av **Skicka notiser per e-post en gång om dagen**. Notiserna
  syns i Stamboken oavsett. Inställningen stänger inte av mejlet om att ditt eget inskick
  är klart; det skickas ändå.
- **Försäljningsbevis**: välj om dina kontaktuppgifter ska stå på de försäljningsbevis
  du skriver ut. **Alltid med** eller **Aldrig med** gäller varje gång; har du inte valt
  frågar Stamboken vid varje bevis. Huvudmedlemmen som har familjemedlemmar kan också
  välja om de får skriva ut besättningens kontaktuppgifter. Är du familjemedlem gäller
  huvudmedlemmens val för hushållets besättning. Valet gäller dina riktiga
  bevis, också när du gör det i testmiljön. Kortet visas för den som sköter en
  besättning, är genbanksansvarig eller administratör.
- **Intygens kontrollsida**: välj om ditt namn ska stå som **Intygas av** på
  [kontrollsidan](#verifiera-intyg) för intyg som du har utfärdat. Annars står din roll
  där, till exempel "Uppfödaren". Har du inte valt än väljer du med **Visa mitt namn**
  eller **Visa inte mitt namn**, sedan ändrar du med **Visa mitt namn på kontrollsidan**.
  Konton som fanns före valet visar namnet tills du ändrar det. På själva intyget står
  ditt namn alltid.
- **Personer i medlemskapet**: huvudmedlemmen lägger till familjemedlemmar och skötare
  med **Lägg till person**, ger dem rätt att sköta en besättning med **Ge åtkomst**,
  förnyar en skötares tidsbegränsade åtkomst med **Förnya** och drar tillbaka den med
  **Återkalla**. Stegen finns under
  [Lägg till en familjemedlem eller skötare](#lägg-till-en-familjemedlem-eller-skötare).

Bara huvudmedlemmen kan ändra hushållets adress, svaret om Koharen och personerna i
medlemskapet. Familjemedlemmar och skötare ser adressen och svaret om Koharen men kan inte
ändra dem.

![Min profil](profil-mobil.png)

### Lägg till en familjemedlem eller skötare

Bara huvudmedlemmen (och matrikeladministratören) kan lägga till personer i
medlemskapet. En familjemedlem eller skötare loggar sedan in med sin egen
e-postadress och en kod, och kan sköta besättningen när du har gett personen
åtkomst.

1. Öppna kontomenyn (på mobilen menyn) och klicka **Profil**. Du kommer till sidan **Min profil**. Gå till rutan **Personer i medlemskapet**.
2. Klicka **Lägg till person**.
3. Fyll i **Förnamn**, **Efternamn** och **E-post** (personens egen adress). Utan
   e-post kan personen inte logga in med kod. **Telefon** är valfritt.
4. Välj **Roll**: **Familjemedlem** (åtkomst utan tidsgräns) eller **Skötare**
   (åtkomst i ett år, som du kan förnya).
5. Klicka **Lägg till**. Personen syns nu i rutan, och ett mejl om att personen
   lagts till i medlemskapet skickas till adressen.
6. Ska personen sköta kaniner klickar du **Ge åtkomst** på personens rad, väljer
   **Besättning** och klickar **Ge åtkomst**. Personen får då redigera den valda
   besättningen. Kontrollera under **Besättningsåtkomst** på personens rad att
   åtkomsten står där. En besättning som personen redan har står i listan med
   "har åtkomst" (eller "får åtkomst", om personen inte har loggat in än) och går
   inte att välja. Har en familjemedlem åtkomst till ett visst datum kan du välja
   besättningen och klicka **Ändra åtkomst**, så gäller den tills vidare. Saknas
   knappen **Ge åtkomst** på personens rad har personen redan allt du kan ge,
   eller så är ingen besättning kopplad till medlemskapet: mejla i så fall
   <stamboken@gotlandskaninen.se>. Finns bara en besättning är den redan vald.

   Huvudmedlemmen behöver ingen **Ge åtkomst**: när medlemskapet är aktivt har
   huvudmedlemmen alla medlemskapets besättningar. På raden står till exempel
   "G1274 (huvudmedlem)".

7. Be personen gå till inloggningen och logga in med sin e-postadress och koden i
   mejlet, se [Logga in med kod](#logga-in-med-kod). Kontot skapas första gången
   personen loggar in, se [Skapa ditt konto första gången](#skapa-ditt-konto-första-gången).

![Dialogen Lägg till person](lagg-till-person-desktop.png)

Adressen måste vara personens egen. Används den redan av en annan aktiv person i
ditt medlemskap står det "Personen är tillagd, men e-postadressen används redan av
en annan aktiv person." Personen kan då inte logga in med den adressen, och en kod
som skickas dit loggar in den andra personen. Ta bort personen med **Ta bort** och
lägg till den igen med en egen adress. Finns adressen i ett annat medlemskap eller
på ett befintligt konto varnar inte formuläret, men personen får ändå ingen kod.
Mejlet om medlemskapet går till adressen du skrev, så skriv den rätt. Kommer det
ingen kod, mejla <stamboken@gotlandskaninen.se>.

Förnya en skötares åtkomst med **Förnya** och dra tillbaka den med **Återkalla**.
**Ta bort** tar personen ur medlemskapet och återkallar personens besättningsåtkomst.
Var personen kontaktperson för besättningen blir huvudmedlemmen kontaktperson.
Har personen en äldre ägarroll på sitt konto kan administratören behöva ta bort den.
Är du inte huvudmedlem saknas knappen **Lägg till person**: be huvudmedlemmen lägga
till personen. Fungerar något inte, mejla <stamboken@gotlandskaninen.se>.

![Lägg till person på mobilen](lagg-till-person-mobil.png)

### Skärmarna – uppfödare

#### Min besättning

<!-- route: /stamboken/min-besattning -->

Din besättnings startsida. Rubriken visar besättningsnummer, namn, ras och om
besättningen är aktiv. Äger du flera besättningar väljer du mellan dem med knapparna
under rubriken. Sidan har fyra flikar.

**Översikt**

- **Kom igång med din besättning** – visas för ägaren av en aktiv besättning som ännu
  inte har någon parning: fyra steg (ta emot startdjuren, lägg till en bild, registrera
  den första parningen och **Prova i testmiljön**) som bockas av när de är gjorda.
  Startdjuren räknas som klara när besättningen har en levande, okastrerad hane och
  hona. Steget **Prova i testmiljön** säger "Vill du prova utan att ändra något på
  riktigt? I testmiljön kan du klicka runt fritt. Allt återställs varje natt." och har
  knappen **Byt till testmiljön**. Länken **Om testmiljön** leder till
  [Testmiljön och riktiga stamboken](#testmiljön-och-riktiga-stamboken). Steget visas
  för konton med tillgång till riktiga stamboken, och det bockas av när du har bytt till
  testmiljön i den här webbläsaren. Knappen **Ny parning** visas
  när besättningen har en levande hona; hanen kan vara lånad. **Stäng** döljer rutan i
  den här webbläsaren, för testmiljön och riktiga stamboken var för sig.
- **Köpta kaniner** (överst) – har du köpt kaniner som väntar hos Externa djur (GX1 eller MX1)
  och din besättning finns i kaninernas genbank frågar rutan "Du har N köpta kaniner som
  väntar. Flytta dem till din besättning?" Den listar kaninerna och datumet. **Flytta till**
  besättningen flyttar dem, och **Inte nu** döljer rutan tills nästa gång du öppnar sidan.
  En kanin utan intyg stannar hos Externa djur och kommer med i rutan när den har fått intyg.
- Fyra siffror: **Aktiva kaniner**, **Avelsdjur** (aktiva, okastrerade honor och
  hanar), **Utfärdade intyg** och **Kullar i år**.
- **Pågående dräktigheter** – parningar utan registrerad födsel, med stapel
  "dag N av 31" och beräknat datum. En hona som flyttade innan en kull kunde ha fötts hos
  dig är inte med. **Alla parningar →** öppnar fliken Kullar och parningar.
- **Senaste kaninerna** – upp till fem av besättningens aktiva kaniner, de yngsta först. **Alla kaniner →** öppnar fliken
  Kaniner.
- **Att göra** – påminnelser: årsrapporten när en runda är öppen och du inte har skickat
  den (märke **Årsrapport**, med året och sista dagen; raden öppnar rapporten), kullar
  mellan sex veckor och ett år när något saknas (märke **Kullista**): antalet levande vid
  6 veckor är inte ifyllt eller bara preliminärt, eller en unge i kullistan är obestämd.
  Raden säger vad som saknas. Dessutom parningar som gått mer än 35 dagar utan
  födsel (märke **Parning**), men inte om honan flyttade innan en kull kunde ha fötts hos dig
  (tidigast 26 dagar efter parningen). Klicka raden, så öppnas kullens eller parningens kort
  under **Kullar och parningar**. En köpare som ber dig godkänna en försäljning har
  märket **Försäljning**; raden öppnar svaret, se
  [Begära en kanin du har köpt](#begära-en-kanin-du-har-köpt).
- **Snabbåtgärder** – **+ Registrera kull**, **Ny parning** och **+ Lägg till kanin**
  (samma formulär som på fliken Kaniner).
- **Köpta kaniner** – **Begär en kanin du har köpt**, **Ladda upp intyg** och dina begäranden med svaren, se
  [Begära en kanin du har köpt](#begära-en-kanin-du-har-köpt).
- **Din besättning** – namn, ort, hemsida och fast telefon. **Kontakt för besättningen**
  – kontaktperson, e-post, mobil och adress, hämtade från medlemskapet eller egna för
  besättningen. Båda har knappen **Redigera**, se
  [Uppdatera besättningsuppgifter](#uppdatera-besättningsuppgifter).

![Min besättning, översikt](min-besattning-oversikt-desktop.png)

**Kaniner**

Alla dina kaniner som kort eller lista (**Kort** / **Lista**). Klicka på ett kort för att öppna
kaninens sida. **Ändra uppgifter** på kortet öppnar formuläret direkt, och under **Mer** finns
**Sälj eller flytta** och **Rapportera död**. Sökrutan söker i nummer,
namn, mor, far, färg och intyg. Mellanslag och bindestreck i numret spelar ingen roll,
och skriver du flera ord måste alla stämma, till exempel nummer och namn. Filtren
**Aktiva (N)**, **Alla (N)** och **Med intyg (N)** visar antalet träffar i varje grupp.
I en Gotlandsbesättning finns också **Att se över (N)** när besättningen har gamla
kaniner som Stamboken inte vet något om, se
[Se över gamla kaniner](#se-över-gamla-kaniner).
Finns kaninen bara under ett annat filter, erbjuder sidan **Visa alla**. Sökningen och
filtret finns kvar när du går tillbaka från en kanins sida. På varje kort står nummer, namn, kön, ålder, status (Aktiv, Inaktiv,
Död), intyg (märket **✓ Intyg** för digitalt, **Intyg** för papper), **Köpt** från
annan besättning, **Kastrerad** och föräldrarnas nummer. Klicka kortet för kaninens sida.
**+ Lägg till kanin** registrerar en kanin vars kull inte finns i Stamboken, se
[Lägga till en kanin utan registrerad kull](#lägga-till-en-kanin-utan-registrerad-kull).
**Ladda upp intyg** skickar in foton av pappersintyg, se [Ladda upp intyg](#ladda-upp-intyg).

![Min besättning, kaniner](min-besattning-kaniner-mobil.png)

**Kullar och parningar**

Knapparna **Ny parning** och **+ Ny kull** öppnar formulären ovanför listan. Första
gången visas guiden **Så fungerar kullistan**; **Jag vet hur det fungerar** döljer den.

Listan börjar med **Pågående parningar** och fortsätter år för år, nyaste kullen först.
Varje kort visar föräldrarna, "Född datum" eller "Parning datum" och märkena
**Kull N**, **N födda, N vid 6 v** och **N dagars dräktighet**. Pilen **Detaljer** fäller
ut kortet med avkommor, kullistan och knapparna **Registrera födsel** (bara parningar),
**Registrera kanin**, **Redigera** och **Ta bort**.

Klicka på **Ta bort** på en född kull. I frågan **Ta bort kullen?** ser du föräldrarna,
födelsedatumet och hur många ungar i kullistan som också tas bort. Har kullen ett
parningsdatum är **Behåll parningen, den väntar då på kull** förvalt. Då visas parningen
igen under **Pågående parningar**. Välj **Ta bort parningen också** om den också blev fel.
Bekräfta med **Ta bort kullen**. Det går inte att ångra. En parning som fortfarande
väntar på kull tas bort direkt när du klickar på **Ta bort**.

Har kullen registrerade kaniner, ångra först registreringen på varje kanins sida.
Har det gått mer än sju dagar, kontakta genbanksansvarig.

Tar du bort en numrerad kull frågar Stamboken om de senare kullarna ska numreras om
för att fylla luckan. Vid varje årtal finns **Numrera om**, som numrerar om årets kullar i
födelseordning, se [När kullnumren inte stämmer](#när-kullnumren-inte-stämmer).

En kull som lagts till i årsrapporten utan antal vid sex veckor har antalet födda som
gissning: märket visar "(preliminärt)" efter "vid 6 v". Stämmer antalet klickar du
**Bekräfta antalet** i det utfällda kortet, annars rättar du det med **Redigera**.

![Kullar och parningar](min-besattning-kullar-mobil.png)

**Släktträd**

Välj en av dina aktiva kaniner i listan **Välj kanin** så visas föräldrar och far- och morföräldrar.
Länken **Fullständig stamtavla med inavelskoefficient finns på individsidan.** leder
vidare.

![Släktträd](min-besattning-slakttrad-desktop.png)

#### En annan medlems besättning

Öppnar du en besättning som inte är din, till exempel från en kanins sida, ser du dess
kaniner, släktträd och de uppgifter om besättningen som den visar för medlemmar. Fliken
**Kullar och parningar** finns inte, och inget går att ändra. Genbanksansvarig och
administratören ser allt i besättningarna de ansvarar för.

#### Kaninens sida

<!-- route: /stamboken/individ/[number] -->

Allt om en kanin. Adressen är /stamboken/individ/ följt av individnumret. Har kaninen
fått ett nytt nummer leder det gamla hit, och sidan säger till exempel "G1274-2522 är
nu G1274-2535." Har en annan kanin numret i dag leder det till den kaninen. Den korta adressen
på det digitala intyget, till exempel gotlandskaninen.se/G1274-2512, leder också hit.

- **Länken överst** – **Kaninerna i min besättning**, eller **Kaninerna i** med numret och
  namnet på [en annan medlems besättning](#en-annan-medlems-besättning). För kaniner sålda
  utanför genbanken (GX1 och MX1) går länken till din egen besättning; genbanksansvarig och
  administratören kommer till GX1 eller MX1.
- **Överst** – profilbilden, numret, namnet (**Namnlös** om kaninen inte har något), födelsedatum,
  ålder och färg. Är kaninen inte aktiv står det varför, till exempel "Inaktiv: inte
  årsrapporterad på 13 månader." Märkena visar kön, status och intygets nummer, och när det
  gäller kaninen **Intyget kontrollerat**, **Köpt** med besättningen den kommer från och
  **Kastrerad** med datum.
- **Knapparna** – **Ändra uppgifter**, **Sälj eller flytta** och **Rapportera död**, för den som
  har kaninen, genbanksansvarig och administratören. Kaninens namn går också att trycka på.
  Resten ligger under **Mer**: **Provpara**, **Skriv ut försäljningsbevis**, **Ångra
  försäljning**, **Ångra registreringen**, **Rätta registreringen**, **Ångra
  dödsrapportering** eller **Ändra i årsrapporten**, och för genbanksansvarig och
  administratören **Rätta nummer, kull eller föräldrar**. Bara det som gäller kaninen och dig
  visas. Är det ett enda val står det som en egen knapp.
- **Annons** – **Annonsera Namn** för den som får annonsera kaninen. Finns en annons står
  det här, med **Se annonsen** och **Ta bort annonsen**. Se
  [Annonsera en kanin](#annonsera-en-kanin).
- **Bilder** – en stor bild med de små under. Tryck på en liten bild för att byta, och på den stora
  för att se den större. **Förra** och **Nästa** bläddrar. Intyget ligger sist, för den som får se det.
  Se [Lägg till bilder på en kanin](#lägg-till-bilder-på-en-kanin).
- **Intyg** – numret på kaninens digitala intyg eller pappersintyg.
  - **Visa intyget** visar en kopia av pappersintyget, med säljarens och köparens uppgifter
    överstrukna, ovanpå sidan. **Förstora** gör texten läsbar och **Stäng** tar dig tillbaka.
    Knappen finns bara när kaninen har en kopia och du får se den. **Intyget kontrollerat**
    ser alla: den som lade in kopian jämförde den med registret och kryssade i att de stämmer.
    Dagen står på raden.
  - **Visa intyget** visar också ett digitalt intyg ovanpå sidan, för kaninens ägare, uppfödaren och
    genbanksansvarig. **Öppna som PDF** öppnar det i en ny flik. Har kaninen dessutom ett
    pappersintyg öppnar **Visa pappersintyget** kopian i en ny flik. Andra ser vem som kan hämta intyget. **Kontrollera
    intyget** leder till [Verifiera intyg](#verifiera-intyg) för intyg som utfärdats i nya
    Stamboken.
  - **Utfärda digitalt intyg**, för en kanin utan intyg, om du får utfärda intyg för den. Saknar
    kullen ett bekräftat antal levande vid sex veckor får du skriva **Levande i kullen efter
    6 veckor**, också när ett preliminärt tal redan visas. Antalet gäller hela kullen och trycks
    på intyget. Skriv det och klicka **Spara och utfärda intyget**. Är kaninen redan såld finns
    ingen knapp, för intyget skapas före försäljningen. Knappen finns inte i testmiljön.
  - **Ladda upp intyg**, för en kanin med pappersintyg som ännu inte är kontrollerat, om du har
    kaninen eller födde upp den. Se
    [Ladda upp pappersintyget för en kanin i Stamboken](#ladda-upp-pappersintyget-för-en-kanin-i-stamboken).
    Väntar ett foto på kontroll står det där i stället.
- **Anteckningar** – det du själv vill skriva om kaninen. Är det tomt klickar du **Skriv en
  anteckning**.
- **Övriga uppgifter** – en rad var för dödsorsak, ögonfärg, klofärg, bukfärg, hårlag,
  färganteckning, vikt och hull. Bara det som är ifyllt visas. **Fyll i … som saknas** öppnar
  formuläret vid den första tomma rutan. **Visa alla mätvärden** visar alla vikter och hull,
  med en rad per dag.
  **Tidigare nummer** visar numren kaninen har haft, eftersom ett gammalt intyg kan ha
  ett av dem. Har en annan kanin haft eller har ett av numren står det vid numret, med
  en länk till den kaninen om du får se den.
- **Släktträd** – tre generationer med länkar till varje förfader; okända visas som
  "Okänd". I mobilen visas föräldrarna först, och **Visa hela släktträdet** visar resten. Är
  inga mor- eller farföräldrar kända heter rubriken **Föräldrar** och bara de visas. Under
  står hur många ungar kullen hade och hur många som levde vid sex veckor, och
  genetikbandet A–E med **F** (inavelsgrad). **Om genetiken** förklarar vad värdena betyder
  för kaninen och vad du kan göra. Är föräldrarna inte registrerade visas inget F.
- **Kullar och avkommor** – antalet kullar där kaninen är mor eller far, och antalet
  avkommor i Stamboken. **Visa avkommorna** visar hur många som föddes i kullarna, hur många
  avkommor som är aktiva, inaktiva, döda eller försvunna, eller utanför genbanken, och en
  lista kull för kull med den andra föräldern, kön, besättning och status. Klicka en avkomma
  för dess sida.
  Har någon av kullarna ingen avkomma i listan står antalet sådana kullar under den.
  **Dölj avkommorna** fäller ihop listan. Finns ingen av ungarna i Stamboken än visas antalet
  födda direkt under antalet kullar. En parning utan födsel räknas inte som kull. Saknas
  antalet födda för någon kull står det hur många kullar summan gäller. Av kullarna i en annan
  medlems besättning ser du bara kaninerna med intyg, inte hur många som föddes.
- **Besättningshistorik** – var kaninen har bott, till exempel "Kom hit 2026-08-02 från
  G1909 – Allans." Besättningens namn är en länk till den, och **Bor här nu** står vid den
  kaninen bor i. **Visa alla händelser** listar varje händelse med datum; där finns också
  **Ångra** på händelser du själv får ångra. En händelse som kom från en årsrapport har i
  stället **Ändra i årsrapporten**. Vid en försäljning utanför föreningen ser
  genbanksansvarig, genbankshjälpare och administratör "Köpare:" med köparens namn och
  ort. Är köparen en medlem utan besättning står "Köpt av en medlem".
- **Registreringen** – **Ångra** och **Rätta** med sista dagen, när du får göra det, se
  [Ångra eller rätta en registrering](#ångra-eller-rätta-en-registrering).
- **Skriv till genbanksansvarig** – när något är fel som du inte kan ändra själv, se
  [Ändra en kanins uppgifter](#ändra-en-kanins-uppgifter).
- **Ändringshistorik** – klicka på raden för att öppna den. Den visas bara för genbanksansvarig och administratör.

Sidan visar bara kaniner i genbanker du har tillgång till; annars får du "Sidan kunde
inte hittas".

![Kaninens sida](individ-mobil.png)

![Mer](individ-fler-atgarder-mobil.png)

#### Mina annonser

<!-- route: /stamboken/annonser -->

Du öppnar sidan med **Annonser** i menyn. Här står dina annonser och andras annonser för
dina besättningar. Här finns också **Skriv en sökes-annons**. Vid varje annons står läget, till exempel **Publicerad till** och ett
datum, **Utkast, inte publicerad** eller **Gick ut**. Har föreningen tagit bort annonsen
står det **Borttagen av föreningen** och skälet. Knapparna **Se**, **Ändra**, **Förläng 90
dagar** och **Ta bort annonsen** visas när du får använda dem. Annonser som du eller någon
i besättningen har tagit bort ligger längst ned under **Tidigare annonser**. Sidan går att
använda i testmiljön, men annonserna är riktiga också därifrån.

#### Skriv annonsen

<!-- route: /stamboken/annonser/ny -->
<!-- route: /stamboken/annonser/[id] -->

Formuläret för en ny annons, och **Ändra annonsen** för en som finns. Du kommer hit från
kaninens sida eller från **Mina annonser**. Se [Annonsera en kanin](#annonsera-en-kanin).
Annonser skrivs i den riktiga stamboken. Är du i testmiljön säger sidan hur du byter.

#### Alla kaniner

<!-- route: /stamboken/alla-kaniner -->

Sök bland alla kaniner i genbankerna du har tillgång till. Listan öppnas med
**Gotlandskanin** (om du har tillgång till den) och status **Aktiv**, och den nyast födda kaninen står först. Föder du
upp mellerudskaniner, klicka **Mellerudskanin**. Välj ras med **Gotlandskanin**,
**Mellerudskanin** eller **Alla**, sök i sökfältet och filtrera på **Status** (Alla,
Aktiv, Inaktiv, Död, Slaktad, Avlivad, Försvunnen), **Kön** och **Päls** (**Alla** eller
**Rex**). Skriver du ett helt nummer som en kanin har haft hittar sökningen kaninen
också. Sökningen gäller bara
den ras och status du har valt. Välj **Alla** under **Status** för att hitta en kanin
som är såld, död eller inaktiv. På datorn visas en
tabell med kolumnerna **Individnummer**, **Namn**, **Kön**, **Födelsedatum**, **Status**,
**Besättning**, **Kullstorlek**, **Mor**, **Far** och **Färg**; **Kolumner** väljer
vilka som syns. På mobilen är det en lista med **Visa fler** längst ned. Klicka en rad
för kaninens sida.

![Alla kaniner](alla-kaniner-desktop.png)

#### Provparning

<!-- route: /stamboken/provparning -->

Formuläret **Välj djur** (**Genbank**, **Hona**, **Hane**, **Lägg till en hane till**)
och ett resultatkort per hane. Under korten står rasens gränser: "Bedömning efter
avkomman F: bra upp till N %, utred närmare upp till M %, över det hög inavel." Har rasen
ingen övre gräns står det "bra upp till N %, över det utred närmare." Är de två gränserna
lika står det "bra upp till N %, över det hög inavel." Länken **Avelsråd** öppnar
föreningens [avelsråd](#avelsråd) i en ny flik, så att provparningen ligger kvar. Se
[Provpara](#provpara).

![Provparning](provparning-desktop.png)

#### Avelsråd

<!-- route: /stamboken/avelsrad -->

Du hittar sidan under **Resurser** i menyn, eller med länken **Avelsråd** i
provparningens resultat. Där står avelsråden för genbanksbesättningar, som styrelsen har
fastställt. Alla som är inloggade kan läsa dem, också utan besättning. Står det att
avelsråden inte finns här än, fråga genbanksansvarig för rasen.

#### Färgatlas

<!-- route: /stamboken/fargatlas -->

Du hittar sidan under **Resurser** i menyn.
Föreningens färgnummer i grupper efter bestämningsnyckeln, och mellerudskaninens
nummer i en egen grupp. Varje färg har ett kort med foto, nummer, namn, beskrivning och vad
som skiljer den från närliggande färger; en färg utan foto har bara text. Klicka på
fotot för en större bild. Grupperna och **Gå till nummer** högst upp tar dig direkt till
en grupp eller en färg. **Skriv ut** ger grupperna på papper utan meny. Färgnumret
anger grundfärgen, också när pälsen är rex: välj då **Rex** vid **Päls**.

Överst på sidan finns **Hjälp mig välja**, bestämningsnyckeln för gotlandskanin. Den
ställer en fråga i taget om kaninens färg och teckning och slutar i ett färgnummer.
Dina svar står överst; klicka på ett av dem för att ändra det. **Tillbaka** går ett steg
bakåt och **Börja om** till första frågan. Efter numret svarar du **Ja** eller **Nej**
på frågorna om pälsen och ögonen. Vid utskrift kommer nyckeln med som en numrerad lista.

I färgvalet, när du registrerar eller redigerar en kanin, öppnar **Visa färgen**
kortet för den färg som är vald. För gotlandskanin finns också **Hjälp mig välja**:
**Välj** i slutet sätter färgen, och **Stäng** lämnar färgen som den var. Guiden
väljer inte päls åt dig: svarar du **Ja** på frågan om pälsen påminner färgvalet dig om
att välja **Rex** vid **Päls**.

#### Blanketter

<!-- route: /stamboken/blanketter -->

Du hittar sidan under **Resurser** i menyn, om du har en besättning, eller är
genbanksansvarig eller systemansvarig. Där laddar du ner **Datormallen för
genbanksintyg** och **Tomt försäljningsbevis** som PDF. Varje nedladdning av datormallen
antecknas i Stambokens aktivitetslogg: vem, vilken blankett och när. I testmiljön på dess egen
adress går blanketterna inte att hämta.

#### Min profil

<!-- route: /stamboken/profil -->

Korten **Konto** (bild, namn, e-post, märken för dina roller, **Fullständigt namn**,
**Inloggning** och länken **Regler för ditt konto**),
**Medlemskap** (medlemsnummer, medlem sedan, huvudmedlem, din roll, besättningar),
**Kontaktuppgifter**, **Publicering i Koharen** (med en aktiv besättning), **Personer i medlemskapet**, **Notiser**,
**Intygens kontrollsida** och **Försäljningsbevis**. **Intygens kontrollsida** visas för
den som sköter en besättning, är genbanksansvarig eller administratör, eller redan visar sitt namn.
**Försäljningsbevis** visas för den som sköter en besättning, är genbanksansvarig eller
administratör.
Saknar kontot medlemspost visas **Konto**, texten "Du har ingen medlemspost
kopplad till ditt konto." och de kort som inte hör till medlemskapet. Se [Uppdatera din profil](#uppdatera-din-profil).

![Min profil](profil-desktop.png)

#### Mina inskick

<!-- route: /stamboken/inskick -->

Dina inskick, nyast först. Varje inskick visar "ärende" och numret, datum,
besättning, antal bilder och hur långt vi har kommit: **Mottaget**, **Under arbete**,
**Vi har frågat dig något**, **Klart**, **Delvis avfärdat**, **Avfärdat** eller **Avslutat**. När
inskicket är klart länkas kaninerna som lagts in. Ett foto som inte lades in har en egen rad,
till exempel "Intyg 2: Avfärdat." Har vi mejlat dig en fråga om inskicket, eller om något som
saknas, står mejlet under inskicket som **Vårt mejl**, med datum, och ditt svar som **Ditt svar**. Väntar vi på ditt svar står
det **Svara på vårt mejl, så kommer svaret till oss.** Medan inskicket är öppet kan du skriva
till oss under det: fyll i **Lägg till kommentar** och klicka **Skicka kommentar**.
Kommentaren är text, inga bilder, och står under inskicket som **Ditt svar**. Den som
har inskicket hos sig får en notis, och har ingen tagit det får genbanksansvariga den. Är inskicket klart eller avslutat finns ingen ruta.
Knappen **Ladda upp intyg** öppnar
[Ladda upp intyg](#ladda-upp-intyg). Har du inget inskick förklarar sidan vad den är
till för. Se [Ladda upp intyg](#ladda-upp-intyg).

#### Ladda upp intyg (skärmen)

<!-- route: /stamboken/inskick/ny -->

Rubriken **Ladda upp intyg** med en mening om vad sidan är till för, **Besättning** (med
genbankens namn när du har flera),
knappen **Ta foto eller välj filer**, som heter **Lägg till fler bilder** när en fil är
vald och har en rad under sig om att välja flera på en gång. Över listan står hur många
filer som är valda och att de skickas först när du klickar **Skicka**. Listan visar
en liten bild, **Bild 1**, **Bild 2** med filens namn under i grått (en PDF heter **PDF 1**) och **Ta bort** på samma rad. Därefter **Skriv av eller kommentera intyget (frivilligt)**, **Meddelande** och **Skicka**. Bilderna skickas en gång. Visas en
varning under en bild har inget sparats, **Skicka** byts mot **Skicka ändå**, och bilden har
knappen **Ta om**. Har du ingen
besättning säger sidan det. Se [Ladda upp intyg](#ladda-upp-intyg).

#### Årsrapport

<!-- route: /stamboken/arsrapport -->

Dina besättningars årsrapporter, också från rundor som har stängt, med **Inskickad** eller
**Inte inskickad** och sista dag. Finns bara en rapport, och har du ingen roll i en genbank,
kommer du direkt till den. Finns ingen rapport säger sidan det. När filmen om årsrapporten
finns leder länken **Se filmen: så gör du årsrapporten** till avsnittet nedan. Den står också
överst i rapporten.

#### Årsrapport för en besättning

<!-- route: /stamboken/arsrapport/[herd]/[year] -->

[Film: Förbered årsrapporten](https://gotlandskaninen.se/stamboken-online/manual#film-forbered-arsrapporten)

[Film: Så gör du årsrapporten](https://gotlandskaninen.se/stamboken-online/manual#film-sa-gor-du-arsrapporten)

[Film: Köpt kanin och kull på papper](https://gotlandskaninen.se/stamboken-online/manual#film-kopt-kanin-och-kull)

Rapporten för ett avelsår. Dina kaniner står redan i listan; för varje kanin väljer du
**Finns kvar** (med vikt, eller **Ej vägd** och en orsak, till exempel **Har ingen våg**, och om du
vill hull: mager, normal eller fet), **Död**
(med år och om kaninen slaktades; månad och dag är frivilliga) eller **Såld** (till en
besättning i genbanken, eller köparen utanför genbanken). Utanför genbanken frågar
dialogen **Fick köparen försäljningsbeviset?** (för en försäljning från 2027) med
**Ja**, **Nej, men köparen har e-post** och **Nej, och köparen har ingen e-post: såld
utanför genbanken**; före 2027 frågar den **Har köparen e-post?**. Med e-post skriver du
köparens namn, ort, postadress och e-post, och föreningen mejlar köparen. Utan bevis väljer
du från och med den 1 januari 2027 också **Varför saknas försäljningsbeviset?** (äldre intyg,
beviset skrevs aldrig eller annan orsak); en försäljning före 2027 får inte frågan. **Köparen ville inte lämna uppgifter** finns bara när du inte fyller i
köparens uppgifter. Har du 15
kaniner eller fler kan du söka med **Hitta en kanin**. Knapparna **Inte klara** (med antal), **Finns kvar**, **Döda**,
**Sålda**, **Köpta** och **Alla** visar en del av listan. På en dator är listan en tabell:
sökrutan, knapparna och hur många kaniner som är klara står kvar överst när du bläddrar, och
**Skicka årsrapporten** står längst ned. Har du fler än 30 kaniner finns
**Markera resten som finns kvar** när du har kommit till slutet av listan; vuxna kaniner
behöver ändå vikt eller **Ej vägd**. Under **Hälsa** svarar du **Inga sjukdomsfall eller
defekter** eller **Ja, fyll i**; skador på grund av olycksfall eller liknande behöver inte
redovisas. Är kaninlistan tom kan du ändå skicka in rapporten i tid.
Avslutar du besättningen kryssar du **Jag avslutar min besättning**; då behöver
kaninerna inget val. Är du huvudmedlem, och har medlemskapet ingen annan aktiv besättning,
väljer du också vad som händer med medlemskapet.
Vill du lämna föreningen, kryssar du också **Jag vill även avsluta mitt medlemskap**. Har
medlemskapet en annan aktiv besättning visas inte valet; meddela då genbanksansvarig.

Under listan kan delen **Äldre kaniner** stå. Där finns kaniner som står i din besättning
i Stamboken men inte har rapporterats sedan året före, och som är högst 8 år den 31
december. Stamboken vet inte om de lever. Uppdatera dem gärna med **Finns kvar**, **Död**
eller **Såld**, men du behöver inte: rapporten går att skicka ändå. **Död** och **Såld**
kan anges med ett tidigare år än rapportåret. Har du svarat av misstag, tryck **Ta bort
svaret**.

Ännu äldre kaniner finns inte i rapporten. Är du inloggad och har en Gotlandsbesättning står
**Har du gamla kaniner kvar i Stamboken? Se över dem under Min besättning** under listan. Länken öppnar listan i en ny flik, så
att det du har skrivit i rapporten ligger kvar. Läs mer under
[Se över gamla kaniner](#se-över-gamla-kaniner). En kanin som du har sparat som levande
där efter den 31 december står i rapporten med "Rapporterad som levande" och datumet, och
den behöver inget svar.

Under listan:

- Klicka **Lägg till en kanin som saknas**. Fältet **Kaninens nummer** söker på nummer eller namn
  medan du skriver. Välj kaninen eller skriv hela numret från intyget och klicka **Fortsätt**.
  - Står kaninen i en annan besättning visar dialogen vilken. Fyll i **Säljdatum** och klicka
    **Skicka begäran till** besättningen. Säljaren får frågan och du får ett mejl när köpet är
    avgjort. Har säljaren redan rapporterat försäljningen behöver du inte göra något mer.
    Se [Begära en kanin du har köpt](#begära-en-kanin-du-har-köpt).
  - Saknas kaninen i Stamboken och numret börjar med ditt besättningsnummer öppnas registreringen
    med individnumret ifyllt. Ta foto av intyget och fyll i uppgifterna. I kullväljaren under
    **Mor** står **(kullen är full)** eller **(saknar kullnummer)** vid kullar som inte går att välja.
    När du sparar registreras kaninen direkt och finns kvar även om du drar tillbaka rapporten.
  - Saknas kaninen i Stamboken och är född i en annan besättning laddar du upp ett foto av intyget.
    Ange **Säljarens besättning** (**Besättning i genbanken** eller **Utanför genbanken**) och
    **Säljdatum**. Klicka **Skicka till genbanksansvarig**.
  - Är kaninen registrerad som död, saknar den intyg eller har säljaren rapporterat en annan
    försäljning av den kan du också skicka en anmälan till genbanksansvarig.
- Under **Väntande kaniner** ser du kaniner du har köpt som ännu inte står i din besättning.
  Du kan välja **Finns kvar** eller **Död** redan nu eller skicka årsrapporten utan att svara för dem.
  När kaninen kommer in i besättningen fylls ditt sparade svar i på kaninens rad, där du kan granska det innan du skickar rapporten.
- **Köp du har begärt** – årets begäranden och var de står: väntar på svar från säljaren, hos
  genbanksansvarig, registrerad i din besättning, inte godkänd eller tillbakadragen.
- **Ärenden hos genbanksansvarig** – det som ligger i inkorgen för besättningen.
- **Kullar under** året – kullarna med **Kull**, **Född**, **Mor**, **Far**, **Födda** och
  **Levande vid 6 veckor**. **Lägg till kull** lägger till en kull. Finns redan en kull efter
  honan nära det datumet frågar dialogen "Är det samma kull?". En registrerad kull
  utan antal vid sex veckor står som "(preliminärt)" med knappen **Bekräfta
  antalet**. Knappen finns också när antalet födda saknas. Minst en kull krävs för stödet.
  När du lägger till en kull eller registrerar en kanin i årsrapporten söker **Mor** och **Far** på individnummer eller namn medan du skriver.
  Har du köpt en hona som ännu inte står i din besättning kan du välja henne som **Mor**
  och spara kullen. Den visas i samma tabell med etiketten **Väntar på köpet**. Du kan skicka
  årsrapporten medan kullen väntar. En kull räknas för stödet först när den är registrerad.
  Finns honan inte i Stamboken alls skickar du först in hennes intyg med **Lägg till en
  kanin som saknas**. Sedan står hon i listan över mödrar som "intyg inskickat, väntar på
  genbanksansvarig".
  Har du skrivit intyg på ungar i kullen klickar du på **Lämna en unges intyg** på kullens
  rad. Skriv ungens nummer, lägg till ett foto av intyget och välj om ungen fanns kvar eller
  var såld den 31 december. Är den såld kan du också skriva köparens besättning och
  säljdatum. Du behöver bara göra det en gång: när genbanksansvarig har registrerat ungen
  finns ditt svar på kaninens rad.
  Kullen syns också i den inskickade rapporten. Tryck på **Ändra** för att slutföra den.
  Blev något fel i en kull som väntar, ta bort den med **Ta bort** och lägg till den igen.
  När köpet är registrerat får du ett mejl och en notis om att kullen kan slutföras. Det gäller
  både när säljaren och när genbanksansvarig godkänner köpet. Kullen registreras inte av sig själv.
  När raden visar **Kan slutföras** klickar du på **Slutför kullen**. Mor, far,
  födelsedatum och antal är ifyllda. Kontrollera antalen och klicka på **Spara kullen**.
  Godkänns köpet efter att rundan har stängt registrerar du kullen under **Min besättning →
  Kullar och parningar** i stället. Den räknas då inte i årsrapporten.
  Om säljdatumet ligger efter födelsedagen kan beskedet till exempel lyda
  ”Modern stod inte i G9001 på födelsedagen 14 maj 2025. Säljdatumet behöver
  rättas, och genbanksansvarig har fått ett ärende om det.” Kullen finns kvar i rapporten.
  När datumet är rättat kan du slutföra den. Visar raden **Köpet är inte registrerat**
  kan du ta bort kullen eller skriva till genbanksansvarig.
  En äldre hane som inte står i listan över fäder hittar du genom att skriva hans fulla
  nummer i fältet **Far**. Saknas modern eller fadern ändå, klicka **Hittar du inte modern
  eller fadern?**. Där står hur du lägger till föräldern först, med **Lägg till en kanin
  som saknas** och numret från intyget. När du kommer tillbaka till kullen finns det du redan
  fyllt i kvar. Går inget av det, skriver du förälderns nummer, väljer
  varför och klickar **Skicka till genbanksansvarig**. Rapporten kan sedan skickas in utan
  kullen. En mor som är registrerad som död före kullens födelse kan inte väljas, och inte
  heller en far som dog mer än 38 dagar före. Stämmer inte dödsdatumet, skriv det till
  genbanksansvarig på samma sätt.
- **Sålda under** året – försäljningarna som finns i Stamboken.
- **Meddelande** – skriv till genbanksansvarig om du vill, under **Meddelande till
  genbanksansvarig (frivilligt)**. Det skickas med rapporten.

Är du inloggad och säljer en kanin innan besättningens rapport är skickad, registreras
försäljningen direkt. I dialogen fyller du i köparen, kryssar i rutan för att ta bort
kaninen från din besättning och klickar **Spara försäljningen**. Det gäller huvudmedlem,
familjemedlem och skötare. Inom 7 dagar kan du klicka **Ångra** vid försäljningen, om inget
annat har registrerats på kaninen efteråt. Efter sista dagen, när du ändrar en skickad rapport,
och för en kanin under **Äldre kaniner** eller en försäljning före rapportåret registreras
försäljningen först när du skickar. Rapporterar du via länken i inbjudan och säljer en kanin, väntar
försäljningen på genbanksansvarig.
Raden visar "Försäljningen väntar på genbanksansvarig. Kaninen står kvar hos dig tills
den är godkänd."

**Få hjälp** står under ingressen, och på kvittot när rapporten är skickad. Har du en fråga
om rapporten eller dina kaniner, klicka **Få hjälp**, skriv frågan och klicka **Skicka**. Frågan
blir ett ärende hos genbanksansvarig, som svarar dig via mejl. Du får ett kvitto med ärendets
nummer. Svara på kvittot om du vill lägga till något. Du kan skicka högst fem frågor för samma
rapport. Via länken i inbjudan går det så länge länken fungerar, till och med rundans slutdatum,
och där pekar sidans felmeddelanden på **Få hjälp** i stället för **Tyck till**. Är du inloggad
går det också efter slutdatumet.

**Dina uppgifter** står sist före Skicka. Är ditt konto kopplat till huvudmedlemmen i
besättningens medlemskap ser du adress, telefon, kontot för stödet (bara de fyra sista
siffrorna) och svaret om Koharen. Adress, telefon och Koharen sparas direkt i matrikeln,
också om du inte skickar rapporten. Ett nytt konto för stödet sparas med **Spara kontot**,
och du får ett mejl om det. **Byt e-postadress** skickar en kod till den nya adressen;
när adressen är bytt loggas du ut, så skicka rapporten först. Är du ägare eller skötare
men inte huvudmedlem står bara att huvudmedlemmen ändrar uppgifterna.

Via länken i inbjudan kan du ladda ner **Registerutdraget (PDF)** överst. Har du inte använt
sidan på två timmar kan du behöva öppna länken i mejlet igen. Använder andra samma dator eller
telefon stänger du sidan själv när du är klar. Uppdateras Stamboken medan du fyller i kan samma
rad som i [När Stamboken uppdateras](#när-stamboken-uppdateras) synas överst. Det du svarat om
kaninerna finns kvar när du klickat **Ladda om**, men köparens uppgifter och det du skrivit under
**Har något ändrats?** sparas inte i webbläsaren. Det gör inte heller svar som du inte har skickat
under **Kaniner som saknas på blanketten**. Det fyller du i en gång till. Avsnittet om dina
uppgifter heter **Har något ändrats?** där, och sidan visar inte uppgifterna. Knapparna **Ny adress eller telefon**, **Ny e-postadress**, **Nytt konto för
stödet** och **Svar om Koharen** öppnar tomma fält. Ett Nej om Koharen, eller färre
uppgifter i listan, gäller direkt. Allt annat gäller först när det bekräftats på sidan
som kvittomejlet länkar till, senast 14 dagar efter inskicket. Kvittomejlet har då ämnet
"Årsrapporten är inskickad, bekräfta dina ändringar" och går till medlemmens adress i
matrikeln, aldrig till en ny adress som inte har bekräftats. Sidan **Bekräfta dina
ändringar** visar varje ändring med nuvarande och nytt värde (kontot med fyra siffror).
**Bekräfta** sparar dem; kontot ändras bara om rutan **Jag bekräftar det nya kontot för
stödet.** är ikryssad. **Det var inte jag** stoppar ändringarna, och genbanksansvarig ser
det i statusen. En ny e-postadress gäller för inloggning efter sju dagar, och den gamla
adressen får ett meddelande. En ändring som inte bekräftats i tid står på kvittot med
"gällde till"; fyll i den igen med **Ändra**. Sist på kvittot, när inloggning med kod är
på, står **Skapa konto**: du loggar in med en kod som mejlas till din adress, och ett konto
skapas som är kopplat till ditt medlemskap.

Skicka in i tid även om något saknas – första inskicket räknas och du kan rätta
rapporten till och med rundans slutdatum.
Det du fyller i sparas medan du skriver. Är någon kanin inte klar när du klickar **Skicka
årsrapporten**, visar en röd ruta överst varje sådan kanin och vad som saknas, och raderna
blir röda i listan. Räknaren (till exempel "12 av 13 klara") tar inte med **Äldre kaniner**
och **Väntande kaniner**, så rutan säger hur många av kaninerna som står där. **Visa bara dem
som inte är klara** visar bara de raderna. Annars visar **Skicka årsrapporten** ett kvitto.
Flyttas en kanin medan du fyller i rapporten och du redan har svarat för den, står flytten på
raden. Klicka **Ta bort svaret**, så räknas kaninen via flytten. Är svaret redan inskickat
gäller det, och då går det inte att ändra. Står det **Ladda om sidan** vid en kanin har
Stamboken ändrats sedan du öppnade rapporten. Ladda om, så hämtas listan på nytt och dina
svar finns kvar. Köparens uppgifter sparas först när du skickar, så dem fyller du i igen.
Detsamma gäller ändringar i **Dina uppgifter** om du rapporterar via länken i inbjudan.
Har någon annan ändrat och skickat samma rapport medan du hade den öppen, visar sidan deras
rapport när du skickar, med texten **Rapporten har ändrats på en annan enhet**. Det du ändrade
är då inte skickat. Klicka **Ändra** och fyll i det igen.
Heter knappen **Fortsätt ändra** finns ett sparat utkast. Klicka på den och kontrollera svaren
innan du skickar.
Har du en besättning till som du inte har rapporterat för säger kvittot det och länkar dit.
Raden visas när du är inloggad, inte via länken i inbjudan.
Under **Villkor för stödet** förklaras varje ✗, med råd om hur du lägger till en kanin
eller kull när knappen **Ändra** finns.
Under **Det här rapporterades** står vad du rapporterade: **Finns kvar 31 december**,
**Döda**, **Sålda** (med läge), **Ej angivna på blanketten**, **Hälsa** och om besättningen
avslutas. Under **I Stamboken för** året står kullar och köp som de är i Stamboken nu. Därefter kan du **Ändra** och skicka ändringarna, eller klicka **Dra tillbaka** (det
går till och med det datum som står bredvid knappen). Rutan **Dra tillbaka rapporten**
säger vad som händer: kaninerna räknas inte som levande 31 december förrän du skickar
igen, försäljningar som väntar tas bort, och det du fyllt i finns kvar. Är du inloggad ångras
också försäljningar som registrerades när rapporten skickades; en försäljning som
genbanksansvarig har godkänt står kvar. Säger rutan
**Rapporten kan inte skickas** listar den vad som saknas.

**Från blankett.** Genbanksansvarig och genbankshjälpare matar in en pappersblankett
från ett ärende i inkorgen (**Mata in årsrapporten**). Har ärendet intyg som inte är inlagda
säger sidan "Registrera intygen i ärendet först." Sidan heter **Från blankett**,
med fotot av blanketten bredvid formuläret (under **Visa blanketten** på en smal skärm)
och samma formulär i pappersläge. Fyll i **Mottagen** och **Blankettens datum**, och
skriv varje kanins nummer efter besättningens prefix och tryck Enter. Tangent 1, 2 och 3
väljer **Finns kvar**, **Död** och **Såld**; Enter går vidare till nästa
fält och sist till nästa rad. Kaniner som inte står på blanketten ligger under **Kvar i
Stamboken men inte på blanketten**, där **Markera som ej angivna på blanketten** tar alla
på en gång. Flyttas en kanin som du redan har svarat för medan du matar in, står flytten på
raden. Klicka **Ta bort svaret**, så räknas kaninen via flytten. Står det **Ladda om sidan**
vid en kanin gör du det. Svaren för kaninerna finns kvar, men datumen, **Uppgifter på
blanketten** och köparens uppgifter fyller du i igen.
Under **Uppgifter på blanketten** skriver du in svaret om Koharen, e-post, telefon, adress och
nya kontouppgifter; de sparas direkt i matrikeln när du skickar, och sidan visar aldrig de
nuvarande värdena, bara de två sista siffrorna i kontot. Har medlemmen påbörjat rapporten
frågar sidan om du vill fortsätta på utkastet eller börja från blanketten. Är besättningen
redan rapporterad kan du **Arkivera blanketten** eller **Ändra rapporten** med en orsak.
Skickar någon annan rapporten medan du matar in blanketten kommer du till samma val. Klicka
**Ändra rapporten**, och välj sedan **Använd den lokala kopian** om det du fyllde i ska gälla.
Orsak krävs också när blanketten kommer efter sista dagen. **Skicka och nästa blankett**
öppnar nästa tillgängliga pappersblankett, eller inkorgen om det inte finns någon; kvittot stannar kvar när matrikeln ändrades eller när en
ändring hoppades över för att matrikeln ändrats efter blankettens datum.

#### Notiser

<!-- route: /stamboken/notiser -->

Dina notiser, nyast först; olästa står med fet stil. En notis blir läst när du klickar
på den. Vart den leder beror på vad den gäller:

- en notis om en kanin leder till kaninens sida;
- en notis om en försäljningsbegäran leder till **Min besättning**, och till kaninens sida när
  försäljningen är godkänd eller registrerad;
- en notis om köparens e-postadress leder till
  [Kontrollera köparens e-postadress](#kontrollera-köparens-e-postadress);
- en notis om att ditt inskick är klart leder till **Mina inskick**;
- en notis om att mejl från Stamboken nu går till adressen i matrikeln leder till
  **Kontaktuppgifter** under **Profil**, där du kan byta den;
- en notis om att en kull kan slutföras leder till **Årsrapport**, och efter rundan till
  **Kullar och parningar**;
- övriga notiser leder till ärendet i inkorgen.

**Markera alla som lästa** läser alla. Antalet olästa visas på knappen med ditt namn, vid **Notiser** i
kontomenyn och på menyknappen på mobilen, och vid **Inkorg** om du arbetar med inläsningen.

#### Kontrollera köparens e-postadress

<!-- route: /stamboken/notiser/koparadress/[number] -->

För genbanksansvariga. Sidan öppnas från en notis när en köpare utanför föreningen har
registrerats med en e-postadress som en annan köpare med ett annat namn redan har.
Försäljningen är sparad, men mejlen till köparen väntar tills du har kontrollerat
adressen. Kontrollera mot försäljningsbeviset. Rätta namnet eller adressen om något är
fel, eller bekräfta att adressen tillhör samma person vid båda köpen. Då skickas mejlen
till köparen. Säljaren får inget besked om detta.

#### Verifiera intyg

<!-- route: /stamboken/verifiera/[uuid] -->

Sidan som QR-koden på ett digitalt intyg leder till. Den kräver ingen inloggning och
visar ett av fem besked:

- **Äkta genbanksintyg** – intyget är utfärdat i Stamboken och signerat av föreningen.
  Kortet visar **Individnummer**, namn, **Ras**, **Intygsnummer**, **Datum** och
  **Intygas av**: namnet på den som utfärdade intyget om hen har valt det, annars
  "Uppfödaren" eller, när föreningen utfärdade det, "Föreningen Gotlandskaninen" med
  rollen. Varje byte av besättning står som **Såld** med månad och år, aldrig dag eller
  namn. Har kaninen fått ett nytt nummer sedan intyget utfärdades visar kortet det nya
  numret och raden **Tidigare nummer** med numret som står på intyget.
  **Visa kaninens sida i Stamboken →** kräver inloggning.
- **Äkta, men ersatt** – ett nyare intyg har utfärdats för kaninen. Be säljaren om
  den senaste versionen.
- **Äkta, men gäller inte längre** – intyget har ersatts av ett pappersintyg. Be
  säljaren om kaninens gällande intyg.
- **Intyget är återkallat.** – registreringen har ångrats. Sidan visar vilken dag.
- **Intyget hittades inte** – länken matchar inget intyg. Skanna igen eller kontakta
  föreningen med **Kontakta Föreningen Gotlandskaninen**.

![Verifierat intyg](verifiera-intyg-mobil.png)

#### Ta bort köparens uppgifter

<!-- route: /kopare/ta-bort -->

Har du sålt kaninen till någon utanför föreningen och skrivit köparens e-post får köparen
ett mejl från föreningen. Det säger vad föreningen sparar om köparen och har kaninens
intyg som bilaga, om kaninen har ett digitalt intyg. Mejlet har en länk till den här
sidan, som inte kräver inloggning.

Sidan säger "Vi tar bort ditt namn, din postadress eller ort och dina övriga
kontaktuppgifter. Det går inte att ångra." och har knappen **Ta bort mina uppgifter**.
Inget tas bort förrän köparen trycker på knappen. Försäljningen står kvar i kaninens
historik, utan köparen. Sedan visar sidan ett av tre besked:

- **Dina uppgifter är borttagna.**
- **Köparuppgifterna för den här försäljningen är redan borttagna.** – har köparen köpt
  fler kaniner använder hen länken i mejlet om den kaninen, eller skriver till
  `dataskydd@gotlandskaninen.se`.
- **Länken gäller inte längre.** – länken är fel eller ofullständig, eller sidan har
  laddats om. Köparen kan klicka på länken i mejlet igen eller skriva till
  `dataskydd@gotlandskaninen.se`.

Blir det fel på vägen står det "Något gick fel. Försök igen om en stund."

---

## Bilagor

### Felmeddelanden och vad de betyder

| Text                                                                                            | Var                                                  | Gör så här                                                                                                                                                                                                     |
| ----------------------------------------------------------------------------------------------- | ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sessionen har gått ut                                                                           | Överallt                                             | Klicka **Logga in igen**.                                                                                                                                                                                      |
| Det gick inte att logga ut. Du kan fortfarande vara inloggad. …                                 | Överallt                                             | Vänta en stund och klicka **Logga ut** igen. Lämna inte en delad dator innan du är utloggad.                                                                                                                   |
| Ditt konto finns inte i testmiljön ännu                                                         | Testmiljön                                           | Dina medlemsuppgifter är oftast nyare än kopian. Klicka **Byt till riktiga stamboken**. Finns inte knappen klickar du **Logga ut**. Mejla <stamboken@gotlandskaninen.se> om du vill komma in i testmiljön.     |
| Det gick inte att byta. Du är kvar i …                                                          | När du byter mellan testmiljön och riktiga stamboken | Klicka på knappen en gång till. Går det ändå inte, kontrollera att du har internet.                                                                                                                            |
| Du har bytt till … i en annan flik. …                                                           | Överst på sidan                                      | Klicka **Ladda om sidan** innan du fortsätter.                                                                                                                                                                 |
| Miljön har bytts. Ladda om sidan.                                                               | När du sparar, skickar eller provparar               | Du har bytt mellan testmiljön och riktiga stamboken i en annan flik. Inget sparades. Ladda om sidan.                                                                                                           |
| Stamboken har uppdaterats, och det senaste du gjorde sparades inte. …                           | Överallt                                             | Se [När Stamboken uppdateras](#när-stamboken-uppdateras).                                                                                                                                                      |
| Du har inte behörighet                                                                          | Parning, kull                                        | Du äger inte besättningen. Kontakta genbanksansvarig.                                                                                                                                                          |
| Parningen är redan registrerad                                                                  | Ny parning                                           | Samma par och datum finns redan.                                                                                                                                                                               |
| Parningen … är redan registrerad i besättning … (eller i en annan besättning)                   | Ny parning, ny kull                                  | Besättningen som sålde honan har registrerat parningen. Föddes kullen innan honan flyttade är det den besättningen som registrerar den.                                                                        |
| Honan har en parning … utan registrerad födsel                                                  | Ny parning, ny kull                                  | Kontrollera datumen. Kom kullen från den parningen, registrera födseln på den. Blev parningen ingen kull, ta bort den. Står det en besättning efter datumet är det den besättningen som kan ta bort parningen. |
| Honan har en kull som föddes …, efter parningen …                                               | Registrera födsel                                    | Honan födde en annan kull mellan parningen och den här födseln. Kontrollera datumen.                                                                                                                           |
| Kullen som föddes … har parningen …, före den här kullens födsel …                              | Ny kull                                              | Den senare kullen registrerades först och fick ett uppskattat parningsdatum. Ändra det datumet på den kullen under **Kullar och parningar**, sedan går den tidigare kullen att registrera.                     |
| Honan var dräktig från parningen … tills kullen föddes …                                        | Ny parning                                           | Parningen ligger inom en tidigare dräktighet. Tidigast samma dag som kullen föddes.                                                                                                                            |
| Kullar av samma hona måste födas med minst 26 dagars mellanrum                                  | Ny kull, Registrera födsel                           | Kontrollera födelsedatumet. Två kullar kan inte födas närmare än en dräktighet (26 dagar).                                                                                                                     |
| Födseln är redan registrerad                                                                    | Registrera födsel                                    | Kullen finns redan på kortet.                                                                                                                                                                                  |
| Modern stod inte i … på födelsedagen …                                                          | Ny kull, Registrera födsel, ny kanin                 | Har du köpt honan: registrera först köpet, med rätt datum. Kullen hör till den besättning där hon stod när ungarna föddes, så har du sålt honan registrerar köparen kullen.                                    |
| Stamboken vet inte var modern stod på födelsedagen …                                            | Ny kull, Registrera födsel, ny kanin                 | En gammal flytt saknar besättning. Kontakta genbanksansvarig.                                                                                                                                                  |
| Datumet får inte vara tidigare än …                                                             | Sälj eller flytta                                    | Kaninen är yngre än 43 dagar eller såldes nyligen.                                                                                                                                                             |
| Kaninen är registrerad som död … Säljdatumet kan inte vara senare.                              | Årsrapport                                           | Kaninen dog enligt Stamboken före säljdagen. Välj ett tidigare säljdatum. Är dödsdatumet fel rättas det först: **Ångra dödsrapportering** på kaninens sida, eller be genbanksansvarig.                         |
| Stamboken visar att kaninen levde … Dödsdatumet kan inte vara tidigare.                         | Rapportera död, Årsrapport                           | Kaninen köptes, fick en kull eller årsrapporterades efter dagen du skrev. Kontrollera datumet, eller kontakta genbanksansvarig om uppgiften i Stamboken är fel.                                                |
| Årsrapporten säger att kaninen finns kvar 31 december … Har den dött, ändra det i årsrapporten. | Rapportera död                                       | Årsrapporten är skickad med svaret att kaninen finns kvar. Öppna den, välj **Ändra** och svara **Död** för kaninen.                                                                                            |
| Försäljningen registrerades för mer än 7 dagar sedan                                            | Ångra försäljning                                    | Kontakta genbanksansvarig.                                                                                                                                                                                     |
| Texten innehåller en e-postadress eller ett telefonnummer                                       | Ångra, korrigera                                     | Ta bort personuppgiften ur anledningen.                                                                                                                                                                        |
| Kunde inte ladda kaniner. Försök igen senare.                                                   | Alla kaniner                                         | Tillfälligt fel; ladda om sidan.                                                                                                                                                                               |
| Du har inte behörighet att se genetiken för den här genbanken.                                  | Genetik                                              | Du är inte genbanksansvarig för vald genbank.                                                                                                                                                                  |
| Beräkningen gick inte att hämta. Försök igen om en stund.                                       | Genetik                                              | Tillfälligt fel; klicka **Försök igen** eller ladda om sidan om en stund.                                                                                                                                      |
| Du är utloggad. Logga in igen för att se beräkningen.                                           | Genetik                                              | Logga in igen.                                                                                                                                                                                                 |
| Kullarnas genomsnitt gick inte att hämta. Försök igen om en stund.                              | Genetik, Inavelsgränser                              | Tillfälligt fel. Gränserna går ändå att ändra. Klicka **Försök igen** om en stund.                                                                                                                             |
| Utred närmare upp till kan inte vara lägre än Bra upp till.                                     | Genetik, Inavelsgränser                              | Den andra gränsen är lägre än den första. Inget är sparat. Höj den andra eller lämna den tom.                                                                                                                  |
| Gränserna har ändrats sedan sidan öppnades. Ladda om sidan och försök igen.                     | Genetik, Inavelsgränser                              | Någon annan ändrade gränserna medan du hade sidan öppen. Inget är sparat. Ladda om sidan och se de nya gränserna innan du ändrar.                                                                              |
| Skriv inte telefonnummer, e-post, individnummer eller besättningsnummer i texten. …             | Annons                                               | Ta bort numret eller adressen ur texten. Telefon och e-post visar du med kryssen.                                                                                                                              |
| Välj en ort. / Orten finns inte i listan. Välj en ort i listan.                                 | Annons                                               | Skriv orten eller postnumret och välj i listan.                                                                                                                                                                |
| Välj vem du vill sälja till.                                                                    | Annons                                               | Välj ett av de tre alternativen.                                                                                                                                                                               |
| … saknar intyg. Bara kaniner med intyg får annonseras.                                          | Annons                                               | Klicka på **Utfärda digitalt intyg** på kaninens sida, eller ta bort kaninen ur annonsen. Finns inte knappen hjälper genbanksansvarig dig.                                                                     |
| Skriv priset i hela kronor, högst 100 000.                                                      | Annons                                               | Skriv bara siffror, utan ören.                                                                                                                                                                                 |
| Vi har ingen e-postadress till dig. Kryssa i att telefonnumret ska visas. …                     | Annons                                               | Kryssa i **Mitt telefonnummer**, eller lägg in din e-post i **Min profil**.                                                                                                                                    |
| … finns redan i en annan annons. Ta bort den ur en av annonserna.                               | Annons                                               | Ta bort kaninen som texten nämner ur en av annonserna.                                                                                                                                                         |
| Du är utloggad. Det du har skrivit finns kvar. Logga in igen.                                   | Annons                                               | Klicka **Logga in**. Du kommer tillbaka till samma sida.                                                                                                                                                       |
| Texten får vara högst 2 000 tecken.                                                             | Annons                                               | Korta texten.                                                                                                                                                                                                  |
| Bilden kunde inte visas här, men den kan synas i annonsen.                                      | Förhandsgranskningen                                 | Ingen åtgärd. Kontrollera bilden i annonsen när du har publicerat.                                                                                                                                             |
| Skriv vad som är fel.                                                                           | Anmäl annonsen                                       | Skriv i fältet **Vad är fel?**.                                                                                                                                                                                |
| Koden gäller inte längre. Skicka meddelandet igen.                                              | Kontakta säljaren                                    | Skicka meddelandet igen. Du får en ny kod.                                                                                                                                                                     |
| Annonsen har ingen kanin som kan säljas. Välj en kanin.                                         | Annons                                               | Kaninen är såld eller död. Välj en annan.                                                                                                                                                                      |
| Du kan bara välja levande kaniner som finns i din besättning.                                   | Annons                                               | Kontrollera att kaninen lever och står i din besättning.                                                                                                                                                       |
| Du har inte längre rätt till besättningen. Du kan bara ta bort annonsen.                        | Annons                                               | Ta bort annonsen, eller be besättningens ägare om åtkomst.                                                                                                                                                     |
| Numret gäller en annan kanin sedan sidan laddades. Ladda om sidan.                              | Annons                                               | Ladda om sidan.                                                                                                                                                                                                |
| Annonsen har ändrats sedan du öppnade den. Ladda om sidan och försök igen.                      | Annons                                               | Ladda om sidan.                                                                                                                                                                                                |
| Annonsen eller kaninen ändras av någon annan just nu. Försök igen om en stund.                  | Annons                                               | Vänta en stund och försök igen.                                                                                                                                                                                |
| Ett mejl om annonsen skickas just nu. Försök igen om en stund.                                  | Ta bort annons                                       | Vänta en stund och försök igen.                                                                                                                                                                                |
| Annonsen är borttagen. Gör en ny annons.                                                        | Annons                                               | Börja om på kaninens sida.                                                                                                                                                                                     |
| Koden stämmer inte. Läs i mejlet och försök igen.                                               | Kontakta säljaren                                    | Skriv de åtta siffrorna ur det senaste mejlet.                                                                                                                                                                 |
| Koden gäller inte längre. Klicka på Skicka koden igen för att få en ny.                         | Kontakta säljaren                                    | Klicka **Skicka koden igen**.                                                                                                                                                                                  |
| Du har redan skickat tre meddelanden om den här annonsen.                                       | Kontakta säljaren                                    | Vänta på säljarens svar.                                                                                                                                                                                       |
| Det har gjorts för många försök. Försök igen senare.                                            | Kontakta säljaren                                    | Vänta till senare, till exempel nästa dag.                                                                                                                                                                     |

### Kontakt

Frågor om ditt konto, inloggning och roller: <stamboken@gotlandskaninen.se>.
Frågor om registrering, färger och intyg: din genbanksansvarig.

### Handböcker

Den som sköter Stamboken för föreningen har två handböcker inne i Stamboken. De syns
bara för dem som behöver dem:

- **Handbok för genbanksansvariga och administratörer** med inkorgen, rättelser,
  genetiksidan och adminpanelen. Den öppnas från **Administrera** → **Handbok** och
  syns för genbanksansvariga, genbankshjälpare och administratörer.
- **Guide för matrikeln** i medlemsregistret, för matrikeladministratörer och
  administratörer.

### Vad är på gång?

Vad föreningen arbetar med i Stamboken syns på
[projekttavlan för Stamboken](https://github.com/orgs/gotlandskaninen/projects/1/views/3) på GitHub, i kolumnerna
**Att göra**, **Pågår** och **Klart**. Kort med ett hänglås hör till föreningens interna
arbete och går inte att öppna.

Fel och önskemål lämnar du med **Tyck till** i Stamboken, se [Tyck till](#tyck-till).
Väljer du **Alla** läggs texten ut öppet som ett ärende (issue) i
[gotlandskaninen/stamboken](https://github.com/gotlandskaninen/stamboken/issues) på GitHub,
och då syns den på projekttavlan. Väljer du **Bara föreningen** läser bara föreningen den.
Du kan också mejla <stamboken@gotlandskaninen.se>. Allt på GitHub är offentligt, så skriv
inga personuppgifter där: inga namn, adresser eller besättningsnummer.

### Om manualen

Manualen beskriver gränssnittet som det ser ut i källkoden; varje sida i Stamboken har
ett avsnitt här, och ett skript i kodrepot stoppar ändringar som lägger till en sida
utan avsnitt. Stegen i [Registrera en kull](#registrera-en-kull), [Registrera en unge
och utfärda intyg](#registrera-en-unge-och-utfärda-intyg) och [Sälja eller flytta en
kanin](#sälja-eller-flytta-en-kanin) körs som automatiska tester mot en testdatabas.
Längst ned på varje sida i Stamboken står **Version** och numret på den version du
använder; länken leder till versionens beskrivning på GitHub.
Hur skärmbilder och tester uppdateras står i
[docs/manual/README.md](https://github.com/gotlandskaninen/stamboken/blob/main/docs/manual/README.md)
i kodrepot på GitHub.
