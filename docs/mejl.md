# Utgående e-post (mejlkön)

Allt e-post som Flask-API:et skickar går genom en kö i Postgres. En funktion
lägger mejlet i kön i samma transaktion som skrivningen det hör till, och
schemaläggaren skickar det efter commit. Koden finns i `app/utils/mail.py`,
mallarna i `app/templates/email/` och statusvyns API i
`app/blueprints/mail.py`.

## Regeln: köa i transaktionen, skicka efter commit

```python
from utils.database import DB_PROXY
from utils.mail import enqueue_mail

with DB_PROXY.atomic():
    application = MemberApplication.create(...)
    enqueue_mail(
        "ansokan.mottagen",
        "application",
        application.id,
        {"application_id": application.id},
        ref=("member_application", application.id),
    )
```

- `enqueue_mail` lägger raden i samma transaktion som anroparen. En rollback,
  också av ett nästlat `atomic()`, tar bort mejlet med resten.
- En webbförfrågan skickar aldrig själv. Jobbet `mail_send` körs var 30:e
  sekund i schemaläggarens ledare och tar bara committade rader, så ett fel i
  utskicket kan inte fälla den skrivning som köade mejlet.
- Kod som bara provar eller visar en förhandsgranskning köar inget.
- `dedupe_key` gör schemalagda utskick idempotenta: finns nyckeln redan blir
  det ingen ny rad, och anropet returnerar `None`.
- `not_before` fördröjer ett mejl. `herd` och `genebank` används för filtren i
  statusvyn, och `genebank` styr vilka genbanksansvariga som ser raden.

## Mejl till ett konto

