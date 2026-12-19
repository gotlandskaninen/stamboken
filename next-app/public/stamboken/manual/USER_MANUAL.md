# Användarmanual – Stamboken Online

> **Gäller:** nya Stamboken på föreningens webbplats.
> **Senast kontrollerad mot gränssnittet:** 2026-11-28.
> Skärmbilderna är tagna i en lokal testmiljö med påhittade kaniner och besättningar.

Är du ny i Stamboken, börja med sidan [Kom igång](https://gotlandskaninen.se/stamboken-online/kom-igang).
Manualen är indelad efter roll. Läs del 0 först och sedan den del som gäller dig.
Varje del börjar med **Så gör du** (numrerade steg med knapparnas namn som de står
på skärmen) och slutar med **Skärmarna** (vad varje sida innehåller).

## Innehåll

- [Del 0 – Komma igång](#del-0--komma-igång)
  - [Logga in](#logga-in)
  - [Hitta i Stamboken](#hitta-i-stamboken), [Visa runt](#visa-runt), [Tyck till](#tyck-till)
  - [Testmiljön och riktiga stamboken](#testmiljön-och-riktiga-stamboken)
  - [Ordlista](#ordlista)
- [Del 1 – Uppfödare](#del-1--uppfödare)
  - Så gör du: [parning](#registrera-en-parning), [kull](#registrera-en-kull), [årets första kull](#är-det-årets-första-kull),
    [kullistan](#föra-kullistan), [registrera unge och utfärda intyg](#registrera-en-unge-och-utfärda-intyg),
    [ångra eller rätta en registrering](#ångra-eller-rätta-en-registrering),
    [kanin utan kull](#lägga-till-en-kanin-utan-registrerad-kull), [pappersintygets nummer](#när-pappret-och-stamboken-har-olika-individnummer),
    [kullnummer](#när-kullnumren-inte-stämmer), [foto](#ladda-upp-ett-foto), [pappersintyget för en kanin](#ladda-upp-pappersintyget-för-en-kanin-i-stamboken), [ladda upp intyg](#ladda-upp-intyg),
    [redigera](#redigera-en-kanin), [död](#rapportera-en-kanin-som-död),
    [sälja](#sälja-eller-flytta-en-kanin), [begära en köpt kanin](#begära-en-kanin-du-har-köpt), [provpara](#provpara),
    [besättningsuppgifter](#uppdatera-besättningsuppgifter), [profil](#uppdatera-din-profil),
    [familjemedlem eller skötare](#lägg-till-en-familjemedlem-eller-skötare)
  - Skärmarna: [Min besättning](#min-besättning), [Kaninens sida](#kaninens-sida),
    [Alla kaniner](#alla-kaniner), [Provparning](#provparning), [Färgatlas](#färgatlas), [Min profil](#min-profil),
    [Mina inskick](#mina-inskick), [Ladda upp intyg](#ladda-upp-intyg-skärmen),
    [Årsrapport](#årsrapport), [Årsrapport för en besättning](#årsrapport-för-en-besättning),
    [Status för årsrapporten](#status-för-årsrapporten), [Notiser](#notiser),
    [Kontrollera köparens e-postadress](#kontrollera-köparens-e-postadress),
    [Verifiera intyg](#verifiera-intyg), [Ta bort köparens uppgifter](#ta-bort-köparens-uppgifter)
- [Del 2 – Genbanksansvarig](#del-2--genbanksansvarig)
  - Så gör du: [rätta en kanin](#rätta-en-kanin-i-en-annan-besättning),
    [registrera en kanin](#registrera-en-kanin-i-en-annan-besättning),
    [ångra eller rätta som genbanksansvarig eller handläggare](#ångra-eller-rätta-som-genbanksansvarig-eller-handläggare),
    [rätta historiken](#rätta-besättningshistoriken), [ändringshistorik](#läsa-och-ångra-i-ändringshistoriken),
    [kullnummer](#numrera-om-kullar-med-registrerade-kaniner), [genetik](#använda-genetiksidan),
    [besättningar](#skapa-och-redigera-besättningar-i-din-genbank), [inkorgen](#arbeta-i-inkorgen)
  - Skärmarna: [Genetik](#genetik), [Registrera kanin](#registrera-kanin), [Adminpanelen för genbanksansvarig](#adminpanelen-för-genbanksansvarig),
    [Inkorg](#inkorg), [Inkorg – ärende](#inkorg--ärende)
- [Del 3 – Administratör](#del-3--administratör)
  - Så gör du: [hitta användare](#hitta-en-användare), [roller](#ge-eller-ta-bort-en-roll),
    [lösenord](#återställa-ett-lösenord), [åtkomst](#ge-tillgång-till-riktiga-stamboken),
    [inaktivera](#inaktivera-eller-aktivera-ett-konto), [radera](#radera-kontots-uppgifter),
    [ny besättning](#skapa-en-besättning),
    [ägare](#byta-ägare-på-en-besättning),
    [avsluta medlemskap](#avsluta-ett-medlemskap), [genbanksansvarig](#utse-genbanksansvarig),
    [aktivitetslogg](#söka-i-aktivitetsloggen), [massutloggning](#logga-ut-alla-användare)
  - Skärmarna: [Adminpanel](#adminpanel), [Användare](#användare), [Användare – redigera](#användare--redigera),
    [Besättningar](#besättningar), [Besättning – redigera](#besättning--redigera), [Ny besättning](#ny-besättning),
    [Genbanker](#genbanker), [Genbank – redigera](#genbank--redigera), [Utskick](#utskick), [System](#system),
    [Aktiva användare](#aktiva-användare), [Aktivitetslogg](#aktivitetslogg),
    [Demosynkronisering](#demosynkronisering), [Anropsgränser](#anropsgränser)
- [Bilagor](#bilagor): [felmeddelanden](#felmeddelanden-och-vad-de-betyder), [kontakt](#kontakt),
  [vad är på gång](#vad-är-på-gång), [om manualen](#om-manualen)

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

| Text | Betyder |
| --- | --- |
| Koden kunde inte godkännas. … | Fel siffror, koden är äldre än tio minuter, eller du använder en annan webbläsare än den där du bad om koden. |
| Länken fungerar bara i webbläsaren där du bad om koden. … | Skriv koden på inloggningssidan i stället, eller be om en ny. |
| Ett annat konto är inloggat i den här webbläsaren. Vill du byta konto? | Klicka **Byt konto och logga in**, eller gå tillbaka med **Till inloggningen**. |
| Tiden för att skapa kontot har gått ut. … | Mer än 15 minuter har gått sedan koden. Be om en ny kod. |
| Reglerna har uppdaterats. … | Reglerna ändrades medan du läste. Läs dem igen och kryssa i rutan. |
| Det finns redan ett konto som kan vara ditt. … | Logga in med det kontot, eller mejla <stamboken@gotlandskaninen.se>. |
| Tjänsten är tillfälligt otillgänglig. Försök igen senare. | Tillfälligt fel i tjänsten. |
| Felaktigt användarnamn eller lösenord | Kontrollera stavning och versaler. Är du genbanksansvarig, genbankshjälpare, matrikeladministratör eller administratör fungerar bara föreningskontot. |
| För många inloggningsförsök. Vänta en minut och försök igen. | Fem försök per minut är gränsen. |
| Inloggning misslyckades. Försök igen senare. | Tillfälligt fel i tjänsten. |
| Endast @gotlandskaninen.se-konton kan användas för Google-inloggning. … | Du valde ett privat Google-konto. Välj föreningskontot. |
| Ditt föreningskonto är inte kopplat till Stamboken än. Kontakta administratören. | Föreningskontot finns men har inget konto i Stamboken. Mejla <stamboken@gotlandskaninen.se>. |

### Hitta i Stamboken

Högst upp finns menyn med länkarna **Min besättning**, **Alla kaniner**, **Genetik**,
**Provparning** och **Årsrapport**. Arbetar du med inläsningen av intyg finns också
**Inkorg**. Under **Resurser** finns **Färgatlas** och **Avelsråd**. Har du en roll i
föreningen finns **Administrera**, med **Registrera kanin** (om du arbetar i inkorgen),
**Adminpanel** (om du har rollen) och **Medlemsansökningar**, **Matrikel** och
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
en kort text. De flesta steg har också en länk **Läs mer** hit till manualen, eller till
guiden för matrikeln. Du startar rundturen med **Visa runt** i kontomenyn (på mobilen i menyn), eller i rutan
"Kom igång med din besättning" på Min besättning.

- **Nästa** och **Tillbaka** flyttar mellan stegen.
- **Klar** på sista steget, krysset **Stäng rundturen** eller Esc avslutar.
- Rundturen visar bara det som finns på sidan. Starta den på Min besättning för att se
  flikarna, och på en kanins sida för att se foto och intyg.

Första gången du kommer till din startsida (Min besättning, eller utan besättning
Adminpanelen eller Alla kaniner) frågar Stamboken om du vill se rundturen.
Svarar du **Nej tack**, eller har du redan sett rundturen, frågar den inte igen. Valet
sparas i webbläsaren.

#### Tyck till

Fungerar något inte, eller saknar du något? Klicka **Tyck till**. Fliken **Tyck till**
sitter på högra kanten av varje sida. Samma val finns i kontomenyn, i mobilens meny
och längst ned på sidan.

Du kan tycka till även när en ruta är öppen, till exempel **Lägg till kanin**. I
mobilen finns **Tyck till** då på en egen rad längst ned i rutan. Det du har skrivit i
rutan finns kvar när du stänger Tyck till.

1. Välj under **Vad gäller det?**: **Något fungerar inte** eller **Jag önskar något**.
2. Skriv i rutan **Beskriv med egna ord**.
3. Vill du visa vad du menar: klicka **Peka på sidan**, tryck på det som är fel och
   klicka **Använd**. Då tar Stamboken en bild av sidan, eller av rutan om en är öppen.
   Det du har skrivit i fälten syns inte i bilden: där står bara "ifyllt". Köparens namn
   och adress i rutorna för köp och försäljning syns inte heller. Annan text på sidan kan
   synas, så titta på bilden innan du skickar. Vill du visa vad du skrev, skriv det i
   texten. Med **Bifoga bild** lägger du till en egen bild. Du kan skicka högst fyra bilder. Bilderna mejlas
   bara till föreningen och läggs aldrig ut öppet.
4. Välj under **Vem får läsa det du skriver?**:
   - **Bara föreningen** – de som utvecklar Stamboken läser den.
   - **Alla** – texten läggs ut öppet på GitHub, utan ditt namn. Skriv inte andras
     namn eller individnummer.
5. Vill du ha svar: kryssa i **Skicka med mina kontaktuppgifter, jag vill ha svar**.
   Föreningen svarar då till adressen på ditt konto.
6. Klicka **Skicka**. Rutan "Tack! Vi har fått din synpunkt." visas. Valde du **Alla**
   finns där en länk till texten på GitHub.

Är du inte inloggad finns inget val om vem som får läsa. Det du skriver går bara till
föreningen. Skriv **Din e-postadress**, så att föreningen kan svara dig.

### Testmiljön och riktiga stamboken

Stamboken finns i två utgåvor med samma utseende:

- **Riktiga stamboken** – det som gäller. Allt du sparar syns för alla.
- **Testmiljön** – en kopia där du kan öva. Skrivs över varje natt med riktiga
  stambokens innehåll, så inget du gör där finns kvar nästa dag. En gul rad högst upp,
  "TESTMILJÖ – här kan du öva fritt. Allt återställs varje natt.", visar att du är där.

När du loggar in hamnar du i riktiga stamboken. Vill du prova något utan att
ändra på riktigt byter du till testmiljön i kontomenyn (på mobilen i menyn): **Byt till testmiljön**,
bekräfta med **Ja, byt till testmiljön**. Där kan du klicka runt fritt. Samma väg
tillbaka: **Byt till riktiga stamboken**.

Testmiljön har en egen adress, sb.gotlandskaninen.se. Där hamnar du alltid i
testmiljön, och **Byt till riktiga stamboken** tar dig till gotlandskaninen.se.

Ett nytt konto läggs in i testmiljön automatiskt första gången du går dit, med läsrätt och
din koppling till medlemskapet som i riktiga stamboken, men utan andra roller. Är dina medlemsuppgifter nyare än testmiljöns kopia går
det inte, och sidan "Ditt konto finns inte i testmiljön ännu" visas. Kontakta då
<stamboken@gotlandskaninen.se>.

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

**Aktiv kanin** – registrerad, levande och årsrapporterad de senaste 13 månaderna i en
aktiv besättning. Har kaninen fått sitt första intyg i Stamboken, på papper eller
digitalt, under samma 13 månader räknas den också som aktiv. **Inaktiv** – allt annat som inte är dött.

**Årsrapport** – den årliga bekräftelsen att kaninen finns kvar hos dig. När föreningen
öppnar en runda gör du den under **Årsrapport** i menyn, se [Årsrapport](#årsrapport),
eller på pappersblanketten.
Menyvalet **Årsrapportera** på kaninens sida är grått och visar "Kommer snart".

**Päls** – **Normal** eller **Rex**. Du väljer päls när du registrerar en kanin, och
**Normal** är förvalt. **Hårlag** (i registreringen **Avvikande hårlag**) är ett eget
fritextfält och används inte för valet.

**Uppfödare** (besättningsägare), **genbanksansvarig** och **administratör** – rollerna
som manualens tre delar handlar om. Dessutom kan ett konto ha **läsrätt** till en genbank
och se allt i den utan att ändra. Det finns också **skötare**, som får sköta en annan
medlems besättning och då gör samma sak som ägaren i del 1, utom att ändra medlemskapets
uppgifter, och **matrikeladministratör**, som hanterar medlemsregistret.
Matrikeladministratören har en egen guide inne i medlemsregistret (**Guide** överst på
sidorna), som bara syns för den rollen.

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

Får du "Parningen är redan registrerad" finns samma par med samma datum redan.
"Honan har en parning … utan registrerad födsel" betyder att honan har en annan parning
vars dräktighet överlappar; registrera födseln på den eller ta bort den först. "Honan var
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
besättning, och parningen flyttas dit när födseln registreras.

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

Kullnumren följer födelsedatumen under året: den första kullen är kull 1, den andra kull
2. Registrerar du augustikullen först vet Stamboken inte om det fötts kullar tidigare i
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
Har kullen registrerade kaniner ändras mor och far inte här: be genbanksansvarig rätta kullen.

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
  **Redigera unge** finns **Namn/märkning**, **Kön** (Okänt, Hona, Hane),
  **Färg (observerad)**, **Anteckningar** och **Öde**. Klicka **Spara**.
- **Markera öde**: öppna pennan och välj **Öde** i dialogen **Redigera unge**. Valen är
  **Obestämd**, **Behålls oreg.**, **Såld utan intyg** (såld som sällskapsdjur utan
  intyg, kan inte registreras senare), **Slaktad** och **Död**. Ungar med Slaktad eller
  Död kan inte registreras. Listan visar ödet som text.
- **Individnumret hör till raden.** Det slutar med radens nummer: rad 4 får …4. Numret
  ligger fast när ungen är registrerad. En unge med ett annat öde än Obestämd
  registreras inte, och dess nummer står överstruket med "används inte". Det blir då
  ett hål i numreringen, och det går bra.
- **Ändra ordning**: dra i handtaget ⋮⋮. En unge som flyttas till en annan rad byter
  individnummer. Har ungen redan uppgifter (namn, kön, färg eller anteckning) frågar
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
sex veckor, men bara när något saknas: antalet levande vid 6 veckor är inte ifyllt eller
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
     rubriken Stambokens individnummer. Är de olika, se
     [När pappret och Stamboken har olika individnummer](#när-pappret-och-stamboken-har-olika-individnummer).
     Fotografera också pappersintyget med **Ta foto av intyget** (eller **Välj en fil**)
     och bocka i **Uppgifterna jag har fyllt i stämmer med pappersintyget**; utan
     foto och bock kan du inte registrera. Står något fel på intyget eller i Stamboken,
     till exempel farfar, skriver du i **Stämmer något inte?** vad som är fel och vad som
     är rätt. Genbanksansvarig kontrollerar intyget mot fotot, läser det du skrev, och
     kopian visas på kaninen när kontrollen är gjord. Kan du inte
     fotografera intyget skickar du det med post.
5. Saknar kullen uppgift om antal levande vid sex veckor visas fältet **Levande i
   kullen efter 6 veckor**, och saknas antal födda visas **Antal födda**. Fyll i dem;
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
står då kvar som intygare, se [Redigera en kanin](#redigera-en-kanin).

Intyget går att verifiera av vem som helst genom QR-koden på PDF:en, se
[Verifiera intyg](#verifiera-intyg).

Meddelanden som stoppar registreringen:

| Text | Betyder |
| --- | --- |
| Kan registreras om N dag(ar) | Kullen är yngre än 42 dagar. |
| Fyll i hur många kaniner som var levande efter 6 veckor innan du kan utfärda intyg. | Fyll i fältet i steg 5 eller **Antal vid 6 veckor** på kullen. |
| Kullen har fler levande ungar i listan än antalet levande vid 6 veckor… | Markera de ungar som dog med öde **Död** först. Knappen **Välj kaniner att markera som döda** hjälper till. |
| Endast N intyg kan utfärdas i denna kull | Antalet intyg begränsas av antalet levande vid sex veckor. |
| Kullen är full — max 9 kaniner per kull. | Fler ungar än nio kan inte registreras i samma kull. |
| Intyget kunde inte skapas: … | Kaninen är registrerad men intyget misslyckades. Försök igen senare eller kontakta genbanksansvarig. |

![Registrera kanin](registrera-kanin-mobil.png)

### Ångra eller rätta en registrering

Huvudmedlemmen, familjemedlemmar och skötare i besättningen kan ångra och rätta
inom sju dagar från den första registreringen. En rättelse startar ingen ny period.
Knapparna finns på kvittot direkt efter registreringen. På kaninens sida finns de
under **Registreringen**, där du också ser sista dagen. I menyn med tre prickar
på samma sida heter valen **Ångra registreringen** och **Rätta registreringen**.

- **Rätta** när du vill ändra något på samma kanin. Formuläret är redan
  ifyllt. Under **Fler uppgifter** kan du ange färganteckning, ögonfärg, klofärg,
  bukfärg och avvikande hårlag. Fälten visas direkt om något av dem är ifyllt.
  Rättar du bara uppgifter om kaninen behåller den sitt nummer. Under **Kull och rad**
  ser du den nuvarande kullen, raden och numret. Ligger kaninen på fel rad, välj
  **Byt rad eller kull** och sedan rätt rad under **Rad i kullistan**. Hör kaninen
  till en annan kull, välj först rätt **Kull**. Vid bytet ser du föräldrarna, födelsedatumet
  och det nya numret. Kaninens uppgifter följer med, liksom foton och anteckningar.
  Vid kullar som inte går att välja står **(kullen är full)** eller **(saknar kullnummer)**.
  Under **Kullens tal (gäller alla ungar i kullen)** ser du antal födda och levande
  efter sex veckor. Är intygskvoten full eller saknas antalet levande, visar texten
  vid **Kull** vilken kull det gäller. Du kan rätta antalet under **Kullar och
  parningar**, **Redigera**. När numret ändras står **Numret blir …** vid **Spara
  rättelsen**. Har kaninen ett digitalt intyg står där också **Intyget ersätts.**
  Klicka **Spara rättelsen** när uppgifterna stämmer.
- **Ångra** när kaninen ska tas bort ur stamboken. Läs vad som händer och bekräfta
  med **Ångra**. Individnumret blir ledigt. Raden i kullistan står kvar på samma
  plats och går att registrera igen med samma nummer. Ett digitalt intyg återkallas.
  Har kaninen pappersintyg kan du använda pappersintygets nummer igen.

En kull som fanns före registreringen står kvar. Skapades kullen vid registreringen
tas den bort om den är tom och oförändrad. Finns det andra kaniner, rader i kullistan
eller en ny födelseanteckning står kullen kvar. Om registreringen lade till födseln
på en parning blir parningen öppen igen när kullen är tom och födseln är oförändrad.
Saknas rätt kull, välj **Ångra** och registrera sedan kaninen med rätt föräldrar och
födelsedatum.

En försäljning, en inskickad årsrapport eller en kull där kaninen är förälder kan
spärra både ångra och rättelse. Spärren gäller också genbanksansvarig.
För registreringar från gamla appen eller från tiden innan funktionen infördes
saknas båda knapparna. Sådana registreringar går inte att ångra. Ändra det du kan
under **Redigera** på kaninens sida. Kontakta genbanksansvarig om du behöver hjälp.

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
4. Välj **Kön** och **Färg**, och **Päls** om kaninen är rex. Fyll gärna i **Namn**;
   övriga fält är frivilliga.
5. Välj **Intyg**. **Digitalt** är förvalt och utfärdas direkt. Väljer du **Papper**
   skriver du numret från det tryckta intyget i **Intygsnummer** och individnumret som
   står på pappret i **Individnummer på pappret**.
   Fotografera pappersintyget med **Ta foto av intyget** och bocka i **Uppgifterna jag
   har fyllt i stämmer med pappersintyget**. Står något fel på intyget eller i
   Stamboken skriver du i **Stämmer något inte?** vad som är fel och vad som är rätt.
   Genbanksansvarig kontrollerar intyget mot fotot, läser det du skrev, och kopian visas
   på kaninen när kontrollen är gjord.
6. Klicka **Registrera**. Rutan "Namn registrerad som G1274-2531" visas.
7. Välj **Registrera en till i kullen** för ett syskon eller **Stäng** för att
   avsluta. Är kullen full visas **Klar**. Länkarna **Visa kanin** och **Visa intyg**
   leder till kaninens sida och det digitala intyget. Under **Blev det fel?** kan
   du välja **Ångra** eller **Rätta**.

Numret kan du byta med **Lås upp** vid individnumret. Välj ett annat nummer bara om
kaninen redan är märkt med det. Nummer som redan är registrerade går inte att välja.
Hör numret till en rad i kullens kullista läggs kaninen på den raden. Har raden andra
uppgifter (ett annat kön eller en annan färg, eller ett öde som Död) frågar Stamboken
**Raden i kullistan har andra uppgifter**. Klicka **Registrera ändå** om kaninen ska
ersätta radens kön och färg, annars **Avbryt**.

En ny kull får parningsdatum 31 dagar före födseln, eller samma dag som honans förra
kull om den föddes närmare, och ett kullnummer som passar födelsedatumet (se
[När kullnumren inte stämmer](#när-kullnumren-inte-stämmer)). Den syns
sedan under **Kullar och parningar** som andra kullar. Passar inget ledigt kullnummer
födelseordningen, till exempel en majkull när augusti redan är kull 3, får kullen årets
nästa nummer. Under **Kullar och parningar** står då en ruta som säger vilket nummer
kullen fick och varför, och att **Numrera om** vid årtalet i listan rättar det.

Meddelanden som stoppar registreringen:

| Text | Betyder |
| --- | --- |
| Inget ledigt kullnummer passar kullens födelsedatum… | Kullarna som är födda före och efter den nya kullen har nummer i följd, till exempel 1 och 2. Registrera kullen med **+ Ny kull** och numrera om, se [När kullnumren inte stämmer](#när-kullnumren-inte-stämmer). |
| Honan har en kull som föddes …. Kullar av samma hona måste födas med minst 26 dagars mellanrum. | Honan har en annan kull nära det datumet. Kontrollera datumet, eller registrera kaninen från den kullen under **Kullar och parningar**. |
| Fadern måste vara registrerad i samma genbank som modern. | Välj en hane av samma ras. |
| Modern finns inte i en besättning där du får registrera kaniner. | Honan har sålts eller finns i en annan besättning. |
| Parningen … är registrerad i besättning …, där honan stod då, och följer inte med henne än. | Honan köptes dräktig och parningen registrerades hos säljaren. Kontakta genbanksansvarig. |
| Honan har en parning … utan registrerad födsel, eller Honan har en parning … inom dräktighetstiden | Honan har en parning utan födsel inom dräktighetstiden (38 dagar), men den ligger inte 26–38 dagar före födelsedatumet. Kontrollera datumen. Blev parningen ingen kull, ta bort den under **Kullar och parningar** först. |
| Kaninen måste vara minst 42 dagar gammal för att registreras. | Vänta tills kullen är sex veckor. |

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
  **+ Ny kull** sparas kullen ändå, med numret efter årets sista. Dialogen **Numrera om
  kullarna 2026?** visas när du försöker registrera en unge, med raden "Innan ungen kan
  registreras behöver kullarna numreras i födelseordning."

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
Du kan också klicka **Kopiera meddelandet** och skicka det på annat sätt, se
[del 2](#numrera-om-kullar-med-registrerade-kaniner). Går det inte att kopiera markerar du
texten i rutan och kopierar den själv.

### Ladda upp ett foto

1. Öppna kaninens sida (klicka kaninen under **Kaniner** eller i **Alla kaniner**).
2. Klicka kameraknappen **Ladda upp foto** nere i bildens hörn. Välj en bild i JPEG,
   PNG eller WebP, högst 25 MB.
3. Beskär bilden i rutan **Beskär foto**: dra bilden och använd reglaget **Zoom**.
4. Klicka **Använd**. Bekräftelsen "Foto uppladdat!" visas.

Bilden skalas ned till högst 1600 pixlar och sparas som JPEG. Tappar du nätet mitt i
sparas bilden i webbläsaren och laddas upp när nätet är tillbaka.

### Ladda upp pappersintyget för en kanin i Stamboken

Finns kaninen redan i Stamboken med ett pappersintyg kan du skicka ett foto av intyget från
kaninens sida. Fotot hamnar direkt på rätt kanin. Det kan den som har kaninen och den som
födde upp den.

1. Öppna kaninens sida och klicka **Ladda upp intyg** under märkena i kortet.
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
   individnummer, födelsedatum, kön, namn, färg och föräldrarna. Du behöver inte fylla i allt,
   och du kan hoppa över det helt. Den som lägger in kaninen ser det du skrev och jämför det med
   bilden. Det du skriver ger ingen rätt att registrera kaninen. Det gör fortfarande de som
   arbetar med inläsningen.
5. Skriv ett **Meddelande** om du vill (valfritt).
6. Klicka **Skicka**. Saknas besättning eller bild säger sidan **Välj besättning** eller
   **Välj minst en bild** vid fältet i stället för att skicka.

Bilderna förminskas i telefonen till högst 3000 pixlar på längsta sidan innan de
skickas, och fotot hålls upprätt. Bilderna skickas en gång. Ser en bild suddig, mörk eller
för liten ut sparas inget, och en varning visas, till exempel "Bilden ser suddig ut. Ta om
den?". Klicka **Ta om** för att ta ett nytt foto, eller **Skicka ändå** om bilden duger;
då skickas bilderna igen och sparas. Tappar telefonen nätet mitt i står "Uppladdningen
avbröts. Försök igen." och de valda bilderna ligger kvar. Direkt efteråt får du ett mejl med
ärendenumret i ämnet (om du inte har stängt av mejl). Svarar du på det mejlet från din
egen adress kommer svaret till ärendet. Vill du skicka fler bilder till ett ärende du har
mejlat in, svara på ditt eget mejl. Du kan också lägga till en kommentar under
[**Mina inskick**](https://gotlandskaninen.se/stamboken/inskick) (se nedan). Inskicket hittar du där.
Är det klart får du en notis och, om du inte har stängt av det, ett mejl.

### Redigera en kanin

Du kan ändra namnet, könet, färguppgifterna och anteckningarna på dina kaniner,
också när kaninen har intyg. En kanin som är förälder i en kull byter inte kön.
Nummer, föräldrar och födelsedatum rättas av genbanksansvarig.

1. Öppna kaninens sida och klicka **Redigera**.
2. Ändra i **Namn**, **Kön** (**Hona** eller **Hane**), **Färg**, **Ögonfärg**, **Klofärg**, **Bukfärg**, **Päls** (**Normal** eller
   **Rex**), **Hårlag**, **Färganteckning** och **Anteckningar**.
3. Klicka **Spara** i fältet "Osparade ändringar" längst ned. Bekräftelsen
   "G1274-2117 har uppdaterats." visas.

Har kaninen ett digitalt intyg visar intyget namnet från när det utfärdades, och
Stamboken visar det nya namnet. Sidan säger det när du har sparat ett nytt namn.
Är du uppfödaren kan du klicka **Uppdatera intyget** under intyget på kaninens
sida. Då får kaninen ett nytt intyg med uppgifterna som de är nu.

Har kaninen ett intyg står könet på intyget. Finns kaninen kvar i besättningen där
den föddes ändrar du könet direkt. Har den ett pappersintyg säger sidan sedan att
du ska rätta könet på pappersintyget också. Har den ett digitalt intyg visar
intyget det gamla könet tills uppfödaren klickar **Uppdatera intyget** under
intyget.

Har kaninen bytt besättning sparas inte det nya könet direkt, utan ändringen
skickas som ett ärende till genbanksansvarig. Kaninens sida visar
att ändringen väntar, och ärendet syns under **Mina inskick**. När
genbanksansvarig har godkänt eller avslagit ändringen får du en notis och ett mejl, och under
**Mina inskick** står beslutet, med skälet om ändringen avslogs.

Är du genbanksansvarig ändrar du könet direkt. Ett ärende om kön visas på
kaninens sida. Där klickar du **Godkänn**, eller **Avslå** och skriver varför.
Ärendet finns också i inkorgen, med en länk till kaninen.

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

Vill du ångra: klicka **Avsluta** och sedan **Kasta bort** i frågan "Kasta bort
ändringar?". Utkast sparas i webbläsaren, så en påbörjad redigering öppnas igen
nästa gång du besöker sidan.

![Redigera kanin](individ-redigera-mobil.png)

### Rapportera en kanin som död

1. Öppna kaninens sida, klicka **Fler åtgärder** (tre prickar) och välj
   **Rapportera död**.
2. Ange **Dödsdatum** (dagens datum är förvalt) och gärna **Dödsorsak**. Vet du inte
   datumet, kryssa i **Datum okänt** och skriv året i **År, om du vet det** om du vet
   det. Utan dödsorsak sparas då "Död, datum okänt" eller "Slaktad, datum okänt", med
   året först om du har angett det.
3. Kryssa i **Kaninen har slaktats (t.ex. för kött, pga platsbrist)** om det gäller.
4. Klicka **Bekräfta dödsrapportering**. Bekräftelsen "Namn har rapporterats som
   död." visas och kaninens status blir Död eller Slaktad. Knappen går inte att
   klicka utan ett datum eller **Datum okänt**.

Blev det fel: **Fler åtgärder** → **Ångra dödsrapportering**. Kaninen blir levande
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
     kommer med i årsrapporten: det gör den bara om den har intyg. Ångra i kaninens
     historik.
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

### Sälja eller flytta en kanin

När en kanin byter besättning registrerar säljaren försäljningen. Kaninen försvinner
från din besättning och dyker upp hos köparen. Efter försäljningen kan du inte längre
ändra kaninens uppgifter eller utfärda intyg för den. Samma väg används när kaninen
flyttar utan att säljas.

1. Öppna kaninens sida, klicka **Fler åtgärder** och välj **Sälj individ**.
   Dialogen **Sälj Namn** öppnas.
2. Välj **Ny besättning**. Skriv besättningsnummer eller namn och välj i listan.
   Har du sålt kaninen till någon utanför genbanken väljer du **GX1** (gotlandskanin)
   eller **MX1** (mellerudskanin), som ligger först i listan under "Utanför genbanken".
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
     stället. Köparen sparas som medlem, med namn bara för den som läser matrikeln, och
     kaninen står under Externa djur. Valet finns inte i årsrapportens länk utan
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
   födseln, eller dagen efter senaste försäljningen).
4. Läs rutan **Från / Till / Datum** och kryssa i **Jag har tagit del av informationen
   och vill ta bort kaninen från min besättning.**
5. Klicka **Bekräfta försäljning**. Knappen är grå tills allt ovan är ifyllt.
   Bekräftelsen "Namn är såld till G1398 – …" visas.

**Ångra en försäljning.** Blev det fel kan du själv ångra inom sju dagar, så länge
inget annat registrerats på kaninen efteråt. Direkt efter försäljningen finns knappen
**Ångra försäljning** i rutan högst upp på sidan; senare hittar du den under
**Fler åtgärder**. Skriv en **Anledning** (inte köparens namn eller kontaktuppgifter)
och klicka **Ångra försäljning**. Har kaninen sålts till en köpare utanför föreningen
frågar dialogen inte efter någon anledning. Bekräftelsen "Försäljningen är ångrad." visas.
Efter sju dagar hjälper genbanksansvarig dig.

Menyvalet **Sälj individ** är grått när du inte får sälja: kaninen är död, du har inte
åtkomst till besättningen den står i, eller kaninen står redan i GX1/MX1. En familjemedlem
eller skötare med åtkomst säljer på samma sätt som huvudmedlemmen.

**Skriva ut försäljningsbeviset.** Beviset skrivs ut före försäljningen och fylls i
medan köparen är hos dig. Du kan öppna dialogen **Försäljningsbevis** med **Skriv ut
försäljningsbevis** i säljdialogen eller under **Fler åtgärder** på kaninens sida. Knappen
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

![Sälj individ](salj-individ-mobil.png)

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

Säljaren får en notis och ett mejl. Under tiden står begäran i rutan **Köpta kaniner** med
"väntar på svar från säljaren", och du kan klicka **Dra tillbaka**. Säljaren får då veta att hen
inte behöver göra något. När försäljningen är avgjord
får du en notis och ett mejl. Godkänd står kaninen i din besättning. Avvisad visas
skälet i rutan i 14 dagar. Säljer säljaren kaninen till dig med **Sälj individ** under tiden,
blir begäran godkänd. Säljs den till en annan besättning blir begäran inte godkänd. Du får
ett mejl i båda fallen. Säger säljaren nej går begäran först till genbanksansvarig, som
avgör den. Du får inget mejl förrän genbanksansvarig har svarat, och rutan visar
"hos genbanksansvarig".

Svarar säljaren inte får hen en påminnelse efter 7 dagar. Efter 14 dagar går begäran till
genbanksansvarig, och rutan visar "hos genbanksansvarig". Dit går den också direkt när säljaren
inte kan få frågan i Stamboken, till exempel när säljaren saknar e-post eller kaninen står utanför
genbanken, eller när kaninen redan har en registrerad händelse på säljdatumet eller senare, till
exempel säljarens svar **Finns kvar** den 31 december i årsrapporten. Genbanksansvarig godkänner
eller avvisar i säljarens ställe.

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

Har du skickat ett intyg på en kanin som står i en annan besättning, kan genbanksansvarig skicka
samma fråga åt dig. Du får då ett mejl om att frågan är skickad, och begäran syns i rutan
**Köpta kaniner**.

### Provpara

Innan du parar kan du se vilken inavelsgrad avkomman skulle få.

1. Klicka **Provparning** i menyn.
2. Välj **Hona** och **Hane** genom att skriva namn eller nummer. Har du fler kandidater:
   **Lägg till en hane till** (upp till tio).
3. Resultatet räknas ut direkt, ett kort per hane: avkommans **F** i procent, omdömet
   **Bra**, **Utred närmare** eller **Hög inavel**, en varning om djuren är nära släkt,
   och listan **Gemensamma förfäder**. **Visa släktträd** ritar den tänkta avkommans
   stamtavla med gemensamma förfäder markerade.

Är honan eller hanen ännu inte registrerad klickar du **Honan är inte registrerad än**
respektive **Hanen är inte registrerad än** och väljer djurets mor och far i stället.

Länken till sidan innehåller ditt val, så du kan skicka den till någon annan.
Från kaninens sida kommer du hit med **Fler åtgärder** → **Provpara**.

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

En egen uppgift rättar du på kortet. En uppgift från medlemskapet rättar du där den
finns: är kontaktpersonen huvudmedlem ändrar hen e-post och mobil under
[Min profil](#min-profil), annars rättar matrikeladministratören dem. Adressen gäller hela
hushållet och ändras av huvudmedlemmen.

Har uppgifterna ändrats sedan du öppnade kortet sparas ingenting. Kortet läses om, och
du kontrollerar och sparar igen.

![Besättningsuppgifter](besattningsuppgifter-mobil.png)

### Uppdatera din profil

Under **Profil** finns ditt konto och, om ditt konto är kopplat till en medlemspost,
medlemskapets uppgifter.

- **Profilbild**: klicka **Ladda upp bild**, välj en bild (minst 128 × 128 pixlar,
  högst 5 MB) och klicka **Spara**. Loggar du in med föreningskontot (Google) kan du i
  stället slå på **Använd Google-profilbild**.
- **Kontaktuppgifter**: fyll i **Telefon**, **E-post**, **Gatuadress**, **Postnummer**
  och **Postort**, klicka **Spara**. Uppgifterna används i medlemsmatrikeln och för
  föreningens utskick. Byter du e-postadress får den nya adressen en kod. Skriv koden
  under **Kod** och klicka **Byt adress**. Sedan loggas du ut och loggar in igen.
- **Publicering i Koharen**: slå på eller av **Namn**, **Telefon**, **E-post** och
  **Adress** för den tryckta medlemsmatrikeln, klicka **Spara**.
- **Notiser**: slå på eller av **Skicka notiser per e-post en gång om dagen**. Notiserna
  syns i Stamboken oavsett. Inställningen stänger inte av mejlet om att ditt eget inskick
  är klart; det skickas ändå.
- **Försäljningsbevis**: välj om dina kontaktuppgifter ska stå på de försäljningsbevis
  du skriver ut. **Alltid med** eller **Aldrig med** gäller varje gång; har du inte valt
  frågar Stamboken vid varje bevis. Huvudmedlemmen som har familjemedlemmar kan också
  välja om de får skriva ut besättningens kontaktuppgifter. Valet gäller dina riktiga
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

Bara huvudmedlemmen kan ändra medlemskapets uppgifter; familjemedlemmar och skötare
ser dem och får texten "Endast huvudmedlemmen kan ändra medlemskapets uppgifter."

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
   åtkomsten står där. Saknas knappen **Ge åtkomst** är ingen besättning kopplad
   till medlemskapet: mejla <stamboken@gotlandskaninen.se>. Finns bara en besättning
   är den redan vald.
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
  inte har någon parning: fyra steg (ta emot startdjuren, ladda upp ett foto, registrera
  den första parningen och **Prova i testmiljön**) som bockas av när de är gjorda.
  Startdjuren räknas som klara när besättningen har en levande, okastrerad hane och
  hona. Steget **Prova i testmiljön** säger "Vill du prova utan att ändra något på
  riktigt? Byt till testmiljön i kontomenyn (knappen med ditt namn) eller i menyn på
  mobilen. Där kan du klicka runt fritt, och
  allt återställs varje natt." Länken **Om testmiljön** leder till
  [Testmiljön och riktiga stamboken](#testmiljön-och-riktiga-stamboken). Steget visas
  för konton med tillgång till riktiga stamboken, och det bockas av när du har bytt till
  testmiljön i den här webbläsaren. Knappen **Ny parning** visas
  när besättningen har en levande hona; hanen kan vara lånad. **Stäng** döljer rutan i
  den här webbläsaren, för testmiljön och riktiga stamboken var för sig.
- **Köpta kaniner** – har du köpt kaniner som väntar hos Externa djur (GX1 eller MX1)
  och din besättning finns i kaninernas genbank frågar rutan "Du har N köpta kaniner som
  väntar. Flytta dem till din besättning?" Den listar kaninerna och datumet. **Flytta till**
  besättningen flyttar dem, och **Inte nu** döljer rutan tills nästa gång du öppnar sidan.
  En kanin utan intyg stannar hos Externa djur och kommer med i rutan när den har fått intyg.
- Fyra siffror: **Aktiva kaniner**, **Avelsdjur** (aktiva, okastrerade honor och
  hanar), **Utfärdade intyg** och **Kullar i år**.
- **Pågående dräktigheter** – parningar utan registrerad födsel, med stapel
  "dag N av 31" och beräknat datum. **Alla parningar →** öppnar fliken Kullar och parningar.
- **Senaste kaninerna** – upp till fem av besättningens aktiva kaniner, de yngsta först. **Alla kaniner →** öppnar fliken
  Kaniner.
- **Att göra** – påminnelser: årsrapporten när en runda är öppen och du inte har skickat
  den (märke **Årsrapport**, med året och sista dagen; raden öppnar rapporten), kullar
  som passerat sex veckor när något saknas (märke **Kullista**): antalet levande vid
  6 veckor är inte ifyllt eller bara preliminärt, eller en unge i kullistan är obestämd.
  Raden säger vad som saknas. Dessutom parningar som gått mer än 35 dagar utan
  födsel (märke **Parning**). Klicka raden, så öppnas kullens eller parningens kort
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

Alla dina kaniner som kort eller lista (**Kort** / **Lista**). Sökrutan söker i nummer,
namn, mor, far, färg och intyg. Mellanslag och bindestreck i numret spelar ingen roll,
och skriver du flera ord måste alla stämma, till exempel nummer och namn. Filtren
**Aktiva (N)**, **Alla (N)** och **Med intyg (N)** visar antalet träffar i varje grupp.
I en Gotlandsbesättning finns också **Att se över (N)** när besättningen har gamla
kaniner som Stamboken inte vet något om, se
[Se över gamla kaniner](#se-över-gamla-kaniner).
Finns kaninen bara under ett annat filter, erbjuder sidan **Visa alla**. Sökningen och
filtret finns kvar när du går tillbaka från en kanins sida. På varje kort står nummer, namn, kön, ålder, status (Aktiv, Inaktiv, Såld,
Död), intyg (märket **✓ Intyg** för digitalt, **Intyg** för papper), **Köpt** från
annan besättning och föräldrarnas nummer. Klicka kortet för kaninens sida.
**+ Lägg till kanin** registrerar en kanin vars kull inte finns i Stamboken, se
[Lägga till en kanin utan registrerad kull](#lägga-till-en-kanin-utan-registrerad-kull).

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

Välj en kanin i listan **Välj kanin** så visas föräldrar och far- och morföräldrar.
Länken **Fullständig stamtavla med inavelskoefficient finns på individsidan.** leder
vidare.

![Släktträd](min-besattning-slakttrad-desktop.png)

#### Kaninens sida

<!-- route: /stamboken/individ/[number] -->

Allt om en kanin. Adressen är /stamboken/individ/ följt av individnumret. Har kaninen
fått ett nytt nummer leder det gamla hit, och sidan säger till exempel "G1274-2522 är
nu G1274-2535." Har en annan kanin numret i dag leder det till den kaninen.

- **Kortet** till vänster (överst på mobilen): foto med kameraknappen **Ladda upp
  foto**, nummer och namn, knappen **Redigera**, menyn **Fler åtgärder** (**Redigera**,
  **Provpara**, **Rapportera död** / **Ångra dödsrapportering** eller **Ändra i
  årsrapporten**, **Sälj individ**, **Skriv ut försäljningsbevis**, **Årsrapportera** – kommer snart, och för
  genbanksansvarig och administratören [**Rätta nummer, kull eller föräldrar**](#rätta-en-kanins-nummer)),
  märken för kön, ålder, status, intyg, kastrering
  och **Köpt**, genetikbandet A–E med **F** (inavelsgrad) och knappen **Om genetiken**,
  samt föräldrarnas nummer (M och F).
- **Intyget** – under märkena i kortet, när kaninen har ett digitalt intyg. Kaninens
  ägare, uppfödaren och genbanksansvarig klickar **Visa intyg** för att öppna PDF:en i
  en ny flik. Andra ser vem som kan hämta intyget. **Kontrollera intyget** leder till
  [Verifiera intyg](#verifiera-intyg) för intyg som utfärdats i nya Stamboken.
- **Utfärda digitalt intyg** – under märkena i kortet, för en kanin som varken har
  digitalt intyg eller pappersintyg, om du får utfärda intyg för den. Klicka knappen. Saknar
  kullen ett bekräftat antal levande vid sex veckor frågar kortet **Levande i kullen efter
  6 veckor**, också när ett preliminärt tal redan visas. Antalet gäller hela kullen och trycks på intyget. Skriv det och klicka
  **Spara och utfärda intyget**. Är kaninen redan såld finns ingen knapp, för
  intyget skapas före försäljningen. Knappen finns inte i testmiljön.
- **Ladda upp intyg** – under märkena i kortet, för en kanin med pappersintyg som ännu inte
  är kontrollerat, om du har kaninen eller födde upp den. Se
  [Ladda upp pappersintyget för en kanin i Stamboken](#ladda-upp-pappersintyget-för-en-kanin-i-stamboken).
  Väntar ett foto på kontroll står det där i stället.
- **Identitet** – färg, ögonfärg, klofärg, bukfärg, päls, hårlag och färganteckning.
  **Tidigare nummer** visar numren kaninen har haft, eftersom ett gammalt intyg kan ha
  ett av dem. Har en annan kanin haft eller har ett av numren står det vid numret, med
  en länk till den kaninen om du får se den.
- **Släktträd** – tre generationer med länkar till varje förfader; okända visas som
  "Okänd". Under trädet "Kullstorlek: N (vid 6v: M)".
- **Hälsa & Mått** – senaste vikt och hull om sådana registrerats.
- **Besättningshistorik** – var kaninen funnits, med **Född här**, **Flyttad hit** och
  antal årsrapporter. **Visa allt** listar varje händelse med datum; där finns också
  **Ångra** på händelser du själv får ångra. En händelse som kom från en årsrapport har i
  stället **Ändra i årsrapporten**. Vid en försäljning utanför föreningen ser
  genbanksansvarig, genbankshjälpare och administratör "Köpare:" med köparens namn och
  ort.
- **Pappersintyg** – en kopia av pappersintyget som lästs in, med säljarens och
  köparens uppgifter överstrukna. Klicka bilden för full storlek. Blocket visas bara
  om kaninen har en kopia och du får se den. Märkningen **Intyget kontrollerat** vid
  kaninens nummer ser alla: pappersintyget finns i Stamboken, och den som lade in det jämförde
  det med registret och kryssade i att de stämmer. Håll muspekaren över märkningen för att se
  datumet.
- **Anteckningar** – fritext och eventuell dödsorsak.
- **Ändringshistorik** – visas bara för genbanksansvarig och administratör.

Sidan visar bara kaniner i genbanker du har tillgång till; annars får du "Sidan kunde
inte hittas".

![Kaninens sida](individ-mobil.png)

![Fler åtgärder](individ-fler-atgarder-mobil.png)

#### Alla kaniner

<!-- route: /stamboken/alla-kaniner -->

Sök bland alla kaniner i genbankerna du har tillgång till. Listan öppnas med
**Gotlandskanin** och status **Aktiv**, och den nyast födda kaninen står först. Föder du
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
och ett resultatkort per hane. Under korten står gränserna: "Bedömning efter
avkomman F: bra upp till N %, utred närmare upp till M %, över det hög inavel." Länken
**Avelsråd** öppnar föreningens avelsråd. Se [Provpara](#provpara).

![Provparning](provparning-desktop.png)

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
genbanksintyg** och **Tomt försäljningsbevis** som PDF. Varje nedladdning antecknas i
Stambokens aktivitetslogg: vem, vilken blankett och när. I testmiljön på dess egen
adress går blanketterna inte att hämta.

#### Min profil

<!-- route: /stamboken/profil -->

Korten **Konto** (bild, namn, e-post, märken för dina roller, **Fullständigt namn**,
**Inloggning** och länken **Regler för ditt konto**),
**Medlemskap** (medlemsnummer, medlem sedan, huvudmedlem, din roll, besättningar),
**Kontaktuppgifter**, **Publicering i Koharen**, **Personer i medlemskapet**, **Notiser**,
**Intygens kontrollsida** och **Försäljningsbevis**. **Intygens kontrollsida** visas för
den som äger en besättning, är genbanksansvarig eller administratör, eller redan visar sitt namn.
**Försäljningsbevis** visas för den som sköter en besättning, är genbanksansvarig eller
administratör.
Saknar kontot medlemspost visas **Konto** och texten "Du har ingen medlemspost
kopplad till ditt konto." Se [Uppdatera din profil](#uppdatera-din-profil).

![Min profil](profil-desktop.png)

#### Mina inskick

<!-- route: /stamboken/inskick -->

Dina inskick, nyast först. Varje inskick visar "ärende" och numret, datum,
besättning, antal bilder och hur långt vi har kommit: **Mottaget**, **Under arbete**,
**Vi har frågat dig något**, **Klart** eller **Avslutat**. När inskicket är klart
länkas kaninerna som lagts in. Har vi mejlat dig en fråga om inskicket, eller om något som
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
en liten bild, **Bild 1**, **Bild 2** med filens namn under i grått (en PDF heter **PDF 1**) och **Ta bort** på samma rad. Därefter **Meddelande** och **Skicka**. Bilderna skickas en gång. Visas en
varning över en bild har inget sparats, **Skicka** byts mot **Skicka ändå**, och bilden har
knappen **Ta om**. Har du ingen
besättning säger sidan det. Se [Ladda upp intyg](#ladda-upp-intyg).

#### Årsrapport

<!-- route: /stamboken/arsrapport -->

Dina besättningars årsrapporter i en öppen runda, med **Inskickad** eller **Inte
inskickad** och sista dag. Har du en enda besättning och ingen roll i en genbank
kommer du direkt till rapporten. Är ingen runda öppen säger sidan det.

#### Årsrapport för en besättning

<!-- route: /stamboken/arsrapport/[herd]/[year] -->

Rapporten för ett avelsår. Dina kaniner står redan i listan; för varje kanin väljer du
**Finns kvar** (med vikt eller **Ej vägd**, och hull: mager, normal eller fet), **Död**
(med år och om kaninen slaktades; månad och dag är frivilliga) eller **Såld** (till en
besättning i genbanken, eller köparen utanför genbanken). Utanför genbanken frågar
dialogen **Fick köparen försäljningsbeviset?** (för en försäljning från 2027) med
**Ja**, **Nej, men köparen har e-post** och **Nej, och köparen har ingen e-post: såld
utanför genbanken**; före 2027 frågar den **Har köparen e-post?**. Med e-post skriver du
köparens namn, ort, postadress och e-post, och föreningen mejlar köparen. Utan bevis väljer
du från och med den 1 januari 2027 också **Varför saknas försäljningsbeviset?** (äldre intyg,
beviset skrevs aldrig eller annan orsak); årsrapporten för 2026 frågar inte. **Köparen ville inte lämna uppgifter** finns bara när du inte fyller i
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
Vill du lämna föreningen, se [Avsluta ett medlemskap](#avsluta-ett-medlemskap).

Under listan kan delen **Äldre kaniner** stå. Där finns kaniner som står i din besättning
i Stamboken men inte har rapporterats sedan året före, och som är högst 8 år den 31
december. Stamboken vet inte om de lever. Uppdatera dem gärna med **Finns kvar**, **Död**
eller **Såld**, men du behöver inte: rapporten går att skicka ändå. **Död** och **Såld**
kan anges med ett tidigare år än rapportåret. Har du svarat av misstag, tryck **Ta bort
svaret**.

Ännu äldre kaniner finns inte i rapporten. Under listan står **Har du gamla kaniner kvar
i Stamboken? Se över dem under Min besättning**. Länken öppnar listan i en ny flik, så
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
  genbanksansvarig, registrerad i din besättning eller inte godkänd.
- **Ärenden hos genbanksansvarig** – det som ligger i inkorgen för besättningen.
- **Kullar under** året – kullarna med **Kull**, **Född**, **Mor**, **Far**, **Födda** och
  **Levande vid 6 veckor**. **Lägg till kull** lägger till en kull. En registrerad kull
  utan antal vid sex veckor står som "(preliminärt)" med knappen **Bekräfta
  antalet**. Minst en kull krävs för stödet.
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
  När raden visar **Kan slutföras** klickar du på **Slutför kullen**. Mor, far,
  födelsedatum och antal är ifyllda. Kontrollera antalen och klicka på **Spara kullen**.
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

Är du inloggad och säljer en kanin innan besättningens rapport är skickad, registreras
försäljningen direkt. I dialogen fyller du i köparen, kryssar i rutan för att ta bort
kaninen från din besättning och klickar **Spara försäljningen**. Det gäller huvudmedlem,
familjemedlem och skötare. Inom 7 dagar kan du klicka **Ångra** vid försäljningen, om inget
annat har registrerats på kaninen efteråt. Efter sista dagen, eller när du ändrar en
skickad rapport, registreras försäljningen först när du skickar. Rapporterar du via länken i inbjudan och säljer en kanin, väntar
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

Via länken i inbjudan heter avsnittet **Har något ändrats?**, och sidan visar inte dina
uppgifter. Knapparna **Ny adress eller telefon**, **Ny e-postadress**, **Nytt konto för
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
blir röda i listan. **Visa bara dem som inte är klara** visar bara de raderna. Annars visar
**Skicka årsrapporten** ett kvitto.
Under **Villkor för stödet** förklaras varje ✗, med råd om hur du lägger till en kanin
eller kull när knappen **Ändra** finns.
Under **Det här rapporterades** står vad du rapporterade: **Finns kvar 31 december**,
**Döda**, **Sålda** (med läge), **Ej angivna på blanketten**, **Hälsa** och om besättningen
avslutas. Därefter kan du **Ändra** och skicka ändringarna, eller klicka **Dra tillbaka** (det
går till och med det datum som står bredvid knappen). Rutan **Dra tillbaka rapporten**
säger vad som händer: kaninerna räknas inte som levande 31 december förrän du skickar
igen, försäljningar som väntar tas bort, och det du fyllt i finns kvar. Är du inloggad ångras
också försäljningar som registrerades när rapporten skickades; en försäljning som
genbanksansvarig har godkänt står kvar. Säger rutan
**Rapporten kan inte skickas** listar den vad som saknas, med länkar till kaninerna.

**Från blankett.** Genbanksansvarig och genbankshjälpare matar in en pappersblankett
från ett ärende i inkorgen (**Mata in årsrapporten**). Sidan heter då **Från blankett**,
med fotot av blanketten bredvid formuläret (under **Visa blanketten** på en smal skärm)
och samma formulär i pappersläge. Fyll i **Mottagen** och **Blankettens datum**, och
skriv varje kanins nummer efter besättningens prefix och tryck Enter. Tangent 1, 2 och 3
väljer **Finns kvar**, **Död** och **Såld**; Enter går vidare till nästa
fält och sist till nästa rad. Kaniner som inte står på blanketten ligger under **Kvar i
Stamboken men inte på blanketten**, där **Markera som ej angivna på blanketten** tar alla
på en gång. Under **Uppgifter på blanketten** skriver du in svaret om Koharen och nya
kontouppgifter; de sparas direkt i matrikeln när du skickar, och sidan visar aldrig de
nuvarande värdena, bara de två sista siffrorna i kontot. Har medlemmen påbörjat rapporten
frågar sidan om du vill fortsätta på utkastet eller börja från blanketten. Är besättningen
redan rapporterad kan du **Arkivera blanketten** eller **Ändra rapporten** med en orsak.
Orsak krävs också när blanketten kommer efter sista dagen. **Skicka och nästa blankett**
öppnar nästa tillgängliga pappersblankett, eller inkorgen om det inte finns någon; kvittot stannar kvar när matrikeln ändrades eller när en
ändring hoppades över för att matrikeln ändrats efter blankettens datum.

#### Status för årsrapporten

<!-- route: /stamboken/arsrapport/status/[year] -->

Genbanksansvarig, administratör och genbankshjälpare ser hur rundan går i en genbank; länken
**Status för genbanken** finns på **Årsrapport** för genbanksansvariga. Överst väljer du
genbank (om du har flera) och **Runda** (om det finns flera år), och kan **Skriv ut tom
blankett**. En runda som stängde utan att aktiveras visar "Rundan *år* är stängd". En
genbank kan inte ha två aktiverade rundor samtidigt. Är rundan inte aktiverad för
genbanken visar sidan de tre datumen (**Öppnar**, **Sista dag för stödet**, **Stänger**),
ifyllda på förhand, och **Aktivera**; datumen gäller alla genbanker. Under datumen står hur många besättningar
inbjudan går till och hur många som saknar e-post och får blanketten med post, och
**Skicka provmejl till mig** skickar inbjudan till din egen adress. I provmejlet finns länken
`/rapport#prov`, som bara visar att länken fungerar; den riktiga länken skapas först i det
riktiga mejlet. Inbjudningarna skickas klockan 07 på rundans första dag, med registerutdraget
som PDF. Därefter står aktiveringen på en rad, med dagen då inbjudningarna skickades, och
**Ändra datum** öppnar datumen igen. Aktivera, ändra datum och provmejl kan bara
genbanksansvarig och administratör; hjälpare ser bara listan och antalen.

**Länken i inbjudan** är personlig och ser ut som `/rapport#` följt av en kod. Medlemmen öppnar
den utan att logga in, och länken gäller bara den besättningen till rundans sista dag. Koden
står efter `#`, så den finns inte i adressen som webbläsaren ber servern om. Sidan tar
bort koden ur adressfältet och skickar den sedan för att öppna rapporten. Skriv
aldrig ut en riktig länk i ett ärende eller en rapport. Har medlemmen öppnat länkar för
flera besättningar visar sidan **Välj besättning**. En länk som inte gäller längre ger
sidan "Länken gäller inte längre. Har du fått ett nyare mejl från Stamboken? Använd
länken i det.", och under den, när de finns inlagda, namn och telefonnummer att ringa
för varje ras.

Under det står filtren med antal: **Att ringa**, **Ej svarat** (aktiva besättningar utan skickad rapport), ett filter för varje läge som har
besättningar (**Påbörjade**, **Ej rapporterade**, **Ingen e-post**, **Blankett inkommen**,
**Blankett väntar på svar**, **Inskickade**, **Avslutar**) och **Alla**. Valet ligger i
adressen. **Att ringa** är påbörjade rapporter från två dagar före sista dag för stödet,
besättningar vars blankett lämnade ut kaniner som avgör stödet, och besättningar där en
avvisad försäljning lämnade en sådan kanin för medlemmen att välja igen. Varje rad visar
besättningen (koden öppnar rapporten), läget, villkoren för stöd (**Hane**, **Hona**,
**Kull**, **I tid**, med bock eller kryss), flaggor, när rapporten togs emot och åtgärder.
Bland flaggorna ser du också hur många kaniner som väntar på att köpet registreras och hur många
kullar som väntar i rundan. Till exempel visas **2 väntande kaniner** och
**1 kull väntar på modern**. Varje antal visas bara när det är större än noll.
Flaggorna är **Ingen e-post**, **Preliminärt antal**, till exempel **3 ej angivna** (med
"(påverkar stödet)" när det gäller), **Försäljning väntar**, **Försäljning avvisad,
medlemmen väljer igen**, **Köpt efter inskick**, **Köp anmält**, **Ändring väntar på bekräftelse**, **Kontobyte väntar
på bekräftelse**, **Kontobyte förföll** (stödet går då till det gamla kontot), **Det var inte
jag** och **Nytt konto**. **Nytt konto** betyder att huvudmedlemmen har skapat ett konto med
inloggning med kod sedan rundan öppnade. Genbanksansvarig och administratör kan **Koppla bort
kontot**; kontot finns kvar, men kopplingen till medlemskapet och dess besättningar tas bort.
Under läget står
inbjudans läge: **Inbjudan skickad**, **Inbjudan studsade**, **Inbjudan misslyckades** eller
**Länken öppnad**. Studsade och misslyckade inbjudningar kommer också under **Att ringa** tills
besättningen har rapporterat. **Mata in blankett** öppnar inkorgen
för besättningen, och genbanksansvarig kan välja **I tid** (**Räknas**, **Ja** eller **Nej**)
på en rad med rapport. Väntar en försäljning från länken finns
**Försäljningar**. Det öppnar **Försäljningar från** besättningen, där genbanksansvarig
klickar **Godkänn** eller **Avvisa …**. Avvisar du skriver du en **Orsak** (medlemmen får
den i ett mejl; skriv inte köparens namn) och väljer om kaninen **Finns kvar 31
december** eller **Låt medlemmen välja igen**.

**Skicka påminnelse** mejlar en påminnelse till huvudmedlemmen. Knappen finns bara för en
besättning som har en giltig länk och inte har rapporterat, och raden visar när
påminnelsen skickades. Stamboken skickar också upp till två påminnelser själv, 11 och 2
dagar före sista dag för stödet, och efter sista dagen får genbanksansvariga en lista
över besättningar utan rapport. Saknar en inmatad pappersblankett svar för några kaniner
får huvudmedlemmen ett mejl med en länk till en sida med bara de kaninerna, om
besättningen har en giltig länk och e-post. En besättning utan e-post följer du upp på
annat sätt. **Ny länk** och
**Skicka påminnelse** visas först när besättningen har fått en länk. **Ny länk** på en
besättning med e-post frågar
**Den gamla länken slutar gälla. Skicka en ny länk till huvudmedlemmen?**; svarar du ja
får huvudmedlemmen ett mejl med en ny länk, och den gamla slutar fungera. Det du eller
medlemmen redan fyllt i finns kvar, och en medlem som redan rapporterat behöver den nya
länken för att ändra eller dra tillbaka. Genbanksansvariga ser också huvudmedlemmens telefonnummer på raden, så att de kan ringa;
hjälpare ser det inte.

#### Notiser

<!-- route: /stamboken/notiser -->

Dina notiser, nyast först; olästa står med fet stil. En notis blir läst när du klickar
på den. Vart den leder beror på vad den gäller:

- en notis om en kanin leder till kaninens sida;
- en notis om köparens e-postadress leder till
  [Kontrollera köparens e-postadress](#kontrollera-köparens-e-postadress);
- en notis om att ditt inskick är klart leder till **Mina inskick**;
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
visar ett av fyra besked:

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

## Del 2 – Genbanksansvarig

Som genbanksansvarig har du allt i del 1 för alla besättningar i din genbank, plus
rättelser, ändringshistorik, genetiksidan och delar av adminpanelen.

### Rätta en kanin i en annan besättning

1. Sök upp kaninen i **Alla kaniner** och öppna dess sida. Är kaninen inte aktiv,
   välj **Alla** under **Status** först.
2. Klicka **Redigera**, ändra och klicka **Spara**.

Samma knappar som uppfödaren har: **Fler åtgärder** ger dig **Rapportera död** och
**Sälj individ** för alla kaniner i din genbank, även de i GX1/MX1. En kanin i GX1/MX1
kan du också sälja vidare till GX1/MX1, när en köpare utanför föreningen säljer den till
en annan. När du säljer till GX1/MX1 är **Postadress** frivillig, till exempel för
gamla papper utan adress.

### Registrera en kanin i en annan besättning

1. Välj **Administrera → Registrera kanin** i menyn. Administratören och genbankshjälparen har
   samma val.
2. Välj **Besättning**. Du ser besättningarna i din genbank.
3. Fotografera intyget eller välj filer, och klicka **Skicka**. Inskicket blir ditt i
   [inkorgen](#arbeta-i-inkorgen), och arbetsvyn öppnas. Där registrerar du kaninen
   från bilden, och en kopia av intyget sparas på kaninen.
4. Har du inget intyg att fotografera, klicka **Registrera utan foto** och skriv varför, till
   exempel att kaninen får digitalt intyg. Klicka **Fortsätt till registreringen**. Då öppnas
   samma dialog som **+ Lägg till kanin** på besättningens sida. Anledningen visas sedan i
   kaninens **Ändringshistorik** som "Registrerad utan foto", i högst 13 månader. Därefter
   står bara att anledningen är borttagen. Skriv inga e-postadresser, telefonnummer eller
   länkar i anledningen; de nekas. Genbankshjälparen har bara fotovägen.

Besättningens sida med fliken **Kaniner** når du också från
[Besättning – redigera](#besättning--redigera) med **Öppna besättningens sida**.

### Ångra eller rätta som genbanksansvarig eller handläggare

Som genbanksansvarig kan du ångra och rätta registreringar i din genbank utan
tidsgräns. Öppna **Registreringen** på kaninens sida. Välj **Ångra** eller
**Rätta** och ange skälet under **Anledning**. I din egen besättning
kan du göra det utan skäl de första sju dagarna. Administratören har samma
möjlighet. Rättar du ett digitalt intyg åt en annan besättning står
uppfödaren kvar som intygare. Ditt namn står under **Rättat av**.

Som handläggare i **Inkorg** har du sju dagar på dig att ångra eller rätta en
registrering som du själv gjorde från ett ärende. Ärendet måste fortfarande
vara tilldelat dig. Öppna ärendet och välj det klara intyget. Med **Rätta** ändrar
du uppgifterna bredvid fotot. Dokumentet ligger kvar på samma kanin.
Med **Ångra** kan du spara dokumentet på nytt. Var ärendet stängt öppnas det igen.

### Rätta en kanins nummer

Har en registrerad kanin fått fel nummer rättar genbanksansvarig eller administratören det
på kaninens sida. Uppfödaren ser inte valet. Öppna menyn **⋮** och välj **Rätta nummer,
kull eller föräldrar**.

1. **Vad är fel?** Välj ett av valen:
   - **Fel plats i kullen**: kullen stämmer, men kaninen har ett syskons nummer eller fel
     sista siffra.
   - **Numret följer inte kullen**: kaninen ligger i en kull, men numret säger en annan.
     Valet visas i stället för det första när numret inte hör till kullen.
   - **Kaninen ligger i fel kull**: mor, far eller födelsedatum stämmer inte för just den
     här kaninen. Se [Flytta kaninen till rätt kull](#flytta-kaninen-till-rätt-kull).
   - **Hela kullen har fel uppgifter**: mor, far eller födelsedatum är fel för alla kaniner
     i kullen. Se [Rätta hela kullen](#rätta-hela-kullen).
   - **Kullen har fel kullnummer**: årets kullar ligger inte i födelseordning. Knappen
     **Öppna Kullar och parningar** öppnar [Numrera om](#numrera-om-kullar-med-registrerade-kaniner)
     för året. När kullarna är omnumrerade leder **Tillbaka till** och kaninens nummer
     tillbaka till kaninen.
   - **Kaninen är feltatuerad**: Stamboken stämmer, men det står något annat i örat.
2. Välj platsen i kullen. Varje ruta säger vad som finns där: **nu** (kaninens plats),
   **byt med** och syskonets namn, **ledig**, **tidigare** och namnet på kaninen som hade
   numret förut, eller **kaninens förra nummer**. En unge i kullistan som inte är
   registrerad går inte att byta med; registrera den först. Under rutorna står det nya
   numret. Klicka **Fortsätt**.
3. **Kontrollera och spara** visar under **Så här blir det** vilka nummer som ändras och
   under **Att göra efteråt** vad som behöver göras: ett digitalt intyg rättas med
   **Rätta intyget** på kaninens sida, på ett pappersintyg stryker du det som är fel och
   skriver det rätta bredvid, och finns kaninen i en annan besättning behöver den som har
   kaninen få veta.
4. Skriv **Anledning**. Den krävs när du rättar en kanin i en besättning du inte själv har.
   Klicka **Byt nummer** (två syskon byter nummer) eller **Ändra nummer**.

Kvittot säger vilket nummer kaninen har nu och listar vad som ska göras. **Kopiera listan**
kopierar listan, och **Klar** öppnar kaninens sida med det nya numret. Det gamla numret
sparas: den som söker på det hittar kaninen. Blev det fel öppnar du samma meny igen och
väljer det gamla numret.

Har någon ändrat kullen medan du höll på sparas inget. Dialogen visar då "Inget är
sparat." och det som gäller nu; kontrollera och spara igen.

Saknar kaninens kull kullnummer klickar du först **Ge kullen ett nummer**. Dialogen
**Lås upp kullnumret?** visar vilka nummer som håller årets kullar i födelseordning. När
kullen har sitt nummer kan du rätta kaninen. Är kullen född före kull 1, eller mellan två
kullar vars nummer följer varandra, passar inget nummer. Kullen får då ett nummer när årets
kullar numreras om med den kullen med. Dialogen visar vilka kaniner som får nya nummer, och
**Öppna Kullar och parningar** öppnar [Numrera om](#numrera-om-kullar-med-registrerade-kaniner)
för året med kullen med. Kom sedan tillbaka till kaninen och rätta den.

Efter en rättelse kan uppfödaren inte längre ångra eller rätta registreringen själv.
Under **Registreringen** står det "Kaninen är rättad av genbanksansvarig."

#### Flytta kaninen till rätt kull

1. Välj **Kaninen ligger i fel kull**. Fälten **Mor**, **Far** och **Född** visar kullen
   kaninen ligger i nu. Ändra det som är fel. Töm **Mor** eller **Far** om föräldern är
   okänd. Klicka **Hitta kullen**.
2. Stamboken letar i kaninens besättning:
   - Finns kullen står det till exempel "Kull 2 finns, född 2025-06-20. 5 födda, 1 kanin i
     Stamboken." Passar flera kullar väljer du en under **Vilken kull?**.
   - Har modern en parning utan födsel får parningen födseln, och finns ingen kull skapas
     den. Skriv då **Antal födda**; **Antal vid 6 veckor (om du vet)** är frivilligt.
     Ändrar du sedan mor, far, datum eller kull töms antalen, och du skriver dem för den
     nya kullen.
   - Har modern en annan kull för nära i tid sparas inget. Är fadern densamma visar
     dialogen **Använd** och den kullens datum. Är fadern en annan rättar du den kullen
     med **Hela kullen har fel uppgifter** från en av dess kaniner.
   - Behöver kullen ett nummer som är taget visar dialogen vilka kaniner som får nya nummer
     när årets kullar numreras om, och knappen **Öppna Kullar och parningar**. Numrera om
     där och kom sedan tillbaka till kaninen.
3. Välj platsen i kullen. En öppen rad i kullistan går att välja, utom en rad som är märkt
   död eller slaktad. Raden kaninen lämnar blir öppen och behåller sitt nummer. Skulle den
   raden eller de andra öppna raderna i kullen kaninen lämnar få andra nummer går en öppen
   rad inte att välja, och dialogen säger varför: välj då en ledig plats, så följer raden
   med kaninen. Är kullen full går bara de öppna raderna att välja. Klicka **Fortsätt**.
4. **Kontrollera och spara** visar kullen, födelsedatum, mor, far och det nya numret, och
   kullens **Antal födda** och **Antal vid 6 veckor** som de blir när du sparar. Har någon
   sparat ett annat antal under tiden sparas inget, och dialogen visar det nya antalet. Passar
   antalet vid 6 veckor du skrev inte längre, till exempel för att antal födda har sänkts, går
   dialogen tillbaka och ber om ett nytt antal. Skriv **Anledning** och klicka **Flytta till
   kull** och numret.

Kvittot säger vilken kull kaninen ligger i nu. Har kullen kaninen lämnade inga kaniner kvar
står det under **Gör nu så här**; en kull som skapades av misstag tar du bort under
**Kullar och parningar**.

#### Rätta hela kullen

1. Välj **Hela kullen har fel uppgifter**. Ändra **Mor**, **Far** eller **Född**. Töm ett
   fält om föräldern är okänd. Klicka **Fortsätt**.
2. **Kontrollera och spara** visar hur många kaniner ändringen gäller. Numren ändras bara
   om året ändras; då listas de nya numren. Finns redan en kull med samma föräldrar och
   datum sparas inget: flytta då kaninerna dit en i taget med **Kaninen ligger i fel kull**.
   Det som ser ovanligt ut, till exempel en lång dräktighet, står under **Varning**, och
   rättelsen går ändå att spara. Det gäller också ett gammalt datum som redan var fel. Ger
   rättelsen däremot kullen ett datum före en förälders födelse, eller en förälder som är
   född efter kullen eller parningen, sparas inget, och dialogen listar vad som är fel.
   Inget sparas heller om det nya datumet eller den nya modern ger modern två kullar
   närmare än 26 dagar; dialogen säger vilken den andra kullen är.
3. Skriv **Anledning** och klicka **Rätta hela kullen**.

Hamnar kullen med det nya datumet i fel ordning bland årets kullar sparas inget. Var året
redan i oordning hindrar det inte rättelsen, så länge den inte rubbar ordningen mer. Dialogen
visar vilka kaniner som får nya nummer när årets kullar numreras om, och knappen **Öppna
Kullar och parningar** öppnar kullen. Ändra födelsedatum där, välj [Numrera om](#numrera-om-kullar-med-registrerade-kaniner)
för året och kom sedan tillbaka till kaninen om mor eller far också ska rättas. Saknar
kullen kullnummer kan den inte flyttas till ett annat år förrän den har ett: klicka **Ge
kullen ett nummer**.

Har kullen en kanin från den andra genbanken går den inte att rätta här. Kontakta
administratören.

I **Kullar och parningar** kan mor och far inte ändras på en kull som har registrerade
kaniner. Det görs här.

#### Feltatuerad kanin

Är kaninen feltatuerad ändras inte numret. Skriv under **I örat står** vad som står i
örat; **Så här blir anteckningen** visar raden som läggs till i kaninens anteckning.
Klicka **Spara anteckningen**. Har numret eller anteckningen ändrats sedan raden visades
sparas inget, och dialogen visar raden som den blir nu.

### Rätta besättningshistoriken

När en flytt registrerats fel eller saknas rättar du historiken på kaninens sida.

1. Öppna kaninens sida och klicka **Visa allt** under **Besättningshistorik**.
   Kryssrutan **Visa ångrade** visar även ångrade händelser.
2. **Ångra en händelse**: klicka **Ångra** på raden, skriv **Anledning** och bekräfta
   med **Ångra**. Hör raden till en större åtgärd finns **Ångra hela åtgärden**.
   En födelserad kan inte ångras; genbanksbyten ångras bara av administratör.
3. **Lägg till eller ersätt händelser**: klicka **Rätta historiken**. Kryssa i
   **Händelser att ångra**, lägg till **Nya händelser (i tidsordning)** med
   **Lägg till händelse** (**Datum**, **Besättning**, **Typ**: Flytt, Korrigering,
   Årsrapport, Född, och **Anteckning**), skriv **Anledning** (obligatorisk när något ångras) och
   klicka **Spara**. En ny händelse tar du bort med **Ta bort**. Saknas något visar
   dialogen det vid fältet. Bekräftelsen "Historiken är rättad." visas.
   Klick utanför dialogen stänger den inte; **Esc** frågar först om du vill slänga ändringarna.
   En ny händelse av typen Flytt till GX1 eller MX1 frågar efter köparen med samma fält
   som när du säljer (**Köparens namn**, **Ort**, **Postadress** och de två rutorna).
   Ångrar du samtidigt en försäljning till samma besättning följer köparen med, och då
   frågar dialogen inte.

Skriv aldrig köparens namn eller kontaktuppgifter i anledningen; Stamboken stoppar
text som innehåller e-postadress eller telefonnummer.

### Läsa och ångra i ändringshistoriken

Längst ned på kaninens sida finns **Ändringshistorik**: varje ändring med tidpunkt,
vem som gjorde den och vilka fält som ändrades (gammalt värde överstruket, nytt
värde bredvid). Poster från gamla Stamboken är märkta "Gamla Stamboken". En kanin som
registrerats med **Registrera utan foto** har posten "Registrerad utan foto" med anledningen,
som gallras efter 13 månader.

Flyttas kaninen till en annan kull står fältet **Kull** med kullens nummer och födelsedatum,
till exempel "kull 1 född 2026-06-10", och fältet **Nummer** med det gamla och det nya numret.

Ändras kullens mor, far, födelsedatum eller besättning visas det också i kaninens historik, märkt
**Kullen**, så länge kaninen fanns i kullen. En post har **Anledning:** under sig när
den som ändrade angav en. Anledningen gallras efter 13 månader. En post märkt **Kullen**
har inga knappar för Ångra och Återställ.

- **Ångra** på en post tar tillbaka just de fält som ändrades då. Bekräfta i rutan
  "Ångra ändring?".
- **Återställ** sätter hela posten till läget före ändringen. Bekräfta i rutan
  "Återställ till före denna ändring?".

Ungarnas ändringar ser du på samma sätt i dialogen **Redigera unge** under
**Ändringshistorik (N)**.

![Ändringshistorik](individ-andringshistorik-desktop.png)

### Numrera om kullar med registrerade kaniner

En omnumrering som berör registrerade kaniner gör du åt uppfödaren. Uppfödaren skickar
då ett meddelande som Stamboken har skrivit, oftast till <stamboken@gotlandskaninen.se>,
till exempel "Kan du numrera om kullarna 2026 i besättning G1274 i födelseordning? Kull 3
blir 2, kull 4 blir 3."

1. Öppna uppfödarens besättning under **Kullar och parningar** (välj besättningen via
   **Alla kaniner** eller adressen /stamboken/min-besattning?herd=G1274).
2. Klicka **Numrera om** vid årtalet. Dialogen visar samma lista som uppfödaren såg och
   vilka registrerade kaniner som får nya individnummer.
3. Klicka **Ja, numrera om**. Dialogen står kvar med rubriken **Kullarna 2026 är
   omnumrerade** och listan över kaninerna under **Gör nu så här:**.
4. Klicka **Kopiera listan** och skicka den till uppfödaren. Klicka sedan **Klar**.

### Använda genetiksidan

**Genetik** i menyn visar populationsgenetiken för din genbank. Sidan räknar om vid
första anropet och kan ta upp till en minut.

1. Välj **Genbank** om du ansvarar för flera. Genbanken och fliken står i adressen, så
   du kan spara en länk till en flik, och webbläsarens bakåtknapp tar dig till fliken du
   var på innan.
2. **Översikt** – överst står **Läget**: några korta rader om Ne jämfört med FAO:s gräns
   50 och målet 100, om inavelsökningen per generation (ΔF) jämfört med FAO:s gräns
   1 %, och om hur många founderdjur som har bara 1 bärare kvar. Finns det founderdjur
   utan bärare i beräkningen men med möjliga bärare att leta upp, får de en egen rad. En
   bock betyder att läget är bra, en varningstriangel att du ska hålla ögonen på det och
   ett utropstecken att något behöver göras. **Se vilka** går till tabellen
   Founderdjurens läge. Sedan kommer nyckeltalen **Kaniner i beräkningen** (med datumet
   som räkningen börjar från), **Effektiv populationsstorlek (Ne)** (målet är minst 50,
   helst 100), **Effektivt antal founderdjur (FE)** och **Medelsläktskap (MK)**. Det
   finns ingen gräns för vad som är ett högt medelsläktskap, så kortet visar i stället
   de två senaste stängda åren under dagens tal; de räknas på varje års kaniner och
   jämförs med varandra, inte med dagens tal. Sedan kommer diagrammet **Founderdjur med
   störst andel av generna**, rutan **Inavel** med genomsnittlig inavel (F) och
   inavelsökning per generation (ΔF), **Genetiska trender** med ett mått i taget och
   tabellen **Founderdjurens läge**. Tabellen visar först founderdjuren med 1 bärare
   kvar, sedan de utan bärare som har kaniner att leta efter (kaniner utan dödsdatum som
   inte är med i beräkningen), sedan 2–3 bärare och Liten andel. Knappen **Visa N till**
   visar resten: Ok och de utan bärare där det inte finns någon kanin att leta efter.
   Numren på founderdjuren och bärarna är länkar till kaninernas sidor. Founderdjur är
   rasens ursprungsdjur, kaniner utan kända föräldrar i stamboken. Korten visar läget i
   dag; trenden har ett värde per stängd årsrapportering. I trenden för Ne är en ihålig
   punkt en osäker skattning, från färre än 30 kaniner; för musen över punkten så syns
   Ne med osäkerheten och antalet kaniner. **Visa som tabell** under diagrammet visar
   samma värden år för år, också med tangentbord och skärmläsare.
3. **Avelsprioritet** – kaninerna sorterade efter hur viktiga de är för aveln:
   **Högsta**, **Hög** eller **Övriga**. Tabellen har **Individnummer** (en länk till
   kaninens sida), **Namn**, **Besättning** (en länk till besättningens sida, med
   uppfödarens kontaktuppgifter), **Kön**, **Född**, **Ovanliga gener (0–100)**, **Unika
   gener** och **Skäl**, som står i sin helhet. Knapparna **Högsta (N)**, **Hög (N)** och
   **Övriga (N)** slår av och på nivåerna; en bock visar vilka som är på. **Sortera per
   besättning** samlar varje besättnings kaniner inom varje nivå, så att du ser vilka
   uppfödare du ska kontakta om kaninerna med högsta prioritet. **Ladda ner CSV** sparar listan med de nivåer som är
   på och i den ordning som Sortera per besättning ger, med svenska rubriker, i en fil
   som Excel öppnar. Både att öppna listan och varje nedladdning loggas i
   aktivitetsloggen: vem, när och vilka kaniner som visades eller fanns i filen. I
   testmiljön går listan inte att ladda ner. På en smal
   skärm drar du tabellerna i sidled för att se alla kolumner.
4. **Parningsförslag** – ange **Max antal par**, **Max inavel (F)** och **Max per hane**
   och klicka **Beräkna**. Tabellen visar paren med **Förväntad F**, **ΔGD**, **MSI**
   (1 = utmärkt, 6 = dålig) och **Skäl**.

Panelen **Förklaringar** på varje flik förklarar förkortningarna och vilka kaniner som är
med i beräkningen. Regeln för vilka kaniner som räknas är preliminär tills styrelsen har
beslutat. Frågetecknen vid rubrikerna ger samma text som verktygstips; du når
dem också med tabbtangenten. Står det under Genetiska trender att värdena för Ne räknas
fram, laddar du om sidan om en stund.

### Skapa och redigera besättningar i din genbank

Via **Administrera** → **Adminpanel** når du **Besättningar i Gotlandskanin** (eller din
genbank) och **Genbanker**. Här skapar du nya besättningar och rättar
kontaktuppgifter; stegen är samma som för administratör, se
[Skapa en besättning](#skapa-en-besättning) och [Besättning – redigera](#besättning--redigera).
En besättning kan ha flera ägare: huvudmedlemmen i medlemskapet som besättningen hör
till, och konton med rollen Besättningsägare. Administratören och
matrikeladministratören kopplar besättningen till ett medlemskap i matrikeln med
**Koppla besättning**, genbanksansvarig bara i sin egen genbank. Administratören och
genbanksansvarig kan också skapa en ny besättning där med **Ny besättning**; den
kopplas direkt. Rollen ger administratören, se
[Byta ägare på en besättning](#byta-ägare-på-en-besättning).

### Arbeta i inkorgen

Medlemmarna fotograferar sina pappersintyg och bevis och laddar upp fotona eller mejlar
dem till föreningens Stamboken-adress. Varje uppladdning och varje mejl blir ett ärende i
**Inkorg**: typen **Uppladdning**, **Mejl** med bilagor och **Meddelande** utan. Ärenden av
typen **Kontroll** kommer från årsrapporten, till exempel ett anmält köp. Inkorgen är för
administratörer, genbanksansvariga och genbankshjälpare, och alla tre kan se hela kön.

Ett ärende hör till den genbank som kaninens nummer på intyget anger, inte avsändarens
besättning. Pekar alla intyg i ett nytt ärende ut den andra genbanken flyttas ärendet dit av sig
självt, och historiken säger varför. Annars flyttar du det med knappen **Flytta till
mellerudskanin** (eller gotlandskanin) vid **Genbank** i ärendets uppgifter. Knappen finns för
dig som arbetar i någon av de två genbankerna, så länge ingen annan har ärendet, inget är sparat
genom det och det inte väntar på svar. Arbetar du inte i den nya genbanken läggs ärendet i kön där,
och de som arbetar där får en notis. Har den som har ärendets besättning ingen besättning i den nya
genbanken blir ärendet utan besättning.

1. Öppna **Inkorg** i menyn och klicka på ett ärende i listan. Ärendet visas bredvid
   listan. Klicka **Börja registrera**: då tar du ärendet och kommer till registreringen.
   Har någon annan ärendet står det **Ta över från** och personens förnamn; klicka det
   om du ska ta över. I registreringen heter knapparna **Jag tar den** och **Ta över**.
2. Välj ett dokument i listan till vänster. Vrid fotot med **Vrid vänster** eller
   **Vrid höger** tills intyget står rätt. Vridningen sparas bara medan du har ärendet och
   innan kopian finns; den följer också med när du bekräftar maskningen, och kopian görs
   efter den. Har du vridit fotot utan att ha ärendet börjar du om från den sparade
   vridningen när du tar det.
   Är fotot taget snett rätar du upp det med reglaget **Räta upp**, upp till 15 grader åt
   vardera hållet, eller klickar **Hitta pappret**: då räknar Stamboken ut hur mycket fotot
   lutar och sätter vinkeln. Ingenting ändras förrän du klickar **Spara vinkeln**; kopian,
   tolkningen och utsnittet till uppfödaren görs av fotot med den sparade vinkeln. Klicka
   **Tolka igen** efteråt om fotot ska läsas om. **Nollställ** sätter vinkeln till 0.
   Zoom, **Kontrast** och **Förstärk blyerts** ändrar bara hur fotot visas. Med musens
   rullhjul zoomar du in och ut där pekaren står, och på en pekskärm zoomar du med två
   fingrar. Ange **Typ**
   (Intyg, Bevis, Årsblankett eller Annat) och **Format**.
3. Ett intyg: välj **Ny kanin** eller **Pappersintyg på en kanin som finns** och skriv av
   pappret i tabellen. Varje rad har kolumnerna **Inläst** (det bildtolkningen läste),
   **Pappret** (det du skriver av från fotot) och **Registret** (det Stamboken har), och en
   status i ord som säger vad raden prövades mot:
   - grön: raden **stämmer med registret**. Eller så **finns** mor, far eller kaninen **i
     registret**, intygsnumret är **ledigt**, numret **passar kullen** (eller **passar en ny kull**), **kullen finns i
     registret** eller färgen **finns i färglistan**.
   - orange: raden **skiljer sig från registret**. Eller så **finns** numret **inte i
     registret**, det **finns redan i registret**, **används redan**, **numret är redan
     använt** (av en makulerad kanin), **passar inte kullen** eller **hör till en annan genbank**.
     Det gäller också en förälder av fel kön, en färg som inte finns i listan eller stavas
     annorlunda, och ett intygsnummer som är för långt, ersätter ett digitalt intyg eller **inte
     ser ut som ett intygsnummer** (till exempel ett datum: ett intygsnummer är siffror, ibland
     med några bokstäver efter);
   - gul: **osäker** (inget ifyllt, men tolkningen läste något där);
   - grå: **inget att jämföra**.

   Frågetecknet ovanför tabellen förklarar färgerna. Statusen räknas om medan du skriver, och
   överst står hur många rader som är i ordning, är osäkra, avviker eller är utan jämförelse. Under **Mor**
   står **Morfar** och **Mormor**, under **Far** **Farfar** och **Farmor**. Dem skriver du av
   bara för att jämföra; de sparas inte.
   - **Ny kanin**: Registret visar mor och far med namn och deras föräldrar. Har mor och far en
     kull född den dagen visas kullens antal. Vid **Individnummer på pappret** står "Stamboken ger"
     och numret kaninen skulle få. Finns numret redan står **finns redan i registret**. Får
     du se den kaninen, och är numret skrivet precis som kaninens, står också knappen **Byt till
     kanin som finns**, som byter läge och fyller i numret. Vid **Intygsnummer** står "ledigt" när numret är ledigt.
   - **Pappersintyg på en kanin som finns**: skriv kaninens nummer vid **Individnummer i
     Stamboken**. Då visar Registret det Stamboken har om kaninen, rad för rad, så att du ser om
     pappret stämmer med den. Bara de tre numren överst sparas. Har kaninen en platshållare från
     det gamla registret i stället för intyg (SAKNAS-… eller FOUNDER-…) står **intyg saknas**, och
     ett ledigt intygsnummer ersätter platshållaren.

   Kaninen söks i den genbank som bokstaven i dess nummer anger, också när ärendet ligger i den
   andra genbanken. Arbetar du i båda jämförs kaninen som vanligt, och en kontroll säger att du
   ska flytta ärendet dit. Arbetar du bara i ärendets genbank står bara att numret hör till den
   andra genbanken och att du ska flytta ärendet dit; då kan du inte spara intyget.

   Finns ett nummer du skrivit inte i genbanken står "Menar du:" med de kaniner vars nummer är
   ett tecken ifrån; klicka en för att fylla i den. På en osäker rad fyller **Ta inläst** i det
   tolkningen läste, med numret skrivet som i Stamboken (G1 2511 blir G1-2511). Under tabellen
   står kontrollerna, till exempel "Mor och far finns i Stamboken", "Numret stämmer med kullen"
   och "Intygsnumret är ledigt". De räknas också om medan du skriver.
   Rader med stjärna (*) är obligatoriska. En ny kanin behöver, som när du registrerar en kanin
   själv, individnumret och intygsnumret på pappret, kön (**Hona** eller **Hane**),
   födelsedatum, färg ur genbankens lista, antal födda, antal levande efter 6 veckor (högst antal
   födda), mor och far. Pappersintyg på en kanin som finns behöver de tre numren överst. Går
   intyget inte att läsa letar du fram uppgifterna innan kaninen sparas: **Spara och nästa** går
   inte att klicka förrän allt obligatoriskt är ifyllt, och under knappen står "Kvar att fylla i"
   med det som fattas. En rad som skiljer sig från registret hindrar inte att du sparar.
   När allt obligatoriskt är ifyllt står **När du sparar** ovanför knappen. Där står vad Stamboken
   kommer att göra: Stamboken provar att spara, läser av vad som skulle sparas och ångrar sedan
   allt. För en ny kanin står det vilket nummer den får, om den läggs i en kull som redan finns
   eller om en ny kull skapas, och vilka antal kullen får. För ett pappersintyg står det om
   kaninen får intyget, om det ersätter ett annat, eller om inget ändras. Skulle sparandet
   avvisas står skälet där, i orange. Har du skrivit in individnumret själv, och det inte är det
   bildtolkningen läste, står "Numret … är inskrivet för hand. Kontrollera det mot intyget."
   Jämför numret med fotot en gång till innan du sparar. Efter sparandet står du kvar på intyget
   för kopian och försäljningen.
   Har köparen skickat in intyget på en ny kanin, alltså när kaninen är född i en annan besättning
   än ärendets, visas **Försäljningen till** ärendets besättning med fältet **Säljdatum**. Har
   tolkningen läst ett datum på fotot fyller du i det med **Använd datumet på fotot**. Står inget
   säljdatum på intyget frågar du uppfödaren och den som skickade in innan du sparar. Knappen heter då **Spara kaninen och
   försäljningen**: kaninen registreras i uppfödarens besättning och säljs till köparen i samma
   steg. Avvisas försäljningen, till exempel för att säljdatumet är tidigare än 43 dagar efter
   födseln, sparas ingenting. Är försäljningen sparad går registreringen inte längre att ångra
   eller rätta från ärendet, så läs **När du sparar** innan du klickar.
   Klicka **Spara och nästa**. Ett fel visas vid raden det gäller.
   Stämmer inte individnumret på pappret med Stambokens öppnas samma ruta som för
   uppfödaren, se [När pappret och Stamboken har olika individnummer](#när-pappret-och-stamboken-har-olika-individnummer).
   Stämmer pappret lämnar du ärendet till genbanksansvarig.
   Har kaninen redan samma intygsnummer i Stamboken, som de flesta kaniner från det gamla
   registret, ändras ingenting i registret: fotot kopplas till kaninen så att kopian kan läggas
   på den. Det får också en genbankshjälpare göra.

   Är bildtolkningen på har Stamboken redan läst fotot. Det som lästes och som registret
   bekräftar är ifyllt. Rader där tolkningen var osäker, eller där det lästa avviker från
   registret, är tomma med det som lästes under **Inläst**: skriv av dem från fotot. Jämför alltid
   varje rad med fotot innan du sparar; inget sparas förrän du klickar **Spara och nästa**. Har du
   vridit fotot rätt efteråt klickar du **Tolka igen**, så läses det igen några minuter senare.
   Ett foto som är för litet (under 1000 bildpunkter på kortsidan) tolkas inte av sig självt:
   be uppfödaren om ett större foto, skriv av fälten, eller klicka **Tolka igen** för att tolka det
   ändå.
   Det du har skrivit skrivs aldrig över: har du redan börjat fylla i när tolkningen blir klar
   står "Bildtolkningen har läst fotot", och först när du klickar **Fyll i det inlästa** läggs
   det in.
4. Dölj säljaren och köparen. Kortet har en egen väljare för **Format**, och formatet sparas med
   kopian. Det nya intyget (formatet **Intyg B (nytt, tomt)**) har inga rutor för säljare och köpare
   och maskas inte: kortet heter **Kopian på kaninen**, kopian blir hela fotot och du klickar
   **Bekräfta kopian och nästa**. Syns något annat än intyget på fotot, till exempel ett kuvert,
   täcker du det med en svart ruta. Alla andra intyg, och ett utan angivet format, maskas så här. Kopian på kaninen är det som syns innanför ramen; fotot
   utanför är dämpat. Ramen finns redan och behåller intygets övre två tredjedelar, ned till
   säljaren och köparen. Dra ramens kant eller hörn så att säljarens och köparens uppgifter
   hamnar utanför, eller välj den och använd piltangenterna (Skift ändrar storleken, Delete
   tar bort den). Inne i ramen flyttar du fotot som vanligt när det är inzoomat. **Ta bort ramen** tar bort den; utan ram blir hela fotot kopian. Syns något mer innanför ramen täcker du det med
   en svart ruta: **Lägg till ruta**, och flytta den på samma sätt. Klicka **Bekräfta
   maskningen och nästa**. Ramen, rutorna och fotots vridning och vinkel skickas tillsammans, så
   kopian görs som du ser fotot. Vinkeln går inte att ändra här. **Hitta pappret** lägger
   ramen runt pappret utom dess nedre tredjedel, med fotot vridet som du ser det. Visar intyget ingen säljare eller köpare tar du bort ramen och
   rutorna, kryssar i **Fotot visar inga säljar- eller köparuppgifter** och klickar
   **Bekräfta maskningen och nästa**. Har du
   jämfört intyget med registret och de stämmer, kryssa i **Jag har jämfört intyget med
   registret och de stämmer** innan du bekräftar. När tolkningen hittade kaninen och alla
   kontroller gick igenom står "Förslag: stämmer" under rutan, men det är du som avgör och
   kryssar. Kaninen får då märkningen **Intyget kontrollerat**. Kopian läggs
   på kaninen som pappersintyg. Därefter går vridning och typ inte att ändra. Blev maskningen
   fel klickar du **Gör om maskningen** på det klara dokumentet: handläggaren kan det medan
   ärendet är öppet, genbanksansvarig för kaninens genbank och administratör när som helst.
   Kopian på kaninen ersätts. Är kaninen i en genbank där du inte är hjälpare lämnar du ärendet
   till genbanksansvarig. Har kaninen fått ett annat intygsnummer sedan fotot sparades kan du
   inte kryssa i att intyget stämmer.
5. Visar intyget en försäljning registrerar du den innan du bekräftar maskningen: öppna
   **Visar intyget en försäljning?** och fyll i **Individnummer**, **Köparens besättning**
   eller **Köparen har ingen besättning i genbanken** (sparas på GX1 eller MX1) och **Säljdatum**.
   Har köparen ingen besättning i genbanken fyller du i köparen med samma fält som när du säljer,
   se [Sälja eller flytta en kanin](#sälja-eller-flytta-en-kanin).
   Utan bevis märks ärendet "bevis saknas".
   Har tolkningen läst köparen på fotot står det under **Från fotot**. Klicka **Fyll i från
   fotot**, så läggs köparens besättning in om den finns i Stamboken, annars köparen utanför
   föreningen med namn, postadress och ort, och datumet. Finns besättningen på fotot inte i
   Stamboken fylls ingen köpare i: välj besättningen eller **Köparen har ingen besättning i genbanken**.
   E-posten fylls bara i för en försäljning till och med 2027, så att föreningen kan mejla
   köparen. Telefon och köparens kryss fylls aldrig i. Jämför med fotot innan du sparar.
   Från 2028 väljer du själv hur köparen registreras. Saknas beviset för en försäljning från
   2027 väljer du också **Varför saknas försäljningsbeviset?**.
   Uppgifterna från fotot tas bort när försäljningen sparas, när dokumentet är klart, avfärdat
   eller byter typ och när ärendet stängs.
6. Ett bevis: välj typen **Bevis** och fyll i försäljningen. Beviset blir klart med den.
   Visar beviset två kaniner klickar du **+ Kanin 2 på samma bevis** och fyller i
   **Individnummer, kanin 2**. De två kaninerna sparas med samma köpare och datum, eller inte
   alls om någon av dem nekas. När beviset är klart visas båda kaninerna under **Kaniner på
   beviset**. Visar ett klart bevis med en kanin ändå en till klickar du **Beviset visar en
   kanin till** och fyller i kaninens nummer. Den sparas med samma köpare och datum som den
   första, och du måste kunna spara i ärendet (är det stängt öppnar du det först).
   Är köparen medlem utan besättning i kaninens genbank väljer du **Medlem utan besättning**
   under **Köparen är** och söker medlemmen. Försäljningen registreras då till Externa djur
   (GX1 eller MX1), och inga kontaktuppgifter sparas. Har medlemmen en besättning i
   genbanken står det "Köparen har besättningen …"; klicka **Välj …** för att sälja till den.
   Har försäljningen redan köparens kontaktuppgifter och köparen visar sig vara medlem kan
   matrikelläsare kryssa i **Köparen är medlem i föreningen. Byt kontaktuppgifterna mot
   medlemmen.** och välja medlemmen. Kontaktuppgifterna raderas då, och försäljningen pekar
   på medlemmen. Är kontaktuppgifterna redan sparade för alla kaninerna på beviset frågar
   Stamboken inte efter köparen igen.
7. Ett foto som inte ska sparas: **Avfärda**. **Hoppa över** går till nästa dokument utan
   att spara.
8. När alla dokument är klara eller avfärdade blir ärendet klart, och den som skickade
   in får besked. Står en köpt kanin fortfarande hos säljaren blir ärendet inte klart: under
   **Läge** står till exempel "G9002-2512 står i G9002. Registrera försäljningen till G9001 innan
   ärendet blir klart." Registrera försäljningen i rutan **Köpt kanin** under maskningen, eller
   skicka en försäljningsbegäran. Ska ingen försäljning registreras, till exempel för att en
   begäran drogs tillbaka när köpet inte blev av, klickar du **Klar utan försäljning** och
   bekräftar. Frågan räknar upp alla köpta kaniner som saknar försäljning. Historiken visar att ärendet blev klart utan försäljning av dem. Raden **Kanin** (eller **Kaniner**) visar varje kanin som
   ärendets dokument har lagts in på eller sålts genom, med länk, också när ärendet är stängt. Ett ärende utan dokument, till exempel ett meddelande, stänger du som
   handläggare med **Klar** (**Besvarat** för typen Meddelande) när det är besvarat.

Behöver du fråga något, till exempel om en siffra som är svår att läsa, finns tre knappar.
**Svara avsändaren** mejlar den som skickade in ärendet, också när ärendet saknar besättning.
**Fråga uppfödaren** mejlar innehavaren av en besättning enligt matrikeln. Besättningen som
kaninen på intyget kommer från är ifylld, till exempel **Fråga uppfödaren (G1274)**, och du kan
skriva en annan: hela koden med bokstav, i en genbank där du arbetar. Går uppfödaren inte att
läsa ut av intyget, eller är det avsändarens egen besättning, skriver du själv besättningen som
ska få frågan. **Fråga genbanksansvarig** mejlar genbankens andra genbanksansvariga. Formuläret
visar vem mejlet går till innan du skickar. Skriv frågan och klicka **Skicka**. Med
**Bifoga utsnitt** lägger sig en streckad ram på fotot; dra ramen runt det frågan gäller, så
följer den delen av fotot med mejlet. Ärendet väntar på svar tills svaret kommer. Frågorna och
svaren syns överst i ärendet, med vem frågan gick till, om mejlet har skickats och om svaret har
kommit. När svaret kommer blir ärendet ditt och taget igen, och du får en notis. Ett svar från
någon annan, eller från en avsändare som inte gick att bekräfta, blir ett eget ärende med raden
**Gäller kanske** och en länk till ditt ärende.

**Köpt kanin.** Gäller intyget en kanin som redan står i Stamboken hos en annan besättning än
ärendets, behöver avsändaren en försäljning. Välj då **Köpt kanin** under **Det intyget visar**,
bredvid **Ny kanin** och **Pappersintyg på en kanin som finns**. Valet är redan gjort när
Stamboken har hittat kaninen hos en annan besättning, eller när fotot är ett digitalt intyg. Där
står till exempel "G9002-2512 Kanel står i besättning G9002." Har Stamboken inte hittat kaninen,
skriver du individnumret eller intygsnumret från fotot och klickar **Sök**. Har du redan sparat
intyget visas samma ruta, **Köpt kanin**, under maskningen. När ärendet är ditt och
taget fyller du i **Säljdatum** och klickar **Skicka försäljningsbegäran**. Datumet kan du skriva
eller klistra in som ÅÅÅÅ-MM-DD. Besättningen som har kaninen får samma fråga som när en köpare själv begär kaninen, se
[Begära en kanin du har köpt](#begära-en-kanin-du-har-köpt), och avsändaren får ett mejl om att
frågan är skickad. Ärendet väntar på svar. Avvisas försäljningen stängs ärendet. Godkänns den,
läggs fotot på kaninen och ärendet blir ditt och taget igen: dölj säljare och köpare och bekräfta
maskningen, så hamnar en kopia av intyget på kaninens sida och ärendet blir klart. Ett digitalt
intyg får ingen kopia, så där stängs ärendet direkt. Finns
det fler dokument att lägga in blir ärendet i stället ditt och taget igen. Svaret går till
avsändaren. Drar avsändaren tillbaka begäran blir ärendet ditt och taget
igen. Står kaninen utanför genbanken (GX1/MX1), eller kan säljaren inte få frågan, går begäran
direkt till genbanksansvarig. Är du själv genbanksansvarig heter knappen då **Registrera
försäljningen**, och försäljningen registreras direkt utan något nytt ärende i kön. Avsändaren får
ett mejl om att kaninen är registrerad. Väntar ärendet på svar och har fler intyg, skickar du
begäran för nästa intyg på samma sätt, utan **Arbeta vidare**. Ärendet väntar tills alla begäranden
är besvarade. Under ärendet listar **Mejl från Stamboken** vad avsändaren och köparen har fått.
Ett intyg vars begäran är besvarad har statusen **Försäljningen godkänd** eller **Försäljningen
avvisad**, och ett godkänt intyg kan inte öppnas igen. Ett godkänt pappersintyg i ett öppet ärende
står i stället som **Inlagt, maskning kvar** tills kopian är gjord. Ligger en begäran som ärendet har skickat hos
genbanksansvarig, och är du genbanksansvarig, svarar du direkt i ärendet med **Svara i säljarens
ställe**. Har köparen själv begärt kaninen leder **Öppna begäran** till det ärendet. Har ärendet
skickat en begäran av misstag, till exempel om fel kanin, klickar du **Dra tillbaka begäran**.
Säljaren får då veta att hen inte behöver göra något. Sedan kan du skicka en ny eller stänga ärendet. Säljaren får en notis i Stamboken när genbanksansvarig har
registrerat försäljningen. Är alla
dokument klara men ärendet fortfarande öppet, klickar du **Klar**. Väntar en försäljningsbegäran
från ärendet går det inte, och inte heller **Skräp** eller **Dubblett**. Ärendet stängs själv när
begäran är besvarad.

**Försäljningsbegäran hos genbanksansvarig.** En begäran som säljaren inte har svarat på inom 14
dagar, som säljaren inte kan få, som säljaren har avvisat, eller där kaninen har en registrerad
händelse på säljdatumet eller senare (till exempel säljarens **Finns kvar** den 31 december), blir
ett ärende i kön med rubriken **Försäljningsbegäran**. Det visar kaninen, köparen, säljaren,
säljdatumet och varför begäran har kommit hit, och säljarens skäl när säljaren har avvisat den.
Har säljaren angett ett annat säljdatum än köparen står det också.
Gäller det en händelse efter säljdatumet rättar du först historiken på kaninens sida. Ärendet tas
inte som andra ärenden. Är du genbanksansvarig i köparens genbank klickar du **Svara i säljarens
ställe**. Kontrollera **Säljdatum** och klicka **Godkänn försäljningen**, så registreras
försäljningen från säljarens besättning till köparens. Stämmer det inte, klicka **Avvisa**, skriv
ett **Skäl** (köparen får läsa det) och klicka **Avvisa begäran**. Ärendet stängs av sig självt
när begäran är avgjord, också om säljaren svarar eller köparen eller ärendets handläggare drar
tillbaka den först.

Har avsändaren flera besättningar och ärendet ingen, väljer du besättning under
**Besättning** i ärendet. Den besättning som numren på intygen pekar på är förvald. Valet går
att ändra tills något har sparats genom ärendet.

Intyg på ungar vars mor ännu inte är överförd visas inte i kön. De har läget **Väntar på att
modern överförs** och kommer till kön när modern stod i besättningen på födelsedagen.
Registrera därför modern och köpet först. När du sedan registrerar den första ungen
registreras kullen från årsrapporten samtidigt, om medlemmen inte redan har slutfört den.
Mor, far och födelsedatum måste stämma med kullen i rapporten. I ärendet står medlemmens
svar: om ungen fanns kvar eller var såld, till vem och när. Försäljningen registrerar du själv.

Går ärendet inte att avsluta väljer du **Väntar på förälder** (ange förälderns
individnummer; ärendet blir taget igen när föräldern läggs in), **Ofullständig** (skriv
vad som saknas), **Lämna till genbanksansvarig** (för en korrigering eller ett beslut),
**Dubblett** (ange numret på det andra ärendet) eller **Skräp**. **Arbeta vidare** tar
upp ett väntande ärende igen. I ärendet bredvid listan lämnar **Lägg tillbaka** ett
ärende du har tagit, så att någon annan kan ta det. Genbanksansvarig och administratör kan också **Öppna igen** ett
stängt ärende och tilldela ärenden:

- ett ärende: i registreringen, under **Tilldela ärende** och numret, välj person och
  klicka **Tilldela**;
- alla öppna ärenden i en besättning: i inkorgen, under **Ge en hel besättning till en
  person**, skriv **Besättning**, välj **Till** och klicka knappen med antalet, till
  exempel **Tilldela 3 ärenden**.

När du har tagit, tagit över, lagt tillbaka eller tilldelat ett ärende visas en rad längst
ned med knappen **Ångra**. Klickar du den står det "Ändringen har ångrats."

Sparades en bild i ett mejl inte, till exempel för att filen var för stor, kan du klicka
**Be avsändaren bifoga bilden** i ärendet bredvid listan och skriva ett **Meddelande till
avsändaren**. Det går när ärendet är ditt och avsändaren är känd. När du
klickar **Skicka** blir ärendet Ofullständig, och avsändaren kan svara på mejlet med
bilden.

En genbankshjälpare sparar bara det en uppfödare får spara: en ny kanin, pappersintyget
på en kanin som saknar intyg och en försäljning med datum efter kaninens senaste
händelse. En korrigering lämnar hjälparen till genbanksansvarig.

### Skärmarna – genbanksansvarig

#### Genetik

<!-- route: /stamboken/genetik -->

Rubriken **Genetik** med rullgardinen **Genbank** och flikarna **Översikt**,
**Avelsprioritet** och **Parningsförslag**. Uppfödare utan ansvar för någon genbank ser
sidan men får ingen genbank att välja. Se [Använda genetiksidan](#använda-genetiksidan).

![Genetik, översikt](genetik-oversikt-desktop.png)

![Genetik, avelsprioritet](genetik-prioriteringar-desktop.png)

![Genetik, parningsförslag](genetik-parningsforslag-desktop.png)

#### Registrera kanin

<!-- route: /stamboken/registrera -->

Rubriken **Registrera kanin** och fältet **Besättning**. När du har valt besättning visas
**Fotografera eller ladda upp intyget** med **Ta foto eller välj filer** (som heter
**Lägg till fler bilder** när en fil är vald) och **Skicka**,
och under det länken **Registrera utan foto**, som först frågar "Varför finns inget foto av
intyget?". Sidan finns för genbanksansvarig, genbankshjälpare och administratör;
genbankshjälparen ser inte **Registrera utan foto**. Se [Registrera en kanin i en annan besättning](#registrera-en-kanin-i-en-annan-besättning).

#### Adminpanelen för genbanksansvarig

Samma panel som administratörens men med färre flikar: **Översikt**, **Besättningar i
din genbank**, **Genbanker** och **Utskick**. Rollraden lyder "Inloggad som genbanksansvarig ·
Gotlandskanin". Besättningslistan visar bara besättningarna i dina genbanker. Den har
sökfältet "Sök besättningsnummer eller namn…" och filtren **Status** och **Ägare**, och
**Genbank** om du ansvarar för fler än en. På genbankssidan kan du bara ändra **Namn**. Flikarna **Användare** och **System** finns
bara för administratör.

![Adminpanelen för genbanksansvarig](manager-admin-desktop.png)

![Besättningar för genbanksansvarig](manager-besattningar-desktop.png)

#### Inkorg

<!-- route: /stamboken/inkorg -->

På en bred skärm har sidan tre delar: lägena, listan och det valda ärendet. På en mindre
skärm ser du listan eller ärendet, och **Tillbaka till listan** går tillbaka. Den som inte
arbetar i kön får "sidan finns inte".

**Lägena** till vänster, med antal: **Nya** (ingen har tagit ärendet), **Mina** (ärenden
du har tagit, också de som väntar på svar), **Alla öppna** (allt som inte är klart) och
**Klara**. **Vad betyder lägena?** förklarar dem. Utan val visas **Alla öppna**. Där
finns också **Ge en hel besättning till en person** för genbanksansvarig och
administratör.

**Listan** i mitten. Överst väljer du **Mina genbanker** (ärenden i genbanker där du är
genbanksansvarig eller hjälpare, och ärenden utan genbank) eller **Alla**. Utan val visas
**Mina genbanker** för genbanksansvariga och hjälpare och **Alla** för administratörer.
Sedan **Sök besättning**, **Ordning** (**Äldst först** eller **Nyast först**) och antalet
ärenden. Valen ligger i adressen, så en lista går att länka. Varje rad visar numret och
ämnet, avsändaren, besättningen, typen, antalet foton och vem som har ärendet ("Hos" och
namnet, eller "Ingen har tagit det"). Till höger står läget (till exempel **Ny**,
**Taget**, **Ditt** eller **Väntar på svar**) och hur länge ärendet har väntat. Märkena
"kan vara oskarp", "bevis saknas", "står still", "bilden sparades inte" och "har väntat
länge" visar vad som behöver ses över. Upp- och nedpil flyttar markeringen, och Enter
öppnar ärendet. Är listan tom står det "Inga ärenden här." med länken **Visa alla öppna**.

**Det valda ärendet** till höger ("Välj ett ärende i listan." tills du väljer): ämnet,
läget, vem som har det, besättningen och hur länge sedan det kom in. Knapparna
**Börja registrera**, **Ta över från** och ett namn, **Lägg tillbaka** och **Nästa
ärende**. Sedan fotona, mejlet, **Nämnda kaniner** (länkar till kaninerna som mejlet
nämner) och **Om ärendet** med **Skickat av**, **Typ** och **Inkommet**. Länken **Visa
registrering och historik** öppnar [Inkorg – ärende](#inkorg--ärende). En administratör
kan klicka på kontonamnen och kommer då till kontot i adminpanelen.

När bildtolkningen är på står det överst hur många foton som väntar på tolkning och när
den senaste blev klar, och en röd ruta visas om tre foton i rad inte gick att tolka. Har
mejlen till inkorgen inte lästs in på länge visas också en röd rad, till exempel "Mejlen
har inte lästs in sedan" och en tid. Se [Arbeta i inkorgen](#arbeta-i-inkorgen).

#### Inkorg – ärende

<!-- route: /stamboken/inkorg/[id] -->

Tre kolumner på en dator, under varandra på en telefon. Till vänster dokumenten med sin
status (Att lägga in, Väntar på förälder, Inlagt, maskning kvar, Klart eller Avfärdat),
ärendets läge, handläggare, avsändare och meddelande, knapparna som ärendets läge och din
roll tillåter, och **Historik**, som är hopfälld tills du öppnar den. I mitten fotot med
verktygen, varningar som "kan vara oskarp" och "samma bild i ärende 12", och **Typ**,
**Format**, **Avfärda** och, när bildtolkningen är på, **Tolka igen**. Till höger formuläret för
dokumentet: intyget, försäljningen eller maskningen. Ett intyg som tolkats har fälten ifyllda och
färgade efter varifrån värdet kommer, far- och morföräldrarna och kontrollerna under fälten; medan
fotot tolkas står det "Fotot tolkas". Gäller ärendet en genbank där du inte har rollen står det "Du kan läsa det här ärendet men inte
spara: du har inte rollen för den här genbanken." överst, och knapparna för att ta, byta läge och
spara finns inte. Har du inte ärendet står det vem som har det, med **Jag tar
den** eller **Ta över**; du kan bara spara när ärendet är ditt och taget. Ett mejlat ärende visar
avsändarens adress (med "Avsändaren är inte bekräftad" när den inte gick att bekräfta; inget
mejl skickas då till adressen), **Gäller kanske** när det kan höra till ett annat ärende, och
**Sparades inte** med namnen på bilagor som inte är foton eller PDF, är större än 25 MB
eller kom efter de tio första bilderna. På ett klart intyg finns **Gör om maskningen** för dem som
får. **Svara avsändaren**, **Fråga uppfödaren** och **Fråga genbanksansvarig** finns när ärendet är ditt
och taget, se [Arbeta i inkorgen](#arbeta-i-inkorgen).

På ett dokument av typen Årsblankett finns **Mata in årsrapporten**, som öppnar blanketten
bredvid rapportformuläret, se [Årsrapport för en besättning](#årsrapport-för-en-besättning).

Ärenden av typen Kontroll ser lite annorlunda ut:

- **Anmält köp** – en medlem har anmält ett köp i årsrapporten. Kortet visar **Kanin**,
  **Säljare**, **Köpare** och **Datum**. **Registrera försäljningen** öppnar kaninens sida
  med säljdialogen ifylld. Väntar säljarens egen försäljning står det i stället att du
  godkänner den i årsrapportens statusvy, med länken **Öppna statusvyn**.
- **Intyget mot registreringen** – uppfödaren har registrerat en kanin från ett foto i
  årsrapporten eller i Lägg till kanin, eller en medlem har laddat upp fotot från kaninens
  sida. Då står det om medlemmen kryssade i att raderna stämmer, och det medlemmen skrev
  under **Stämmer något inte?** Jämför fotot och tolkningen med det som registrerades och klicka
  **Stämmer**, eller **Rättat** när du har ändrat kaninen så att den stämmer med intyget.
  Därefter visas maskningen av fotot. Med **Kontrollera igen** ändrar du Stämmer eller Rättat
  innan du maskar. När du har bekräftat maskningen hamnar kopian på kaninen och ärendet stängs.
- En försäljning från länken i inbjudan – ärendet säger "Avgörs i
  årsrapportens statusvy." med länken **Öppna statusvyn**, där du godkänner eller
  avvisar den, se [Status för årsrapporten](#status-för-årsrapporten).

En administratör kan klicka på kontonamnen i ärendet och kommer då till kontot i
adminpanelen.

---

## Del 3 – Administratör

Adminpanelen öppnas från **Administrera** → **Adminpanel** och finns bara i riktiga stamboken.
Flikarna är **Översikt**, **Användare**, **Besättningar**, **Genbanker**, **Utskick** och
**System**.
Ändringar sparas när du klickar **Spara** eller slår om ett reglage. Det kommer inget
bekräftelsemeddelande, utan listan visas igen. Fel visas som en röd ruta högst
upp på sidan.

### Hitta en användare

1. Klicka fliken **Användare**.
2. Skriv i sökfältet (kontonummer, användarnamn, e-post eller namn). Listan visar
   träffarna medan du skriver, och varje ord ska finnas med, i vilken ordning som helst.
   Rullgardinerna **Roll**, **Konto**, **Riktiga stamboken** och **Webbkurs** avgränsar
   listan direkt.
3. Klicka användarnamnet för att öppna kontot.

Kolumnen **Status och åtkomst** visar märkena **Webbkurs** (validerad),
**Riktiga stamboken**, **Google** (kontot har en Google-inloggning) och **Inaktiv**.

### Ge eller ta bort en roll

1. Öppna användaren och gå till kortet **Roller**.
2. Välj **Roll**: Administratör, Matrikeladministratör, Genbanksansvarig,
   Genbankshjälpare, Läsrätt eller Besättningsägare. För Genbanksansvarig,
   Genbankshjälpare och Läsrätt väljer du **Genbank**;
   för Besättningsägare söker du besättningen i **Besättning**.
3. Klicka **Lägg till roll**.
4. Ta bort en roll med **Ta bort** på raden.

Administratör, Matrikeladministratör, Genbanksansvarig och Genbankshjälpare kan bara ges
till ett konto som loggar in med föreningskontot (Google, en adress som slutar på
@gotlandskaninen.se). Annars står det "En roll kan bara ges till ett konto som loggar in
med föreningens Google-konto. Kontot kopplar sitt Google-konto först." Kontot loggar
sedan bara in med föreningskontot; kod och lösenord fungerar inte för det. Läsrätt och
Besättningsägare kräver inget föreningskonto. Besättningsägare kräver i stället att
kontot är kopplat till en person i besättningens medlemskap, se
[Byta ägare på en besättning](#byta-ägare-på-en-besättning).

Tar du bort din egen administratörsroll frågar Stamboken "Ta bort din
administratörsroll?" och loggar ut dig ur panelen. Den sista administratörsrollen går
inte att ta bort.

### Återställa ett lösenord

1. Öppna användaren och klicka **Återställ lösenord** i kortet **Lösenord**.
2. Det nya lösenordet visas en enda gång. Klicka **Kopiera** och skicka det via en
   säker kanal, till exempel Signal eller telefon, aldrig sms eller e-post.
3. Klicka **Klar**.

Högst tio återställningar per timme och administratör.

En medlem kan också logga in med en kod i stället för lösenord, se
[Logga in med kod](#logga-in-med-kod). Ett konto med en roll loggar bara in med
föreningskontot, så där hjälper ett nytt lösenord inte för inloggningen. Lösenordet
behövs däremot när Google-inloggningen ska bytas, se
[Användare – redigera](#användare--redigera).

### Ge tillgång till riktiga stamboken

I kortet **Status och åtkomst** på användarens sida:

- **Tillgång till den riktiga stamboken i den nya versionen** – är på för alla aktiva
  konton, och ett konto som en medlem skapar själv får den direkt. Med tillgång hamnar
  användaren i riktiga stamboken vid inloggningen och byter till testmiljön i
  kontomenyn. Utan tillgång hamnar kontot i testmiljön och har inget val **Byt till
  riktiga stamboken**.
- **Webbkurs genomförd (validerad)** – i produktion frågar nya Stamboken inte efter den.
  Gamla Stamboken kräver den, både vid Google-inloggning och för att visa kaninerna
  efter en lösenordsinloggning, och en redaktör behöver den för hemsidans redigering
  (`/admin`). Stäng därför inte av den för någon som använder gamla Stamboken eller
  redigerar hemsidan.

Reglagen sparas direkt.

### Inaktivera eller aktivera ett konto

1. Öppna användaren och slå av **Kontot är aktivt** i kortet **Status och åtkomst**.
2. Bekräfta "Inaktivera kontot?" med **Inaktivera**. Alla användarens sessioner
   avslutas.

Aktivera igen med samma reglage och **Aktivera**.

### Radera kontots uppgifter

Gäller ett konto som inte har någon annan roll än läsrätt och inte är kopplat till
någon person i matrikeln. En person i matrikeln anonymiseras i stället där, och då töms
kontot också. Ditt eget konto kan du inte radera.

1. Öppna användaren och klicka **Radera kontots uppgifter** i kortet med samma namn.
2. Bekräfta "Radera kontots uppgifter?" med **Radera**.

Namn, e-post, inloggningar och profilbild raderas, och kontot maskeras i
ändringsloggen. Det går inte att ångra. Raden finns kvar som raderad-*nummer*, eftersom
andra uppgifter pekar på den, och sidan visar en gul ruta om det.

### Skapa en besättning

1. Klicka fliken **Besättningar** och sedan **Ny besättning**.
2. Välj **Genbank** och skriv **Besättningsnummer** med enbart siffror; bokstaven G
   eller M läggs till automatiskt. Numret väljer du själv, vanligen medlemsnumret.
3. Fyll i **Besättningsnamn**, **Startdatum** och om **Besättningen är aktiv**.
4. Under **Kontaktperson**: **Namn**, **E-post**, **Mobiltelefon**, **Fast
   telefonnummer**, **Hemsida** och **Gatuadress**, var och en med **Synlighet**
   (Inte offentligt, Synligt för inloggade, Synligt för alla).
5. Klicka **Skapa besättning**.

"Besättningsnumret finns redan. Välj ett annat nummer." betyder att numret är upptaget.
Koppla sedan ägaren, se nästa avsnitt.

### Byta ägare på en besättning

En besättning kan ha flera ägare: huvudmedlemmen i medlemskapet som besättningen hör
till, och konton med rollen Besättningsägare. Huvudmedlemmen ändras i matrikeln, och där
kopplar du också besättningen till ett medlemskap med **Koppla besättning** (eller skapar
den med **Ny besättning**). Rollen
Besättningsägare byter du så här:

1. Öppna besättningen under **Besättningar**. Under **Ägare** står nuvarande ägare som
   länkar.
2. Klicka ägaren som ska tas bort, och på användarens sida **Ta bort** vid rollen
   **Besättningsägare G1274**.
3. Öppna den nya ägaren under **Användare**, välj **Roll** Besättningsägare, sök
   besättningen i **Besättning** och klicka **Lägg till roll**.

Rollen går bara att ge när besättningen är kopplad till ett aktivt medlemskap och kontot
är kopplat till en person i det (huvudmedlem, familjemedlem eller skötare). Annars
står det "Besättningen är inte kopplad till något medlemskap. Koppla den i matrikeln
innan du ger rollen besättningsägare." eller att kontot först ska kopplas till en
person i medlemskapet. Båda kopplingarna görs i matrikeln. Roller som redan finns
ligger kvar.

### Avsluta ett medlemskap

Avsluta medlemskapet bara när hela medlemskapet ska sluta. Slutar en person men andra är kvar
väljer du **Avsluta** på personens rad i matrikeln; är det huvudmedlemmen, välj först **Gör
till huvudmedlem** för efterträdaren.

Kaninerna tas om hand först. Medlemskapet avslutas sist.

> **Viktigt:** när medlemskapet är avslutat når medlemmen inte längre besättningen genom
> medlemskapet och kan inte själv lämna någon årsrapport. Undantaget är ett konto med den
> äldre rollen **Besättningsägare**, se nedan.

Gör så här för varje aktiv besättning som medlemskapet har, även en utan kaniner.

**En årsrapportsrunda är öppen:**

1. Medlemmen lämnar [årsrapporten](#årsrapport-för-en-besättning). Hen kryssar **Jag avslutar
   min besättning**, väljer **Jag vill även avsluta mitt medlemskap** och fyller i döda och
   sålda kaniner. Bara huvudmedlemmen kan välja vad som händer med medlemskapet. Valet visas
   inte om medlemskapet har en annan aktiv besättning. Då meddelar huvudmedlemmen sitt besked
   till genbanksansvarig på annat sätt.
2. Rapporten stänger varken besättningen eller medlemskapet av sig själv, och inget behöver
   godkännas för det. Genbanksansvarig ser **Avslutar** och medlemmens val i
   [Status för årsrapporten](#status-för-årsrapporten).
3. Genbanksansvarig går igenom besättningen: väntande försäljningar godkänns eller avvisas
   (får medlemmen välja igen ska det vara klart före nästa steg), och kaniner som är kvar får
   rätt uppgift. Står det **Kontobyte väntar på bekräftelse** ska huvudmedlemmen bekräfta eller
   avböja bytet före steg 5; efter avslutet går det inte.
4. Genbanksansvarig slår av **Besättningen är aktiv** (se
   [Besättning – redigera](#besättning--redigera)) och meddelar matrikeladministratören att
   medlemmen vill sluta. Matrikeladministratören ser inte statussidan.
5. Matrikeladministratören avslutar medlemskapet, se nedan.

**Ingen runda är öppen:** de dödsfall (se
[Rapportera en kanin som död](#rapportera-en-kanin-som-död)) och försäljningar som faktiskt
har skett registreras först, av medlemmen själv eller av genbanksansvarig. Rapportera aldrig en
levande kanin som död eller såld. Har medlemmen kvar levande kaniner kontrollerar
genbanksansvarig deras uppgifter. Genbanksansvarig slår sedan av **Besättningen är aktiv** och
meddelar matrikeladministratören, som avslutar medlemskapet.

**Avsluta i matrikeln** görs av matrikeladministratören (eller administratören). Kontrollera
först under **Besättningar** överst på medlemskapets sida att ingen besättning är aktiv. Har
medlemmen ingen besättning börjar du här.

1. Öppna medlemskapet under **Administrera → Matrikel**.
2. Klicka **Avsluta medlemskap** under **Medlemskap**.
3. Läs rutan och klicka **Bekräfta**.

Det här händer:

- Medlemskapet blir inaktivt.
- Alla aktiva personer i medlemskapet avslutas med dagens datum. De kan inte längre logga in
  med kod.
- Åtkomsten till besättningen genom medlemskapet dras in, liksom alla åtkomster som personerna
  har fått. Ett konto med den äldre rollen **Besättningsägare** har kvar den tills
  administratören tar bort den (se
  [Byta ägare på en besättning](#byta-ägare-på-en-besättning)) eller personen anonymiseras.
- Besättningen får ingen kontaktperson ur medlemskapet, och de kontaktuppgifter som hämtades
  därifrån visas inte längre. Uppgifter som besättningen har egna, också ett eget
  kontaktnamn, står kvar.

Inget raderas när du bekräftar. Besättningen, kaninerna, personuppgifterna och kontona ligger
kvar, och besättningen blir inte inaktiv av sig själv. Vill du radera en persons uppgifter
direkt använder du **Anonymisera**, en person i taget.

**Efter 12 månader anonymiserar Stamboken medlemmen automatiskt.** Tiden räknas från den dag
den sista personen avslutades. Då händer det här, och det går inte att ångra:

- Alla personers namn ersätts med en platshållare och kontaktuppgifterna tas bort.
- Personernas konton töms och kan inte längre logga in.
- Medlemskapets adress, fakturaadress och anteckningar töms. Medlemsnumret står kvar.
- Besättningens kontaktuppgifter tas bort. Besättningen och kaninerna står kvar.

Det sker **inte** så länge någon av personerna har rollen administratör, matrikeladministratör
eller genbanksansvarig eller äger en aktiv besättning, eller så länge en av medlemskapets
besättningar är aktiv. Glöm därför inte att slå av **Besättningen är aktiv**.

Det går inte att ångra: ett avslutat medlemskap öppnas inte igen. Kommer personen tillbaka
lägger du in ett nytt medlemskap. Den gamla besättningen är fortfarande kopplad till det
avslutade medlemskapet och går ännu inte att flytta till det nya.

### Utse genbanksansvarig

1. Klicka fliken **Genbanker** och **Redigera** vid genbanken.
2. Sök användaren i **Ny genbanksansvarig** och klicka **Lägg till genbanksansvarig**.
3. Ta bort ansvar med **Ta bort ansvar** på raden.

Samma sak går att göra från användarens sida med rollen Genbanksansvarig. Rollen kan
bara ges till ett konto som loggar in med föreningskontot, se
[Ge eller ta bort en roll](#ge-eller-ta-bort-en-roll).

### Söka i aktivitetsloggen

1. Klicka fliken **System** och kortet **Aktivitetslogg**.
2. Filtrera på **Område** (Kaniner, Parningar, Ungar, Besättningar, Användare …),
   **Postens id**, **Utförd av**, **Från**, **Till** och **Åtgärd** (Skapad, Ändrad,
   Borttagen, Systemhändelse, Gallring) och klicka **Filtrera**.
3. Klicka en rad för tabellen **Fält / Före / Efter**. **Visa rådata** visar hela
   posten före och efter.

Matrikelns ändringar (medlemskap, personer, konton och åtkomster) finns under
**Matrikeln** överst på sidan. Där filtrerar du på **Åtgärd**, **Utförd av**,
**Medlemsnummer**, **Från** och **Till**. Uppgifter om en anonymiserad person
står som [borttagen].

### Logga ut alla användare

Använd detta om du misstänker att någon obehörig kommit åt ett konto.

1. Klicka fliken **System** och kortet **Aktiva användare**.
2. Klicka **Logga ut alla användare** under **Massutloggning**.
3. Skriv LOGGA UT ALLA i fältet och klicka **Logga ut alla**. Alla loggas ut, du också,
   och händelsen loggas som "Massutloggning — alla sessioner".

### Skärmarna – administratör

#### Adminpanel

<!-- route: /stamboken/admin -->

Startsidan med ett kort per avsnitt och antal: **Användare**, **Besättningar**,
**Genbanker**, **Köpare**, **Utskick** ("Status för utgående e-post, med omförsök och stopp."),
**Medlemsregister** (leder till matrikeln under /medlem) och **System**.
Rollraden visar "Inloggad som administratör". Uppfödare som skriver adressen själva
får "Sidan kunde inte hittas".

![Adminpanel](admin-desktop.png)

#### Användare

<!-- route: /stamboken/admin/anvandare -->

Sökfält, filtren **Roll**, **Konto**, **Riktiga stamboken** och **Webbkurs**, och
tabellen **Nr** (kontonumret), **Användarnamn**, **Namn**, **E-post**,
**Roller**, **Status och åtkomst** och **Senast aktiv**. Saknar ett konto med en roll
namn står det "Namn saknas". Sidstorlek väljs längst ned.

Nya konton skapas inte här. Huvudmedlemmar, familjemedlemmar och skötare skapar
sitt konto själva med en kod, se
[Skapa ditt konto första gången](#skapa-ditt-konto-första-gången). En godkänd
medlemsansökan lägger in medlemmen i matrikeln men skapar inget konto.

![Användare](admin-anvandare-desktop.png)

#### Användare – redigera

<!-- route: /stamboken/admin/anvandare/[userId] -->

Överst användarnamnet och raden "Konto" med kontonumret, namnet och e-posten. Korten
**Profil** (**Användarnamn** låst, **Fullständigt namn**, **E-post**, **Spara**),
**Roller**, **Lösenord**, **Sessioner**, **Status och åtkomst**, **Google-konto länkat**
(om det finns), **Radera kontots uppgifter** och **Senaste aktivitet** (de tio senaste
ändringarna användaren gjort). En gul ruta varnar om en annan administratör ändrat kontot
de senaste fem minuterna. På ett raderat konto visas bara **Status och åtkomst** och
**Senaste aktivitet**, se [Radera kontots uppgifter](#radera-kontots-uppgifter).

Under **Roller** länkar en Besättningsägare-roll till besättningen och visar **Aktiv**
eller **Inaktiv**. Kortet **Sessioner** har två knappar:

- **Logga ut överallt** – avslutar kontots alla sessioner, i riktiga stamboken och i
  testmiljön. Bekräfta i rutan "Logga ut överallt?". Användaren kan logga in igen direkt.
- **Ta bort Google-inloggningen** – bekräfta i rutan "Ta bort Google-inloggningen?".
  Kontot loggas ut överallt och kan inte logga in med Google förrän en ny
  Google-inloggning har kopplats. Har kontot inget lösenord behöver det ett först
  (**Återställ lösenord**). Har kontot en roll går Google-inloggningen inte att ta bort.

![Användare, redigera](admin-anvandare-detalj-desktop.png)

#### Köpare

<!-- route: /stamboken/admin/kopare -->

Sök köpare utanför föreningen på namn eller ort, kanin, säljarens besättning och
period, och se vilka kaniner de har köpt, när och av vem. Varje köpare du ser loggas.
Knappen **Ta bort köparens uppgifter** raderar uppgifterna för den försäljningen, efter
en bekräftelse. Försäljningen står kvar. Bara administratör och genbanksansvarig ser
sidan.

#### Besättningar

<!-- route: /stamboken/admin/besattningar -->

Knappen **Ny besättning**, sökfält, filtren **Genbank**, **Status** och **Ägare**, och
tabellen **Besättning**, **Namn**, **Genbank**, **Ägare**, **Status**. Listan visar
träffarna medan du skriver. Varje ord ska finnas i besättningsnumret, besättningens namn
eller kontaktens namn, i vilken ordning som helst. Klicka besättningsnumret för att
redigera.

![Besättningar](admin-besattningar-desktop.png)

#### Besättning – redigera

<!-- route: /stamboken/admin/besattningar/[herdId] -->

Under namnet står om besättningen är **Aktiv** eller **Inaktiv**. Den gröna knappen
**Öppna besättningens sida** öppnar besättningens sida med fliken **Kaniner**, där
**+ Lägg till kanin** finns.
Kortet **Kontakt för besättningen** med **Redigera**: samma kontaktuppgifter och samma
redigering som på Min besättning, se
[Uppdatera besättningsuppgifter](#uppdatera-besättningsuppgifter). Kortet
**Besättningen** har **Fast telefonnummer**, **Hemsida**, reglaget **Besättningen är aktiv**
och **Spara**. **Spara** går att klicka först när något är ändrat, och sidan visar
"Ändringen är sparad." när det är klart.
Kortet **Ägare** har länkar till ägarnas användarsidor, och texten "En besättning kan ha flera
ägare: huvudmedlemmen i medlemskapet som besättningen hör till, och konton med rollen
Ägare för besättningen. Huvudmedlemmen ändras i matrikeln."
Besättningsnummer och namn kan inte ändras; en inaktiverad besättning behåller sin
historik och kan inte tas bort.

![Besättning, redigera](admin-besattning-detalj-desktop.png)

#### Ny besättning

<!-- route: /stamboken/admin/besattningar/ny -->

Formuläret i [Skapa en besättning](#skapa-en-besättning). **Skapa besättning** är grå
tills genbank och nummer är ifyllda.

![Ny besättning](admin-ny-besattning-desktop.png)

#### Genbanker

<!-- route: /stamboken/admin/genbanker -->

Ett kort per genbank med antal aktiva besättningar och knappen **Redigera**.

![Genbanker](admin-genbanker-desktop.png)

#### Genbank – redigera

<!-- route: /stamboken/admin/genbanker/[gbId] -->

Fältet **Namn** med **Spara**, listan **Genbanksansvariga** med **Ta bort ansvar**,
sökfältet **Ny genbanksansvarig** och **Lägg till genbanksansvarig**.

![Genbank, redigera](admin-genbank-detalj-desktop.png)

#### Utskick

<!-- route: /stamboken/admin/utskick -->

Status för utgående e-post. Överst står larmen när något är fel ("Reläet tar inte emot
e-post från servern" och "Kön står still"), **Senaste utskick** och, när utskicken är
pausade, **Pausad till**. Filtren **Status** (Köad, Skickas, Skickad, Misslyckades,
Studsade, Spärrad, Loggad, Stoppad), **Typ**, **Från** och **Till** ligger i adressen,
så en filtrerad lista går att länka. Tabellen visar **Skapad**, **Typ**, **Mottagare**
(namn, aldrig adress), **Status**, **Försök** och **Senaste fel**, med **Föregående** och
**Nästa** för fler rader. På en telefon blir varje rad ett kort. **Försök igen** finns
på misslyckade, studsade och loggade utskick (ett loggat utskick skickades aldrig) och
**Stoppa** på köade. Har utskicket hunnit
ändra status visas felet från servern. Admin har dessutom **Visa i Gmail** på skickade och
studsade utskick: länken öppnar kopian i föreningens brevlåda, som mottagaren fick den, för
den som har tillgång till brevlådan. Genbanksansvariga ser bara sin genbanks utskick.

#### System

<!-- route: /stamboken/admin/system -->

Korten **Aktiva användare**, **Aktivitetslogg**, **Demosynkronisering** och
**Anropsgränser**. Undersidorna har raden **Systemsidor** för att hoppa mellan dem.

![System](admin-system-desktop.png)

#### Aktiva användare

<!-- route: /stamboken/admin/system/online -->

Vilka som varit aktiva de senaste **1 min**, **5 min** eller **15 min**; uppdateras
var 30:e sekund. Under listan **Massutloggning** med knappen **Logga ut alla användare**.

![Aktiva användare](admin-aktiva-anvandare-desktop.png)

#### Aktivitetslogg

<!-- route: /stamboken/admin/system/audit -->

Ändringarna i Stamboken och, under **Matrikeln**, i matrikeln, med filter och
detaljer per rad, se [Söka i aktivitetsloggen](#söka-i-aktivitetsloggen). Kan loggen inte läsas visas
"Kunde inte läsa aktivitetsloggen just nu." med **Försök igen**.

![Aktivitetslogg](admin-aktivitetslogg-desktop.png)

#### Demosynkronisering

<!-- route: /stamboken/admin/system/synk -->

Status för nattens kopiering till testmiljön: **Startad**, **Avslutad**, **Resultat**
och **Synkroniserade användare**. Bara läsning; synkroniseringen startar automatiskt.

![Demosynkronisering](admin-demosynk-desktop.png)

#### Anropsgränser

<!-- route: /stamboken/admin/system/ratelimit -->

Om skyddet mot för många anrop är på, vilken lagring som används och gränserna per
funktion (inloggning, lösenordsåterställning, redigera kanin med flera). Bara läsning.

![Anropsgränser](admin-anropsgranser-desktop.png)

---

## Bilagor

### Felmeddelanden och vad de betyder

| Text | Var | Gör så här |
| --- | --- | --- |
| Sessionen har gått ut | Överallt | Klicka **Logga in igen**. |
| Ditt konto finns inte i testmiljön ännu | Testmiljön | Kontot är nyare än nattens kopia. Vänta till i morgon eller byt till riktiga stamboken. |
| Du har inte behörighet | Parning, kull | Du äger inte besättningen. Kontakta genbanksansvarig. |
| Parningen är redan registrerad | Ny parning | Samma par och datum finns redan. |
| Honan har en parning … utan registrerad födsel | Ny parning, ny kull | Kontrollera datumen. Kom kullen från den parningen, registrera födseln på den. Blev parningen ingen kull, ta bort den. |
| Honan har en kull som föddes …, efter parningen … | Registrera födsel | Honan födde en annan kull mellan parningen och den här födseln. Kontrollera datumen. |
| Kullen som föddes … har parningen …, före den här kullens födsel … | Ny kull | Den senare kullen registrerades först och fick ett uppskattat parningsdatum. Ändra det datumet på den kullen under **Kullar och parningar**, sedan går den tidigare kullen att registrera. |
| Honan var dräktig från parningen … tills kullen föddes … | Ny parning | Parningen ligger inom en tidigare dräktighet. Tidigast samma dag som kullen föddes. |
| Kullar av samma hona måste födas med minst 26 dagars mellanrum | Ny kull, Registrera födsel | Kontrollera födelsedatumet. Två kullar kan inte födas närmare än en dräktighet (26 dagar). |
| Födseln är redan registrerad | Registrera födsel | Kullen finns redan på kortet. |
| Modern stod inte i … på födelsedagen … | Ny kull, Registrera födsel, ny kanin | Registrera först köpet av modern, med rätt datum. Kullen hör till den besättning där hon stod när ungarna föddes. |
| Stamboken vet inte var modern stod på födelsedagen … | Ny kull, Registrera födsel, ny kanin | En gammal flytt saknar besättning. Kontakta genbanksansvarig. |
| Datumet får inte vara tidigare än … | Sälj individ | Kaninen är yngre än 43 dagar eller såldes nyligen. |
| Försäljningen registrerades för mer än 7 dagar sedan | Ångra försäljning | Kontakta genbanksansvarig. |
| Texten innehåller en e-postadress eller ett telefonnummer | Ångra, korrigera | Ta bort personuppgiften ur anledningen. |
| Kunde inte ladda kaniner. Försök igen senare. | Alla kaniner | Tillfälligt fel; ladda om sidan. |
| Du har inte behörighet att se genetiken för den här genbanken. | Genetik | Du är inte genbanksansvarig för vald genbank. |
| Beräkningen gick inte att hämta. Försök igen om en stund. | Genetik | Tillfälligt fel; klicka **Försök igen** eller ladda om sidan om en stund. |
| Du är utloggad. Logga in igen för att se beräkningen. | Genetik | Logga in igen. |

### Kontakt

Frågor om ditt konto, inloggning och roller: <stamboken@gotlandskaninen.se>.
Frågor om registrering, färger och intyg: din genbanksansvarig.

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
