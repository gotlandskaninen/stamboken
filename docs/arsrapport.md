# Årsrapporten: API för statusvyn, "i tid" och den tomma blanketten

Det här dokumentet beskriver de tre delar av årsrapport-API:t som genbanksansvariga och
genbankshjälpare arbetar med: statusvyn per genbank och runda, "i tid" och den tomma blanketten
som PDF. Reglerna finns i `app/utils/arsrapport.py` och endpointsen i
`app/blueprints/arsrapport.py`. Fel kommer som `application/problem+json`, som i
[inkorg.md](inkorg.md).

## Vem får vad

| Endpoint | Vem |
|---|---|
| `GET /api/v2/arsrapport/<år>/status?genebank_id=<id>` | admin, och genbanksansvarig eller genbankshjälpare i den genbanken (`inbox.can_handle`) |
| `POST /api/v2/arsrapport/besattning/<besättning>/<år>/i-tid` | admin och genbanksansvarig i besättningens genbank. Hjälpare får 403. |
| `GET /api/v2/arsrapport/besattning/<besättning>/<år>/forslag` | admin och genbanksansvarig i besättningens genbank. Hjälpare får 403. |
| `POST /api/v2/arsrapport/forslag/<id>/godkann` och `…/avvisa` | admin och genbanksansvarig i besättningens genbank. Hjälpare, ägare och genbanksansvarig i den andra genbanken får 403. |
| `POST /api/v2/arsrapport/besattning/<besättning>/<år>/kop` och `…/kop/inskick` | den som får rapportera för besättningen, inloggad eller via länken (`report_actor_required`). Länken når bara sin egen besättning och sitt år. |
| `POST /api/v2/arsrapport/besattning/<besättning>/<år>/paminnelse` | admin och genbanksansvarig i besättningens genbank. Hjälpare, ägare, kassör och länken får 401 eller 403. |
| `POST /api/v2/arsrapport/besattning/<besättning>/<år>/komplettera` och `…/komplettera/torrkorning` | den som får rapportera för besättningen, inloggad eller via länken, men aldrig från blankett (`?post=` ger 400). |
| `GET /api/v2/arsrapport/blankett.pdf` | alla som är inloggade |

## Statusvyn

`GET /api/v2/arsrapport/<år>/status?genebank_id=<id>` svarar med

```text
{round, genebank_id, activated, counts: {läge: antal},
 rows: [{herd, herd_name, state, source, membership_after_end, received_at, on_time_override,
         inbox_item_id, needs_report, last_reminder: {queued_at, sent_at, status} | null,
         telefon (bara för genbanksansvariga och administratör),
         flags: {ej_angivna, ej_angivna_paverkar, forsaljning_vantar, forsaljning_avvisad,
                 forsaljning_avvisad_paverkar, kopt_efter_inskick, kop_anmalt},
         villkor: {hane, hona, kull, i_tid},
         statistik: {kullar, ungar, levande_6v, honor, hanar}}]}
```

- **Rader:** genbankens aktiva besättningar utom GX1 och MX1, och varje besättning med en inskickad
  rapport i rundan. Antalet frågor växer inte med antalet besättningar.
- **Läge (`state`):** det första som gäller av `avslutar` (inskickad med `ending_genbank`),
  `inskickad`, `blankett_vantar` (en öppen post med en arsblankett i läget `vantar_uppfodare`),
  `blankett_inkommen` (en sådan post i något annat öppet läge), `paborjad` (ett utkast finns),
  `ingen_epost` (huvudmedlemmen saknar e-post), `ej_rapporterad`. `counts` har alla lägena.
- **Ej svarat (`needs_report`):** en aktiv besättning utan inskickad rapport, också med utkast, med
  en blankett i kön eller utan e-post. Filtret "Ej svarat" och listan Å5 nedan är samma besättningar.
- **Senaste påminnelsen (`last_reminder`):** den senaste påminnelsen som har gått eller kan gå, med
  mejlköns status. En som kön avbröt för att den inte längre behövdes visas inte.
- **Stödvillkoren (`villkor`)** prövas per besättning mot kaninerna den höll 31 december
  (`innehav` i `arsrapport_statistik.py`):
  - `hane` och `hona`: minst en okastrerad kanin av könet. Kastrerade kaniner räknas inte, och inte
    heller en kanin med ett väntande försäljningsförslag daterat senast 31 december.
  - `kull`: minst en kull med minst en född unge.
  - `i_tid`: `on_time_override` om den är satt, annars att Stockholmsdatumet för `received_at` är
    senast rundans `deadline`.