Mottagartypen `user` är ett konto, men mejlet går till adressen i matrikeln (Jonas 2026-12-06, #748).
Kontots egen adress är ofta en gammal föreningsadress från Google-inloggningen. `user_address(user)` i
`app/utils/mail.py` är den enda regeln, också för kod som frågar om ett konto kan få mejl eller vart svaret går:

1. adressen hos personen som kontot är kopplat till, om personen inte är avslutad och fältet är en
   giltig adress. Medlemskapets status spelar ingen roll, och en skötare eller familjemedlem får mejlet
   till sin egen adress, aldrig huvudmedlemmens;
2. annars kontots adress (rollkonto utan person, tom eller ogiltig adress i matrikeln).

En ny adress gäller genast, också under inloggningens sju dagars väntan, och får delas av flera i en familj.
Så gör mottagartypen `member` redan. De reglerna skyddar mejl med en personlig länk, som har en egen
`login_address` och aldrig går till ett konto. Lägg därför aldrig en personlig länk i ett mejl till `user`.
`writes_from(user, sender)` känner igen ett svar från båda adresserna, och från en tidigare adress i
matrikeln så länge den gäller för inloggning. Kopplas kontot bort från personen
glömmer kön var kontots mejl gick (`forget_register_address`), eftersom en senare radering av personen
inte hittar raderna.

När regeln infördes fick de aktiva medlemmar vars konto har en annan adress än matrikeln en notis i Stamboken,
en enda gång (`tell_of_register_address`, se [inkorg.md](inkorg.md#notiser)).

## Vad en rad får innehålla

En rad i kön har mallens namn, parametrar och var mottagaren finns
(`recipient_kind`, `recipient_id`). Adresser, färdiga texter och fungerande
länkar hamnar aldrig där: allt sådant tas fram först vid utskicket, och
mejlet går då till den adress som är aktuell just då.

- `params` får bara innehålla heltal (id:n), booleska flaggor och `None`.
  Allt annat, också strängar, ger `ValueError`. Fritext ligger i funktionens
  egen tabell och hänvisas med id.
- Innan `last_error` eller ett försöks `detail` sparas byts varje ord med
  `@` ut mot `<adress>`, eftersom SMTP-fel gärna citerar mottagaren.
- `address_hash` (HMAC med `LINK_SECRET`) visar vilken adress ett skickat mejl
  gick till, så att en studs kan kopplas till adressen. Jobb som raderar en
  mottagares rad anropar `forget_recipient(kind, id)`, som tömmer fältet och
  `dedupe_key` och avbryter mejl till mottagaren som inte har gått (`cancelled`,
  "mottagaren är raderad"), och den märker raderna så att kopiorna i Skickat
  tas bort ([Kopian i Skickat](#kopian-i-skickat)). Ett mejl som håller på att byggas eller skickas
  just då förlorar sitt anspråk på raden, så sändaren skickar det inte och
  skriver inte tillbaka någon adresshash. Sändaren frågar efter anspråket när
  anslutningen till reläet är uppe, omedelbart före själva mejlet. Raderas
  mottagaren medan mejlet lämnas över till reläet är det redan på väg.
  För `kopare.*` håller sändaren mejlradens lås tills reläet har svarat eller
  försöket har avbrutits och utfallet är registrerat. En samtidig radering
  väntar då på låset innan köparen får sin bekräftelse.
- Den publika ansökan tar emot vilken adress som helst, så kvittot
  `ansokan.mottagen` går högst en gång per adress och dag: `dedupe_key` är
  adressens HMAC och datumet, aldrig adressen.
- Raderna raderas efter 396 dagar (`purge_old_mail`, nattjobbet kl. 03:30),
  och kopiorna i Skickat går till papperskorgen vid samma ålder.

## Lägga till en mejltyp

1. Skriv mallen `app/templates/email/<typ>.txt` med blocken `subject` och
   `body`. Texten är ren text (UTF-8), på svenska, i du-form och kort. Foten
   `_fot.txt` läggs till automatiskt. Ämnesraden blir alltid en rad. Mallen
   får variabeln `base_url` (`HERDBOOK_HOST`) och det byggfunktionen ger.

   ```jinja
   {% block subject %}Vi har tagit emot din ansökan om medlemskap{% endblock %}

   {% block body %}
   Hej!

   Tack för din ansökan om medlemskap i Föreningen Gotlandskaninen.
   {% endblock %}
   ```

2. Registrera typen med en byggfunktion som tar `params` och returnerar
   mallens variabler. Returnerar den `None`, till exempel för att ansökan
   har tagits bort, stoppas mejlet med status `cancelled`. Kastar den
   `Later(tid, skäl)` läggs mejlet tillbaka i kön till den tiden, utan att
   räknas som ett försök.

   ```python
   from utils.mail import mail_kind

   @mail_kind("ansokan.mottagen", priority=1, category="T")
   def _application_received(params):
       found = MemberApplication.select().where(MemberApplication.id == params["application_id"]).exists()
       return {} if found else None
   ```

   Modulen med byggfunktionen måste importeras av appen, annars får mejlet
   status `cancelled` med felet "okänd mejltyp".

3. Köa mejlet med `enqueue_mail` i transaktionen som utlöser det.
4. Skriv ett test som köar, kör `send_pending` i läget `log` eller mot en
   fejkad SMTP-server och kontrollerar status och text
   (`app/tests/test_mail_queue.py` har en fejk).

**Prioritet:** 0 när användaren väntar eller mejlet är ett skydd, 1 för vanliga
mejl, 2 för massutskick. **Kategori:** `T` (transaktion) eller `N` (notis).

**Bilagor:** byggfunktionen kan returnera nyckeln `attachments` med en lista
av `(filnamn, mime-typ, bytes)`. Bilagan byggs när mejlet skickas. Nyckeln
`reply_to` sätter `Reply-To` till en annan adress än avsändarens.

**Försök och notering:** en byggfunktion som tar nyckelordet `attempt` får
veta vilket försök det är (1 vid första), de andra får det inte. Ett fel i
byggfunktionen räknas som ett tillfälligt fel, men en funktion kan fånga det
på ett sent försök och ändå bygga mejlet, till exempel utan bilaga. Nyckeln
`sent_note` bland variablerna sparas i `last_error` när mejlet har skickats
eller, i läget `log`, loggats.

## Mejltyper om medlemskap

- `ansokan.mottagen`, `ansokan.ny` och `ansokan.godkand` följer en ansökan om
  medlemskap: kvitto till den sökande, besked till matrikelansvariga och
  välkomst till den nya medlemmen.
- `medlemskap.tillagd` går till en person som någon annan har lagt in i ett
  medlemskap, alltså en familjemedlem eller skötare som huvudmedlemmen eller
  matrikelansvarig lägger till (`add_person`), när personen har en
  e-postadress. Det är informationen enligt dataskyddsförordningen artikel 14:
  vad som sparas, vem som lade in uppgifterna, länken `/dataskydd` och adressen
  att skriva till. En huvudmedlem får det inte, och inte heller den som kommer
  in med importen av matrikeln, som skriver sina rader själv. Får någon som
  `add_person` lade in en adress senare (`set_member_email`) köas mejlet då.
  Personen har en enda rad i kön, och den visar att mejlet har gått. En rad
  som aldrig nådde fram (`failed`, `cancelled` för att adressen saknades,
  eller köad eller under sändning till adressen som just byttes) köas igen
  när adressen ändras. En rad som har gått, som stoppats i statusvyn eller
  som är `bounced` köas inte igen: en rapport om försenad leverans räknas
  också som studs. För en studsad rad skickar "Försök igen" i statusvyn
  mejlet till personens adress nu. Har personen lämnat medlemskapet eller
  någon gång varit huvudmedlem när mejlet ska gå blir det `cancelled`. En
  rad som köas igen räknar sina 13 månader från dess. Huvudmedlemmen väljer adressen, så
  mejlet får inte bli ett sätt att överösa någon. Ett medlemskaps mejl sprids
  över dygnen när de köas, så att högst tio ska gå samma dygn. Ett mejl som
  gränsen per adress har skjutit upp kan hamna på ett dygn som redan har tio. En adress får högst tre om
  dagen, räknat på mejl som har gått när nästa ska skickas, och ett mejl över
  gränsen väntar tills det äldsta av dem är ett dygn gammalt. Inget mejl
  stryks för en gräns.
- `konto.kod` (prioritet 0) väljer text efter kodens syfte. För inloggning
  innehåller mejlet både åtta siffror och en länk. För ett adressbyte
  innehåller det enbart koden till den nya adressen.
- `kontakt.epost_besked` (prioritet 0) går till adressen som byts ut när en
  inloggningsadress byts, och under en väntan också till den första tidigare
  adressen: att adressen är bytt och av vem (medlemmen själv, matrikelansvarig
  eller någon annan). Den som inte känner igen bytet svarar på mejlet, som
  hamnar i brevlådan som inläsningskön läser. Ingen adress står i mejlet.
- `kontakt.konto_andrat` (prioritet 0) går till huvudmedlemmens inloggningsadress när
  kontot för stödet har ändrats i årsrapporten, inloggad eller bekräftat via länken. Det
  säger vilka två siffror kontot slutar på när mejlet går.
- `arsrapport.kvitto` och `arsrapport.andrad` hämtar adressen när mejlet går. Ett kvitto
  för ett inskick via länken går till inloggningsadressen, så att en ny adress som väntar
  inte får länken. Väntar ändringar från länken på bekräftelse har kvittot ämnet
  "Årsrapporten är inskickad, bekräfta dina ändringar" och en länk till
  `/rapport/andringar#<kod>`, som gäller inskicket i 14 dagar.

## Engångskoder och inloggningsadresser

Koden finns i `app/utils/login_code.py` och `set_member_email` i
`app/utils/matrikel.py`.

- **Koden** är åtta siffror, en sträng med inledande nollor, och visas som
  `4827 1953`. Raden i `login_code` har ett slumptal; koden är
  HMAC-SHA256(`LINK_SECRET`, `"code:<värdnamn>:<rad-id>:<slumptal>"`) modulo
  10^8 och lagras aldrig. Inmatningen bortser från mellanslag och bindestreck.
- **Tio minuter, en gång, tre försök.** Försöket räknas upp i samma `UPDATE`
  som kontrollerar gränsen, före jämförelsen. Koden
  förbrukas med en enda `UPDATE`, så av två samtidiga lyckas högst en, och
  försöket räknas då tillbaka.
- **Webbläsaren:** raden sparar en hash av en hemlighet som bara webbläsaren som
  bad om koden har. Vid byte av adress ligger hemligheten i sessionen
  (`login_request`). En ny begäran om en ny adress byter den och gör alla
  medlemmens tidigare oanvända koder för en ny adress ogiltiga, oavsett
  webbläsare; för inloggning gör en annans begäran aldrig medlemmens kod
  ogiltig. Utloggning och **Avbryt**
  (`DELETE /api/v2/members/me/contact/kod`) gör sessionens väntande kod
  ogiltig. Bytet görs bara om sessionen fortfarande gäller när kontots rad är
  låst. Den nya adressen prövas med samma kontroll som sändaren använder, så
  en adress som inget mejl kan gå till får samma fel som en ogiltig adress och
  kostar ingen kod. Demon vägrar bytet ("E-postadressen kan inte bytas i
  testmiljön.") och sparar resten, eftersom kontots märke aldrig byts där.
- **Inloggning.** När `KODINLOGGNING=true` ger `POST /api/v2/login/kod`
  alltid samma besked och en ny HttpOnly-kaka, `login_request`. Servern slår
  upp adressen och köar mejlet efter att svaret har skickats. Sändaren
  kontrollerar på nytt att samma person och konto kan använda adressen när
  SMTP-anslutningen är uppe. Om adressen dras in mellan den sista kontrollen
  och överlämningen till reläet kan mejlet ändå gå till den indragna adressen.
  Sändaren håller inga adresslås under SMTP-anropet. Vid inlösen kontrolleras
  adressen på nytt, så både koden och länken nekas om adressen har dragits in.
  URL-fragmentet innehåller enbart länkens HMAC och tas bort ur historiken när
  sidan öppnas. Servern hittar kodraden via kakan och använder radens id och
  slumptal för att kontrollera länken.
  Uppslagningen visar namnet i webbläsaren som begärde mejlet. Först när
  medlemmen trycker på knappen förbrukas koden. Byte från ett annat inloggat
  konto kräver bekräftelse.
- **Gränser:** tio inloggningsbegäranden per avsändande IP-adress och timme,
  fem koder per person och dygn, 120 koder i timmen sammanlagt,
  och efter 50 felaktiga koder på en timme tas inga koder emot eller skickas
  förrän de har åldrats ut. Felen räknas på rader skapade den senaste timmen
  och tio minuter till, så ett fel räknas minst en timme. Statusvyn visar då
  `kodinloggning_stangd`.
- **Utan `LINK_SECRET`, och i produktion med `MAIL_MODE=log`,** vägrar
  koderna (503). I läget `log` utanför produktion står koden i loggen.
- **Gallring:** en kod som har gått ut tappar den nya adressen inom en minut
  (`login_code_expire`), och raderna raderas efter ett dygn i nattjobbet
  kl. 03:30, i samma transaktion som mejlkön glömmer vart deras mejl gick.
  Demokopian får inga rader ur `login_code` eller `member_previous_address`.
- **En adress, en person.** En adress som kan ta emot en kod hör till en
  person: `Member.email` och en tidigare adress som fortfarande gäller, för en
  person som inte är avslutad och är huvudmedlem eller har ett konto.
  `reserve_login_address` kontrollerar det under ett lås på adressen i varje
  skrivning som kan skapa en sådan adress (ändrad adress, nytt medlemskap, ny
  huvudmedlem, byte av huvudmedlem, koppling av konto, godkänd ansökan och
  importen). Blir en person innehavare igen (koppling av konto, byte av
  huvudmedlem) reserveras också hennes tidigare adresser som fortfarande
  gäller, med låsen i en fast ordning. Matrikelansvarig och den som godkänner en
  ansökan får 409
  "Adressen används redan av en annan medlem"; medlemmen själv får aldrig det
  beskedet. Två personer med samma adress räknas i nattjobbet och visas i
  statusvyn som `adresskrock`. En tom sträng är ingen adress. En familjemedlem
  eller skötare utan konto får också kod och kan skapa sitt konto (#269), men
  bara till en adress som ingen annan aktiv person har, som kontaktadress,
  Workspace-adress eller tidigare adress som fortfarande gäller. Hon reserverar
  ingen adress och tar aldrig en från en innehavare. Har hon tillstånd på en
  besättning i ett annat medlemskap skapas inget konto med kod.
- **Sju dagar.** All skrivning av en befintlig persons `Member.email` går
  genom `set_member_email`, utom anonymiseringen, som tömmer adressen själv och
  raderar personens tidigare adresser och kodrader. Byter medlemmen själv
  adress (efter en kod till den nya) gäller den gamla för inloggning i sju
  dagar till och den nya genast. Byte gjort av någon annan (gamla adressen sju
  dagar till, den nya först efter dem) finns i funktionen men har ingen
  anropare än; det kommer senare, med blankettvägen. Matrikelansvarigs byte
  gäller genast, och den gamla slutar gälla. Under en väntan ligger den första
  tidigare adressen fast: ett nytt byte startar om klockan, med låset på den
  gamla adressen, men gör aldrig adressen däremellan giltig; den får en rad som
  aldrig gäller för inloggning, så att beskedet har en mottagare. Ett byte
  tillbaka avslutar väntan. Varje byte gör personens oanvända koder ogiltiga
  och avslutar kontots sessioner. Raderna i `member_previous_address` raderas
  två dygn efter att adressen slutat gälla, och vid anonymisering.

## Mejltypen om Tyck till

`tyck_till.inskick` går till föreningens funktionsadress (mottagartypen
`tyck_till`, adressen ur `TYCK_TILL_MOTTAGARE`) när någon har skickat en
synpunkt med knappen "Tyck till" ([tyck-till.md](tyck-till.md)). Raden
har bara heltal (inskickets UUID som `UUID.int`, issuens nummer, vilket repo och
om issuen hamnade på tavlan). Texten, sidan, bilderna och kontaktuppgifterna
läses ur inskickets mapp när mejlet byggs, och finns mappen inte längre blir
mejlet `cancelled`. Bilderna är bilagor, och `Reply-To` är avsändarens adress.

## Mejltyper om annonser

Så når en köpare säljaren (`utils/annonser_kontakt.py`, #60). De tre första har prioritet 1 och kategori `T`,
och parametern är bara `message_id` (`ad_message.id`), som också är mottagarens nyckel.

- `annons.kod` (mottagartypen `ad_message_code`) går till den adress någon skrivit utan att vara inloggad,
  eller som medlem utan användbar adress. Det innehåller koden och att adressen har skrivits i ett formulär,
  aldrig meddelandet eller annonsens text: formuläret skulle annars skicka valfri text till valfri adress.
  Blir `cancelled` när koden är använd, förbrukad eller äldre än tio minuter. **Skicka koden igen** ger samma
  meddelande en ny kod och köar ett nytt mejl; den gamla koden slutar gälla.
- `annons.svar` (`ad_message_seller`) går till annonsörens adress (`member_address`): meddelandet, citerat
  med `>`, och sedan det Stamboken vet om avsändaren, hämtat när mejlet byggs. Har kontot kopplats bort eller
  till en annan medlem sedan meddelandet skrevs står det bara att avsändaren inte är inloggad som medlem.
  `Reply-To` är avsändaren.
  Mottagaren prövas igen omedelbart före överlämningen: en avslutad eller utgången annons och en bytt
  adress stoppar mejlet.
- Med `ANNONSER` av blir köade `annons.kod` och `annons.svar` `cancelled`. Anmälningar och mejlet om att
  föreningen tagit bort en annons går ändå.
- `annons.anmalan` (`ad_message_manager`) går till genbankens adress (`settings.annonser.contacts`), med
  `Reply-To` bara när anmälaren har lämnat en adress. Gäller en sökes-annons båda raserna går ett mejl till
  vardera genbankens adress (`ad_message_manager_2` är den andra).

Två mejl går till annonsören själv (mottagartypen `member`, kategori `T`, parametern `ad_id`), alltid till
`member_address` som inloggningsadress, aldrig rakt till `Member.email`:

- `annons.paminnelse` (prioritet 2): en gång per slutdatum, sju dagar före, för en annons som visas. Länken
  `/annonser/forlang#<kod>` förlänger eller tar bort annonsen utan inloggning (`POST
  /api/v2/marknad/lank/visa|forlang|avsluta`, koden i kroppen). Syftet binder den till slutdatumet och
  adressen; den slutar gälla när annonsen är borttagen och 30 dagar efter slutdatumet. Jobb dagligen 08:05.
- `annons.borttagen` (prioritet 1): föreningen har tagit bort annonsen; skälet står i mejlet. `Reply-To` är
  genbankens adress, eller båda genbankernas för en sökes-annons om båda raserna.

`annons.paminnelse` blir `cancelled` om annonsen har förlängts, tagits bort eller slutat visas, med `ANNONSER`
av, eller utan användbar adress. `annons.borttagen` går bara för en annons som föreningen har tagit bort.
Meddelanden begränsas innan något köas: tre per annons och avsändare, 20 om dagen per konto, tre koder per
adress och dygn, tio per IP-adress och timme och 60 sammanlagt i timmen; en ny kod räknas också. Anmälningar: tre per IP-adress och
dygn och 20 sammanlagt i timmen.

Gallringen (dagligen 04:05, före 04:10 då kopiorna i Skickat slängs) raderar gamla annonser och meddelanden
och glömmer deras mejl; koden glöms efter ett dygn, och annonsörens två mejl märks för papperskorgen när
annonsen gallras. Anonymiseras en medlem eller raderas ett konto går annonserna och meddelandena med.

Tas annonsen bort avbryts dess `annons.kod` och `annons.svar` i samma transaktion (`forget_recipient`).
Håller ett av dem på att lämnas över väntar borttagningen högst 10 sekunder och svarar sedan 409.
`flask members radera-avsandare <e-post>` raderar allt som skrivits med en adress, också mejlen.

## Mottagare

`recipient_kind` säger var adressen finns. Inbyggda: `member`
(`Member.email`), `user` (`hbuser.email`), `application` (ansökan om
medlemskap), `inbox_sender` (avsändaren av en mejlad post i
inläsningskön, [inkorg-gmail.md](inkorg-gmail.md)), `buyer_contact`
(köparen utanför föreningen, `BuyerContact.email`, i statusvyn
`Köpare <id>`), `login_code` (adressen en
kod går till, ingen när koden är använd, ogiltig eller för gammal),
`member_previous_address` (en tidigare adress) och `tyck_till`
(funktionsadressen för Tyck till, alltid samma) och `ad_message_code`,
`ad_message_seller`, `ad_message_manager` och `ad_message_manager_2` ([annonser](#mejltyper-om-annonser)). En ny sort registreras med
`@recipient_kind("<namn>")` och en funktion som tar id:t och returnerar
`Recipient(address, label)` eller `None`. `label` är det statusvyn visar, ett
namn, aldrig adressen. Saknas mottagaren, adressen eller
sorten blir mejlet `cancelled` med ett felmeddelande som säger varför.

## Länkar i mejl

`link_token(syfte, rad_id)` ger en länkkod `<rad_id>.<mac>`, där `mac` är
base64url av HMAC-SHA256(`LINK_SECRET`, `"link:<värdnamn>:<syfte>:<rad_id>"`),
avkortad till 128 bitar. Värdnamnet (ur `HERDBOOK_HOST`) binder länken till sin
miljö: demon är en kopia av produktionen med samma rad-id, och en länk från den
ena gäller inte i den andra, inte heller om de skulle dela `LINK_SECRET`. För årsrapportens länkar (`rapport`
och `andringar`) lägger demon dessutom `demo:` före syftet, så att inte heller `LINK_HOSTS` kan göra dem
giltiga i fel miljö. På testmiljöns värd går `/rapport` till testmiljöns API. Ingen kod och ingen hash av den sparas; byggfunktionen räknar fram
koden när mejlet skickas, så en påminnelse kan skicka samma länk igen.
`verify_link(syfte, token)` ger rad-id:t om koden är äkta, annars `None`.
Funktionen som tar emot länken hämtar raden och kontrollerar själv
`expires_at` och `revoked_at`. Byts `LINK_SECRET` slutar alla skickade länkar
att fungera. Den första länken är [raderingslänken](#raderingslänken).

## Mejl till en köpare utanför föreningen

En köpare utanför föreningen (`BuyerContact`,
[ADR-0016](adr/0016-agarbyte-flytt-dag-0-och-berattigat-intresse.md)) kan få
två mejl. `utils/buyer_mail.py` köar dem i samma transaktion som köparen
skapas, från försäljningen (`record_herd_tracking`) och från en korrigering
som skriver in en ny köpare (`correct_herd_tracking`), och bara när köparen
har lämnat sin e-post. En korrigering som behåller köparen köar inget, och
`dedupe_key` gör att samma köpare aldrig får samma mejl två gånger: båda
mejlen köas en gång per köpare (`<typ>:<köparens id>`), och en köpare är en
post per försäljning. Den som har köpt flera kaniner får alltså ett
`kopare.information` per försäljning. `kopare.medlemskap` går en gång per
adress: när mejlet ska gå och ett `kopare.medlemskap` redan är skickat till
samma adress blir det `cancelled`, även om den första inbjudan studsade.
Varje köpare har sin egen inbjudan i kön,
så att en köpare som raderas aldrig tar med sig en annan köpares. Om samma kontakt och samtycken skrivs in igen för samma försäljning används de
befintliga mejlraderna. Vid SMTP-leverans sparas adressens HMAC i
`mail_buyer_invitation` utan köpar- eller försäljnings-id. Markeringen följer
mejlhistorikens gallring och finns kvar om köparen raderas först. Är köparen raderad när mejlet ska gå blir det `cancelled`.

- **`kopare.information`** berättar vad föreningen sparar om köparen och
  varför, och till vilket datum namn och postadress sparas (namn och ort för
  en köpare utan postadress): dagen före `purge_at`, räknat i svensk tid. E-post och
  telefon sägs vara sparade med köparens ja, postadressen inte (#111). Mejlet har [raderingslänken](#raderingslänken). Är köparen fortfarande kaninens innehavare och har kaninen
  ett digitalt intyg ligger det som PDF, hämtat när mejlet går, på samma sätt
  som när intyget laddas ner; annars går mejlet utan bilaga och utan meningen
  om den. Går intyget inte att hämta räknas det som ett tillfälligt fel och
  mejlet försöks igen, men från tredje försöket går det utan bilaga och utan
  meningen om den: informationen till köparen väger tyngre än intyget. Mejlet
  blir `sent` och `last_error` får noteringen "skickat utan bilaga: intyget
  kunde inte hämtas", så att det syns i statusvyn. Utan `LINK_SECRET` kan mejlet
  inte byggas. Om köparens enda ja gällde medlemsinbjudan och redan hade gått
  ut när försäljningen registrerades får köparen ändå informationsmejlet.
  Nattgallringen låter adressen ligga kvar medan mejlet väntar på adresskontroll
  eller utskick. Därefter gallras den som vanligt. Inbjudan går inte.
- **Utan försäljningsbevis** (`email_notice_only`, #273; från 2027 anger säljaren också varför beviset saknas, #501)
  säger `kopare.information` att säljaren gav e-postadressen och att den
  bara används för mejlet. Stycket om avtrycket utgår, och raderingslänken
  tar bort uppgifterna om det köpet. Den som köpt flera kaniner hänvisas till
  dataskyddsadressen. Nattgallringen (`purge_notice_email`) tar bort adressen
  när mejlet är `sent`, utan avtryck. Adressen ligger kvar medan mejlet
  väntar, kan försökas igen, väntar på adresskontroll eller på att en
  återkallad rapport skickas igen. Blir mejlet `bounced`, `failed` och
  äldre än 30 dagar eller `cancelled` av något annat skäl än en återkallad
  rapport (till exempel Stoppa i statusvyn), raderar
  `purge_undelivered_notice` köparen (åtgärden `studs`), och försäljningen
  står kvar med `buyer_removed`. Kan köparen inte informeras inom en månad
  (`purge_uninformed`, åtgärden `ej_informerad`) sparas köparen inte: ett
  väntande försäljningsförslag blir "såld utanför genbanken", och en köpare
  vars adress har väntat på adresskontroll så länge raderas. Raderingslänken
  i mejlet tar bara bort det köpet, även innan adressen är gallrad.
- **`kopare.medlemskap`** går när köparen har sagt ja till att föreningen
  hör av sig om medlemskap (`membership_optin_at`). Ja:et räknas från
  överlåtelsedagen. Har det gått tolv månader när mejlet ska skickas,
  eller har ja:et tagits bort, blir mejlet `cancelled`.

Informationsmejlet förklarar hur länge avtrycket sparas. En köpare utan
försäljningsbevis får inget avtryck, och mejlet till den nämner inget.

> Vi sparar också ett krypterat avtryck av e-postadressen, inte själva adressen, så länge köpet finns i registret. Det använder vi för att kunna ta bort alla dina uppgifter när du ber om det.

### Raderingslänken

`<HERDBOOK_HOST>/kopare/ta-bort#<länkkod>`, med
`link_token("kopare_invandning", <köparens id>)`. Koden står efter `#`, så
webbläsaren skickar den aldrig till någon server, och ingen åtkomstlogg kan
få med den. Sidan tar koden ur adressfältet och historiken direkt och
raderar inget förrän köparen trycker på knappen, så att en förhandsvisning
av länken i mejlprogrammet inte raderar köparen. Knappen skickar koden i
kroppen:

```text
POST /api/v2/kopare/ta-bort
{"token": "<länkkod>"}
```

Ingen inloggning; högst 10 anrop i timmen från en IP-adress. En äkta kod
raderar köparen med samma funktion som när genbanksansvarig raderar
(`delete_buyer_contacts` med åtgärden `invandning` och utan användare):
bevisets original, adressen i mejlkön (`forget_recipient`) och en rad i
`audit_log` följer med. Varje försäljning ger en egen köparrad, så köparens
alla rader med samma e-postadress (versaler och blanksteg räknas inte)
raderas i samma transaktion. Har en befintlig köpare samma e-postadress men ett annat
namn sparas den nya försäljningen som vanligt. Båda mejlen till den nya
köparen väntar. Genbanksansvarig för försäljningens genbank får en notis
med kaninens nummer och kan därifrån rätta namn eller adress, eller bekräfta
att det är samma person. Då köas mejlen. Namnen jämförs i Unicode-formen NFC,
utan omgivande blanksteg och oberoende av versaler och gemener. Kontrollen
gäller även när bara adressens HMAC finns kvar på en tidigare köparrad.

Varje genbanksansvarig i försäljningens genbank får en notis i Stamboken,
`kopare_borttagen`, med kaninens nummer (en notis per genbanksansvarig och
kanin). Notisen säger inget om köparen. Bara köparens eget invändande ger den:
när genbanksansvarig raderar köparen, eller en gallring gör det, kommer ingen
notis. Den dagliga notismejlen följer den vanliga strömbrytaren.

| Svar | När |
|---|---|
| 200 `{"result": "removed"}` | köparen raderades nu |
| 200 `{"result": "already_removed"}` | koden är äkta men köparen finns inte längre. Sidan säger att köparuppgifterna för den försäljningen redan är borttagna och hänvisar den som köpt fler kaniner till länken för respektive köp eller föreningens dataskyddsadress |
| 404 med `detail` "Länken gäller inte längre. Skriv till `dataskydd@gotlandskaninen.se`." | allt annat: förfalskad, trasig eller saknad kod, eller en kod för ett annat syfte. Svaret är detsamma vilket id koden än nämner |
| 429 | för många anrop |

Både sidan och API:ts svar har `Cache-Control: no-store` och
`Referrer-Policy: no-referrer`. `app/tests/test_buyer_mail.py` kontrollerar
att koden inte hamnar i appens loggar. Åtkomstloggen testas inte: koden står i
kroppen, så den loggade raden är bara sökvägen.

## Utskicksläge

| `MAIL_MODE` | Effekt |
|---|---|
| `log` (standard) | Ingen SMTP-anslutning. Raden får `logged`, och loggen visar typ, id och mottagarens hänvisning, med den färdiga texten, länkkoderna maskerade, när `FLASK_ENV` inte är `production`. För `kopare.*` loggas bara kö-id, mejltyp och status. |
| `allowlist` | `MAIL_ALLOWLIST` är en kommaseparerad lista med adresser och `@domän`. Mejl till något i listan skickas, med `[Demo]` och ett mellanslag först i ämnesraden; resten får `blocked`. Undantag: Tyck till-mejlet till föreningens egen adress (`TYCK_TILL_MOTTAGARE`) skickas alltid, även med tom lista; använd `log` när ingen SMTP-trafik alls ska gå ut. |
| `live` | Skickar. |

Starten stoppas om `MAIL_MODE=live` och `DEMO_INSTANCE=true`, om
`LINK_SECRET` saknas när läget inte är `log`, eller om läget är okänt.
Samma kontroll görs vid varje körning av `send_pending`, som annars inte skickar.
Övriga inställningar: `SMTP_HOST`, `SMTP_PORT` och `MAIL_FROM`. Appen har
inget användarnamn eller lösenord för SMTP. Compose-filerna för dev och den
lokala produktionsstacken låser `MAIL_MODE=log`, också om `api-variables.env`
är en kopia av produktionens.

## Sändaren

- Varje körning stämplar `mail_sender.last_run_at`, också när kön är tom.
- En sändare tar en rad åt gången (`FOR UPDATE SKIP LOCKED`) och märker den
  med en ny `claim_token`. Resultatet skrivs med villkoret att märket är
  oförändrat. Två sändare får därför aldrig samma rad, och den som tappat en
  rad kan inte skriva över resultatet från den som tog den.
- Har en rad varit `sending` i över 10 minuter (sändaren dog) blir den
  `queued` igen.
- Precis före SMTP förnyar sändaren märket (`claimed_at` med villkoret att
  `claim_token` är oförändrad); har en annan sändare tagit raden under tiden
  skickas den inte. Hela samtalet med reläet för ett mejl, anslutningen
  inräknad, avbryts efter 120 sekunder. En rad kan därför inte tas över medan
  dess sändare fortfarande talar med reläet.
- Utskicket sker minst en gång, inte exakt en gång, i ett enda fall: reläet tog
  emot mejlet men statusen skrevs aldrig (svaret eller skrivningen gick
  förlorad), och raden skickas igen när den tas över. Därför handlar ett
  kvitto om en händelse som inte ändras, så att en dubblett säger samma sak.
- Högst 30 mejl per körning, över en SMTP-anslutning med STARTTLS (krävs) och
  60 sekunders tidsgräns per steg. Lägst prioritetsnummer först.
- `Message-ID` är `<mail-<id>.<16 hextecken HMAC>@<värdnamnet i HERDBOOK_HOST>>`,
  samma vid varje försök och olika per miljö.

| Svar | Klass | Följd |
|---|---|---|
| 250 | `sent` | `sent`, med `sent_at` och `address_hash` |
| 4xx vid RCPT eller DATA, avbruten anslutning eller annat fel under sändningen, fel när mejlet byggs | `temporary` | räknas; väntetiden före nästa försök växer från 1 min via 5 min, 30 min, 2 h och 6 h till 12 h, och det sjunde räknade felet ger `failed` |
| 5xx vid RCPT eller DATA, också 5.7.x (policy), och 552 (för stort) vid MAIL FROM | `permanent` | `failed` direkt |
| anslutningen nekas, ingen STARTTLS, EHLO nekas, 421, reläet nekar vår avsändare eller vår IP vid MAIL FROM, anslutningen bryts eller tar för lång tid för det andra mejlet i rad i samma körning | `systemic` | felet ligger hos reläet, inte hos mejlet: försöket räknas inte, sändaren vilar 5 minuter och raden väntar till en minut efter pausen, så att mejlen bakom den går först |

Ett avslag vid RCPT eller DATA gäller den mottagaren eller det mejlet, vilken
kod det än har. Ett relä som nekar alla mottagare (kvot, policy, vår IP)
skulle därför fälla mejlen ett i taget. Därför stoppas körningen efter tre
`permanent` i rad: sändaren vilar 5 minuter som vid `systemic`, statusvyn
visar larmet "Reläet tar inte emot e-post från servern", och de tre raderna
förblir `failed` ("Försök igen" skickar dem). Ett mejl som går fram nollställer
räkningen. Får samma rad `systemic` en tredje gång och annan post har gått fram
mellan gångerna, är felet mejlets eget och raden blir `failed`. "Försök igen"
börjar räkningen om.

**Undantag för `annons.*`.** Vem som helst kan få de mejlen skickade, så de pausar aldrig andra mejl. 421,
tre `permanent` i rad bland dem eller en avbruten eller för långsam anslutning skjuter bara upp de köade
`annons.*`-mejlen i fem minuter, och resten av kön går på en ny anslutning. Är reläet verkligen nere märker
nästa vanliga mejl det, och då gäller tabellen ovan.

## Kopian i Skickat

Google lägger en kopia av varje mejl som reläet tar emot i avsändarens Skickat, alltså
brevlådan i `MAIL_FROM` (inställningen Comprehensive mail storage i Google Admin under
Gmail → Compliance, påslagen 2026-12-09). Där syns mejlet som mottagaren fick det, med
länkar och koder. Spärrade och loggade mejl går aldrig till reläet och har ingen kopia.
I **Admin → Utskick** har admin länken **Visa i Gmail** på ett skickat eller studsat mejl.
Den söker fram mejlets `Message-ID` (`rfc822msgid:`, också med värdnamnen i
`LINK_HOSTS`) i hela brevlådan, också i papperskorgen, och Gmail släpper bara in den som
får läsa brevlådan. Genbanksansvariga får
ingen länk. Utan `LINK_SECRET` finns inget `Message-ID` att söka på och ingen länk.

Jobbet `sent_copy_trash` kl. 04:10 lägger kopior i Gmails papperskorg, som töms efter 30
dagar. Jobbet finns bara med `INLASNING_GMAIL=on` ([inkorg-gmail.md](inkorg-gmail.md)).

- **När kön glömmer en mottagare** (`forget_recipient`) tas kopiorna av alla mejl till
  mottagaren bort natten efter. Det gäller köpare som raderas eller vars adress gallras,
  personer som anonymiseras, ett konto som kopplas bort från sin person, den som mejlat inläsningen när posten släpper adressen,
  kodmejl när koden gallras efter ett dygn, ansökningar som gallras efter tolv månader och
  den gamla adressen i en ändring från årsrapporten när ändringens värden gallras eller
  personen anonymiseras. Raderna
  märks med `trash_sent_copy` i samma transaktion, och jobbet söker fram kopian på radens
  `Message-ID`, med dagens värdnamn och värdnamnen i `LINK_HOSTS`. Jobbet söker igen varje
  natt tills ett dygn har gått sedan mejlet senast lämnades till reläet (`sent_at`), eller
  sedan mottagaren glömdes om mejlet då låg i kön eller var på väg (då sparas inget
  `sent_at`). Har mejlet lämnats just när mottagaren
  glömdes kan kopian, eller den senaste kopian, saknas i sökningen den första natten. Med Gmail påslaget väntar
  `purge_old_mail` med en märkt rad tills kopian är borta. Mejl som gick ut och glömde sin
  mottagare före version 68 märktes vid uppgraderingen. Mejl till en ansökan eller en gammal
  adress vars källa gallringen eller en radering redan hade tagit glömdes då också. Ett mejl
  till en medlems tidigare adress märktes bara om medlemmen är raderad.
- **Efter 396 dagar**, som raderna i kön, tas varje mejl i Skickat bort som har ett
  `Message-ID` av formen `<mail-<id>.<hmac>@<värd>>`, oavsett miljö. Skickar testmiljön
  från samma adress gallras dess kopior också. Mejl som någon har skrivit i brevlådan har
  inget sådant `Message-ID` och rörs aldrig.

Byts `LINK_SECRET` hittar jobbet inte längre kopiorna av glömda mottagares mejl på radens
`Message-ID`. De ligger då kvar tills de är 396 dagar. Appens nyckel har `gmail.modify`,
som inte kan radera för gott, och därför går kopiorna till papperskorgen. Att radera
direkt kräver behörigheten `https://mail.google.com/`, och de 30 dagarna gör det möjligt
att kontrollera ett mejl som någon säger inte var till dem.
Ett anrop som misslyckas loggas, och det som återstår görs nästa natt. Utan Gmail (demon,
dev) ligger märkningen kvar tills raden gallras.

## Studsar och statusvy

`record_bounce(message_id, diagnos)` markerar raden bakom en leveransrapport
som `bounced`, men bara om den är `sent`. Inläsningskön anropar den för varje
leveransrapport i brevlådan ([inkorg-gmail.md](inkorg-gmail.md)). Ett `Message-ID`
med en annan miljös värdnamn eller fel HMAC, eller en rad i någon annan status,
rör ingen rad, och funktionen returnerar `False`.

API:t under `/api/v2/mail` (admin ser allt, genbanksansvarig rader med sin
genbank):

- `GET /status?ref_type=…&ref_id=…`: senaste raden per typ för ett ärende.
- `GET /messages`: listan med filter (`status`, `kind`, `genebank_id`,
  `herd_id`, `from`, `to`, `limit`, `offset`) och larmen: reläet tar inte
  emot, kön står still (`last_run_at` äldre än 5 minuter), läget är `log` i
  produktion (ingen demo; raderna blir `logged` för gott), kodinloggningen är
  stängd (`kodinloggning_stangd`), en inloggningsadress hör till fler än en
  person (`adresskrock`), senaste lyckade utskick.
- `POST /messages/<id>/retry`: `failed`, `bounced` eller `logged` tillbaka till kön.
- `POST /messages/<id>/cancel`: stoppar ett köat mejl.