- **Flaggor:** `ej_angivna` är antalet kaniner blanketten lämnade utan svar. `ej_angivna_paverkar`
  är sann när de fyra villkoren uppfylls först om de kaninerna räknas med.
  - `forsaljning_vantar` är antalet försäljningsförslag som väntar på beslut.
  - `forsaljning_avvisad` är antalet kaniner som en avvisad försäljning lämnade åt medlemmen att välja
    igen. `forsaljning_avvisad_paverkar` prövas som `ej_angivna_paverkar`, och "Att ringa" tar med
    besättningen när någon av de två är sann.
  - `kopt_efter_inskick` är antalet överföringar (aktiva TRANSFER-rader, vilken väg de än skrevs) daterade
    i rapportåret till besättningen, där kaninen saknas i rapportens senaste inskick. En kanin som sedan
    såldes vidare eller makulerades räknas inte. Bara köparens eget val för kaninen tar bort
    flaggan; ett avvisningsinskick kopierar det senaste inskicket och lägger inte till kaninen.
  - `kop_anmalt` är antalet öppna köpanmälningar och skickade foton av en saknad kanin daterade under
    året, som inget väntande försäljningsförslag matchar och vars köp inte är registrerat (se nedan),
    plus besättningens väntande försäljningsbegäranden som köpare. En begäran utan säljdatum (#761) räknas inte
    till något år förrän datumet finns; rapportvyn visar den i `kopbegaranden` med `date` `null` medan den väntar.
- **Konto:** statusvyn har inga kontouppgifter. En blankettpost visar bara kontots två sista siffror
  (`item.account_end`) i rapportvyn.

`ReportView.report.villkor` har samma fyra villkor för en besättning (`herd_conditions`). Kvittot
har inga.

## "I tid"

`POST …/besattning/<besättning>/<år>/i-tid` med `{"on_time": true | false | null}` sätter eller
tar bort genbanksansvarigs val och svarar `{"on_time_override": …}`. `null` återgår till datumet.
Fältet `on_time` måste finnas. Valet skrivs under samma lås som Skicka och lämnar `received_at`
orört, så det gäller också efter en senare ändring. Den som satte det sparas i `on_time_set_by`.
Utan en inskickad rapport blir svaret 404.

## Försäljning direkt

`POST …/besattning/<besättning>/<år>/forsaljning` med `{"individual_id": …, "sald": {till, ar, manad, dag,
kopare}}` registrerar en kanins försäljning direkt, som Sälj på kaninens sida (Jonas 2026-11-26). Servern
kontrollerar den med samma regler som Skicka: kontrollen körs på ett inskick med bara den kaninen. På
pappersvägen låses posten och kontrolleras igen. Svaret är `{"operation_id": …}`, eller 422 med `refusals`.
Endast före första Skicka och för en roll som får sälja. Med en inskickad rapport blir svaret 409, och
försäljningen går med Skicka. Försäljningen hör till registret: en försäljning till och med 31 december tar
kaninen från listan och visas i `sales`, en senare försäljning ger raden läget `via_flytt`. `sales[].undo`
och `rabbits[].undo` är försäljningens rad när säljaren får ångra den som på kaninens sida (7 dagar).
`POST …/forsaljning/<rad>/angra` med `{"operation_id": …}` ångrar den och kontrollerar säljarens regel igen
nu, aldrig en rad som en rapport skrev. Efter sista dagen går försäljningen med Skicka, som kräver en orsak.
En försäljning utan dag visas med månad. Skicka sparar årets försäljningar som ingen rapport skrev i
inskicket (`salda_direkt`), så kvittot räknar dem bland de sålda, och en defekt på en såld kanin följer med.

## Äldre kaniner (#541)

`report_list` tar också med kaniner som klarar listans övriga villkor men inte har synts sedan året före
(`_seen_since_year_before`), om de är högst 8 år den 31 december (`OLDER_YEARS`, reglernas gräns;
genetikens `MAX_RABBIT_AGE_DAYS` räknar 8 × 365 dagar och kan skilja en dag eller två). Deras rader har
`frivillig: true`. Formuläret visar dem i delen Äldre kaniner, och Skicka kräver inget val för dem
(`check`). Ett svar kan tas bort igen med Ta bort svaret, och det som skickas skrivs som för listans
andra rader. Registerutdraget tar inte med dem, och pappersvägen markerar dem inte som ej angivna. Far-
och morväljarna erbjuder också kaniner av den åldern och visar födelsedatumet.

En försäljning av en sådan kanin kan anges från dess födelseår, som ett dödsfall, och registreras med
Skicka, inte direkt i dialogen: en försäljning före rapportåret syns inte bland årets försäljningar.
När rapporten har skrivit svaret vet registret mer om kaninen, och den står i listan, inte i delen, när
rapporten visas eller ändras. Dialogen Såld erbjuder då fortfarande åren från födelsen. En ny kull är
ett livstecken för föräldrarna, så formuläret läser om rapporten när en kull har sparats.

## En förälder som saknas (#551)

`GET …/hanar?nummer=<nummer>` ger den hane som har exakt det numret, med listans regler för genbank, död
och makulering men utan gränsen för ålder och livstecken. Kulldialogen frågar när fältet Far innehåller ett
helt nummer som inte står i listan. En länk når som förut bara besättningens genbank.

Länken "Hittar du inte modern eller fadern?" i kulldialogen visar först vägen in i Stamboken (Lägg till en
kanin som saknas) och sedan ett formulär. `POST …/kull/foralder` med `{number, reason, text}`
skapar ett textärende i kön (`kind` `meddelande`, med numret, året och skälet i `ref_data.foralder`),
under rapportens lås medan rundan är öppen för den som anmäler via konto eller rapportlänk. Skälet är `kop_syns_inte`,
`finns_inte` eller `annat`, och `annat` kräver en text. Samma nummer två gånger för samma rapportår ger
409 med ärendets nummer, och en besättning kan skicka högst fem sådana ärenden per rapportår. Kullen
sparas inte, och rapporten kan skickas utan den. Avsändaren får kvittot `inlasning.kvitto` med ämnet "Vi har
fått ditt meddelande (ärende N)" (#473).

## Få hjälp (#473)

Knappen **Få hjälp** står under ingressen (också på sidan för kaniner som saknas på blanketten) och på
kvittot, både på länksidan (`/rapport`) och för den som är
inloggad, men inte på en pappersrapport eller för genbankens egna redaktörer (manager, admin). Dialogen
skickar `POST …/hjalp` med `{text}` (högst 2000 tecken), som skapar ett textärende i kön på samma sätt som
`…/kull/foralder`: `kind` `meddelande`, utan bilder, med `ref_data.hjalp` `{year, page}` där `page` är
`lanksida` eller `arsrapport`. Ärendet hamnar i besättningens genbank. Det går att skicka
med länken till och med rundans slutdatum, och med kontots åtkomst också efter det (Jonas 2026-12-16). Efter
slutdatumet läser länken bara (se [Länken efter att rundan stängt](#länken-efter-att-rundan-stängt-302)). `…/kull/foralder` kräver däremot en öppen runda. Samma fråga igen medan
ärendet är öppet ger ärendets nummer i stället för ett nytt ärende, som efter ett svar som tappades på vägen.
En besättning kan skicka högst fem frågor per rapportår; den sjätte ger 409.

Svaret går till länkens medlem eller till kontot (`inbox.sender_recipient`), aldrig till en adress som
medlemmen skriver. Kvittot `inlasning.kvitto` har ämnet "Vi har fått ditt meddelande (ärende N)", och ett
svar på kvittot hamnar på ärendet. På länksidan pekar sidans felmeddelanden ("fel hos oss") på Få hjälp i
stället för Tyck till; inloggad pekar de fortfarande på Tyck till.

En ny kull nekas om modern dog före kullens födelse eller fadern mer än `MAX_GESTATION_DAYS` dagar före
(`validate_breeding_dates(..., new_litter=True)`; Jonas 2026-12-15). Kontrollen gäller bara när en kull
skapas via RegisterLitter, registreringen eller Min besättnings födelse-route, och när en öppen parning
får sitt första födelsedatum via `update_breeding`. En befintlig kull kan fortfarande rättas.
I årsrapporten pekar texten på "Hittar du inte modern eller fadern?", och
morväljaren döljer en mor som dog före det ifyllda födelsedatumet.

## Länken efter att rundan stängt (#302)

Dagen efter rundans `end_date` öppnar den personliga länken fortfarande, men den läser bara, tills nästa runda
har börjat i samma genbank: en runda för ett senare år som genbanken har aktiverat och vars `start_date` är i dag
eller tidigare. Den andra genbankens runda påverkar inte. Regeln räknas ut vid varje anrop
(`report_code.refusal(..., for_read=True)`), och inget sparas om att länken är avslutad.

- **Läser:** `POST /api/v2/rapport/oppna`, `GET /api/v2/rapport/mina` och rapportvyn
  `GET …/besattning/<besättning>/<år>`, också för en besättning som har avaktiverats. Avaktiveras den medan
  rundan är öppen gäller länken inte förrän rundan har stängt.
- **Allt annat** under `…/besattning/<besättning>/<år>` ger 409 med `code` `rundan_stangd`, också uppslagen,
  registerutdraget och Få hjälp. Spärren sitter i `_report_target`, så en ny rutt är stängd om den inte själv
  ber om läsrätt (`for_read`), och den prövas igen under rapportens lås.
- **403 `lank_ogiltig`** som förut: en återkallad länk, en ny huvudmedlem, ingen giltig mottagare, eller när
  nästa runda har börjat.
- **Rapportvyn** har `read_only: true`, och då är `draft` null och `can_change`, `can_withdraw` och
  `can_complete_missing` falska. Den har inget om medlemskapet, kontot, kontaktuppgifterna eller köparna, inte
  heller maskerat, och `vantande`, `kopanmalningar` och `kopbegaranden` är tomma. Ändringar som väntar på
  bekräftelse visas med fält, läge och datum, aldrig med värdet. Att läsa den vyn skriver ingenting.
- **Det som hänt efter 31 december visas inte.** Kaninraderna i den läsande vyn har ingen senare försäljning, död
  eller rapportering, eftersom det kan ha hänt efter stängningen. En försäljning med datum under rapportåret står kvar.
- **Sista dagen räknas efter låsen.** En skrivning som väntar på rapportens lås över midnatt får 409.
- **`read_only` är false för ett konto.** Har den inloggade egen rätt till besättningen gäller kontot, så
  genbanksansvarig och admin rättar som förut efter stängningen.
- **Ny länk** efter stängningen mejlar en länk som läser. Går den nya länken inte att öppna, för att besättningen
  är avaktiverad medan rundan är öppen eller nästa runda har börjat, svarar servern 409 och den gamla återkallas
  inte. Inbjudningar går inte ut efter `end_date`.

Sidan visar då bara kvittot, eller en text om att ingen rapport är inskickad (`ClosedReport.tsx`, #303), och tar
bort besättningens lokala utkast för året ur webbläsaren. Möter en öppen sida 409 `rundan_stangd` läser den om vyn.

Svaren från `/api/v2/rapport/…` och rapportvyn har `Cache-Control: no-store`, felen också.

## Dödsfall

Ett dödsfall anges med år, och med månad och dag om de är kända (#167, Jonas 2026-12-05). Utan dag sparas
månadens sista dag och utan månad årets sista dag, eller dagens datum om det är tidigare (5.3). Rapportens vyer
och kvittot visar bara det som angavs (`death_precision`). Året kan vara vilket som helst från födelsen till
året efter rapportåret. Servern nekar ett dödsdatum före den sista dag kaninen är känd som levande
(`dodsdatum_levde`: en tidigare 31 december-rapport, ett köp eller en kull) och ett svar som motsäger ett
dödsdatum som registret redan har (`dodsdatum_registrerat`). Båda texterna anger datumet. Har någon annan
skrivit på rapportens dödsfall efteråt kan rapporten inte längre ångra det (`current`): med samma svar sparas vikt
och hull, medan ett ändrat svar, också till Såld eller Finns kvar, nekas om det inte anger just registrets dag.
Genbanksansvarig rättar då på kaninens sida. Är dagen för ett köp
inte känd räknas köpet från månadens första dag (`first_sale_day`). En kull som kaninen är far till, en öppen
parning och en Korrigering i historiken hindrar inget dödsdatum. Nattkontrollen (`data_checks.py`) räknar dem.

Samma regler gäller när ett dödsfall registreras på kaninens sida eller i gamla appen (`_guard_death_date`, #15).
Säger en årsrapport att kaninen levde den 31 december, och är rundan öppen, hänvisar nejet till rapporten.
Har ingen rapport skrivit raden ("Lever" för en gammal kanin) kan kaninen ha dött samma dag.
En försäljning efter kaninens dödsdatum nekas i rapporten, på kaninens sida, i inkorgen, när ett förslag
godkänns och när genbanksansvarig rättar besättningshistoriken (`sold_after_death`, #428). Saknar det ena datumet
dag jämförs månaden, och saknar dödsdatumet månad jämförs året. Det gäller också efter att bara dödsanteckningen
har ändrats eller försäljningen har fått en annan besättning med samma datum. En försäljning som redan står efter
dödsdatumet hindrar inte att rapporten ändras, om säljdagen är densamma. Ångra ger alltid tillbaka det som stod där
förut, också ett datum som inte kan stämma.

## Försäljningsförslag

`GET …/besattning/<besättning>/<år>/forslag` svarar `{"forslag": [{id, individual_id, number, name,
to_herd, buyer, buyer_not_recorded, sale_date, buyer_notified_at, kopanmalan}]}` med de förslag som väntar.
En köpare utanför genbanken visas bara med namn och ort (`buyer`), och `to_herd` är då `null`. En
försäljning "såld utanför genbanken" utan köpare (#273) har `buyer` `null` och `buyer_not_recorded`
`true`. `kopanmalan` är
köparens köpanmälan som förslaget matchar, eller `null`.

`POST /api/v2/arsrapport/forslag/<id>/godkann` registrerar försäljningen, också efter rundans
`end_date`. Mejlet `arsrapport.kop_godkant` köas inte av förslaget utan av överföringen
(`arsrapport.queue_kop_besked`, anropad av `record_herd_tracking`/`correct_herd_tracking` med
`notify=True`, bara från en användares väg: direktförsäljning, köpanmälan och försäljningsbevis i
inkorgen, köpbegäran, godkänt förslag och genbanksansvarigs rättning som skapar en ny överföring in i
besättningen; skript och datarättningar mejlar inte). Det går till köparens huvudmedlem när köparens
rapport är inskickad (inte en pappersrapport), rundan är öppen och överföringen är daterad i rapportåret;
en rad ger ett mejl. Vid sändning hoppas mejlet över om raden ångrats, kaninen flyttats vidare eller
makulerats, eller ett mejl för samma kanin och rapport redan gått. Godkännandet tar både säljarens och
köparens rapportlås, i besättningarnas id-ordning, så köparens Skicka kommer helt före eller helt
efter det.

Har köparen en kull som väntar på honan (`PendingLitter`, #542) och stod hon i besättningen på
kullens födelsedag, säger samma ställe till också om kullen (#584). Huvudmedlemmens konto och kontona som
sparade kullarna får notisen `kull_kan_slutforas`, eller `kull_registreras` när kullens runda har stängt,
om de fortfarande har tillgång till besättningen och inte har fått den sedan kullen sparades. Den som
registrerade flytten får den inte. Notiserna kommer inte i sammandraget: huvudmedlemmen får mejlet, och
kontot som sparade kullen har bara notisen. Mejlet `arsrapport.kull_kan_slutforas` köas alltid, och vid
sändning ger det vika för `arsrapport.kop_godkant` för samma flytt när det nämner kullen. Det hoppas
också över när ett mejl om en flytt som gav honan till besättningen senast på födelsedagen redan har gått
efter att kullen sparades, till exempel vid en rättning eller när honan köps tillbaka. En rättning köar
mejlen först när alla dess händelser är skrivna. `forsaljning.svar` till huvudmedlemmen byggs inte
när något av dem gör det, så det blir ett mejl. Efter rundan registreras kullen under Kullar och
parningar. `register_birth` slutför då den väntande raden med samma besättning, mor och födelsedag, men
bara när fadern och antalet födda stämmer, antalet vid sex veckor inte går förlorat och honan stod i
besättningen på födelsedagen. Annars står raden kvar för **Slutför kullen** i rapporten.

`POST /api/v2/arsrapport/forslag/<id>/avvisa` med `{"reason": …, "then": "kvar" | "valj_igen"}`
avvisar förslaget. Orsaken krävs och får inte innehålla köparens namn, telefonnummer eller
e-postadresser. `kvar` skriver kaninen som Finns kvar med Ej vägd ("Försäljningen avvisades"), så
att raden är klar och medlemmen ändå kan väga den, och `valj_igen` lämnar den åt medlemmen att
välja igen. Båda skrivs som ett inskick av genbanksansvarig på samma rapport och flyttar
revisionen, så att en sida som öppnades före beslutet får 409. Inskicken ordnas i den ordning de
skrevs under rapportens lås, inte efter `created_at`. Vägrar registret `kvar` blir svaret
409 med registrets orsak, och förslaget står kvar. Medlemmen får orsaken i mejlet
`arsrapport.forsaljning_avvisad`. Ett förslag som redan är avgjort ger 409.

## Köpanmälan

Med **Lägg till en kanin som saknas** under kaninlistan slår rapporten upp numret från intyget
via `GET …/besattning/<besättning>/<år>/kop/kanin`. Står kaninen i en annan besättning kan
uppfödaren ange säljdatum och skicka en köpbegäran till den besättningen. Svaret
`inte_i_stamboken` öppnar registreringen med numret ifyllt om det börjar med den egna
besättningens kod före bindestrecket. Saknas behörighet att registrera hänvisas uppfödaren
till genbanksansvarig. För ett saknat nummer från en annan besättning visas köpanmälan med
foto och säljdatum.

`POST …/besattning/<besättning>/<år>/kop` med `{"number", "from_herd", "date"}` anmäler att
besättningen köpt kaninen `number` från besättningen `from_herd` (`"utanfor"` blir genbankens GX1
eller MX1) på dagen `date` under året. Anmälan blir en post i kön, `kind` `kontroll` med `ref_type`
`kopanmalan` och fälten i `ref_data`: `{number, from_herd, date, individual_id}`, utan personuppgifter.
Postens `member` är den som anmälde: länkens medlem, eller kontots person i matrikeln, så att en
radering hittar anmälan. Länken står i historiken med `via` och `access_code_id`. Svaret är `{id,
number, from_herd, date, state}`.

Kroppen kan också ha `document_id` och `doc_type` (`"bevis"` eller `"intyg"`): ett foto av
försäljningsbeviset eller intyget som sessionen laddat upp med `…/foto?syfte=kop`. Fotot flyttar till
anmälans post med den typen, och fotots egen post tas bort. Bildmodellen läser det aldrig: inte
efter uppladdningen, och en tidigare läsning tas bort vid flytten. Kön visar det bara, utan typ,
format och Tolka igen, och servern låter inte kön skicka det till läsning: köpet registreras på
kaninens sida. Ett foto uppladdat med `syfte=kop` som i stället blir en kanins läses som andra. Samma regler gäller som när en kanin registreras
från ett foto: bara sessionens egna uppladdningar (403), och bara ett foto som inte är kopplat och som
kön fortfarande kan kontrollera (409), båda med `field` `photo`. Kön får notisen `ny_post` en gång,
när anmälan får sitt första foto; en anmälan utan foto ger ingen notis. Samma begäran igen svarar
med anmälan.

- Kaninen och säljaren söks bara i besättningens genbank (kaninens ursprungsbesättning), så en
  annan genbanks nummer eller besättning får samma svar som ett som inte finns.
- Ett nummer som Stamboken saknar ger 422 med `code` `inte_i_stamboken`: köparen skickar foton av
  intyget och försäljningsbeviset till kön (se nedan), och genbanksansvarig registrerar kaninen i
  säljarens besättning och för över den. Köparen får inte registrera i en annan besättning. En kanin som redan står i besättningen ger 409. En öppen anmälan av samma
  kanin under året är svaret igen, och en öppen anmälan från ett annat år ger 409.
- Anmälan skrivs som rapporten, under rapportens lås: medan rundan är öppen, och efter `end_date`
  bara av genbanksansvarig och admin. Annars 409 med `code` `rundan_stangd`.
- En anmälan **matchar** ett väntande försäljningsförslag för samma kanin från `from_herd` till
  besättningen när datumen skiljer högst 14 dagar. Godkänns förslaget stängs anmälan i samma
  transaktion; dess post låses i samma stigande pass som förslagets. Förslaget och anmälan kan höra
  till olika års rapporter, så både anmälan och godkännandet tar köpets eget lås (köparens
  besättning och kaninen) efter rapportlåsen och före posterna.
- En anmälan **stänger sig själv** ("Köpet är registrerat") när en aktiv `TRANSFER` av kaninen till
  besättningen finns, registrerad efter anmälan eller daterad högst 14 dagar före anmälans datum,
  och ingen senare aktiv rad flyttar kaninen till en annan besättning senast anmälans datum. En
  vistelse som slutade före köpet är inte köpet, också när den registrerades efter anmälan.
  Kontrollen görs utan trigger i rapportvyn, för årets anmälningar under rapportens lås, och när
  posten öppnas i kön. Posten låses före kaninen, och flytten läses igen under båda låsen.
- Rapportvyns `rabbits` har `kopt: {datum, fran} | null` från den senaste aktiva `TRANSFER` till
  besättningen daterad under året, och `kopanmalningar: [{id, number, from_herd, date, state}]` med
  besättningens anmälningar daterade under året.

### Skriv av intyget (#756)

Ett intygsfoto i `documents` (`…/kop/inskick`) och i `…/kull/vantande/<id>/unge` kan ha
`transcription`, ett objekt med samma nycklar som uppladdningens fält `transcription`
(docs/inkorg.md). Ett fält som inte går att spara tas bort utan att anropet avvisas. Ett
försäljningsbevis får ingen avskrift. Den sparas, visas och gallras som uppladdningens.
Också en köpanmälan (`…/kop`) tar `transcription` för ett intyg. Den har inget formulär att fylla i,
så inkorgen visar det skrivna som en lista vid fotot.

### Köpt kanin som Stamboken saknar (S7)

`POST …/besattning/<besättning>/<år>/kop/inskick` med `{"number", "from_herd", "date", "documents":
[{"id", "doc_type"}]}` skickar ett eller två foton som sessionen laddat upp med
`…/foto?syfte=inskick` (samma filkontroller, samma gräns på 60 i timmen och samma bindning till
sessionen som andra foton genom rapporten). `doc_type` är `"intyg"` eller `"bevis"`. Fotona blir en
vanlig post i kön, `kind` `upload` utan `ref_type`, för besättningen och med kontot som avsändare
(länken står i historiken, `via` och `access_code_id`, och länkens medlem är postens `member`, dit
köns mejl om posten går och som en radering hittar), som om köparen mejlat dem. Köpets fält står
i `ref_data`: `{number, from_herd, date, receipt}`. Intyget läses av bildmodellen som andra intyg,
och köns arbetare får notisen `ny_post` en gång. Genbanksansvarig eller en hjälpare registrerar
kaninen i ursprungsbesättningen och för över den till köparen genom kön. Svaret är `{id, number,
from_herd, date, state}`. Samma begäran igen svarar med posten bara när den kommer från samma
konto eller länk, i den session som laddade upp fotona, för samma besättning och år och med samma
innehåll: kvittot `receipt` är fotonas egna poster och en hash av begäran. Alla andra begäranden
kontrolleras som nya.

- Ett nummer som finns i genbanken ger 409 (det är en anmälan), saknat foto 400 med `field`
  `photo`, och sessionens regler för foton gäller som för anmälan (403, 409).
- Rundan och länken kontrolleras under rapportens lås som för anmälan.
- Posten stängs av kön, som andra inskick, aldrig av rapportvyn. När numret finns i genbanken och en
  `TRANSFER` av kaninen till besättningen är registrerad (samma regler som för en anmälan) visar
  rapportvyn den som `registrerad` tills kön stänger den. Statusvyns `kop_anmalt` räknar öppna
  inskick som inte är registrerade.
- Ett foto uppladdat med `syfte=kop` eller `syfte=inskick` bär syftet i postens `ref_data`
  (`{"syfte": …}`) tills det skickas, blir en anmälans eller binds till en kanin. Under tiden läses det
  aldrig: varken en ny typ, Tolka igen eller ett läge satt till `vantar` får bildmodellen att läsa det.
  Ett sådant foto som efter ett dygn varken har skickats, blivit en anmälans eller bundits raderas med
  sin fil av nattjobbet (`purge_held`).
- Ett foto vid registrering av en kanin född i den egna besättningen (`…/foto` utan `syfte`) hålls på samma sätt med
  `{"syfte": "kanin"}` tills Spara registrerar kaninen. Först då blir det en vanlig `kontroll`-post
  i kön, en per kanin, som läses och som köns arbetare får notis om. Ett hållet foto listas inte i
  kön, kan inte skickas som ett köps foto, och raderas efter ett dygn om ingen kanin har sparats från
  det (Släng eller en stängd flik). Spara på ett raderat foto ger 409 med `field` `photo`. Dialogen tar med ett foto som laddats upp till anmälan när
  numret visar sig saknas, så att det skickas med de andra.

## Ärenden hos genbanksansvarig (S8)

Rapportvyns `arenden: [{id, what, number, photos, state}]` listar köns poster som gäller rapporten,
öppna först, och en stängd post i 14 dagar efter att den stängdes. Med finns det som kom genom
rapporten: foton som skickats (S7) och rapportens `kontroll`-poster (försäljningsförslag,
köpanmälningar och foton av kaniner som lagts till från rapporten). Dessutom vanliga inskick som
rapportens mottagare har skickat, huvudmedlemmen som länken går till: den person som sparades som
avsändare när inskicket kom in (`member`), eller för ett äldre inskick utan den, mottagarens konto.
En rätt till besättningen räcker aldrig, så en skötarrätt som ges senare visar inget och en som
återkallas döljer inget, och en ny huvudmedlem ser inte den förras inskick. Mejl, andras inskick,
meddelanden och köparuppgifter är inte med. Köp och försäljningar från ett annat år är inte med.

- `what`: `inskick`, `kop_saknas` (S7), `kopanmalan`, `foto` eller `forsaljning`.
- `state`: `tolkas` (ny, med ett intyg som väntar på bildmodellen), `vantar` (ny), `arbetar`
  (någon har posten, eller avsändaren har fått en fråga), `registrerad` (skickade foton vars
  `TRANSFER` är registrerad, medan posten är öppen; efter rundans slut också en köpanmälan, som bara den öppna
  vyn stänger) eller `klart` (stängd, också som dubblett eller
  skräp).

## Påminnelser

Jobbet `arsrapport_followups` körs i schemaläggarens ledare varje hel timme i svensk tid och en gång
vid start (`app/utils/arsrapport_remind.py`). Det lägger påminnelsen `arsrapport.paminnelse` i mejlkön till
varje aktiv besättning utan inskickad rapport, i genbanker vars inbjudningar har gått
(`sent_at`). Tillfällena följer rundans `deadline`:

- påminnelse 1 från deadline−11 kl. 07.00 tills påminnelse 2 börjar, och påminnelse 2 från
  deadline−2 kl. 07.00 till och med sista dagen, allt i svensk tid;
- jobbet mejlar medlemmar bara mellan kl. 07.00 och 20.59, och efter ett längre avbrott bara den
  senaste påminnelsen. En påminnelse eller Å22 som kön når på natten väntar till kl. 07.00;
- en inbjudan eller en ny länk som har gått eller väntar sedan tillfället började räknas som dess
  påminnelse, så en sen inbjudan följs inte av en påminnelse samma timme;
- en påminnelse som har gått för ett tillfälle går aldrig igen, också om `deadline` flyttas. En
  köad påminnelse prövas när den skickas: är rapporten inskickad, länken ogiltig, rundan stängd
  eller tillfället passerat avbryts den (`cancelled`), och jobbet köar en ny om den fortfarande
  behövs. En påminnelse som någon har stoppat i statusvyn, eller som misslyckades eller studsade,
  ersätts inte; den skickas igen med "Försök igen".

Knappen "Skicka påminnelse" (`POST …/paminnelse`, svar `{"queued": true | false}`) köar en
påminnelse med prioritet 1. `false` betyder att en redan väntar i kön eller har gått i dag. En
påminnelse från knappen räknas för det tillfälle den köades i och det den skickades i.

Påminnelserna och Å22 skapar aldrig någon länk. Bara inbjudan och "Ny länk" gör det, så en länk
betyder fortfarande att medlemmen har bjudits in. Har besättningen ingen giltig länk, eller en adress
som mejlkön inte kan skicka till, köas inget och knappen svarar 409.

Dagen efter `deadline` kl. 07.00 går listan `arsrapport.ej_svarat` (Å5) till varje aktiv
genbanksansvarig i genbanken, en gång per runda, också om rundan har stängt, och i högst 14 dagar.
Den har besättningsnummer och läge, uppdelat på blankett som inte är inmatad och inget inskick, och
en länk till statusvyn med filtret "Ej svarat". Inga namn eller kontaktuppgifter. Listan läses när
mejlet skickas; har alla svarat eller är mottagaren inte längre genbanksansvarig går inget. Har
`deadline` flyttats framåt väntar listan i kön till den nya dagen.

Lämnar en rapport från blankett kaniner som "Ej angiven på blanketten" frågar Stamboken
huvudmedlemmen om just dem (`arsrapport.fraga_saknade`, Å22), en gång per rapport medan rundan är
öppen, dagtid och inom en vecka efter att blanketten matades in. Mejlet listar de kaniner som fortfarande saknas när det skickas och har rapportlänken. Har
alla besvarats, dragits tillbaka eller blivit ett avslut går inget. Ett svar på mejlet blir en
vanlig post i kön; inget i det skrivs i rapporten.

Svaret går till `POST …/komplettera` med `{submission_key, revision, rabbits}`, bara kaniner som
fortfarande är ej angivna och var och en Finns kvar, Död eller Såld. Servern lägger svaren över
rapportens senaste inskick under rapportens lås och skickar in resten oförändrat: de andra ej
angivna kaninerna, hälsosvaret, meddelandet och väntande försäljningar står kvar, och datumet då
rapporten kom in ändras inte. Försäljning via länken blir ett förslag som vanligt. Kvittot och
mejlet Å8 är som för Ändra. Utkastet tas inte bort (Jonas 2026-11-26): en kanin som utkastet
fortfarande har som ej angiven får svaret, och medlemmens andra ändringar står kvar till ett
vanligt Skicka. `ReportView.report` har `not_stated` och `can_complete_missing`, som är sann så
länge rundan är öppen och en rapport från blankett, som inte är ett avslut, har ej angivna kaniner.
Då öppnar rapportsidan, via länken och inloggad, med bara de kaninerna och knappen "Skicka svar";
"Visa hela rapporten" går till den vanliga sidan.

Mejlet har bara id:n och flaggor (`round_id`, `code_id`, `slot`, `scheduled`); länken byggs när
det skickas. Påminnelsen läggs i kön under rapportens lås. I demon köar jobbet inget, och knappen
svarar 409.

## Gallring

Reglerna finns i `app/utils/arsrapport_purge.py` (#304).

**Utkasten.** Nattjobbet kl. 03.30 (`purge_closed_drafts`) tar bort de utkast som fanns när rundan stängde, också för
en besättning utan inskick. Det sker natten till andra dagen efter `end_date`, samma natt som köpare som sparats efter
Dra tillbaka (`kept_until`): stänger rundan 30 mars går utkasten natten till 1 april. Rundans datum läses om under
lås för varje utkast, så en runda som har öppnats igen behåller sina, och en runda utan `end_date` stänger aldrig.

- Ett utkast som sparats efter stängningen är sent arbete av genbanksansvarig eller från blankett och står kvar.
- Serverns egna ändringar av ett gammalt utkast (Dra tillbaka, en avvisad försäljning, en rensning) ger det en ny
  version men behåller tiden då användaren sparade det (`next_version`), också om `end_date` flyttas efteråt.
- Drar genbanksansvarig tillbaka en rapport efter stängningen skapas inget utkast av den, och rutan säger det.
- Försvinner utkastet medan genbanksansvarig har det öppet erbjuder sidan svaren som lokal kopia.
- Flyttas `end_date` till ett datum som har passerat går utkasten från före den dagen nästa natt. Det går inte att
  ångra.

**Fritexten.** `redact_report(runda, besättning)` tömmer `message`, `reason`, `ej_vagd` och värdena i `not_weighed`,
dödsfallets `anteckning`, defektens `beskrivning`, sjukdomens `alder` och `annat.namn`, `void_reason` och skälet till
en avvisad försäljning, i rapporterna, alla inskick och utkastet, också i `vantande` och `form`. Val, datum, antal,
vikter, id:n, `submission_key` och `request_hash` står kvar, och äldre rapporter (`legacy`) rörs inte. Inget skrivs i
registret, i loggen eller i mejlkön.

- Rapportens revision och utkastets version flyttas fram, så en sida som var öppen får 409.
- Tiden för rensningen (`rensad`) står i inskickets och utkastets JSON och skrivs bara av servern. Sidan skickar
  `ReportView.rensad` med varje utkast och Skicka. Är den en annan än serverns är svaren från före rensningen: servern
  svarar 409, och en lokal kopia kastas i stället för att erbjudas.
- Ej vägd är val och skäl i samma fält. Skälet blir "Skälet är borttaget", så att valet står kvar när rapporten skickas
  igen.
- Tas ett rensat utkast bort innan något är inskickat försvinner märket med det. Öppnas rundan igen kan en webbläsare
  som har kvar en lokal kopia från före rensningen då spara den.

**Åldersregeln är inte på.** `purge_free_text` rensar 396 dagar efter besättningens första inskick i rundan, eller
efter att utkastet senast sparades om inget är inskickat. Den körs inte i nattjobbet förrän det är beslutat när tiden
börjar räknas (steg 8, fråga 3).

## Den tomma blanketten

`GET /api/v2/arsrapport/blankett.pdf` skickar filen
`<PRIVATE_UPLOAD_FOLDER>/arsrapport/arsblankett.pdf` (som standard `/app/skyddat/arsrapport/`).
Drift bygger PDF:en med `blanketter/arsrapport/make.py` i drift-repot och kopierar den dit. Finns
filen inte blir svaret 404 med texten "Blanketten finns inte på servern än."
