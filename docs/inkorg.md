# Inläsningskön (inkorgen): API

Inläsningskön är en gemensam inkorg i Stamboken. En medlem fotograferar sina pappersintyg och
laddar upp fotona eller mejlar dem till föreningen, och den som arbetar i kön tar posten, lägger in kaninerna och lägger en
maskerad kopia av intyget på kaninen. Det här dokumentet beskriver Flask-API:t som gränssnittet
bygger på: varje endpoint, vem som får anropa den, vad den tar emot och svarar, och lägena en
post går igenom. Reglerna finns i `app/utils/inbox.py` och endpointsen i `app/blueprints/inbox.py`;
mejlen in och frågan till uppfödaren i `app/utils/inbox_gmail.py` och `app/blueprints/inbox_gmail.py`.
Driften av mejlläsningen står i [inkorg-gmail.md](inkorg-gmail.md).

## Innehåll

1. [Begrepp](#begrepp)
2. [Roller](#roller)
3. [Lägen](#lägen)
4. [Arbetsgången](#arbetsgången)
5. [Fel](#fel)
6. [Objekt i svaren](#objekt-i-svaren)
7. [Ladda upp](#ladda-upp)
8. [Kön](#kön)
9. [Ta, ta över och tilldela](#ta-ta-över-och-tilldela)
10. [Välja besättning](#välja-besättning), [Flytta till rätt genbank](#flytta-till-rätt-genbank) och [Byta läge](#byta-läge)
11. [Dokument](#dokument)
12. [Avstämning](#avstämning)
13. [Spara det intyget visar](#spara-det-intyget-visar)
14. [Registrera en försäljning](#registrera-en-försäljning)
15. [Maskning och kopian på kaninen](#maskning-och-kopian-på-kaninen)
16. [Bilderna](#bilderna)
17. [Svara avsändaren och fråga uppfödaren](#svara-avsändaren-och-fråga-uppfödaren)
18. [Byte av kön på en kanin med intyg](#byte-av-kön-på-en-kanin-med-intyg)
19. [Mejlade poster](#mejlade-poster)
20. [Mina inskick](#mina-inskick)
21. [Notiser](#notiser)
22. [Mejl](#mejl)
23. [Tolkning](#tolkning)
24. [Gallring](#gallring)
25. [Gränser och sådant gränssnittet behöver veta](#gränser-och-sådant-gränssnittet-behöver-veta)

## Begrepp

- **Post** (`item`): det som kom in i ett svep, en uppladdning eller ett mejl. Postens id visas som
  "ärende 1234" i kön, under Mina inskick och i ämnesraden på mejlen.
- **Dokument** (`document`): en bild i posten. Ett foto blir ett dokument, och en PDF blir ett
  dokument per sida.
- **Handläggare**: den som har posten (`assigned_to`). Bara handläggaren ändrar posten och sparar
  genom den. Alla andra i kön kan läsa allt men måste ta över posten för att ändra något.
- **Originalet**: bilden som den kom in, omsparad som JPEG utan EXIF och GPS. Bara de som arbetar
  i kön ser den.
- **Kopian**: originalet vridet rätt och med säljarens och köparens uppgifter täckta av svarta
  rektanglar. Den visas på kaninens sida som "Pappersintyg".

Alla tider är ISO 8601 med tidszon (UTC), till exempel `2026-11-14T08:01:02.123456+00:00`.
Alla datum är `ÅÅÅÅ-MM-DD`.

## Roller

| Roll | Ser | Gör |
|---|---|---|
| Admin | hela kön, originalen | allt |
| Genbanksansvarig (`manager`, per genbank) | hela kön, originalen | tar, tar över, tilldelar poster i sin genbank, sparar med sina vanliga rättigheter, korrigerar, öppnar stängda poster |
| Genbankshjälpare (`helper`, per genbank) | hela kön, originalen | tar, tar över, sparar genom en post hen har tagit det en ägare får spara, för kaniner i sin genbank; lämnar till genbanksansvarig, markerar ofullständig, dubblett och skräp |
| Ägare och skötare | sina egna inskick | laddar upp för sina besättningar |

"Arbetar i kön" betyder admin, genbanksansvarig eller genbankshjälpare i någon genbank. Alla tre
ser hela kön, också den andra genbankens poster, men arbetar bara med poster i genbanker där hen har
en roll, och med poster utan genbank. Att ta, ta över eller arbeta vidare på en annan genbanks post
ger 403 (admin undantagen). `GET /api/v2/inkorg/notiser/antal` svarar
`works_in_queue` så att gränssnittet vet om kön ska visas.

Intyg som laddas upp i testmiljön stannar i testmiljöns kö. Där syns de under Mina inskick
tills testmiljön skrivs över nästa natt. Om testmiljön är otillgänglig stoppas uppladdningen.

Årsrapportens personliga länk går till miljön på den värd den pekar på: testmiljöns på testmiljöns värd, annars
produktionen. För köp (`/kop`), inskick av köpebilder
(`/kop/inskick`), själva årsrapporten (`/skicka`) och fotot av intyget (`/foto`) prövas
länkens kod för besättningen och året. Det gäller även när medlemmen är inloggad i demoläge.

Vanlig uppladdning till den riktiga kön kräver produktionsbehörighet (`v2_prod_access` eller admin).
Mina inskick och `GET /api/v2/inkorg/notiser/antal` är öppna för inloggade användare även utan
produktionsbehörighet. Resten av kön, notislistan och originalen kräver produktionsbehörighet
i riktiga Stamboken.

Rollen genbankshjälpare delas ut som andra roller: `POST /api/v2/admin/role` med
`{"operation": "add", "user_id": 5, "role": {"level": "helper", "genebank": 1}}` (admin). Den äldre
`POST /api/manage/role` är stängd ([ADR-0020](adr/0020-gamla-appen-stangs-en-funktion-i-taget.md)). Användarlistan
`GET /api/v2/admin/users?role=helper` filtrerar på rollen, och `role_summary` visar till exempel
`helper(G)`. En hjälpare får läsrätt i sin genbank men ingen egen rätt att ändra kaniner: hen
skriver bara genom en post hen har tagit.

**Skrivrätt genom en post.** När kön sparar en kanin eller en försäljning prövas rätten under
låset, mot den lagrade posten:

- Posten är i läget `tagen` och anroparen är dess handläggare. Det gäller alla, också admin och
  genbanksansvarig.
- Posten har ingen `ref_type`. En post som hänvisar till något annat (till exempel ett förslag
  från årsrapporten) avgörs där och kan aldrig sparas genom kön (409).
- En hjälpare får skriva till en kanin vars besättning ligger i en genbank där hen är hjälpare,
  aldrig i GX1/MX1, och bara det en ägare får: lägga till ett pappersintyg på en kanin som saknar
  intyg, registrera en ny kanin och registrera en försäljning med ett datum som inte ligger före
  kaninens senaste händelse. Korrigeringar (datum före senaste händelse, ändringar av andras rader)
  gör genbanksansvarig och admin. En hjälpare som behöver en korrigering lämnar posten till
  genbanksansvarig (`hos_genbanksansvarig`).
- Genbanksansvarig och admin skriver med sina vanliga rättigheter.

Varje skrivning ger en rad i `inbox_operation` med operationens id, handläggaren och dokumentet,
så att kaninens historik kan visa "inlagd från foto av …". Raden finns kvar också när posten tas
bort.

## Lägen

| Läge | Betyder | Har handläggare |
|---|---|---|
| `ny` | ingen har tagit posten | nej |
| `tagen` | en handläggare har posten | ja |
| `vantar_uppfodare` | en fråga till avsändaren, uppfödaren eller genbanksansvarig är skickad (`…/fraga-besattning`, `…/svara`, `…/fraga-genbanksansvarig`), eller en försäljningsbegäran väntar på säljarens svar (`…/forsaljningsbegaran`); gränssnittet säger "Väntar på svar från G9002" (besättningen, avsändarens namn eller "genbanksansvarig", se `waiting_on`) | ja |
| `vantar_foralder` | ett intyg kan inte sparas förrän en förälder finns | ja |
| `hos_genbanksansvarig` | lämnad till genbanksansvarig för korrigering eller beslut | nej |
| `ofullstandig` | något saknas; handläggaren har skrivit vad, och avsändaren har fått ett mejl | ja |
| `klar` | alla dokument är klara eller avfärdade, eller meddelandet är besvarat | (den sista) |
| `dubblett` | samma sak finns i en annan post (`duplicate_of`) | (den sista) |
| `skrap` | reklam, fel adress | (den sista) |

`klar`, `dubblett` och `skrap` är stängda (`closed_at` är satt). Öppna lägen är de övriga sex.

**En köpt kanin håller posten öppen (#602).** Ett intyg vars kanin står i en annan besättning än postens,
och som postens besättning aldrig har haft, är ett köp. Posten blir inte `klar`, varken av sig själv eller
med `…/lage`, förrän kaninen står i postens besättning, eller en försäljningsbegäran från intyget har fått svar
efter att intyget senast sparades. Det som avgör är var kaninen står nu: en makulerad försäljning räknas inte, och
ett gammalt nej gäller inte en kanin som intyget har sparats som sedan dess. Kaninen är den som intyget sparades,
såldes eller begärdes som, annars den som tolkningen läste. `skrap` och `dubblett` går som
förut, och handläggaren kan välja "Stäng utan försäljning" (`…/lage` med `without_sale`), till exempel när en
begäran har dragits tillbaka för att köpet inte blev av. En kanin som har lämnat postens besättning är såld vidare, inte köpt, och håller inte posten.
Ett avfärdat intyg håller den inte heller. `GET /api/v2/inkorg/{id}` ger `sale_missing`
(`{"document": 31, "number": "G2-2501", "herd": "G2", "rabbits": [{"number": "G2-2501", "herd": "G2"}]}`, där
`rabbits` är alla köpta kaniner som saknar försäljning, annars `null`) till den som arbetar i postens
genbank, och knappen Klar visas inte då. Varje dokument får där också `sold_individual`: kaninen som såldes eller
begärdes genom ett dokument som inte är sparat som någon kanin, till exempel ett digitalt intyg.

Övergångarna:

| Till | Hur | Från | Vem |
|---|---|---|---|
| `ny` | posten kommer in | – | – |
| `ny` | Lägg tillbaka (`…/slapp`) tar bort handläggaren | `tagen` | handläggaren |
| föregående läge | Ångra (`…/angra`) återställer också handläggare och tidsstämplar | läget direkt efter åtgärden | den som gjorde åtgärden |
| `tagen` | `…/ta`, `…/ta-over` (`ta-over` från en annan handläggare behåller läget, se [Ta, ta över och tilldela](#ta-ta-över-och-tilldela)) | alla öppna lägen | den som arbetar i postens genbank, admin; vem som helst i kön när posten saknar genbank |
| `tagen` | `…/tilldela` | `ny`, `hos_genbanksansvarig`, `tagen` (de väntande lägena behåller sitt läge och byter bara handläggare) | genbanksansvarig för postens genbank, admin |
| `tagen` | `…/lage` | `vantar_foralder`, `ofullstandig` | handläggaren |
| `tagen` | `…/lage` (öppna igen) | `klar`, `dubblett`, `skrap` | genbanksansvarig för postens genbank, admin; den som öppnar blir handläggare |
| `tagen` | den sista föräldern posten väntar på sparas (var som helst i Stamboken) | `vantar_foralder` | systemet |
| `tagen` | ett svar från avsändaren läses in (se [Svara avsändaren och fråga uppfödaren](#svara-avsändaren-och-fråga-uppfödaren)) | `vantar_uppfodare`, `ofullstandig` | systemet |
| `vantar_uppfodare` | `…/fraga-besattning`, `…/svara`, `…/fraga-genbanksansvarig`, `…/forsaljningsbegaran` | `tagen` | handläggaren |
| `klar` | säljaren, eller genbanksansvarig i säljarens ställe, godkänner eller avvisar postens försäljningsbegäran och inget annat dokument återstår (ett godkänt pappersintygs kopia återstår, #602), eller en vanlig försäljning till postens besättning stäms av | `vantar_uppfodare` | systemet |
| `tagen` | köparen eller postens handläggare drar tillbaka postens försäljningsbegäran, eller säljaren svarar och ett dokument återstår, också det godkända pappersintygets kopia; inte medan en annan av postens begäranden väntar | `vantar_uppfodare` | systemet |
| `klar` | försäljningsbegäran som posten gäller tar slut (en post med `ref_type` `forsaljningsbegaran`, se [Hos genbanksansvarig](#hos-genbanksansvarig)) | `ny` | systemet |
| `vantar_foralder` | `…/lage`; något dokument måste ha `waiting_for` | `tagen` | handläggaren |
| `hos_genbanksansvarig` | `…/lage`; handläggaren tas bort | `tagen` | handläggaren |
| `ofullstandig` | `…/lage` med `note` (vad som saknas) | `tagen` | handläggaren |
| `dubblett` | `…/lage` med `duplicate_of` | `tagen`, `vantar_uppfodare`, `vantar_foralder`, `ofullstandig` | handläggaren |
| `skrap` | `…/lage` | `tagen`, `vantar_uppfodare`, `vantar_foralder`, `ofullstandig` | handläggaren |
| `klar` | det sista dokumentet blir avfärdat (eller klart på annat sätt än med maskningen: ett försäljningssvar, en årsrapport, en överlåtelse, en rättelse), och ingen köpt kanin saknar sin försäljning (se nedan) | alla öppna lägen | systemet |
| `klar` | `…/lage`, bara för `kind: "meddelande"` och för en post där inget dokument återstår: utan dokument (till exempel ett mejl vars bilagor inte sparades), oavsett typ ("besvarat"), eller en post utan `ref_type` med alla dokument klara eller avfärdade, som när en besvarad försäljningsbegäran gjorde det sista klart medan posten väntade på något annat (en post för en annan funktion stängs av dess eget beslut); dokument som kommit med ett svar måste vara klara eller avfärdade | `tagen`, `vantar_uppfodare`, `vantar_foralder`, `ofullstandig` | handläggaren |

Allt annat nekas med 409. `ny` och `vantar_uppfodare` kan inte sättas med `…/lage` (400), och inte heller
`klar` för en post som varken är ett meddelande eller saknar dokument som återstår.

## Arbetsgången

1. Ta posten (`…/ta`), eller få den tilldelad.
2. Gå igenom dokumenten: vrid dem rätt, räta upp ett snett foto, och ange typ och format
   (`PATCH …/dokument/{dok}`; vinkeln kan hittas med `…/hitta-pappret`).
3. Ett intyg: spara det intyget visar (`…/spara`), en ny kanin eller pappersintyget på en kanin
   som finns. Medan handläggaren skriver av pappret ställs det bredvid registret (`…/avstamning`). Visar intyget också en försäljning, registrera den nu (`…/overlat`): ett dokument som
   är klart går inte att spara eller sälja från.
4. Bekräfta vridning, ram och maskning (`…/maskning`). Kopian läggs på kaninen och dokumentet blir
   klart. Maskningen stänger inte posten (#599): handläggaren gör den klar med `…/lage` `klar`, och
   uppladdaren får då sin notis och sitt mejl. Undantaget är ett foto från årsrapporten (`ref_type`
   `individual`), vars maskning fortfarande stänger posten.
5. Ett försäljningsbevis: typen `bevis`, sedan `…/overlat`. Beviset blir klart med försäljningen.
6. Ett foto som inte ska sparas: `dismissed: true`.
7. Blir det sista dokumentet avfärdat blir posten `klar` av sig själv. Annars gör handläggaren den klar
   när alla dokument är klara eller avfärdade ("Stäng ärendet"), och uppladdaren får en notis och ett mejl.

Saknas en förälder i Stamboken: ange numret i `waiting_for` och byt läge till `vantar_foralder`.
Behövs en korrigering eller ett beslut: lämna posten till genbanksansvarig
(`hos_genbanksansvarig`). Saknas något från uppladdaren: `ofullstandig` med vad som saknas.

## Fel

Alla fel är RFC 9457 Problem Details med `Content-Type: application/problem+json`:

```json
{"type": "about:blank", "title": "Konflikt", "status": 409, "detail": "Ta posten först."}
```

`detail` är på svenska och kan visas för användaren. Vissa fel har fler fält, se respektive
endpoint. Ett fel från `…/spara` och `…/overlat` som gäller ett fält i anropet har dessutom
`"field"`: fältets namn i anropet (till exempel `"paper_number"`, `"mother"` eller `"date"`).
Gränssnittet placerar felet vid det fältet. Har felet inget `field` gäller det anropet som helhet. Gemensamt för alla endpoints:

| Status | När |
|---|---|
| 401 | inte inloggad |
| 403 | anroparen arbetar inte i kön (gäller endpointsen från "Kön" till och med originalet), eller saknar rätt till det anropet gäller |
| 404 | posten finns inte, eller dokumentet hör inte till posten |
| 409 | posten är inte anroparens (`"Ta posten först."`, `"<namn> har posten. Ta över den för att arbeta med den."`), posten är stängd, eller läget tillåter inte anropet |

## Objekt i svaren

### Post (listform)

Kölistan och de flesta anrop som ändrar en post svarar med posten i listform:

```json
{
  "id": 12,
  "kind": "upload",
  "state": "tagen",
  "genebank_id": 1,
  "herd": "G1",
  "received_at": "2026-11-14T08:01:02.123456+00:00",
  "state_changed_at": "2026-11-14T09:15:00.000000+00:00",
  "closed_at": null,
  "sender": {"id": 4, "name": "Test Uppladdare"},
  "assigned_to": {"id": 7, "name": "Konto 7"},
  "assigned_at": "2026-11-14T09:15:00.000000+00:00",
  "duplicate_of": null,
  "stalled": false,
  "missing_proof": false,
  "ref_type": null,
  "ref_id": null,
  "sender_authenticated": null,
  "has_message": true,
  "maybe_blurry": false,
  "documents": 2,
  "documents_done": 1
}
```

- `kind`: `upload`, `mail` (ett mejl med bilagor) eller `meddelande` (ett mejl utan bilagor);
  `kontroll` för det som avgörs någon annanstans (`ref_type`: ett försäljningsförslag, en köpanmälan,
  ett foto från årsrapporten eller från registreringsdialogen, ett [byte av kön](#byte-av-kön-på-en-kanin-med-intyg) eller en
  [försäljningsbegäran hos genbanksansvarig](#hos-genbanksansvarig)).
- `rabbit_number`: kaninens nummer nu, för en `kontroll`-post med `ref_type` `individual`,
  `kopanmalan`, `sale_proposal` eller `forsaljningsbegaran` (#697), och annars `null`; också `null`
  när kaninen är borttagen. Gränssnittet bygger rubriken av `ref_type` och numret.
- `herd`: besättningsnumret uppladdaren valde. För ett mejl gissningen från avsändarens adress i
  matrikeln, och `null` (okänd) när adressen inte finns där eller medlemskapet har flera
  besättningar; `genebank_id` är då också `null` om besättningarna ligger i olika genbanker.
- `sender` och `assigned_to`: `null` eller `{id, name}`. `name` är kontots fullständiga namn, och
  `"Konto <id>"` när namnet saknas. E-postadressen visas aldrig.
- Kölistan visar ämnet från det ursprungliga mejlet i `subject`, eller `null` när ämnet saknas.
  För matchad mejlavsändare finns medlemmens namn i `member_name`. Listan visar kontots eller medlemmens
  namn och annars ”okänd avsändare”. Avsändaradressen finns i detaljsvaret.
- `news` (#743, i kölistans rader, också i svaren från `ta`, `ta-over`, `slapp` och `tilldela`): vad som har
  kommit på läsarens eget öppna ärende sedan hen fick det eller senast öppnade det: `{"kind": "svar" | "kollega" | "anteckning" | "kanske_svar", "at": …}`,
  annars `null`. Ett svar går före en kollegas svar på **Be en kollega titta** (`kollega`), det före en anteckning, och den före ett mejl som kanske är ett svar (`maybe_item`).
  Säljarens svar på en försäljningsbegäran (`forsaljning_slut`) räknas som `svar`. Egna texter räknas inte. Att läsa notiserna ändrar inget, bara att öppna ärendet: `oppnad` loggas högst en
  gång i timmen per konto och post, men alltid när det fanns något nytt.
- `asked` (#409, i kölistans rader): `true` när postens handläggare har bett läsaren titta på posten och inte har fått
  svar. Raden ligger då i gruppen `nytt`, också när läsaren har öppnat posten.
- `has_asked` (#409, i kölistans rader): namnen på dem som läsaren, som handläggare, har bett titta och som inte har
  svarat.
- `opened` (#410, i kölistans rader och detaljsvaret): `{"name", "at"}`, kollegan som senast öppnade en öppen post utan
  handläggare, om det var den senaste timmen och efter att posten kom till sitt läge, annars `null`. Läsarens egna
  öppnanden räknas inte. `oppnad` loggas högst en gång i timmen per person, så `at` kan vara den första av flera gånger.
- `follow_up_on` ("Påminn mig", #743): dagen (`"2027-01-04"`) då handläggaren vill ha tillbaka posten, annars `null`.
- `missing_proof`: en försäljning har registrerats utan försäljningsbevis ("bevis saknas").
- `stalled`: "står still". Nattjobbet sätter den på en post som varit `tagen` i 14 dagar utan någon
  händelse (att öppna posten eller visa originalet räknas inte), och tar bort den när något har hänt.
  Genbanksansvariga i postens genbank får notisen `star_still`, en gång för varje gång posten stannar.
  En anteckning räknas inte som en händelse här.
- Har handläggaren valt en dag (`follow_up_on`) får hen notisen `folj_upp` den dagen. `stalled` sätts och påminnelserna
  nedan går tidigast en vecka efter den. Får handläggaren inte längre arbeta med posten får postens
  genbanksansvariga notisen direkt, och nattjobbet tar bort dagen (`remind_follow_up`).
- Påminnelser (#407): en post i `vantar_uppfodare`, `ofullstandig` eller `hos_genbanksansvarig` i 7 dagar
  sedan den kom dit (`state_changed_at`) ger handläggaren notisen `vantat_7`; saknas handläggare, eller
  får hen inte längre arbeta med posten, får postens genbanksansvariga den. Efter 14 dagar får
  genbanksansvariga `vantat_14`. Varje notis går en gång per väntan (`inbox_item.reminded_at`). En ny
  fråga på en post som redan väntar börjar om klockan, men en ny försäljningsbegäran gör det inte (den
  har säljarens egna påminnelser). Vid migration 80 räknades det som redan hade
  väntat en vecka som påmint.
- `sender_authenticated`: för en mejlad post `true` när Gmail har godkänt avsändaradressens domän (SPF
  eller DKIM, samma kontroll som kvittot) och annars `false`; `null` för en uppladdning. Mejlen om posten
  (`inlasning.klar`, `inlasning.ofullstandig`, `inlasning.paminnelse`) går till en mejlad posts adress
  bara när den är `true`, så att en förfalskad avsändare aldrig får kön att mejla någon annan. Foton som
  en länk skickat genom årsrapporten (en uppladdning utan konto) har länkens medlem som `member`, och
  mejlen går dit. Visa till exempel "Avsändaren är inte bekräftad" när den är `false`. För ett vidarebefordrat
  mejl (#601) gäller godkännandet den som vidarebefordrade, som går i god för den ursprungliga avsändaren.
- `maybe_blurry`: något dokument har varningen `suddig` (kön visar "kan vara oskarp").
- `documents` och `documents_done`: antal dokument och antal klara eller avfärdade.

### Post (detalj)

`GET /api/v2/inkorg/{id}` ger listformen och dessutom:

```json
{
  "message": "Tre intyg från i våras",
  "sender_address": null,
  "report_year": null,
  "ref_data": null,
  "documents": [ { "…": "dokument, se nedan" } ],
  "events": [
    {"id": 1, "at": "2026-11-14T08:01:02+00:00", "kind": "inkommen", "user": {"id": 4, "name": "Test Uppladdare"}, "detail": {"documents": 2}}
  ]
}
```

`maybe_replies` (#406) är de poster som kom in som ett möjligt svar på den här (`maybe_item`):
`[{"id": 57, "state": "ny", "unverified": true}]`, också stängda och flyttade till den andra
genbanken, men inte ett svar som har flyttats in i posten; `unverified` när Gmail inte godkände avsändaren.

`answer_to` (#412) är posten som ett mejl kanske är ett svar på (`maybe_item`), i listform med `refusal`: skälet till att
svaret inte kan flyttas dit, eller `null`, och `asked`: `{"text", "address"}`, frågan som posten väntar på svar på och
adressen den gick till när det var postens avsändare, annars `null`. `null` i stället för posten när det inte finns någon, när mejlets post är stängd
och för den som inte arbetar i båda posternas genbank. Har posten ingen öppen `maybe_item` är `answer_to` det enda öppna ärendet som
väntar på ett rättat intyg för postens kanin (#851), och har då `corrects`, kaninens nummer. Kaninen är den vars sida fotot
skickades från, annars den vars nummer har lästs på fotot eller skrivits av insändaren. Alla foton i posten ska då vara
intyg med samma nummer, eftersom alla flyttas. Ett ärende vars kanin har fått ett intyg sedan dess (`paper_waits.got`) väntar inte.

`other_cases` (#404, "Fler ärenden") är samma avsändares och besättnings andra poster, eller `null`
när det inte finns några: `{"open": [rad], "open_total": 12, "closed": [rad], "closed_total": 1, "herd_open": 1}` med
högst 10 öppna (äldst först) och de 3 senast stängda (`closed_total` är alla). En rad är
`{"id", "state", "assigned_to": {"id", "name"} | null, "same": "person" | "address" | "herd"}`.
`person` är samma konto, eller samma medlem när adressen bara är hennes; `address` är samma
e-postadress (en familj kan dela den), `herd` bara samma besättning. Ett mejl vars avsändare Gmail
inte har godkänt kopplas inte till något, varken som post eller som rad. Ett eget inskick från någon
som arbetar i kön grupperas bara på besättningen. Ett mejl vars adress flera hade när det kom namnger
ingen person. Årsrapportfoton som inte är skickade, kullar som
väntar på modern och GX1/MX1 räknas inte som besättning eller rad. `herd_open` är de öppna i
postens besättning. Gallrade poster finns inte kvar, så listan kan vara ofullständig. Inga adresser
skickas.

`herd_choices` är avsändarens besättningar för en post som saknar besättning (se
[Välja besättning](#välja-besättning)). `reply_to` är vem "Svara avsändaren" mejlar, varje dokuments `breeder_herd` besättningen som "Fråga uppfödaren" föreslår, och `can_ask_managers` om "Fråga genbanksansvarig" har någon att fråga (se [Svara avsändaren och fråga uppfödaren](#svara-avsändaren-och-fråga-uppfödaren)). `sales_waiting` är sant medan en försäljningsbegäran från posten väntar på svar: svaret stänger posten, och
"Stäng ärendet" är låst så länge (#599).
Listans rader och detaljsvaret har också de fält som lägets märke behöver (#599): `waiting_on`
(`{"to": "innehavaren" | "avsandaren" | "genbanksansvarig" | "saljaren", "herd": "G9002" | null}` för en post i
`vantar_uppfodare`, annars `null`; aldrig en adress). Den kommer från den senaste av försäljningsbegäran och frågan som började väntan;
en fråga till under väntan (`further`) ändrar den inte. `last_asked` är id för den senaste frågan eller
försäljningsbegäran på en post i `vantar_uppfodare`, annars `null`, och ändras med varje ny.
Efter en försäljningsbegäran gäller den senaste begäran som fortfarande väntar: säljarens besättning, eller
`genbanksansvarig` medan den är eskalerad; ingen väntande begäran ger `null`. `waits_for_sales` är sant medan
posten väntar på sina försäljningsbegäranden och inte på ett mejl. `genebank_name` är rasen med gemener
(gotlandskanin, mellerudskanin; `null` utan genbank), `genebank_managers` namnen på genbankens genbanksansvariga och
`member_name` medlemmen som en länk eller ett matchat mejl namnger. Märkena är "Pågår (namn)",
"Väntar på svar från …" och "Hos namn · ras".
`message` är `null` när texten är gallrad (se [Gallring](#gallring)). `sender_address` är avsändarens
adress för en mejlad post och `null` för uppladdningar. Den nollas när posten är stängd och inget mejl
till avsändaren väntar, och senast 30 dagar efter stängningen. `report_year` är årsrapportrundans år
för en post med `ref_type` `sale_proposal`, vars statusvy avgör förslaget, och för en köpanmälan
(`kopanmalan`) som ett väntande förslag matchar; annars `null`. `ref_data` är en köpanmälans fält
(`number`, `from_herd`, `date`, `individual_id`, se [arsrapport.md](arsrapport.md#köpanmälan)), annars `null`.
`sex_change` är ett byte av kön (`ref_type` `kon`), se [Byte av kön](#byte-av-kön-på-en-kanin-med-intyg),
annars `null`. `sale_request` är försäljningsbegäran hos genbanksansvarig (`ref_type` `forsaljningsbegaran`),
se [Hos genbanksansvarig](#hos-genbanksansvarig), bara för den som arbetar postens genbank.

### Dokument

```json
{
  "id": 31,
  "status": "ny",
  "mime": "image/jpeg",
  "quality": {"short_side": 3024, "sharpness": 812.4, "brightness": 201.3},
  "warnings": [],
  "duplicates": [{"item_id": 9, "document_id": 20}],
  "doc_type": "intyg",
  "cert_format": null,
  "rotation": 0,
  "straighten": 0,
  "mask_rects": null,
  "copy_frame": null,
  "field_frames": null,
  "frame_suggestion": null,
  "waiting_for": null,
  "interpretation_status": "av",
  "proposal": null,
  "individual": null,
  "individual_genebank_id": null,
  "herd_tracking_id": null,
  "has_original": true,
  "has_copy": false,
  "verified_at": null,
  "done_at": null
}
```

Ett foto från årsrapporten eller registreringsdialogen (`kind` `kontroll`, `ref_type` `individual`) har
också `checked`: `"stammer"`, `"rattat"` eller `null`, från den senaste händelsen `kontrollerad` för
dokumentet. Andra poster har inte nyckeln.

- `status`: `ny`, `vantar_foralder` (har `waiting_for`), `sparad` (kaninen är sparad men kopian är
  inte gjord), `klar` (kopian är gjord, eller beviset hör till en försäljning) eller `avfardad`
  (klart utan att något sparades).
- `quality` och `warnings`: se [Ladda upp](#ladda-upp).
- `duplicates`: andra dokument i kön med exakt samma bild. Visa en varning.
- `doc_type`: `intyg` (standard), `bevis` (försäljningsbevis), `arsblankett` eller `annat`.
- `cert_format`: `null` eller `handskrivet` (det gröna, format 1), `datorskrivet` (format 2),
  `v1_pdf` (utskriven v1-PDF), `intyg_b` (det nya tomma intyget B), `digitalt_v2` (digitalt intyg
  med QR-kod).
  Formatet skiljer gamla och nya intyg åt vid maskningen (Jonas 2026-12-08), och Flask avgör det
  (`WHOLE_COPY_FORMATS`). Det nya intyget (`intyg_b`) har inga rutor för säljare och köpare: kopian får
  vara hela fotot. De digitala formaten (`digitalt_v2` och `v1_pdf`, `DIGITAL_FORMATS`) blir aldrig
  någon kopia, varken hel eller maskad: det digitala intyget finns redan i Stamboken, och fotot
  avfärdas (Jonas 2026-12-08, samma regel som `…/spara` i #446). Alla andra format, och ett som inte
  är angivet, maskas innan kopian syns. Det gäller också foton från årsrapporten och
  registreringsdialogen. En årsblankett blir aldrig en kopia på en kanin: bara `intyg` maskas.
  Har dokumentet redan en kopia svarar `PATCH` 409 på ett digitalt format. Genbanksansvarig tar då
  bort kopian med "Ta bort kopian" i arbetsvyn (`DELETE …/kopia` med formatet), och dokumentet räknas
  som avfärdat. Svaret har `now_shown`, kopian som kaninens sida visar nu (`item_id`, `document_id`) eller
  `null`. Talar det lästa namnet emot kaninen (#842, `name_against`) är den inte förvald i Köpt kanin.
- `rotation`: 0, 90, 180 eller 270 grader medurs, så att intyget står rätt.
- `straighten`: grader medurs som fotot rätas upp med efter `rotation`, från −15 till 15 med en
  decimal; 0 för ett foto som inte rätats upp. Kopian, tolkningen och utsnittet till uppfödaren
  görs av fotot vridet `rotation` + `straighten` grader: bilden blir den vridna bildens omskrivna
  rektangel, med vitt i hörnen (ram F), räknad som Pillows `Image.rotate` med `expand` gör det.
  Skulle ram F få fler än 40 miljoner bildpunkter (gränsen för en uppladdning, till exempel ett
  långt smalt foto vridet 15 grader) förminskas fotot först. Är `straighten` 0 är bilden exakt den
  kvartsvridna, bildpunkt för bildpunkt. Rektanglar, ram och utsnitt är bråkdelar av ram F.
- `mask_rects`: rektanglarna som täcker säljaren och köparen, se
  [Maskning](#maskning-och-kopian-på-kaninen). `null` tills handläggaren har angett dem.
- `copy_frame`: ramen som kopian beskärs till, en rektangel som i
  [Maskning](#maskning-och-kopian-på-kaninen), eller `null` (hela fotot). Sätts bara med `…/maskning`.
- `field_frames`: var på fotot varje fält sitter, eller `null`. Se
  [Var fälten sitter på fotot](#var-fälten-sitter-på-fotot).
- `frame_suggestion`: ramen som maskningen börjar med när `cert_format` är `handskrivet` och varken
  `copy_frame` eller `mask_rects` är satta: allt utom den nedre tredjedelen, där säljaren och
  köparen skriver, `{"x": 0.0, "y": 0.0, "w": 1.0, "h": 0.6667}`. Annars `null`. Arbetsvyn börjar
  med samma ram för ett foto som aldrig maskerats, oavsett format.
- `waiting_for`: `null` eller en lista med de föräldranummer dokumentet väntar på.
- `transcription`, `transcription_proposal`: `null`, eller det avsändaren skrev av på intyget (#463) och förslaget
  som `build_proposal` gör av det, med samma form som `proposal`. Förslaget räknas om mot registret varje gång
  ett öppet ärende visas (#790), tills dokumentet är sparat; båda töms när originalet gallras. Arbetsvyn visar dem bredvid tolkningens förslag med knappen
  "Använd insändarens uppgifter", med skäl som säger att insändaren skrev uppgiften (och numret i bildtolkningens eget förslag för samma ruta när det är läst och ett annat); en rad där de två skiljer sig, eller där en av dem inte går att använda, står under "Att avgöra" med
  båda bredvid Stambokens uppgift, och Spara väntar tills handläggaren har valt (#787). Två lika läsningar är inget bevis, så handläggaren jämför med fotot ändå. `transcription_proposal` är `null` för den som arbetar i kön men inte i postens genbank, eftersom förslaget visar vilka kaniner som finns i registret. Avsändarens `anteckning` visas som hon skrev den, också när hon inte skrev av något (Lägg till kanin skickar den som `photo_note` med fotot och den visas i Intyget mot registreringen); den ingår aldrig i förslaget, och `transcription_proposal` är `null` när bara en anteckning finns. Ett nummer avsändaren skrivit med den andra genbankens bokstav matchas aldrig mot registret (tolkningens läsning matchas som förut, bokstaven kan vara felläst). Ett skrivet nummer som inte går att slå upp (annan genbank, äldre form) räknas aldrig som att inget är skrivet: det bekräftar inget. Ur avskriften fylls mor och far aldrig ur en kull; kullarna listas bara som upplysning. Färgen skriven som listans etikett ("11 Svart") räknas som listans färg. I Köpt kanin visas allt avsändaren skrev, skrivskyddat och utan knappen. Visas inte i Registrera kanin (`take`).
- `interpretation_status`: bildtolkningen av fotot, se [Tolkning](#tolkning). `av` (tolkningen är
  avstängd, eller dokumentet är inget intyg), `vantar` (i kö), `klar` (förslaget finns),
  `misslyckad` (två försök gick fel, eller svaret kapades; handläggaren skriver av fälten själv) eller `for_litet`
  (fotots kortsida är under 1000 pixlar, `MIN_READ_SIDE`, så det tolkas inte av sig självt;
  "Tolka igen" tolkar det ändå).
- `turned_since_reading`: `true` när fotot har vridits eller rätats upp efter att det tolkades och
  "Tolka igen" går att använda (#726), annars `false`: tolkningen är på, `interpretation_status` är
  `klar`, och `rotation` eller `straighten` är inte de fotot tolkades med (tolkningen sparar dem).
  En tolkning från före #726 saknar dem: då räknas varje vridning som loggats efter den, också en som
  vridits tillbaka. Om dokumentet är sparat eller vem som har posten avgör gränssnittet.
- `proposal`: `null`, eller förslaget från tolkningen när `interpretation_status` är `klar`:

  ```json
  {
    "fields": {
      "paper_number": {"value": "G1-2511", "source": "läst", "read": "G1 2511"},
      "mother": {"value": "G1-1911", "source": "härlett", "read": "61 1911"},
      "father": {"value": null, "source": "avviker", "read": "G2 1712"},
      "farfar": {"value": null, "source": "avviker", "read": "G2 1411", "registry": "G2-1311"},
      "birth_date": {"value": null, "source": "osäker", "read": "10/5"}
    },
    "checks": [
      {"ok": true, "text": "Intygsnumret är ledigt."},
      {"ok": false, "text": "Far: far- och morföräldrarna på intyget är inte registrets för G2-1712."}
    ]
  }
  ```

  Nycklarna i `fields` är fälten i `…/spara` (se [Spara det intyget visar](#spara-det-intyget-visar)),
  `individual` när kaninen redan finns i Stamboken, och `farfar`, `farmor`, `morfar` och `mormor`.
  Arbetsvyn visar dem som på intyget: far, farfar, farmor, mor, morfar, mormor (#728).
  Ett fält som tolkningen inte såg saknas. `source` säger varifrån värdet kommer: `läst` (läst på
  intyget; ett nummer är dessutom bekräftat av registret, medan namn, kön, färg, intygsnummer och, för
  en kull som inte finns i Stamboken, födelsedatum och antal bara är lästa och giltiga), `härlett`
  (hämtat ur registret), `avviker` (intyget och registret säger olika) eller `osäker`. Bara `läst` och
  `härlett` har ett `value` att fylla i formuläret med; `avviker` och `osäker` har `value: null` och
  skrivs av från fotot. `read` är det tolkningen läste på intyget och `registry` registrets värde där
  de skiljer sig. En far- eller morförälder som är `avviker` har också `name`, namnet bredvid numret på
  pappret (#809). Ett nummer utan `value` har också `number`, numret som Stamboken skriver det ("G1 20 11" blir
  G1-2011), när det går att tolka utan att gissa en bokstav eller siffra. Formuläret jämför det. Ett intygsnummer som redan finns på en annan kanin har inget `registry`: kontrollen
  säger vilken kanin det finns på. Finns kaninen redan i Stamboken (`individual`) ställs varje fält som
  lästes bredvid kaninen: mor och far, far- och morföräldrarna, födelsedatum, antal, namn, kön och färg
  är `läst` (eller `härlett`) när de är kaninens, annars `avviker` med kaninens värde som `registry`.
  Med digitalt intyg och allt i ordning finns bara `individual`. `checks` är kontrollerna i ord; `ok` är
  `true`, `false` eller `null` (upplysning). Den som inte arbetar i postens genbank, men ser posten i kön,
  får bara det fotot visar: varje fälts `source` och `read`, och inga `checks`.
  Även den som arbetar i genbanken får bara det den har behörighet till (#808). Det sparade är byggt ur
  hela registret och går ut som det är bara till den som arbetar i alla genbanker. För övriga byggs
  förslaget och avskriftens förslag om genom läsarens behörighet; sparade och stängda dokument, och det
  som inte går att bygga om, visar bara det fotot visar. Av Stambokens svar till insändaren visas bara
  dem läsaren själv skulle få, och `registered` följer samma regel.
  Förslaget sparas aldrig av sig självt: det är handläggarens `…/spara` som skriver.
  Ett intyg i kön kan också ha `sale`, säljaren och köparen från fotot: se
  [Säljare och köpare](#tolkning) under Tolkning.
- `individual`: kaninens nummer när dokumentet är sparat, annars `null`.
- `herd_tracking_id`: raden i besättningshistoriken för försäljningen som registrerats genom
  dokumentet (för ett bevis: försäljningen det visar).
- `first_sale`: för ett dokument med `herd_tracking_id`, `{"herd": "<kod>", "date": "ÅÅÅÅ-MM-DD"}` för den
  försäljningen, annars `null`. "Beviset visar en kanin till" skickar kanin 2 med den herd och det datumet.
  Är försäljningen rättad är det raden rättelsen gav; är den ångrad är det `null`, och "en kanin till" svarar 409
  ("Den första försäljningen är ångrad"). Kanin 2 måste säljas från samma besättning som kanin 1 och till samma
  köpare, annars 409. Två köpare med kontaktuppgifter jämförs på namn och ort, utan hänsyn till versaler; en
  kontakt på den ena och en medlem på den andra är också 409, eftersom bara den som läser
  matrikeln byter kontakten mot medlemmen. Kanin 2 ärver kanin 1:s köpare, en medlem också om medlemmen har fått en
  besättning sedan dess. Saknar kanin 1 lagrad köpare (såld utanför genbanken, eller köparen raderad) gissas ingen:
  400, och kanin 2 säljs på kaninens sida med köparen innan beviset kopplas.
- `has_original`: originalet finns. `false` när det är gallrat eller raderat på begäran (se
  [Gallring](#gallring)); `…/original` svarar då 404.
- `has_copy`: kopian finns.
- `mask_version`: vilken maskning som är sparad. Ny för varje kopia; skickas tillbaka som `seen_mask_version`.
- `paper_wrong`: den senaste sparningen (#763) sa att intyget är fel och Stamboken stämmer.
  En försäljning eller ett bevis från samma foto ändrar det inte (#775).
- `paper_waits`: dokumentet sparades så och väntar på ett rättat intyg (#870), se [Spara det intyget visar](#spara-det-intyget-visar).
- `replaced`: `true` när ett sådant dokument blev klart för att det rättade intyget sparades. Fältet saknas annars.
- `verified_at`: när handläggaren bekräftade kopian med "stämmer med registret"
  (`matches_registry` i [Maskning](#maskning-och-kopian-på-kaninen)), annars `null`. Dokumentet
  sparar också intygsnumret och individnumret det sparades med (`saved_certificate`, `saved_number`,
  inte i svaret); märkningen gäller bara så länge kaninen har kvar båda. Ett intyg som sparades före version 56 har inget sådant nummer
  och kan inte märkas. Ett foto som en kanin registrerades från (årsrapportens eller dialogens) sparar det individnummer
  pappret visar (`paper_number` i registreringen), så att det kan märkas.
- `individual_genebank_id`: genbanken för kaninen dokumentet är sparat på, där kopian görs om och tas
  bort (se [Maskning](#maskning-och-kopian-på-kaninen)); `null` när dokumentet inte är sparat.

### Händelser

`events` är postens historik, äldst först. `user` är `null` för systemets händelser. En `fraga`
har också `mail`: `{"name": "Test Innehavare", "herd": "G1", "status": "sent"}`, alltså mottagarens
namn (`null` för en mejlad posts adress, som historiken aldrig visar; flera namn, med kommatecken
emellan, för en fråga till genbanksansvarig; aldrig den vars mejl stoppades på vägen), besättningen och mejlkönens
status (`queued`, `sending`, `sent`, `bounced`, `failed`, `cancelled`, `logged`, `blocked`), eller
`null` när raden i mejlkön saknas. `reached` är läget för de mejl som kan komma fram, eller `null` när inget av dem kan det. För flera mejl visas den status som mest behöver ses: studsat
eller misslyckat före köat, och skickat före stoppat (frågan gick, fast ett mejl stoppades). Gränssnittet visar frågorna och svaren i ordning. Vid en fråga vars
mejl har gått står "Skickat, inget svar ännu" tills ett svar med frågans `question` har kommit, eller, för en fråga till
avsändaren, ett svar helt utan `question` (det hittades bara på ärendenumret) före nästa fråga, eller
avsändarens egen text (`uploader`) före nästa fråga till avsändaren. En
`svar` har också `from`: namnet på medlemmen eller kontot som svarade, eller `null`.

`mails` är mejlen Stamboken har skickat om posten (#450): till avsändaren (`"to": "sender"`), och svaret på
postens försäljningsbegäranden till köparbesättningens huvudmedlem (`"to": "buyer"`). Varje mejl har `kind`,
`at`, `status` (som ovan), `sale`, läget för begäran mejlet gäller eller `null`, och `event`, händelsen vars
anteckning mejlet innehåller (en ofullständig post) eller `null`. Mottagaren står aldrig med.
Frågornas mejl syns på sina händelser, och mejlen till säljaren är säljarens. Ett dokument vars försäljningsbegäran är
besvarad har `sale_ended` (`godkand` eller `avvisad`), och gränssnittet skriver då "Försäljningen registrerad" eller
"Försäljningen avvisad" i stället för "Avfärdat" när dokumentet är avfärdat (`status` `avfardad`). Har
handläggaren öppnat eller avfärdat dokumentet för hand sedan ett avslag faller `sale_ended` bort. Ett godkänt
dokument går inte att öppna igen.

| `kind` | `detail` |
|---|---|
| `inkommen` | `{"documents": 2}`; för ett mejl också `not_saved` (namnen på bilagor som inte sparades) och `maybe_item` (posten ett svar som inte fick läggas på den kanske gäller), `maybe_question` (frågan mejlet svarade på) och `maybe_moved` (posten mejlet svarade på, när dess eget mejl redan låg som svar i `maybe_item`), när de finns, och `forwarded: true` när händelsens `user` vidarebefordrade mejlet (#601) |
| `oppnad` | `null`; någon i kön öppnade posten (högst en gång i timmen per person och post, men alltid när det fanns `news`, och igen när en post utan handläggare har bytt läge sedan dess) |
| `tagen` | `null` |
| `slappt` | `null` (Lades tillbaka) |
| `angrad` | `{"event": 18}` (id för händelsen som ångrades) |
| `overtagen` | `{"from_user": 7}` |
| `tilldelad` | `{"to_user": 7, "from_user": null}` |
| `lage` | `{"from": "tagen", "to": "ofullstandig", "note": "Pappersintyget saknas"}`; `note` bara när den gavs, `duplicate_of` vid `dubblett`. Till `hos_genbanksansvarig`, `dubblett` och `skrap` heter texten `varfor` ("Varför?", #402), som bara de som arbetar i postens genbank får |
| `paminnelse` | `{"on": "2027-01-04"}` ("Påminn mig", #743), tom när påminnelsen togs bort |
| `anteckning` | `{"anteckning": "Ringde och lovade en bild", "about": "avsandaren", "about_user": 7}` (#403); `about` är `avsandaren`, `innehavaren` (med `herd`) eller `ingen`, `about_member`/`about_user` den det gäller. Bara de som arbetar i postens genbank får händelsen. Den mejlas aldrig, hindrar inte Ångra och nollställer inte "står still". `"ask": 9` är kollegan som handläggaren ber titta, och `"answers": 412` anteckningen som svaret gäller (#409) |
| `dokument` | `{"document": 31, "fields": ["mask_rects", "rotation"]}`; med `dismissed` ändrat också dess värde, `"dismissed": true` eller `false` |
| `sparad` | `{"document": 31, "action": "ny_kanin" \| "pappersintyg", "individual": "G1-2511"}` (`"attested": true` när medlemmen kryssade i registreringsdialogen att uppgifterna stämmer med pappersintyget), eller vid en försäljning `{"document": 31, "action": "overlatelse", "individual": "G1-2111", "herd": "G2", "missing_proof": true}`; `"action": "bevis"` när ett bevis kopplas till en försäljning som redan är registrerad |
| `kopia` | `{"document": 31, "rects": 1, "frame": true, "rotation": 90, "straighten": 2.5, "stammer": true}`; varje anrop till `…/maskning`; `frame` är om kopian beskars till en ram, `stammer` är `matches_registry` |
| `original_visat` | `{"document": 31}` |
| `foralder_inlagd` | `{"individual": "G1-2431"}`; en kanin som posten väntade på är inlagd |
| `fraga` | `{"text": "Står det G1-2112?", "to": "innehavaren", "herd": "G1", "document": 31, "rotation": 0, "straighten": 0, "crop": {"x": 0, "y": 0, "w": 0.5, "h": 0.25}}`; `to` är `avsandaren` (`…/svara`), `innehavaren` (`…/fraga-besattning`) eller `genbanksansvarig` (`…/fraga-genbanksansvarig`), `herd` är besättningen vars innehavare fick frågan (bara med `innehavaren`), och de fyra sista finns bara med utsnitt. `new_paper_for` är intyget som mejlet ber uppfödaren rätta (#832). En fråga från före #377 saknar `to` och gick till innehavaren. En fråga från före upprätningen saknar `straighten`, som då är 0 |
| `svar` | `{"text": "Ja.", "documents": [33], "not_saved": ["brev.docx"], "question": 40, "sender_user": 7, "uploader": true}`; `user` är `null`, `not_saved` bara när något inte sparades, `question` bara när svarets In-Reply-To pekar på ett av våra mejl om posten: händelsen `fraga` som mejlet ställde, eller `null` när mejlet inte var en fråga. `sender_member` eller `sender_user` är den som svaret sparas under för radering, och `uploader` att det är uppladdarens svar på vårt mejl till hen eller på hens eget mejl som blev posten (se [Mina inskick](#mina-inskick)) |
| `svar_flyttat` | `{"to_item": 12}`; mejlets text och foton flyttades till en annan post som ett svar (`…/flytta-svar`) |
| `flytt_angrad` | `{"other_item": 12}`; flytten ångrades, på båda posterna (`…/angra-flytt`) |
| `tolka_igen` | `{"document": 31}`; handläggaren lade dokumentet i tolkningens kö igen |
| `kontrollerad` | `{"document": 31, "outcome": "stammer" \| "rattat"}`; ett foto från årsrapporten är jämfört med kaninen (`…/kontrollerad`) |
| `registrering_angrad`, `kanin_rattad` | `{"individual": 42}` anger kaninens id. `registrering_angrad` har också `documents`, id för de dokument som släpptes. Händelsen visas i registreringens ärende och på berörda fotoposter. En tidigare kontroll upphör att gälla. |
| `original_raderat` | `{"document": 31}`; originalet raderades på begäran (`…/radera-original`) |
| `kopia_borttagen` | `{"document": 31, "format": "digitalt_v2"}`; den maskade kopian togs bort (`…/kopia`); `format` bara när ett digitalt format skickades med |
| `besattning` | `{"herd": "G1"}`; handläggaren valde besättning åt en post som saknade (`…/besattning`) |
| `flyttad` | `{"from": "gotlandskanin", "to": "mellerudskanin"}`; posten flyttades till en annan genbank (`…/genbank`). Utan `user` och med `"letter": "M"` flyttades den av sig själv efter numret på intygen (se [Flytta till rätt genbank](#flytta-till-rätt-genbank)). `from` är null för en post som saknade genbank |
| `matrikel_andrad` | `{"falt": ["konto", "epost"], "hoppade": ["telefon"], "submission_id": 12}`; en årsblankett ändrade uppgifter i matrikeln (`falt`) eller hoppade över dem, eftersom matrikeln ändrats efter blankettens datum (`hoppade`). Bara fältnamnen, aldrig värdena |

När postens text gallras försvinner `text`, `subject`, `note`, `not_saved`, `not_saved_reasons`,
`sender_member`, `sender_user` och `uploader` ur `detail`. Händelsen står kvar.

## Ladda upp

### `GET /api/v2/inkorg/intygskontroll`

Föräldrarna som avsändaren skriver av, uppslagna innan intyget skickas in (#786). Samma åtkomst som
uppladdningen för besättningen `herd`. Årsrapporten har samma uppslag på
`GET /api/v2/arsrapport/besattning/<herd>/<år>/intygskontroll`, också för länken i mejlet.

**Parametrar:** `herd` (bara inkorgens), `individ` (kaninens eget nummer), `far`, `mor`, `farfar`,
`farmor`, `morfar` och `mormor`. Bara hela nummer slås upp, i besättningens genbank. Ett inloggat
konto får inte besked om en kanin det inte får läsa; länken har genbanken, som `kanin-sok`.

En registrerad förälder som inte får visas eller är makulerad ersätts aldrig av den skrivna. Far- och morföräldrar jämförs genom kaninens (`individ`) registrerade föräldrar (`annan`); är de
inte kända, genom den skrivna fadern eller modern (`annan_foralder`).

**Svar:** `{"rows": {"farfar": "annan", …}}`, en rad per ruta med nummer: `stammer` (jämförd med den
förälder Stamboken har), `finns`, `saknas`, `annan`, `annan_foralder`, `hona`, `hane` eller `annan_genbank` (numret har den andra genbankens bokstav och slås
inte upp). Ett nummer som inte går att läsa ger `saknas`. Inga namn eller nummer ur registret.

Vid inskicket gör servern om uppslaget med samma behörighet och sparar det som inte stämde i avskriften,
under `svar`. Det avsändaren själv skickar som `svar` tas bort. `svar` lämnas ut bara till den som får arbeta i postens
genbank, som `transcription_proposal`. Byter posten genbank tas `svar` bort.

### `POST /api/v2/inkorg/upload`

**Vem:** inloggad ägare eller skötare av besättningen (den finns bland användarens besättningar),
eller vem som helst som arbetar i kön, för vilken besättning som helst. Högst 20 sparade inskick i
timmen per användare (429 efter det); ett anrop som nekas, också 409 nedan, räknas inte där. Den
som arbetar i kön har inte den gränsen (Registrera kanin, #334). Alla anrop till uppladdningen,
nekade också, räknas i en andra gräns på 60 i timmen per användare.

**Begäran:** `multipart/form-data`:

| Fält | | |
|---|---|---|
| `herd` | krävs | besättningsnumret, till exempel `G1` |
| `files` | krävs, upprepas | 1–10 filer: JPEG, PNG, WebP, HEIC eller PDF, högst 25 MB styck och 50 MB allt som allt (se nedan) |
| `message` | valfritt | uppladdarens meddelande, högst 2000 tecken |
| `accept_warnings` | valfritt | `1` eller `true`: spara också när någon bild har en varning |
| `transcription` | valfritt | JSON `{"<filens index>": {fält}}`: det avsändaren själv har läst av på intyget (#463), nycklarna som tolkningens svar har (`genbanksnr`, `ar_kull_individ`, `intygsnummer`, `fodelsedatum`, `kon`, `namn`, `farg`, `farganteckning` (blir `color_note`), `ogonfarg`, `klofarg`, `bukfarg`, `fodda_i_kullen`, `levande_efter_6_veckor`, och `far`, `mor`, `farfar`, `farmor`, `morfar` och `mormor` med `genbanksnr`, `ar_kull_individ`, `namn`), högst 60 tecken per fält, och `anteckning`: vad avsändaren säger är fel och vad som är rätt, högst 500 tecken. Ett helt individnummer i `genbanksnr` ("G1274-2512") delas av förslaget. Sparas på filens första sida. Okända fält tas bort, 400 för text som inte är text, för långa fält, en fil som inte skickades, och tillsammans med `take` |
| `take` | valfritt | `1` eller `true`: posten blir avsändarens direkt, i läget `tagen`, och kön får ingen notis om den (Registrera kanin). Bara för den som arbetar i besättningens genbank |

Filtypen avgörs av filens innehåll, inte av namnet. Varje bild avkodas, vrids efter telefonens
orientering och sparas om som JPEG utan EXIF och GPS. En PDF blir en bild per sida (200 dpi,
högst 3000 bildpunkter på längsta sidan). Allt som allt högst 10 bilder per inskick: en PDF
räknas sida för sida. En bild får ha högst 40 megapixlar.

**Kvalitet.** Varje bild mäts direkt:

- `short_side`: den kortaste sidan i bildpunkter;
- `sharpness`: skärpan, variansen efter ett kantfilter på en nedskalad gråbild;
- `brightness`: medelljuset, 0–255.

`warnings` listar det som gör bilden svårläst: `lag_upplosning` (kortaste sidan under 1000
bildpunkter), `suddig`, `for_mork`, `for_ljus`. Gränserna är preliminära. Har någon bild en varning
och saknas `accept_warnings` sparas ingenting, och svaret är 409 med varningarna. Visa till exempel
"Bilden ser suddig ut. Ta om den?" med "Skicka ändå", som skickar samma filer igen med
`accept_warnings=1`. Utan varningar sparas inskicket direkt, och postens `member` blir
uppladdarens person i matrikeln, om kontot har en: årsrapportens ärendelista visar huvudmedlemmens
inskick efter den.

**Svar 201** (inskicket är sparat):

```json
{
  "item": { "…": "posten i listform, state ny" },
  "documents": [
    {"id": 31, "file": 0, "page": null, "quality": {"short_side": 3024, "sharpness": 812.4, "brightness": 201.3}, "warnings": []},
    {"id": 32, "file": 1, "page": 1, "quality": {"short_side": 1654, "sharpness": 12.0, "brightness": 210.0}, "warnings": ["suddig"]}
  ]
}
```

`file` är filens plats (0, 1, …) i begäran, och `page` sidan i en PDF (`null` för en bild).

**Svar 409** (någon bild har en varning och `accept_warnings` saknas; ingenting är sparat):

```json
{
  "type": "about:blank",
  "title": "Konflikt",
  "status": 409,
  "detail": "Någon bild ser svårläst ut. Skicka igen med accept_warnings=1 för att spara den ändå.",
  "warnings": [
    {"file": 0, "page": null, "quality": {"short_side": 3024, "sharpness": 812.4, "brightness": 201.3}, "warnings": []},
    {"file": 1, "page": 1, "quality": {"short_side": 1654, "sharpness": 12.0, "brightness": 210.0}, "warnings": ["suddig"]}
  ]
}
```

`warnings` har en rad per bild, i samma form som `documents` i svaret 201 men utan `id`.

Genbanksansvarig och hjälpare i besättningens genbank får notisen `ny_post`, utom uppladdaren
själv. Ett foto från årsrapporten eller registreringsdialogen ger notisen först när kaninen registrerats från det; ett foto som
aldrig kopplas kan skrotas, och uppfödaren får då ladda upp det igen.

**Fel:**

| Status | `detail` |
|---|---|
| 400 | `Välj besättning.` (saknas eller okänd), `Ingen fil bifogad.`, `Högst 10 bilder per inskick. En PDF räknas sida för sida.`, `Meddelandet får vara högst 2000 tecken.` |
| 403 | `Du kan bara skicka in för dina egna besättningar.`, `Du arbetar inte i besättningens genbank, så du kan inte ta posten.` (med `take`) |
| 413 | `Inskicket är för stort. …` (hela begäran över 50 MB), `Filen är för stor. Max 25 MB.`, `Bilden har för många pixlar. Max 40 megapixlar.` |
| 415 | `Otillåten filtyp. Bara JPEG, PNG, WebP, HEIC och PDF.` |
| 422 | `Filen kunde inte läsas. Den kan vara skadad.` |
| 429 | för många inskick den senaste timmen |

Ett fel på en fil stoppar hela inskicket: ingenting sparas.

### `POST /api/v2/individual/intygsfoto?herd=<besättning>`

Registreringsdialogens foto av pappersintyget (#463). En medlem som registrerar en kanin från ett pappersintyg
måste bifoga ett foto och kryssa i att uppgifterna stämmer med pappersintyget; fotot är en andra källa till samma
`kontroll`-post som årsrapportens foto (`kind: "kontroll"`, `ref_type: "individual"`, hållen med `ref_data`
`syfte: "kanin"`), och kön, rensningen (en dag om det aldrig kopplas) och tolkningen är desamma. Genbanksansvarig
och admin registrerar som förut utan foto (`without_photo_reason`); en medlem som skickar den får 403.

Multipart med fältet `file`, en bild eller en PDF med en sida. Samma kontroller som uppladdningen
(`certificate_upload_refusal`: demo eller produktion), högst 60 anrop i timmen per konto, och medlemmen ska få
registrera i besättningen (`may_register`). Svar **201** `{"item_id": 12, "document_id": 31}`; **400** ingen fil eller
fler än en sida, **403** inte din besättning, **404** besättningen finns inte, **413**, **415**, **422** som för
uppladdningen, **429**.

Registreringen (`POST /api/v2/individual` och `POST /api/v2/bunny/{id}/promote`) tar sedan `photo_item_id` och
`attested: true` och kopplar fotot till kaninen i samma transaktion (`bind_report_photo`): posten får `ref_id`, den
hålls inte längre, dokumentet sparas med kaninen och individnumret pappret visar, händelsen `sparad` får
`attested: true` och först då får kön notisen. Utan foto på pappersintyg: **400** `field: "photo"`; foto utan kryss:
**400** `field: "attested"`; foto på digitalt intyg: **400** `field: "photo"`; någon annans, redan kopplat eller
förbrukat foto: **409** `field: "photo"`, samma svar som för ett foto som inte finns; ett foto som hålls
för ett köp: **403**. Foto och `without_photo_reason` i samma anrop: **400** `field: "without_photo_reason"`.
Reglerna gäller bara när en kanin skapas: ett nytt anrop med samma `registration_key` ger den redan
registrerade kaninen (200) utan att fotot prövas igen.

### `POST /api/v2/individual/{nummer}/intygsfoto`

Ladda upp intyg på kaninens sida (#532): ett foto av pappersintyget för en kanin som redan finns i Stamboken. Fotot
blir samma `kontroll`-post som registreringsdialogens, men kopplas till kaninen direkt (`bind_report_photo` i samma
transaktion, inte hållen). Händelsen `sparad` har `action: "pappersintyg"`, och arbetsvyns `registered` har
`existing: true`. Kön kontrollerar och maskar som för dialogens foto. Stämmer ger märkningen "Intyget kontrollerat".

Den som får skicka har en roll i besättningen där kaninen är nu, eller i den där den föddes (Jonas 2026-12-17).
Genbanksansvarig och admin utan en sådan roll använder kön och får 403 här. Posten hör till den av besättningarna
som gav rätten, den där kaninen är först.

Multipart med `file` (en bild eller en PDF med en sida), `individual_id` (kaninen sidan visade), `attested`
(`"true"`: raderna från registret stämmer med pappret) och `note` (vad som inte stämmer, högst 500 tecken). Antingen `attested` eller `note` krävs, och båda går
bra. Anteckningen sparas som `transcription.anteckning`, maskas och gallras som avskriftens. Svar **201**
`{"item_id": 12, "document_id": 31}`. **400**: ingen fil, fler än en sida, inget `individual_id`, varken kryss eller anteckning
(`field: "attested"`), eller för lång anteckning (`field: "note"`). **403**: ingen roll i kaninens besättningar.
**404**: kaninen finns inte, är ångrad eller hör till en genbank anroparen inte ser (samma svar). **409**: numret gäller en annan kanin än `individual_id` (omnumrerad
sedan sidan laddades), kaninen saknar pappersintyg eller har ett digitalt intyg,
pappersintyget är redan kontrollerat, eller ett foto av det väntar redan på kön (ett dokument för kaninen som
inte är klart och har kvar sitt original, i en post som inte är stängd). Kontrollen görs om under kaninens lås innan
posten skapas. Annars som `…/intygsfoto` ovan: 413, 415, 422 och 429.

Är kaninens intyg fel och ska rättas (`paper_certificate_warning`) kopplas fotot inte till kaninen. Posten blir en
vanlig `upload` med `ref_data` `{"kaninens_sida": kaninens id}`, numret och anteckningen i `message`, och fotot jämförs och
sparas som alla andra intyg i kön (#870). Säljare och köpare står på dokumentet direkt, så att en radering av någon av dem
hittar fotot, och de står kvar när det sparas på samma kanin. Väntar exakt ett öppet ärende på kaninens rättade intyg
läggs fotot där direkt efter att det är sparat, som `…/flytta-svar` (#878). Posten stängs då som `dubblett` av det, och i
Mina inskick står den som under arbete tills det andra ärendet är klart. Annars, eller om flytten nekas, är fotot ett eget
ärende. Fotot med det felaktiga intyget räknas inte som ett foto som väntar på kön. I årsrapporten är det ett inskickat foto av kaninens intyg. Medan det väntar är `paper_certificate_photo` `vantar`.

Dokumentet sparas med kaninens intygsnummer och individnummer som de stod i Stamboken. Rättar handläggaren kaninen
efter fotot och väljer **Rättat**, sparas kaninens nya nummer på dokumentet, så att märkningen kan ges. Ändras numren
tas en äldre kontroll bort (`verified_at`), så att märket kommer först med maskningen av det här fotot.

`GET /api/v2/individual/{nummer}` har `paper_certificate_photo`: `"ladda_upp"` när anroparen får skicka ett foto,
`"vantar"` när ett väntar på kön, annars `null`.

## Kön

Alla endpoints från och med det här avsnittet till och med originalet under [Bilderna](#bilderna)
kräver att anroparen arbetar i kön (annars 403).

### `GET /api/v2/inkorg`

Kölistan, äldst först (`received_at`). Ett foto från årsrapporten eller dialogen som hålls (`ref_data` `syfte`)
är inget arbete än och listas inte, och räknas inte i `counts`.

| Parameter | |
|---|---|
| `scope=mina` | poster i de genbanker där anroparen är genbanksansvarig eller hjälpare, och poster utan genbank. Standard för genbanksansvariga och hjälpare |
| `scope=alla` | alla poster. Standard för admin |
| `mode=<vy>` | `nya` (öppna utan handläggare), `mina` (mina öppna), `oppna` (alla öppna) eller `klara` (alla stängda) |
| `order=<ordning>` | `oldest` (standard) eller `newest`, efter mottagningstid och därefter id |
| `herd_prefix=<prefix>` | besättningsnummer som börjar med prefixet, oavsett inmatningens skiftläge |
| `after=<id>` | utgångspunkt för `next_untaken` (oberoende av listans sidindelning) och `next_in_list` (i listan som filtren ger) |
| `mine=1` | poster där anroparen är handläggare |
| `untaken=1` | poster utan handläggare |
| `assigned_to=<user id>` | en viss handläggares poster |
| `genebank_id=<id>` | en genbank |
| `herd=<besättningsnummer>` | en besättning |
| `state=<läge>[,<läge>…]` | ett eller flera lägen; utan `state` gäller vald vy, annars alla öppna; `state=alla` lägger inte till något lägesfilter |
| `kind=<typ>` | posttyp |
| `bought=1` | anmälda köp, för årsrapportens länk "Köp anmält" (#258): `ref_type` `kopanmalan` eller `forsaljningsbegaran`, ärenden som en väntande försäljningsbegäran skickats från, och uppladdningar med skickade foton av en kanin som saknas |
| `paper_entry=1` | ärenden med besättning och en oavslutad årsblankett, utan annan ärendekoppling, som är nya och otilldelade eller i läget `tagen` hos anroparen |
| `limit`, `offset` | sidindelning; `limit` 1–200, standard 50 |
| `grouped=1`, `show`, `group` | de öppna posterna i grupper, se nedan |

**Svar 200:**

```json
{
  "items": [ { "id": 12, "subject": "Intyg", "…": "övriga listfält" } ],
  "mode_counts": {"nya": 9, "mina": 3, "oppna": 17, "klara": 2},
  "next_untaken": [12, 15],
  "next_in_list": {"id": 14, "offset": 50},
  "total": 17,
  "counts": {"ny": 9, "tagen": 6, "klar": 2},
  "interpretation": {"interpreter": "gemma", "waiting": 3, "last_done_at": "2026-11-14T08:01:02+00:00", "alarm": false},
  "scope": "mina",
  "my_genebanks": [1]
}
```

`scope` är den avgränsning som användes och `my_genebanks` id:na för de genbanker där anroparen är
genbanksansvarig eller hjälpare (tom för en admin utan sådana roller), oberoende av filtren, så att
`GET /api/v2/inkorg?limit=1` räcker för att läsa dem. `scope` avgränsar bara listan: alla som arbetar
i kön kan öppna och läsa varje post, och reglerna för att skriva är desamma. `total` är antalet poster
med alla filter. `mode_counts` räknar varje vy inom vald `scope` före övriga filter.
`next_untaken` innehåller upp till två av områdets äldsta otagna ärenden. Med `after` innehåller
fältet endast det första otagna ärendet efter det angivna i ordningen mottagningstid och id,
eller, om inget finns efter det, det äldsta otagna bortsett från det angivna. Om id:t saknas i databasen börjar sökningen från början.
`next_in_list` (#742) är raden efter `after` i listan med samma vy, filter och ordning, och `offset`
för sidan där den står. `after` behöver inte längre vara med i listan (nyss taget eller stängt):
listan går vidare från där det stod. `null` utan `after`, på sista raden, i en tom lista och när id:t
saknas i databasen.
`counts` är antalet per läge efter sakfiltren men före `mode` och `state`, så att
flikar per läge kan visa sina antal. Ett läge utan poster saknas i `counts`.
`interpretation` är tolkningens läge, oberoende av filtren: `interpreter` (`av` när den är
avstängd), `waiting` (intyg i kö), `last_done_at` (när det senaste förslaget blev klart) och
`alarm`, som är `true` när de tre senast tolkade dokumenten alla misslyckades (till exempel när
tolkningen inte är igång eller har slut på minne). Se [Tolkning](#tolkning).

**Grupperad lista (#743):** med `grouped=1` får svaret de öppna posterna delade efter vad de kräver av anroparen.
`mode`, `state`, `limit` och `offset` gäller då inte, och `counts` saknas. Varje post står i exakt en grupp, den
första som passar (`queue_groups` i `app/utils/inbox.py`). Har anroparen själv valt en dag på sin post (`follow_up_on`)
står den, när inget är nytt, i `vantar` till dess och sedan i `folj`, före de andra grupperna:

| Grupp | Poster |
|---|---|
| `nytt` | anroparens, med `news` |
| `beslut` | för genbanksansvarig och admin: i läget `hos_genbanksansvarig`, en fråga till genbanksansvarig som någon annan har ställt, och det bara de kan avgöra (byte av kön, försäljningsbegäran, försäljning i årsrapporten och anmält köp) tills någon av dem har tagit det |
| `folj` | anroparens som väntat i 7 dagar eller står still, eller vars `follow_up_on` är i dag eller tidigare. För genbanksansvarig och admin också de utan handläggare som väntat i 7 dagar |
| `liggande` | för genbanksansvarig och admin: andras som väntat i 14 dagar eller står still, räknat tidigast från att handläggaren fick posten, och tidigast en vecka efter `follow_up_on` |
| `mina` | anroparens i läget `tagen`, utan `follow_up_on` |
| `nya` | utan handläggare i en genbank där anroparen arbetar, utom det som står i `beslut` för genbanksansvarig |
| `vantar` | anroparens övriga, också en post i `tagen` med en kommande `follow_up_on`, och för genbanksansvarig och admin byte av kön medan medlemmen har en obesvarad fråga |
| `andra` | resten |

```json
{
  "items": [ { "id": 12, "group": "nytt", "…": "övriga listfält" } ],
  "groups": [ {"group": "nytt", "count": 1, "shown": 1}, {"group": "vantar", "count": 4, "shown": 0} ],
  "needs_you": 1,
  "total": 5,
  "next_in_list": {"id": 14, "group": "vantar"}
}
```

En handläggare som inte längre får arbeta i postens genbank räknas inte som handläggare.

`mode_counts`, `interpretation`, `scope` och `my_genebanks` är som ovan, och `next_untaken` är de äldsta i `nya`. `groups` har bara grupper
med poster, i listans ordning, och `items` följer den. En grupp visar sina fem första poster, `vantar` och `andra`
ingen. `show=<grupp>[,<grupp>…]` visar hela grupper, och en sökning (`herd`, `herd_prefix`, `bought`, `assigned_to`) visar alla.
Gruppen där `after` står visas hel om posten annars inte syns. `needs_you` räknar `nytt`, `beslut`, `folj` och
`liggande` i hela kön, oberoende av `scope` och filter. Den öppna posten räknas som läst, fast den står kvar i `nytt`.

`after` är den öppna posten och `group` gruppen den stod i när den öppnades. `next_in_list` går vidare därifrån, också
när posten har stängts eller bytt grupp. En post som stod i `nytt` står kvar där medan den är öppen, fast den är läst.

**Fel:** 400 för ett okänt läge, en okänd `scope` eller ett id som inte är ett heltal.

### `GET /api/v2/inkorg/handlaggare`

De som kan arbeta med poster, för personväljare och tilldelning: varje aktiv admin,
genbanksansvarig och genbankshjälpare, sorterade efter namn. Bara id och namn (namnet som i
`sender`), aldrig e-postadress eller användarnamn. Posten kan ändå bara tilldelas den som får
arbeta i postens genbank (se [Ta, ta över och tilldela](#ta-ta-över-och-tilldela)).

**Svar 200:** `{"people": [{"id": 7, "name": "Test Hjälpare"}]}`

### `GET /api/v2/inkorg/{id}`

Posten i detaljform med dokument och historik. Öppnandet loggas som händelsen `oppnad` (vem och
när), högst en gång i timmen per person och post så att en omladdning inte fyller historiken. Ett
öppnande efter en timme loggas igen, liksom ett där det fanns något nytt för personen (`news`). Anroparens notiser om posten blir lästa varje gång.

## Ta, ta över och tilldela

Åtgärder på en post svarar med posten i listform och `undo`, en signerad token för Ångra.
Om posten redan var tagen av anroparen och inget ändrades är `undo` null.

### `POST /api/v2/inkorg/{id}/ta`

"Jag tar den": posten blir `tagen` med anroparen som handläggare. Har anroparen redan posten i
läget `tagen` händer ingenting. **409** när någon annan har posten
(`"<namn> har posten. Ta över den för att arbeta med den."`) eller posten är stängd.
Med `{"paper_entry": true}` kontrolleras listans blankettfilter igen under postens lås. Om posten har lämnat urvalet blir svaret **409**.

"Jag tar den" och "Arbeta vidare" skickar `assigned_to`, `assigned_at`, `state`, `state_changed_at`, `follow_up_on` och
`last_asked` som sidan visade till `…/ta`, och "Ta över" till `PUT …/ta-over`. Har något av dem ändrats svarar Flask
**409**, så att en gammal sida inte avslutar en nyare väntan. `follow_up_on` och `last_asked` jämförs bara i `…/ta`: "Ta
över" behåller väntan och dagen. Ett fält som inte skickas kontrolleras inte.

### `POST /api/v2/inkorg/{id}/ta-over`

"Ta över": som `…/ta`, men också när någon annan har posten. Den som hade posten får notisen
`overtagen`. Har anroparen redan ärendet ändras inget. Från en annan handläggare behåller posten läge och starttid (`state_changed_at`), så en
väntan och dess påminnelser fortsätter hos den nya handläggaren (#740). Hennes eller hans `…/ta`
("Arbeta vidare") gör den `tagen`. En post i `hos_genbanksansvarig` har ingen handläggare, så den som
tar den gör den `tagen`. **409** när posten är stängd.

### `PUT /api/v2/inkorg/{id}/ta-over`

Inkorgens knapp ”Ta över” skickar handläggarens id i `assigned_to` och den visade
tilldelningstiden i `assigned_at`. Flask jämför båda under ärendets lås. Om någon
har ändrat tilldelningen svarar Flask med **409** och den aktuella handläggaren behåller ärendet.

### `POST /api/v2/inkorg/{id}/slapp`

Lägg tillbaka gäller ett ärende i läget `tagen` som anroparen handlägger. Ärendet hamnar under
Nya, så att någon annan kan ta det. Ett väntande ärende ger **409**. Det kan tas över eller tilldelas.

### `POST /api/v2/inkorg/angra`

Skicka `{"undo": "<token>"}` inom fem minuter. Svaret innehåller de återställda ärendenas id i
`restored`. Ångra återställer tilldelning, läge och tidsstämplar för hela åtgärden och tar bort
åtgärdens notis. Endast den som gjorde ändringen kan ångra den. Ett senare öppnande eller en
originalvisning påverkar inte Ångra. En senare ändring av ärendet ger **409**.

Om en ändring ångras tillbaka till `ofullstandig` (till exempel "Arbeta vidare") kan den aktuella
bilagebegäran och påminnelsen köas om när lägesbytet makulerat dem. Ett pågående utskick ger **409** och kan
försökas igen. Har mejlet makulerats av annat skäl återställs ärendet och svaret innehåller en
förklaring i `warning`.

### `POST /api/v2/inkorg/{id}/tilldela`

```json
{"user_id": 7, "assigned_to": 5, "assigned_at": "2026-11-14T08:01:02.123456+00:00", "state": "tagen", "state_changed_at": "2026-11-14T08:01:02.123456+00:00"}
```

`assigned_to` och `assigned_at` är tilldelningen som sidan visade, båda `null` för ett ärende utan
handläggare (#741). `state` och `state_changed_at` är det visade läget och sedan när. Har tilldelningen ändrats svarar Flask **409** med
vem som har ärendet nu. Har bara läget ändrats, till exempel för att ett svar har kommit, ber 409 läsaren titta på ärendet igen. Utan fälten
(en gammal öppen flik) görs ingen kontroll.

**Vem:** genbanksansvarig för postens genbank, eller admin (en post utan genbank: alla
genbanksansvariga). Mottagaren måste vara aktiv och admin, eller genbanksansvarig eller hjälpare
i postens genbank. `ny` och `hos_genbanksansvarig` blir `tagen`; en väntande post behåller sitt
läge och får bara en ny handläggare. Mottagaren får notisen `tilldelad`, utom när hen tilldelar
sig själv. Den som blir av med posten får notisen `omfordelad`, utom när hen själv flyttar den. Det
gäller också en hel besättning.

**Fel:** 400 utan giltigt `user_id`, med bara ett av `assigned_to` och `assigned_at`, eller när
mottagaren inte kan få posten, 403 utan rätt att tilldela, 409 när posten är stängd eller
tilldelningen har ändrats.

### `GET /api/v2/inkorg/tilldela`

Ange besättningsnummer i `herd`. Förhandsvisningen innehåller antalet öppna ärenden i `total`,
nuvarande handläggare i `assignees` (id, namn och antal) och en `revision` för tilldelningen.

Med `from_user` i stället för `herd` gäller den i stället alla öppna ärenden som personen har i genbanker där anroparen
är ansvarig ("Är någon borta?", #743), för en admin i alla. Båda ger 400. `can_take` är id för dem som kan få alla.

### `POST /api/v2/inkorg/tilldela`

Alla öppna poster för en besättning till en person.

```json
{"herd": "G1", "user_id": 7, "revision": "<revision från förhandsvisningen>"}
```

Eller alla som en person har, med `{"from_user": 4, "user_id": 7, "revision": "…"}`.

**Svar 200:** `{"assigned": [12, 15], "undo": "<token>"}`. En saknad revision ger **400**,
en inaktuell revision ger **409**. Ett fel på någon post stoppar hela tilldelningen.

## Välja besättning

### `POST /api/v2/inkorg/{id}/besattning`

**Vem:** handläggaren, med posten i läget `tagen`.

En mejlad post får ingen besättning när avsändaren har flera besättningar i matrikeln (se
[Mejlade poster](#mejlade-poster)), och har de besättningarna olika genbanker får posten ingen
genbank heller. Detaljsvaret listar då avsändarens besättningar i `herd_choices`:

```json
[{"herd": "G1", "genebank_id": 1, "suggested": false}, {"herd": "M3", "genebank_id": 2, "suggested": true}]
```

`suggested` är sant för den enda besättning vars bokstav stämmer med bokstaven före numren som
lästs på postens intyg eller som står i mejlets text, till exempel M för ett M-nummer. Pekar
numren på flera av besättningarna föreslås ingen. Förslaget sparas aldrig av sig självt:
handläggaren väljer. Listan är tom, och `…/besattning` svarar 409, när avsändaren inte finns i
matrikeln, när Gmail inte har godkänt avsändarens adress (vem som helst kan skriva någon annans
adress som avsändare), när posten kom med en besättning, eller när något redan har sparats genom
posten: en kanin, en försäljning eller kull från blanketten, en årsrapport eller en ändring i
matrikeln. Ett val går alltså att göra om tills något sparas.

```json
{"herd": "M3"}
```

Posten får besättningen och dess genbank, och händelsen `besattning`. Genbanken avgör vem som får
arbeta med posten, så handläggaren måste arbeta i den. Förslagen på postens tolkade dokument byggs om
mot genbanken och besättningen, oavsett dokumentets läge: ett avfärdat dokument kan tas tillbaka,
och ett dokument med ny typ behåller sitt förslag. En tolkning
som pågår när besättningen väljs kontrolleras mot den nya besättningen.

**Svar 200:** posten i listform.

**Fel:** 400 när besättningen inte är en av avsändarens; 403 när anroparen inte arbetar i
besättningens genbank; 409 när anroparen inte är handläggare, posten inte är `tagen`, eller
besättningen inte får väljas (se ovan).

## Flytta till rätt genbank

Kaninens nummer på intyget avgör vilken genbank en post hör till, inte avsändarens besättning
(#506, Jonas 2026-12-17). En post flyttas för hand eller, en gång, av sig själv.

### `POST /api/v2/inkorg/{id}/genbank`

**Vem:** den som arbetar i postens genbank eller i den nya (admin, genbanksansvarig eller hjälpare).
En post i läget `tagen` flyttar bara handläggaren.

```json
{"genebank_id": 2}
```

Bara en post i läget `ny` eller `tagen` flyttas, och bara så länge inget är sparat genom den (samma
regel som för besättningen ovan) och ingen försäljningsbegäran från den väntar på svar. En förfrågan eller fråga från en annan del av Stamboken (`ref_type`
eller `ref_data` satt) flyttas aldrig: den hör till där den skickades. Efter flytten:

- posten får den enda besättningen i den nya genbanken som innehavaren av postens besättning har
  (avsändaren, när posten aldrig har haft någon), och annars ingen. En besättning i en annan genbank än
  postens skulle visa sina kullar i förslagen och bli köpare vid Köpt kanin. Händelsen `flyttad` sparar
  id:t för besättningen posten hade (`herd_id`, eftersom koden bara är unik inom en genbank), så att dess innehavare gäller också när posten flyttas igen,
  aldrig en uppladdande skötares egna besättningar. Efter en flytt erbjuder `herd_choices` och
  `…/besattning` bara innehavarens besättningar i postens genbank, så ett val flyttar aldrig tillbaka
  posten;
- en handläggare som inte arbetar i den nya genbanken har inte längre posten, och den blir `ny`;
- förslagen på postens tolkade och avskrivna dokument byggs om mot den nya genbanken;
- olästa notiser till genbankens handläggare (`ny_post`, `svar` och `lamnad`) tas bort för den som
  inte arbetar i den nya genbanken. De som arbetar där får en `ny_post` om de inte redan har en oläst,
  utom den som flyttade och avsändaren. Notiser till en person, till exempel avsändaren, ligger kvar;
- mejl till posten som ännu inte har skickats får den nya genbanken (filtret på Utskick) och postens
  nya besättning. En fråga till en uppfödare (`inlasning.fraga`) behåller besättningen den gäller.

Detaljsvaret (`GET …/{id}`) läses under postens lås, som en flytt också tar, så att genbanken och
förslagen alltid hör ihop.

Detaljsvaret har `genebank` (genbankens namn med gemener) och `move_to`, de genbanker anroparen får
flytta posten till: `[{"id": 2, "name": "mellerudskanin", "loses": true}]`. `loses` är sant när
anroparen har posten och inte arbetar i den nya genbanken. Listan är tom när posten inte får flyttas.

**Svar 200:** posten i listform.

**Fel:** 400 utan en genbank som finns; 403 när anroparen arbetar i ingen av genbankerna; 409 när
posten är stängd (`Posten är stängd.`), är en förfrågan (`Ärendet kan inte flyttas.`), väntar (`Ärendet
väntar på svar. Arbeta vidare med det innan du flyttar det.`), har något sparat (`Något är redan sparat
genom ärendet, så det kan inte flyttas.`), har en annan handläggare (`<namn> har ärendet och kan flytta
det.`) eller redan ligger i genbanken.

### Av sig själv

En uppladdad eller mejlad post i läget `ny`, utan handläggare och utan något sparat, flyttas när
varje intyg i den är läst, av avsändaren (avskriften vid uppladdningen) eller av tolkningen (ett
intyg som tolkningen inte kunde läsa räknas inte som läst), varje intyg har ett besättningsnummer
(`genbanksnr`, hela fältet en bokstav följd av siffror, eller ett helt individnummer), och samma bokstav står före alla och pekar ut en annan
genbank. Ett intyg utan nummer hör till avsändarens besättning, så det flyttar inget. Vid
uppladdningen är en PDF med flera sidor ett intyg, med avskriften på första sidan. Det prövas när avskriften sparas vid uppladdningen, före kvittot, och när tolkningen
av ett dokument är klar. Blandade bokstäver, ett intyg som inte är läst än eller ett namn i stället
för ett nummer flyttar inget, och en post som har flyttats en gång flyttas aldrig av sig själv igen.

## Byta läge

### `POST /api/v2/inkorg/{id}/lage`

```json
{"state": "ofullstandig", "note": "Pappersintyget till beviset saknas"}
```

| Fält | |
|---|---|
| `state` | `tagen`, `vantar_foralder`, `hos_genbanksansvarig`, `ofullstandig`, `dubblett`, `skrap`, eller `klar` för ett meddelande eller en post där inget dokument återstår |
| `note` | text, högst 2000 tecken; krävs för `ofullstandig`, valfri annars; sparas i händelsen, för `hos_genbanksansvarig`, `dubblett` och `skrap` som `varfor` |
| `duplicate_of` | krävs för `dubblett`: id för den andra posten |
| `without_sale` | med `klar`: "Stäng utan försäljning", posten blir klar fast köpta kaniner saknar sin försäljning (#602). Värdet är numren på alla kaniner som `sale_missing.rabbits` visade, i samma ordning. Saknas någon, eller har en tillkommit, svarar servern 409 "Kaninerna som saknar försäljning har ändrats. Ladda om sidan." Händelsen `lage` får `without_sale` med numren. |

Reglerna står i [Lägen](#lägen). Vid `hos_genbanksansvarig` tas handläggaren bort och
genbanksansvariga i postens genbank får notisen `lamnad`. Vid `ofullstandig` köas mejlet
`inlasning.ofullstandig` till avsändaren (se [Mejl](#mejl)). Ett meddelande som stängs som `klar` ger
inget mejl. En post med dokument som stängs som `klar` ger samma besked till uppladdaren som när det sista
dokumentet blir klart (`inlasning.klar`). Öppnar genbanksansvarig eller admin en stängd post blir hen handläggare.

**Svar 200:** posten i listform.

**Fel:** 400 för ett okänt läge, `klar` för en post med dokument som återstår och som inte är ett meddelande, `ofullstandig` utan
`note`, `dubblett` utan en annan post, `vantar_foralder` när inget dokument har `waiting_for`; 403 när
någon annan än genbanksansvarig eller admin öppnar en stängd post; 409 när anroparen inte är
handläggare, övergången inte finns eller ett meddelande har dokument som inte är klara (`Gör klart
eller avfärda dokumenten först.`), `klar`, `skrap` eller `dubblett` medan en försäljningsbegäran från posten
väntar, `klar` när en köpt kanin saknar sin försäljning (`G2-2501 står i G2. Registrera försäljningen till G1
innan ärendet blir klart.`, se [Lägen](#lägen)), eller `vantar_foralder` när varje nummer i `waiting_for` redan finns i
Stamboken (numren tas då bort, se [Dokument](#dokument)).

### `POST /api/v2/inkorg/{id}/anteckning`

```json
{"text": "Ringde och lovade en bild på baksidan", "about": "avsandaren", "ask": 9}
```

En intern anteckning (#403), i alla lägen. Den får skrivas av den som arbetar i postens genbank, också
utan att ha posten. `about` är ett av värdena i detaljsvarets `note_choices`
(`[{"about": "avsandaren"}, {"about": "innehavaren", "herd": "G1"}, {"about": "ingen"}]`, `null` för den
som bara får läsa posten); personens id hämtas från posten, aldrig från anropet. **Svar 200:** posten i
listform. **Fel:** 400 för tom eller för lång text (2000 tecken) eller ett `about` som inte finns, 403 för
en annan genbanks post.

`ask` (#409, valfritt) är kollegan som handläggaren ber titta på posten, ett `id` ur detaljsvarets `ask_choices`
(`[{"id": 9, "name": "Test Kollega"}]`: de andra som posten kan tilldelas och som inte redan har en obesvarad fråga; tom
för den som inte är handläggare). Kollegan får notisen `titta`. **Fel:** 409 för den som inte är handläggare, när posten
är stängd och för någon som inte finns i listan. Frågan är öppen tills kollegan svarar på den. Den slutar också gälla
när posten stängs eller byter handläggare, när någon av dem inte längre arbetar i genbanken och när anteckningen
gallras. Öppna frågor står i detaljsvarets `asks`: `[{"to": {"id": 9, "name": "Test Kollega"}, "event": 412}]`. Dagens
sammandrag har en rad per öppen fråga, och ingen för en fråga som inte längre är öppen.

Svaret skickas på samma väg med `{"text": "Ja, det är G1", "answers": 412}`: frågans id i stället för `about`, eftersom
svaret gäller samma person som frågan. Handläggaren får notisen `svar`. **Fel:** 409 när frågan inte längre är öppen.

### `PUT /api/v2/inkorg/{id}/paminnelse`

"Påminn mig" (#743): `{"on": "2027-01-04"}`, eller `{"on": null}` för ingen påminnelse, tillsammans med det som sidan
visade: `assigned_to`, `assigned_at`, `state`, `state_changed_at` och `follow_up_on`. **Vem:** handläggaren (posten i ett
läge med handläggare). Dagen är från i morgon till 90 dagar fram, räknat i svensk tid, och för en `ofullstandig` post före
dagen då den kan gallras, om den inte alltid behålls. **Svar 200:** posten i listform. **Fel:** 400 för en annan dag eller utan `on`,
409 när något av det visade har ändrats.

Händelsen `paminnelse` sparar dagen, och en ny dag tar bort postens olästa notiser om att den har väntat. Är posten
fortfarande sen en vecka efter dagen går de igen. Dagen gäller posten i det läge den har: varje nytt läge tar bort den
(`_set_state`), och det gör också en fråga till medan posten redan väntar på svar. Den följer med när någon annan får
posten. När en tilldelning eller en flytt av ett svar ångras kommer dagen tillbaka.

## Dokument

### `PATCH /api/v2/inkorg/{id}/dokument/{dok}`

**Vem:** handläggaren (posten i ett läge med handläggare). Skicka bara fälten som ändras.

```json
{"doc_type": "intyg", "cert_format": "handskrivet", "rotation": 90, "mask_rects": [{"x": 0, "y": 0.66, "w": 1, "h": 0.34}]}
```

| Fält | |
|---|---|
| `doc_type` | `intyg`, `bevis`, `arsblankett` eller `annat`. Blir dokumentet ett intyg läggs det i tolkningens kö (när tolkningen är på); andra typer tolkas inte (`interpretation_status: "av"`) |
| `cert_format` | `null` eller ett av formaten under [Dokument](#dokument) i objekten |
| `rotation` | 0, 90, 180 eller 270 (grader medurs) |
| `straighten` | ett tal från −15 till 15 (grader medurs efter `rotation`), avrundat till en decimal. Inte `true`/`false`, NaN eller oändligt. Ändras `rotation` eller `straighten` medan dokumentet väntar på tolkningen räknas försöken om från 0: en läsning av den gamla vridningen kastas och var inget försök |
| `mask_rects` | `null` eller en lista med högst 20 rektanglar, se [Maskning](#maskning-och-kopian-på-kaninen) |
| `waiting_for` | `null`, `[]` eller en lista med ett eller två individnummer (till exempel `G1-2431`) som inte finns i Stamboken än |
| `dismissed` | `true` avfärdar dokumentet (klart utan att något sparas, till exempel ett foto som inte är ett intyg); `false` ångrar det, om inget har sparats från dokumentet och ingen försäljningsbegäran från det har godkänts. Ett intyg som är sparat som fel på kaninen (#870) går att ångra också efter en försäljning, som inte ändras |
| `seen_cert_format` | valfritt: formatet som vyn visade som sparat. Står ett annat format på dokumentet nu svarar anropet 409 och inget ändras, så att en flik som laddades före en rättelse inte avfärdar det rättade fotot. Räknas inte som ett fält som ändras |

När dokumentet har en kopia nekas `rotation`, `straighten`, `mask_rects` och `doc_type` (409): kopian görs bara om
med `…/maskning`. Detsamma gäller `cert_format` som byter mellan det nya intyget och ett annat format,
eftersom kopian då ska maskas eller inte: formatet byts med `…/maskning`, som gör om kopian. `doc_type` nekas också när något har sparats från dokumentet (en kanin, en
försäljning eller en inmatad årsrapport). Blir det sista dokumentet avfärdat blir posten `klar`.
Rutor och ram som finns kvar från en borttagen kopia tas bort när `rotation` eller `straighten` ändras: de ritades på
fotot som det låg då.

**Svar 200:** `{"item": <post i listform>, "document": <dokument>}`.

**Fel:** 400 för ett okänt fält, ett ogiltigt värde, ett nummer som inte går att läsa eller som
redan finns i Stamboken (`"G1-2111 finns redan i Stamboken."`); 404 när dokumentet inte hör till
posten; 409 när anroparen inte är handläggare, när kopian är gjord och anropet ändrar `rotation`,
`straighten`, `mask_rects` eller `doc_type` eller byter `cert_format` mellan nytt och gammalt, eller när typen ändras på ett dokument som något har
sparats från.

**Väntar på förälder.** Saknas en förälder i Stamboken: ange förälderns nummer i `waiting_for`
och byt läge till `vantar_foralder`. Finns redan alla nummer i `waiting_for` i Stamboken nekas bytet
(409 `G1-2431 finns redan i Stamboken. …`), och numren tas bort ur `waiting_for`; finns bara några av
dem tas de bort och posten väntar på resten. När en kanin läggs in, var som helst i Stamboken, tas
dess nummer bort ur `waiting_for` på alla öppna poster, i vilket läge de än är, i samma transaktion
(händelsen `foralder_inlagd`). Väntar posten inte längre på någon förälder får handläggaren notisen
`foralder_inlagd` (har posten ingen handläggare får genbanksansvariga den), och en post i
`vantar_foralder` blir `tagen` igen. En post som någon annan har låst just då hoppas över, så att
registreringen aldrig väntar på den; jobbet `inbox_wake` väcker varje timme det som hoppats över.

### `POST /api/v2/inkorg/{id}/dokument/{dok}/tolka-igen`

"Tolka igen", till exempel när fotot har vridits rätt: dokumentet väntar på tolkningen igen
(`interpretation_status: "vantar"`), med två nya försök, och det gamla förslaget tas bort. Det som lästes
sparas tills en ny tolkning finns, utan säljare och köpare, så att en far eller mor som skiljer fortfarande frågas om (#874). Se
[Tolkning](#tolkning). Händelsen `tolka_igen` loggas.

**Vem:** handläggaren (posten i ett läge med handläggare).

**Svar 200:** `{"item": <post i listform>, "document": <dokument>}`.

**Fel:** 404 när dokumentet inte hör till posten; 409 när anroparen inte är handläggare, när
tolkningen är avstängd (`Bildtolkningen är avstängd.`), när dokumentet inte är ett intyg som
inte sparats än (`Bara ett intyg som inte är sparat kan tolkas.`) eller när originalet är raderat.
Ett foto från årsrapporten (`kind: "kontroll"`, `ref_type: "individual"`) tolkas också när kaninen
redan är sparad, eftersom tolkningen jämförs med det uppfödaren registrerade.

### `POST /api/v2/inkorg/{id}/dokument/{dok}/hitta-pappret`

"Hitta pappret": hur mycket fotot lutar och var pappret ligger. Ingenting ändras: gränssnittet
visar vinkeln, och handläggaren sparar den med `PATCH` (`straighten`) eller med maskningen. Ingen
händelse loggas.

Kroppen är `{"rotation": 90}` eller `{"rotation": 90, "straighten": 2.5}` (som i `PATCH`).
`rotation` är vridningen som vyn visar. Är den inte dokumentets sparade svarar API:t 409, så att
pappret aldrig hamnar i en annan kvartsvridning än den handläggaren ser. Med `straighten` letas
ingen lutning: `angle` är den vinkeln och pappret letas i fotot vridet med den. Det gör arbetsvyn i
maskningssteget, när fotot inte har någon tydlig lutning och handläggaren har satt en vinkel.

**Svar 200:** `{"angle": 4.0, "paper": {"x": 0.18, "y": 0.14, "w": 0.64, "h": 0.72}, "paper_tight": {"x": 0.195, "y": 0.155, "w": 0.61, "h": 0.69}}`.

- `angle`: den `straighten` som lägger fotots skrift vågrätt, i steg om 0,1 grad. 0,0 när ingen
  vinkel tydligt slår fotot som det är, och när lutningen är under 0,3 grader. Med `straighten` i
  kroppen: den.
- `paper`: pappret, i bråkdelar av fotot vridet dokumentets `rotation` plus `angle`, med 1,5 %
  marginal; `null` när inget ljust område av rimlig storlek (20–97 % av fotot) sticker ut, till
  exempel på ett ljust bord eller när fotot bara är papper.
- `paper_tight`: samma papper utan marginal, eller `null`. Arbetsvyns ram får sin underkant av
  den: två tredjedelar av det täta pappret, så att marginalen aldrig når ned i säljarens och
  köparens tredjedel. Ramens övriga kanter är `paper`s.

Letas på en grå kopia med högst 800 bildpunkter på längsta sidan (`app/utils/inbox_paper.py`).
Vinkeln: de mörka bildpunkterna (Otsus tröskel) vrids från −15 till 15 grader i steg om 0,5 och
sedan 0,1, och för varje vinkel summeras kvadraten av skillnaden mellan intilliggande raders andel
mörka bildpunkter. Den bästa vinkeln gäller bara när den slår vinkeln 0 med minst 50 %. Pappret:
de ljusa bildpunkterna på det upprätade fotot, med skrift upp till 9 bildpunkter igenfylld; den
längsta följden av rader och kolumner där andelen ljust är minst hälften av den största andelen.
Hörnen som vridningen lägger till räknas varken som papper eller bord. Pappret måste visa en kant
mot bordet på tre sidor, eller på två motstående (ett papper som fyller fotots bredd eller höjd).
Annars är det ljusa området bordet, och `paper` och `paper_tight` är `null`: ett ljust bord med
mörkt bara till höger och nedanför ger kanter på två sidor som möts i ett hörn.

**Vem:** handläggaren (posten i ett läge med handläggare).

**Fel:** 400 när `rotation` eller `straighten` är ogiltig; 403 för den som inte arbetar i kön
eller i postens genbank; 404 när posten eller dokumentet inte finns; 409 när anroparen inte är
handläggare, när `rotation` inte är dokumentets eller när originalet är raderat.

### `POST /api/v2/inkorg/{id}/dokument/{dok}/kontrollerad`

Ett foto från årsrapporten är jämfört med kaninen som registrerades från det. Kroppen är
`{"outcome": "stammer"}` eller `{"outcome": "rattat"}` (handläggaren har rättat kaninen efter
intyget). Händelsen `kontrollerad` loggas, men dokumentet blir inte klart och posten stängs inte:
kopian på kaninen visas först när kön har maskat fotot (Jonas 2026-12-07), och `…/maskning` gör
kopian, gör dokumentet klart och stänger posten (det enda foto där maskningen stänger posten, #599). Ett
foto av ett digitalt intyg maskas aldrig: det avfärdas (`PATCH` `dismissed`), också utan kontroll, och
det stänger posten. Kontrollen kan göras om innan dess ("Kontrollera igen" i maskningen); den senaste gäller (`checked`
på dokumentet). En händelse `kanin_rattad` eller `registrering_angrad` på posten efter kontrollen
(#429: en rättelse av det pappret visar, eller en ångrad registrering) gör fotot okontrollerat igen
(`CHECK_UNDONE_BY`, `report_checks`). Postens detalj har `registered`: kaninen som den
registrerades, med samma nycklar som intygsformuläret. "Öppna igen" (`…/lage` till `tagen`) på ett
sådant foto gör dokumentet oklart igen; `checked` finns kvar, så arbetsvyn visar maskningen. Är
originalet raderat svarar "Öppna igen" 409: utan originalet går fotot inte att maska eller se.

**Vem:** handläggaren (posten tagen). Admin, genbanksansvarig och genbankshjälpare i postens
genbank kan ta posten, som andra poster.

**Svar 200:** `{"item": <post i listform>, "document": <dokument>}`.

**Fel:** 400 för ett annat `outcome`; 404 när dokumentet inte hör till posten; 409 när posten inte
är ett foto från årsrapporten, när anroparen inte är handläggare eller posten inte är tagen, när
posten och dokumentet inte pekar på samma registrerade kanin, eller när dokumentet redan är klart.

## Avstämning

### Kullen bredvid pappret

När mor och far är bekräftade men numret eller födelsedatumet inte passar säger både förslaget och
avstämningen vad Stamboken har (#808): parets kullar inom `DUPLICATE_LITTER_DAYS` dagar från datumet,
och den kull numret pekar ut, med nummer på kaninerna, och sedan vad intyget säger. Ingen slutsats dras
och inget fylls i eller föreslås utöver det som förut. Skiljer en far- eller morförälder står vem
intyget och Stamboken har, och om numret står i en annan sådan ruta.

### `POST /api/v2/inkorg/{id}/dokument/{dok}/avstamning`

Avstämningen i intygsformuläret: det handläggaren har skrivit av från pappret, rad för rad
bredvid registret, och kontrollerna i ord. Formuläret anropar den medan handläggaren skriver. Den
läser bara: inget skrivs och posten låses inte.

**Vem:** den som arbetar i postens genbank: admin, eller genbanksansvarig eller genbankshjälpare i den.
En post utan genbank: admin eller genbanksansvarig. Högst 600 anrop i minuten per användare (429).

Far- och morföräldrarna har inga fält (#445): formuläret skickar det tolkningen läste (`value`,
annars `read` skrivet som i registret och med genbankens bokstav när den saknas, utom när
tolkningen är osäker). Det som inte lästes från pappret skickas inte. Nummerfälten visar genbankens
bokstav när de är tomma; bara bokstaven skickas som tomt. **Börja numren med G** (eller M) slår av och
på det (#759): en kryssruta, ikryssad från början, saknas för en post utan genbank (då tas bokstaven ur numret på pappret),
och ändrar aldrig ett ifyllt nummer. Far- och morföräldrarna påverkas inte av rutan.

Kroppen har formulärets fält och far- och morföräldrarna, som strängar (antalen får vara tal). Alla
är valfria:

```json
{
  "mode": "ny_kanin",
  "paper_number": "G1-2511",
  "paper_certificate": "123456",
  "name": "Stina",
  "sex": "female",
  "birth_date": "2025-05-10",
  "color": "viltgrå",
  "litter_size": 5,
  "litter_size6w": 4,
  "mother": "G1-1911",
  "father": "G2-1711",
  "morfar": "G1-1611",
  "mormor": "G1-1712",
  "farfar": "G2-1411",
  "farmor": "G2-1512"
}
```

`mode` är `ny_kanin` eller `pappersintyg`. Med `pappersintyg` kommer också `individual`, kaninens
nummer i Stamboken.

**Svar 200:**

```json
{
  "rows": {
    "mother": {"registry": "G1-1911 Stina", "status": "stammer", "note": "finns i registret"},
    "father": {
      "registry": "finns inte",
      "status": "skiljer",
      "note": "finns inte i registret",
      "near": [{"number": "G2-1711", "name": "Olle", "sex": "male"}]
    },
    "birth_date": {"registry": null, "status": "osaker"}
  },
  "checks": [{"ok": false, "text": "Far G3-1711 finns inte i Stamboken."}]
}
```

Raderna är fälten i kroppen; med `pappersintyg` kommer `individual` först. `registry` är registrets
värde för raden: ett nummer med kaninens namn, ett datum ÅÅÅÅ-MM-DD, ett antal, kön som `female` eller
`male`, eller `null`. `status` är

- `stammer`: det inskrivna är registrets värde. Nummer jämförs som registret skriver dem (`g1 2511`
  är `G1-2511`), datum som ÅÅÅÅ-MM-DD.
- `skiljer`: det inskrivna är något annat, eller ett nummer som inte finns i registret
  (`registry: "finns inte"`). `near` listar då kaninerna vars besättningsnummer är ett tecken ifrån,
  med samma individsiffror. Ingen av dem väljs. Har raden `suggested` (#874, se nedan) utelämnas `near`.
- `osaker`: inget är inskrivet, men tolkningen läste något där (`read` i dokumentets `proposal`).
- `ingen`: registret har inget att jämföra med, eller inget är inskrivet eller läst.

En rad med `stammer` eller `skiljer` har också `note`, som säger i ord vad raden prövades mot. Grönt
betyder nämligen inte alltid "lika" (Jonas 2026-11-30: "stämmer med vad då?"):

- `"stämmer med registret"` och `"skiljer sig från registret"`: det inskrivna jämfördes med
  registrets värde.
- `"finns i registret"` och `"finns inte i registret"`: numret slogs bara upp. Det gäller kaninen
  vid `pappersintyg` och mor och far vid `ny_kanin`. `"finns inte i registret"` står också vid en
  far- eller morförälder, eller en förälder vid `pappersintyg`, som inte finns när registret inte har
  något annat att jämföra med. `"är en hane i registret"` eller `"är en hona i
  registret"` står för en förälder av fel kön.
- `"passar kullen"` och `"passar inte kullen"`: en ny kanins individnummer prövat mot kullen.
  `registry` är då `"Stamboken ger G1-2512"`, aldrig ett nummer för sig, eftersom det läses som en
  kanin som redan finns. Ger kullen inget nummer (en full kull, eller ett kullnummer som inte går)
  är `registry` `null`. Är kullens intygskvot fylld (lika många har intyg som levde efter 6 veckor,
  samma räkning som `certificate_quota_exceeded`, mot kullens bekräftade antal och annars papprets) är raden
  `skiljer` med `"kvoten är fylld"`
  och `registry` `null`, och en kontroll säger det. En kanin utan intyg i kullen kan ändå vara samma kanin; det säger
  kontrollerna. `"finns redan i registret"`: numret har redan en kanin, också när pappret skriver
  kullnumret med en nolla (G1-25011 hittar G1-2511). Får anroparen se kaninen, och är numret skrivet
  exakt som kaninens, står dess nummer i `existing`, så att gränssnittet kan byta till den; att spara
  ett pappersintyg kräver samma skrivsätt. `"numret är redan använt"`: en makulerad kanin har haft
  numret och håller platsen. `registry` är då numret Stamboken ger i stället, eller
  `"används redan"`. Att ångra själva registreringen frigör numret så att det kan ges ut igen.
  Passar numret inte kullen, och går Stambokens nummer att ta utan någon annan fråga, har raden `conflict`: samma svar
  som `POST /v2/individual/number-check` ger. Då svarar handläggaren på raden i stället för i rutan efter Spara (#787).
  `typed` är numret som det stod i rutan. Sparandet skickar med konflikternas `kind` som `resolution.kinds`: har det
  tillkommit en annan sedan raden besvarades blir det 409 `number_conflict`, och rutan frågar.
  Saknas det (fel år eller besättning, eller ett syskon utan intyg som kan vara samma kanin) frågar rutan.
- `"hör till en annan genbank"`: ett inskrivet nummer, till exempel en förälder, vars bokstav är den andra genbankens.
  Det söks inte där, och raden säger aldrig `"finns inte"` (#600).
- `"ledigt"`, `"används redan"`, `"ersätter det digitala"`, `"digitalt intyg"`, `"för långt"` och
  `"ser inte ut som ett intygsnummer"` för intygsnumret, och
  `"finns i färglistan"`, `"finns inte i färglistan"` och `"stavas annorlunda i färglistan"` för en ny
  kanins färg. `"kullen finns i registret"` står vid en ny kanins födelsedatum när mor och far har en
  kull född den dagen.

Bara det inskrivna slås upp, aldrig det tolkningen läste: en förälder som bara är läst väljer aldrig
en kull. Ett nummer slås upp med bokstaven som den skrivits. Allt söks i den genbank vars besättningar
börjar med bokstaven i kaninens eget inskrivna nummer (`individual`, annars `paper_number`); pekar
bokstaven inte ut någon, i postens genbank (#600: kaninen avgör genbanken). En annan genbank än postens
söks bara om anroparen arbetar i den (läsrätt räcker inte):

- Arbetar anroparen i den jämförs allt som vanligt, och en kontroll säger att kaninen hör till den andra
  genbanken och att posten ska flyttas dit (se [Flytta till rätt genbank](#flytta-till-rätt-genbank)).
- Annars söks inget. Raderna är desamma oavsett om numret finns, `individual` står som
  `"en kanin i en annan genbank"`, och den enda kontrollen säger vilken genbank numret hör till och att
  posten ska flyttas dit.
- En post utan genbank och ett nummer utan bokstav, eller en genbank anroparen inte arbetar i: inget
  jämförs, och kontrollen säger det. En kanin eller kull nämns bara för den som får läsa den, som i
`GET /api/v2/individual/{nummer}`: kaninens besättning är i en av anroparens genbanker. En annan står
som `"en kanin i en annan genbank"` och jämförs inte. `stammer` betyder det `…/spara` tar emot: ett
intygsnummer jämförs som det skrivits, bara utan mellanslag först och sist, och är det längre än 20
tecken skiljer det sig. Ett pappersintygs nummer är 1–7 siffror, eventuellt följda av högst tre bokstäver (så
ser registrets nummer ut, prod 2026-12-17). Något annat, till exempel ett datum som tolkningen läst in i
rutan, skiljer sig med `"ser inte ut som ett intygsnummer"`, och `…/spara` och `…/provspara` svarar 400
med texten "Ser inte ut som ett intygsnummer." och `field: "paper_certificate"`. Kaninens eget intygsnummer
stämmer också i en äldre form och kopplas som förut. Gamla registrets platshållare (`SAKNAS-…`,
`FOUNDER-…`, `F`) är inget intyg: raden visar `"intyg saknas"`, ett ledigt nummer stämmer, och en kontroll
säger att platshållaren ersätts. En färg stämmer bara med genbankens stavning.

- En rad har `value` när "Samma som Stamboken" (#706) får fylla fältet: registrets värde i fältets
  form (`female`/`male`, ett nummer utan namn). Aldrig för en far- eller morförälder, en kanin som
  bara slås upp, en dold eller makulerad kanin eller för ord som "ledigt".
- En rad som nämner en kanin som användaren får läsa har också `link`, kaninens individnummer
  (#268): mor, far, far- och morföräldrar, kaninen själv och den som har intygsnumret.
- En far- eller morförälder som skiljer sig har `advice`, `{"kind", "text"}`: ett råd om det troligen är ett
  skrivfel eller fel förälder (#869, se nedan).
- `pappersintyg`: finns `individual` i genbanken kommer varje rads `registry` från den kaninen:
  numret, intygsnumret, namnet, könet, färgen, kullens födelsedatum och antal, mor och far, och deras
  föräldrar som far- och morföräldrar. Har kaninen digitalt intyg är intygsnumrets `registry`
  `"digitalt intyg"`, och en kontroll säger att pappersintyget ersätter det digitala när det sparas.
- **Ett digitalt intygs nummer** (som tal: 0100533, 0000100533 och 100 533 är 100533) är ett foto av
  ett utskrivet digitalt intyg, i båda lägena. Raden skiljer sig med `note` `"digitalt intyg"`, och `registry` är
  `"digitalt intyg"` för den valda kaninens eget, annars den kaninens nummer eller `"används redan"`.
  Kontrollen säger vems intyget är, med samma namnregel som ovan, och att dokumentet ska avfärdas.
  `…/spara` svarar 409 med samma text och skriver inget; `…/provspara` ger samma besked som
  `refused`.
  När registreringen har ångrats står det ”Intyget är återkallat”. Det digitala intygsnumret förblir
  upptaget och kontrollen visar inget individnummer, även om dokumentet saknar digital markering.
  Har handläggaren angett ett digitalt format, Digitalt med QR-kod (`digitalt_v2`) eller Utskriven PDF
  (`v1_pdf`, den gamla appens digitala intyg), säger en kontroll detsamma och intygsnumrets rad skiljer
  sig, vad som än är inskrivet, och `…/spara` svarar 409.
- `ny_kanin`: mor och far är kaninerna med de inskrivna numren, och far- och morföräldrarna är deras
  föräldrar i registret. Har mor och far rätt kön och är födelsedatumet helt prövas `paper_number` som
  vid registreringen: `registry` är `"Stamboken ger "` och numret Stamboken ger, skrivet som
  registreringen skriver det (G1-25012 är G1-2512). Födelsedatum och antal kommer från deras
  kull född samma dag, om den finns. `paper_certificate` stämmer med `registry: "ledigt"` när
  intygsnumret är ledigt. En kanin i genbanken som redan har det står som `registry`; finns det i en
  annan genbank står `"används redan"`. `color` stämmer när färgen finns i genbankens färglista.

`"passar en ny kull"` står i stället för `"passar kullen"` när anroparen inte ser någon kull efter mor och
far född den dagen. Sparandet skapar då en ny kull, eller avvisar om kullen finns i en genbank anroparen
inte arbetar i.

Kontrollerna säger bland annat om individnumrets bokstav inte är genbankens, om dess besättning inte
finns, om årssiffrorna inte stämmer med födelsedatumet, om en far- eller morförälder som inte stämmer
har samma nummer som mor eller far (en förskjuten ruta; stämmer den är det parning inom släkten), om mor och far finns, om numret stämmer med kullen och om intygsnumret är ledigt. Har
mor och far ingen kull född den dagen listas förälderns kullar ("Kull i Stamboken: …"). Kontrollen av numret mot kullen nämner de kaniner och kullar som anroparen
skulle se i 409-svaret från `…/spara`; andra står utan nummer ("En kanin i kullen saknar intyg.").

**Varför en far- eller morförälder skiljer sig (#348).** När mor eller far stämmer men en av deras
föräldrar på pappret är en annan än registrets, säger kontrollerna vilka förklaringar som passar. Ingen
väljs, och far- och morföräldrarna sparas inte. Handläggaren svarar på raden innan kaninen sparas (#809).

- Skrivfel: det inskrivna numret är ett tecken från registrets ("Farfar: troligen felskrivet eller
  felläst. Stamboken har G2-1411."). Är rådet nedan inte `skrivfel` står "kanske" i stället för "troligen". `fill` är `{"key": "farfar", "value": "G2-1411"}`.
- Fel förälder på pappret eller i avskriften: far- och morföräldrarna på pappret är i registret
  föräldrar till en annan kanin som kan vara föräldern enligt rådet nedan ("Farfar och farmor på pappret
  är föräldrar till G2-1712 Olle."). Högst fem. Vid `ny_kanin`
  frågar raden "Menar du G2-1712?" och har `fill` för föräldern, om inte förälderns rad redan har `suggested` (#874).
- Föräldern i fel kull: far- och morföräldrarna på pappret har en kull född samma dag som
  förälderns kull.
- Makulerad: registrets far- eller morförälder är makulerad, så numret kan inte slås upp ("Farfar:
  Stamboken har G2-1411, men det numret är makulerat."). Ingen knapp.
  Står samma nummer på pappret säger raden "makulerat i Stamboken", och den frågas inte om och låser inte Spara (#829).
- Ändringshistoriken: när registret senast ändrade den av förälderns mor och far som skiljer sig
  (farfar: kullens far), genom att ändra kullen eller flytta föräldern till en kull med en annan. Det visas bara för den som får läsa historiken (`GET /api/audit-log`):
  genbanksansvarig i genbanken, eller admin.

**Skrivfel eller fel förälder (#869).** `advice` på raden räknas ut varje gång raderna jämförs och sparas inte.
Inget väljs av det. Servern söker andra kaniner i samma genbank som har exakt den far och mor som står på
intyget (också när bara den ena av dem skiljer sig), med förälderns kön och minst `MIN_PARENT_AGE_DAYS` gamla när kaninen
föddes. Ingen av dem får vara kastrerad `MAX_GESTATION_DAYS` före födelsen. En far ska ha levt då; en mor ska ha levt vid
födelsen och någon gång däremellan ha stått i uppfödarens besättning. Finns ingen rad i besättningshistoriken gäller
besättningen i kaninens nummer. Uppfödarens besättning är kullens, annars den i numret på intyget. Bara hanar söks i andra
besättningar, för bara de lånas.

| `kind` | När | Text |
|---|---|---|
| `skrivfel` | ingen passar | "Samma kanin står som farfar och morfar. Farfar är troligen avskriven från fel ruta." när numret står i en annan ruta som stämmer (#880, med `same_as`: "morfar", som mejlet också säger, utom när fotot och avskriften inte är överens om den rutan), annars "Troligen ett skrivfel." med skälet |
| `foralder` | någon passar | "Kan vara fel far." och högst tre med nummer och namn, uppfödarens besättning först, sedan de vars nummer är ett tecken från förälderns, och hur många fler |
| `oklart` | något saknas | "Det går inte att avgöra om det är ett skrivfel eller fel far." och vad som saknas: födelsedatum, ett nummer, en förälder i Stamboken, eller uppgifter om en kanin som kanske passar (kön, födelsedatum, dödsdatum, när den kastrerades, var den stod). Också när Stambokens far- eller morförälder är makulerad, när den andra rutan har moderns eller faderns nummer, och när far och farfar (eller mor och mormor) är samma kanin och den andra rutan i paret också skiljer sig: då kan det vara far som är fel |

Finns numret på intyget inte i Stamboken går det inte att söka: det är `skrivfel` när det är ett tecken från
Stambokens, annars `oklart`. En kanin som användaren inte får se nämns utan nummer ("En annan hane passar, men du kan inte
se vilken här."). Vid `foralder` frågar mejlet till uppfödaren vem som är far eller mor och nämner ingen
som passar; annars ber det om ett rättat intyg och ett nytt foto. Mejlet till den som har en kanin som redan finns
säger vad som är rätt, som handläggaren har svarat. Av rådet säger det bara att numret troligen är avskrivet från fel
ruta. Alla mejl ber uppfödaren kontrollera hela intyget och rätta samma papper.

Svarar handläggaren "fotot lästes fel" på en rad skickar formuläret raden i `misread` (radernas nycklar med komma
emellan). Rådet på de andra raderna, och kontrollerna, blir då som om Stambokens värde stod där. Raden jämförs som förut.

**Trolig far eller mor (#874).** Vid `ny_kanin` kan raderna `father` och `mother` ha `suggested`: vem föräldern troligen
är när numret lästes eller skrevs fel. Inget fylls i. Handläggaren klickar, och raden jämförs sedan som vanligt.
Modellen som läser fotot får aldrig något ur Stamboken; sökningen görs efteråt, lika för det
bildtolkningen läste och det insändaren skrev.

```json
"suggested": {
  "rabbits": [{
    "number": "G2-1711",
    "text": "Troligen G2-1711 Olle. Farfar, farmor och namnet stämmer. Ett tecken i numret skiljer.",
    "asks": [{"number": "G2-1171", "from": "photo"}]
  }],
  "more": 0
}
```

- Sökningen är den i #869 (kön, ålder, levde, besättning), bland barnen till far- och morföräldrarna på pappret. Är
  ett namn läst söks också kaniner vars nummer är ett tecken från det lästa eller har två tecken som bytt plats.
- Båda far- eller morföräldrarna, eller namnet, måste stämma. Numret ensamt räcker aldrig. Säger namnet
  eller en far- eller morförälder emot är kaninen ute. Namnet stämmer när tilltalsnamnet är detsamma och alla ord i det
  kortare namnet finns i det längre. Är det bara ett uppfödarnamn, eller skiljer en bokstav, säger det varken för eller emot.
- Skiljer bildtolkningen och insändaren sig åt gäller ingen av dem som säker: allt som någon av dem läste ska stämma. Står
  något i rutan gäller det i stället. En ruta med den andra genbankens bokstav räknas inte, inte heller en läsning som görs om.
- Bara de som passar bäst visas, högst tre. `more` är hur många till som passar lika bra, också de som anroparen
  inte får se eller som har för få uppgifter i Stamboken för att jämföras; de nämns inte.
- Texten börjar med "Troligen" när bara en passar och namnet stämmer, annars med "Kan vara". Syskon i samma kull skiljs
  bara åt av namnet.
- Har en kanin numret som redan står där, och säger ingen far- eller morförälder emot den, kommer inget förslag. Undantag:
  bara den andra har namnet.
- När flera passar lika bra och intyget är fel väljer handläggaren ingen av dem. Frågan till uppfödaren säger då bara vad
  som står på intyget och nämner ingen av dem, som vid `foralder`.

**Ett annat nummer än det lästa (#874).** Registreras kaninen med en annan far eller mor än den som lästes är antingen
läsningen eller intyget fel, och är det intyget ska det inte läggas på kaninen. `father` och `mother` har därför `asks`: de
nummer som lästes och inte är det som står i rutan, bildtolkningens först (`from`: `photo` eller `sender`). `asks` på ett
förslag är detsamma för den kaninen. Raden är `stammer` som förut. `asks` saknas när inget nummer lästes, när
bildtolkningen läste det som står i rutan (vad insändaren än skrev), när bara skrivsättet eller genbankens bokstav
skiljer, och i en ruta som är överstruken. Har bildtolkningen inget nummer gäller insändarens.

`…/spara` och `…/provspara` kräver ett svar för varje rad med `asks`, räknat om på servern mot den far och mor som kaninen
registreras med, också när de kommer från `breeding_id` och när `compared` saknas:

```json
"parents_read": {"father": {"read": "G2-1171", "answer": "misread"}}
```

- `misread`: fotot (eller insändaren) hade fel. Intyget sparas som vanligt. `read` är det första numret i `asks`, annars 409.
- `wrong`: intyget är fel. `read` går in i `paper_wrong`, och kaninen registreras utan intygsnummer och foto (#870).
- Inget svar: 409 med vad som lästes. Ett svar om ett nummer som inte längre är läst: 409, ladda om. Annan form: 400.
- `wrong` står kvar när fotot har tolkats om och inget annat nummer läses (tolkningen misslyckades, eller läste det som
  registreras): handläggaren har sett pappret. Läses ett tredje nummer frågas det igen.
- Medan fotot tolkas om ger `ny_kanin` 409 (`Fotot tolkas om. Vänta tills det är klart och ladda om sidan.`), i högst 15
  minuter efter "Tolka igen" (`READ_AGAIN_WAIT`): två försök kan ta en timme, kön före kommer till, och står jobbet still
  blir det aldrig klart. Har tiden gått, eller misslyckas omtolkningen, gäller den förra läsningen, också efter att sidan
  laddats om. Läser den nya tolkningen inget nummer alls
  ställs ingen fråga: inget är läst. En första tolkning väntar sparandet inte på.
- Ett nummer utan bokstav räknas till genbanken i kaninens nummer, som i `…/avstamning`, inte till postens.

Passar ingen står "Pappret och registret anger olika föräldrar till far. Fråga uppfödaren eller lämna
ärendet till genbanksansvarig." Har förälderns eget pappersintyg en kopia på dess sida, och får
anroparen öppna den (som `GET …/paper-certificate`: ägaren, uppfödaren, genbanksansvarig och admin),
kommer raden "Fars eget intyg finns som kopia på hans sida." med `rabbit`, förälderns nummer.
Gränssnittet länkar dit i en ny flik, så att det inskrivna finns kvar. Som i resten av tabellen nämns bara kaniner och kullar som anroparen får läsa.

**Fel:** 403 för den som inte arbetar i postens genbank; 404 när posten inte finns eller dokumentet
inte hör till den; 429 vid för många anrop.

## Spara det intyget visar

### Rader som skiljer från registret (#617)

Vid `action: "pappersintyg"` tar `…/spara` två valfria fält: `compared`, de avskrivna raderna (`name`, `sex`,
`birth_date`, `color`, `eye_color`, `claw_color`, `belly_color`, `litter_size`, `litter_size6w`, `father`,
`farfar`, `farmor`, `mother`, `morfar`, `mormor`, alla som text), och `registry_kept`, ett objekt
`{rad: registrets värde}` för de rader där
handläggaren valde att Stamboken gäller, med det värde i `registry` som avstämningen visade henne. Ett okänt
nyckelnamn, ett `registry_kept` som inte är ett objekt eller ett värde av fel typ ger 400. Finns `compared`
räknas samma rader som i `…/avstamning` om, och varje rad med status `skiljer` som inte står i `registry_kept`
ger 409 (`Raden Farfar skiljer från Stamboken. Välj vad som gäller, eller fråga uppfödaren.`) utan att något
sparas. Står raden där men registrets värde nu är ett annat ger det 409 (`Stamboken har ändrats för Farfar
sedan du valde. Ladda om sidan.`). Nummerraderna (`paper_number`, `paper_certificate`) ingår inte. Står
`litter_size` bland de behållna raderna gäller Stambokens antal födda, och intygets antal födda används inte
vid sparandet. Saknas `compared` beter sig anropet som förut (ADR-0006). Händelsen `sparad` får
`registry_kept` som en lista med nycklarna till de rader som skilde och som handläggaren lät Stamboken gälla
för; nyckeln finns bara när listan inte är tom.

**Namnet efter pappret (#701).** `…/spara` och `…/provspara` tar också `registry_changed`:
`{"rabbit": <id ur avstämningens rad>, "name": "<värdet handläggaren såg, \"\" för inget>"}`, och på samma
sätt `eye_color`, `claw_color` och `belly_color`; minst ett av fälten. Då byter sparandet värdet till det i
`compared` (namnet 1–50 tecken, annars 400) med kommandot `EditDescription`, i samma transaktion som intyget,
och raden behöver inte stå i `registry_kept`. Vem som får är samma regel som på kaninens sida
(`User.can_edit`), inte handläggarens rätt genom posten: en genbankshjälpare utan egen rätt får 403 och inget
sparas. Är värdet i Stamboken ett annat än det sedda blir det 409. `…/avstamning` ger `may_change` och
`rabbit` på raderna för en kanin som finns. Har numret gått till en annan kanin sedan dess blir det 409, och
en rad i både `registry_kept` och `registry_changed` 400. Händelsen `sparad` får `name_to` (namnet före står
bara i kaninens historik: hela kön läser händelsen, också den andra genbankens). `…/forsaljningsbegaran`
ändrar aldrig något på kaninen.

**Färganteckning (#802), ögonfärg, klofärg och färg på buken (#729).** Fritext: stora bokstäver och mellanslag är ingen skillnad.
Har Stamboken inget värde skriver `…/spara` det i `compared` på kaninen utan att `registry_changed` behövs,
med samma kommando och behörighet. `compared_rabbit` (id ur radens `rabbit`) måste då, och när
`registry_kept` har ett svar (#809), vara den kanin som numret pekar ut, annars 409. Ett värde i `registry_kept` läses om när kaninen är låst (409 om det har ändrats); den som inte får ändra kaninen sparar intyget, och fältet lämnas tomt.
Ett tomt fält i `compared` tar aldrig bort något. Har någon annan fyllt i ett annat värde sedan avstämningen
blir det 409. Högst 100 tecken (400). Händelsen `sparad` får `texts_written`, en lista med nycklarna till de
fält som skrevs. Svaret har `written`: `{fält: [före, efter]}`, tomt när inget skrevs.

`…/forsaljningsbegaran` tar samma två fält och kontrollerar
dem mot kaninen som begäran gäller (den som `number` pekar ut, vare sig det är individnummer eller
intygsnummer), med samma 409; händelsen `forsaljning` får `registry_kept` på samma sätt.

**Vad som läggs till (#762).** För en kanin som finns får varje färganteckning, ögonfärg, klofärg eller bukfärg som
Stamboken saknar, och som anroparen får skriva, en kontroll med `adds: true`, till exempel "Ögonfärgen
läggs till: brun.". Samma ord står i `…/provspara`. Formuläret upprepar raderna under "När du sparar"
också innan allt är besvarat, efter en rad om vad som återstår. För en ny kanin säger `…/provspara`
allt som formuläret lägger på kaninen, läst från den provsparade kaninen: namn, kön, färg,
färganteckning, ögonfärg, klofärg, färg på buken och päls.

**Pappret är fel (#763).** `…/spara` och `…/provspara` tar också `paper_wrong`, en
lista med nycklar ur `registry_kept` där handläggaren har sagt att pappret är fel (annars 400).
Händelsen `sparad` får `paper_wrong`, `{rad: det pappret säger}`, aldrig Stambokens värde; en rad
som inte längre skiljer lämnas utanför. Intyget kan då inte märkas som kontrollerat. `…/provspara` säger raden i
`plan`: "Födelsedatum markeras som fel på intyget: där står 2020-01-01. Stamboken ändras inte."

**Ett svar per rad (#809).** Raderna i samma sparande kan ha olika svar: en rad i `registry_changed`, en
annan i `registry_kept` och en tredje också i `paper_wrong`. Formuläret frågar om varje rad för sig:

| Svar | Fält |
|---|---|
| Fotot lästes fel: på intyget står … (Stambokens uppgift) | `registry_kept` |
| Intyget är fel: rätt är … (Stambokens uppgift) | `registry_kept` och `paper_wrong` |
| Intyget stämmer: ändra i Stamboken | `registry_changed` (namnet och fritexterna, när raden har `may_change`) |
| Vet inte: fråga uppfödaren | inget. Spara är låst, och raden kommer med i frågan |

`compared` och `paper_wrong` har alltid det som står i radens ruta. För en kanin som finns fyller formuläret
rutan med det inlästa (eller det insändaren skrev, när formuläret är fyllt med det) om raden är `osaker` och
det lästa är något annat än radens `value`. Då skiljer raden och kommer med i frågan. Handläggaren rättar det
som är fel läst i samma ruta. Ett svar gäller kaninen (numret på pappret för en ny, kaninens id för en som finns)
och de två värden det gavs för, så ett ändrat värde eller en annan kanin frågar igen. Går det lästa inte att skriva i rutan, till exempel en färg utanför listan, är raden `osaker` och
låser inte. En siffra utan bokstav läses som genbankens. Köpt kanin fyller aldrig i en obekräftad läsning,
och en far- eller morförälder bara när numret går att läsa som det står, för där finns inget fält att rätta det i. En rad som handläggaren har svarat på i ett annat läge följer med dit, för samma
kanin. Medan en begäran väntar går svaren inte att ändra.
En far- eller morförälder får ett fält först när den skiljer.

En far- eller morförälder med tom ruta skiljer också (`skiljer`), när fotots eller insändarens förslag har den som
`avviker` mot just den kaninen i Stamboken och det lästa inte är registrets. Insändarens förslag räknas om, som på
sidan (#790). Köpt kanin skickar `buying` till `…/avstamning` och frågar inte om en tom ruta. Den behöver ett svar som de andra
raderna, men inte `paper_wrong`: utan värde vet ingen vad pappret säger (400). Går det lästa numret inte att tolka får
raden ett fält, och för en ny kanin fylls modern eller fadern inte i förrän numret är skrivet.

För en ny kanin (`ny_kanin`) frågas bara om far- och morföräldrar, och bara när modern eller fadern finns i
Stamboken (raden är `stammer`) med en annan förälder där (`skiljer` med `known: true`: Stamboken har en far- eller
morförälder där som användaren får se, också en makulerad utan `link`). En kanin som användaren inte får se svarar som
en som inte finns, så den frågas det inte om. Förslaget har då modern eller
fadern som `avviker` utan `registry`, och formuläret fyller i numret så att raden jämförs direkt. `compared`,
`registry_kept` och `paper_wrong` går med i `…/spara` och `…/provspara` också här, med samma 409 för en rad utan
svar. Modern och fadern tas ur registreringens egna fält eller den valda kullen, och 400 om `compared` säger något annat.
En förälder i kullen som användaren inte får se svarar som en som inte finns.
En kropp utan `compared` sparas som förut, men `paper_wrong` utan `compared`, eller med en rad som är tom där, är 400. Svaren är "intyget är fel", "fotot lästes fel" och "Vet inte".

**Ett felaktigt intyg läggs aldrig på kaninen (#870).** Skiljer en rad i `paper_wrong` fortfarande sparas kaninen, men
varken intygsnumret eller fotot läggs på den. Servern avgör det, också när en försäljning godkänns. En rad som bara
står i `registry_kept` (fotot lästes fel) hindrar inget.

**En försäljning säger aldrig att intyget är fel.** Är en rad fel i Köpt kanin sparas intyget först, med `pappersintyg`,
och sedan registreras försäljningen från samma dokument. `…/forsaljningsbegaran` med `paper_wrong` svarar annars 409.
Undantaget är ett foto av ett digitalt intyg, som aldrig sparas på kaninen: där står raderna bara i händelsen
`forsaljning`.

- **Ny kanin**: registreras utan intyg, med Stambokens föräldrar. Detsamma gäller när numret på intyget är fel, eller
  antalet födda eller levande (Jonas 2027-01-01): kaninen får Stambokens nummer och kullen behåller sina antal. Numret
  är fel när `resolution.expected_number` är ett annat än papprets, och står då som `paper_number` i händelsens
  `paper_wrong` utan att klienten skickar raden. Antalen skickas som andra rader, i `registry_kept` och `paper_wrong`.
  Står ett antal bara i `registry_kept` är fotot fel läst: kullens antal gäller och intyget sparas. Har kullens antal
  ändrats, eller blivit preliminärt, sedan raden visades blir det 409. Är antalet födda fel bekräftar intyget inte
  heller antalet levande. En kull som är rapporterad men inte registrerad (`pending_litter`) jämförs också. Var
  intygsnumret fel läst sparas samma foto igen med rätt intygsnummer, fast individnumret fortfarande är fel.
- **Kanin som finns**: ändringarna i `registry_changed` och tomma uppgifter som fylls i sparas. Intyget läggs inte in.
- **Köpt kanin** (`sale` i kroppen): kaninen och försäljningen registreras, intyget läggs inte in (Jonas 2026-12-31).
  Också `…/forsaljningsbegaran` och `…/overlat` tar en kanin utan intyg medan ärendet väntar på ett rättat. Så länge
  kaninen har varningen nedan går det bara från ett intyg som är sparat på den: annars 409, "Spara intyget först". Ett foto av ett digitalt intyg kan inte
  sparas på kaninen och behöver det inte. Godkänner säljaren en begäran som gjordes innan intyget sparades som fel
  registreras försäljningen, men fotot läggs inte på kaninen: det ligger kvar i ärendet och jämförs. På kaninens sida går en kanin utan intyg
  fortfarande bara att sälja utanför genbanken.

**Varningen på kaninen** är motsatsen till märkningen "Intyget kontrollerat". `GET /api/v2/individual/{nummer}` har
`paper_certificate_warning`, och alla som ser kaninen ser den:

| Värde | |
|---|---|
| `vantar` | ett ärende väntar på ett rättat intyg |
| `kontrolleras` | det rättade intyget är jämfört och sparat i inkorgen, men kopian är inte markerad som kontrollerad |
| `fel` | fotot avfärdades, eller ärendet stängdes, utan rättat intyg |
| `null` | annars: kaninen har ett digitalt intyg eller ett kontrollerat pappersintyg |

Ett intygsnummer som någon skriver in för hand tar inte bort varningen. Sparas ett intyg som fel efter att en tidigare
kopia kontrollerades gäller varningen, och märkningen "Intyget kontrollerat" försvinner tills en kopia kontrolleras igen.

Varningen står i tabellen `inbox_wrong_certificate` (migration 90), en rad per felaktigt foto. Bara
`app/utils/wrong_certificate.py` skriver i den, och där står reglerna. Raden är öppen tills kopian av ett rättat intyg
är kontrollerad. En kanin med pappersintyg får aldrig ett digitalt, vare sig pappret är rätt eller fel (`has_paper`,
Jonas 2027-01-01, #919): `…/certificates/issue` och `…/update` svarar 400, och en rättad registrering 409. Medan kaninen
saknar intyg för att pappret är fel är `certificate_blocked` `"paper"`, och sidan visar ingen knapp. En kanin som redan
hade ett digitalt intyg när pappret sparades som fel behåller det och kan få det uppdaterat. Rader från före spärren kan
ha slutat med ett digitalt intyg (`ended_how` `"digitalt"`). Ångras registreringen tas den bort.
Avfärda, stängt ärende och gallring ändrar den inte. Uppfödaren får också knappen Ladda upp intyg så länge kaninen är kvar. Är den såld får den som har kaninen
knappen, när brevet om vad som ska rättas har gått (#879). Ett foto därifrån läggs i ärendet som väntar (#878, se `…/flytta-svar`).

Dokumentet är då `sparad` med `paper_waits` tills ett rättat intyg är inlagt eller fotot avfärdat, och ärendet kan inte
stängas som klart dessförinnan. `…/maskning` svarar 409. `paper_waits` räknas om varje gång ärendet läses:

| Fält | |
|---|---|
| `event` | sparningen som sa att intyget är fel. Skickas som `seen_wrong`, se nedan |
| `rows` | raderna som sparades som fel och fortfarande skiljer, som i `…/avstamning`. `paper_number` finns med när Stambokens nummer valdes före papprets |
| `says` | vad intyget säger på de raderna |
| `on_paper` | numren och raderna som intyget jämfördes med, också de som stämde. Formuläret börjar där nästa gång |
| `settled` | varje rad som var fel stämmer nu, alltså har Stamboken rättats |
| `holder` | besättningen som mejlet går till: uppfödarens för en kanin som registrerades eller såldes här, eller registrerades i ett annat ärende från ett felaktigt intyg, också när den är såld |
| `holder_mail`, `sold` | om uppfödaren kan få mejl, och vem som har en såld kanin, se [Breven när kaninen är såld](#breven-när-kaninen-är-såld) |
| `got` | `{"number", "digital"}` när kaninen har fått ett digitalt intyg, eller ett rättat från ett annat ärende, sedan sparningen, annars `null`. Fotot kan då avfärdas. Ett nummer som skrevs in för hand räknas inte |

Den som inte arbetar med ärendet, eller inte får se kaninen, får bara `event` och tomma värden.

Dokumentet sparas en gång till, eller avfärdas, bara med `seen_wrong` = `paper_waits.event`. En flik från före den
senaste sparningen, eller från före Ångra, får 409. `…/spara` svarar också 409 när uppfödaren har ombetts rätta intyget
sedan sidan laddades (`seen_new_paper_asked`), för en kanin som finns som för en ny.

Nästa intyg på kaninen prövas mot det förra så länge raden i tabellen är öppen, också när det är ett nytt foto och
när det förra är avfärdat eller ärendet stängt. Varje rad som var fel måste vara ifylld i
`compared` (annars 400) och gå att jämföra med Stamboken (annars 409). `…/avstamning` har raderna i `wrong_before`, och
där jämför formuläret det som lästes på fotot, inte registrets nummer ett tecken bort. En far- eller morförälder i
`wrong_before` har alltid ett fält, också när fotot inte gick att läsa. Spara är låst tills det är ifyllt. `…/spara` och `…/provspara` tar raderna
formuläret såg i `seen_wrong_before`: har en rad tillkommit sedan jämförelsen svarar de 409.

**Intygsnumret ändras aldrig** (Jonas 2026-12-31): det är samma papper som rättas. Har det nya fotot ett annat nummer än
det felaktiga intyget säger `…/avstamning` det i `checks`, och `…/spara` och `…/provspara` nekar med 409 tills numret är
rättat. Det gäller också när det felaktiga fotot är avfärdat, ärendet stängt eller originalet gallrat. Är originalet
borta rättas en kopia med samma nummer: genbanksansvarigs blad, uppfödarens blad eller ett sparat foto. Hade kaninen ett
intyg när det felaktiga sparades godtas också det numret.

Var det numret på det felaktiga intyget som var fel läst sparas det dokumentet en gång till med rätt nummer. Är det
avfärdat klickar handläggaren Ångra avfärda först, också när kaninen är såld, och är ärendet stängt öppnar
genbanksansvarig det. Är originalet gallrat går det bara att spara som fel igen: som rättat ger det 409, eftersom ingen
kan se fotot. Det gäller varje intyg, också vid första sparningen. Har ett annat foto av
kaninen samma felläsning rättas numret där också. Ett foto som har sparats som rättat
är det även om ett senare foto avfärdas.

Så länge raden är öppen, också efter Avfärda och stängt ärende:

- **Andra kaniner** får inte det numret (`620801 A` är samma nummer som `620801a`, överallt i API:t). Den som får läsa
  kaninen får veta vilken det är och att genbanksansvarig rättar en felläsning. Andra får samma svar som för ett nummer
  som används. Nummerkontrollens konflikt har då `to_correct`.
- **Kaninen** får inget annat nummer för hand: `PATCH /api/individual/{nummer}` svarar 409. Numret den hade före felet
  går att skriva in, och numret på det rättade fotot när ett sådant är sparat.
- **Rätta registreringen** svarar 409 för en kanin utan intyg, eftersom rättelsen skriver intygsnumret.
- **Mejlet om rättelse** (`new_paper_for`) utan `paper_letter` går till besättningen kaninen föddes i, och ingen
  annan: en annan `herd` ger 409. Breven till den som har en såld kanin står under
  [Breven när kaninen är såld](#breven-när-kaninen-är-såld). Är dokumentet sparat på en kanin är det den som gäller, annars kaninen vars sida
  fotot kom från, annars `held_rabbit`, som krävs (400) när tolkningen har hittat kaninen i Stamboken.
- **Märkningen** "Stämmer med Stamboken" kräver en jämförelse gjord efter att intyget senast sparades som fel, i vilket
  ärende som helst: `seen_correction` är då den sparningen, och ett äldre värde ger 409.
- **Kullistans ångra** (`…/unpromote`) svarar 409 `certificate_issued`. Ångra registreringen från ärendet.

Bara medan ärendet väntar går kaninen att sälja utan intyg, och bara då räknas den inte som en möjlig dubblett när ett
syskon registreras.

Mejlet till uppfödaren skrivs efter Spara. Det säger vad intyget och Stamboken har och ber uppfödaren
kontrollera hela intyget, rätta samma papper och skicka ett nytt foto. En ruta som ingen har läst på pappret nämns inte. Kan det vara fel far eller mor (`advice.kind` är `foralder`, #869) varnar rutan vid Spara, och mejlet frågar
vem det är. Skiljer flera rader av olika skäl står båda delarna i samma mejl. Av intyget citerar mejlet bara det
handläggaren har svarat för.

Svarets foto blir ett nytt dokument i samma ärende och jämförs för sig. Det sparas på samma kanin (`pappersintyg`), och de
felaktiga dokumenten för kaninen i ärendet blir då klara. Är det Stamboken som är fel rättas den först, och sedan
sparas samma dokument en gång till med `pappersintyg`.

#### Fler ungar än efter 6 veckor

Ett första intyg får inte ge kullen fler levande än `litter_size6w`. Har kullistan fler levande ungar markerar
sparandet de som är för många som döda, i samma transaktion (#931, `app/utils/roster_deaths.py`). Det gäller `…/spara`
här och på samma sätt `POST /api/v2/individual`, kullistans `…/promote`, årsrapportens registrering (inloggad
och via länken) och `POST /api/v2/certificates/issue/…`. Gamla appen och Rätta registreringen skickar inte fältet och
nekas som förut.

- **Tomma rader** (inget namn, kön, färg eller anteckning, `fate` `undecided` och ingen annons) går inte att skilja
  åt. Räcker de tas de sista av dem. Annars väljer handläggaren bland alla levande oregistrerade rader. Raden kaninen
  själv tar markeras aldrig.
- **`mark_dead` i svaret:** `{"litter": 812, "count": 1, "alive": 4, "rows": null, "text": "1 unge i kullistan …"}`.
  `litter` är kullens id. `rows` är `[{id, name, text}]` när någon ska väljas; texten säger att ungen har en anteckning
  men inte vad den säger. Det står i `…/provspara`, och på det nekade sparandet: 422 `roster_alive_exceeds_6w`, för
  `pappersintyg` och det digitala intyget 400 med samma nyckel i `detail`, som förut.
- **`mark_dead` i kroppen:** `{litter, count, alive, rows?: [id]}`, det formuläret visade och det som valdes. Gäller det
  en annan kull, eller stämmer det inte längre, svarar sparandet 409 `mark_dead_changed` med det som gäller nu. En vald
  unge byts aldrig mot en tom rad. Utan fältet nekas sparandet, så en gammal flik markerar inget.
- **Är de registrerade ensamma för många** finns inget att markera: 422 som förut, med `must_mark_dead`.
- **Ångra registreringen** ger raderna det öde de hade. En rad vars öde uppfödaren har ändrat sedan dess lämnas. Är
  ungen registrerad sedan dess får raden det öde den hade före markeringen när också den registreringen ångras. Flyttar
  Rätta registreringen kaninen från en död rad till en annan rad i kullen tas markeringen tillbaka direkt.
  Kommandologgen har `MarkKitsDead` och `UnmarkKitsDead`, och inkorgens händelse `sparad` har antalet i `marked_dead`.
- **Uppfödaren får veta det** när `…/spara` har markerat ungar: mejlet `inlasning.dod_unge`, se [Mejl](#mejl). Saknas
  e-postadressen i matrikeln har `sparad` besättningen i `breeder_unreached`, och formuläret säger det till
  handläggaren. De andra vägarna mejlar inget: där har medlemmen själv sett vad som markeras.

#### Breven när kaninen är såld

Köparen har originalet och uppfödaren vet vad som är rätt (#879). `paper_waits` har då `sold`:
`{"herd": "G2", "outside": false, "mail": true}`, besättningen som har kaninen och om dess innehavare har en
e-postadress i matrikeln. Har uppfödaren kaninen är `sold` `null`. Är den såld utanför föreningen är `outside` `true`
och `herd` besättningen som sålde den senast. `holder_mail` säger om uppfödaren kan få mejl. Breven går genom
`…/fraga-besattning` med `new_paper_for`:

| `paper_letter` | Till | Ärendet |
|---|---|---|
| utelämnat | uppfödaren: vad är rätt? | väntar på uppfödaren |
| `vanta` | den som har kaninen: vänta med att rätta | oförändrat |
| `ratta` | den som har kaninen: det här ska ändras | väntar på den som har kaninen |
| `klart` | den som har kaninen: intyget var rätt | oförändrat |

`vanta`, `ratta` och `klart` till en annan besättning än den som har kaninen ger 409. `vanta` och `ratta` kräver
`seen_paper`: `{"event": <paper_waits.event>, "rows": {"farfar": <rows.farfar.registry>}}`, alltså det brevet skrevs
från. Har något ändrats sedan dess, eller har kaninen fått ett annat intyg, ger det 409, så att en gammal flik inte ber
någon rätta till fel värde. Brevet till uppfödaren prövas likadant när fältet finns. `klart` ger 409 så länge intyget är
fel. När mejlet ska gå prövas samma sak igen, och att besättningen har kaninen och inte har fått ett senare brev. `klart` går också efter att ärendet har stängts.

`ratta` börjar en ny väntan när ärendet bara väntar på svar om samma kanins intyg: nu är det köparens tur. Har kaninen
sålts igen räknas bara brev till den som har den nu. Ett eget mejl med ärendenumret från en besättning som ärendet
inte väntar på, till exempel en köpare som bara har fått `vanta`, avslutar inte väntan. `seen_paper` sparas på händelsen,
och gränssnittet räknar uppfödarens svar bara för de rader som frågan gällde.

Dokumentet har `holder_told`, `{"herd", "letter", "at", "mail"}`, det senaste brevet till den som har kaninen nu. Det
saknas när inget har gått, eller när mejlet studsade.

Breven om en såld kanin får ingen del av fotot (400), som kan visa den andra partens
uppgifter, och de nämner inte den andra. Mejlen om ett felaktigt intyg har ämnesraden
"Om ett pappersintyg i Stamboken (ärende 12)" och bara handläggarens text, utan mallens hälsning. Det gäller också en fråga till en besättning som själv börjar med
"Hej!", till exempel formulärets förslag före Spara.

Utan e-post i matrikeln ringer handläggaren eller postar brevet (#850). `"by_hand": true` sparar händelsen utan att
något mejl köas, och ärendet väntar som efter ett mejl. Webbläsaren skriver ut brevet: telefonnumret eller adressen
som handläggaren skriver på det skickas inte till API:t.

`"original_gone": true` i `…/spara` säger att originalet är borta och att fotot visar en rättad kopia med samma nummer.
Det sparas på händelsen `sparad`, och bara när det rättade intyget sparas.

På kaninens sida är `paper_certificate_told` `true` när den som har kaninen nu har fått brevet `ratta` och mejlet inte studsade. Då står där vad
köparen ska göra, med knappen Ladda upp intyg.

Registreringen kan ångras medan ärendet väntar. Kaninen får inget digitalt intyg under tiden (#919). Ladda upp intyg (#532) finns där för en kanin som har ett pappersintyg, eller som har ett
felaktigt som ska rättas.

Ett nummer ett tecken från registrets blir `härlett` med registrets nummer som `value`. För en ny kanin jämför formuläret
ändå numret som lästes, så att handläggaren svarar på om fotot lästes fel eller intyget är fel. En far- eller morförälder
har det i `number`, som förslaget tolkade det ("G9012 20 15" är G9012-2015). Går det inte att läsa som ett nummer utan att
gissa en bokstav eller siffra saknas `number`, och `value` jämförs. Töms fältet skiljer raden fortfarande. För en kanin
som finns gäller `value`, utom på rader i `wrong_before`.

Mejlet skickas med `new_paper_for`, dokumentets id, som sparas på händelsen `fraga`. Dokumentet har sedan
`new_paper_asked`, händelsens id (annars `null`). En ny kanin sparas ur dokumentet bara med samma id i
`seen_new_paper_asked`, i `…/spara` och `…/provspara`; annars 409. En flik från före mejlet kan alltså inte spara med ett
äldre svar. Formuläret glömmer svaret att fotot lästes fel när `new_paper_asked` ändras, så handläggaren svarar igen.

Mejlen, frågan, planen och sparandet läser samma rad: värdet, namnet och varifrån det kommer. Ett öppet mejl följer
raderna. Har handläggaren skrivit i det frågar formuläret innan texten byts ut, och det går inte att skicka innan dess.
"Använd insändarens uppgifter" ersätter handläggarens nummer bara när insändaren har skrivit ett nummer på den raden.
Är nummerrutan tom för en ny kanin väljer handläggaren numret före mejlet, om inte fotot och insändaren har samma.
En behållen text går till det nya numrets besättning. Har handläggaren själv valt en annan mottagare visas båda och hen
väljer igen, och en bifogad del av fotot tas bort. En jämförelse gäller bara för exakt det som skickades in, med far-
och morföräldrarna och läget Köpt kanin: mejlet går inte att skicka medan raderna jämförs eller när jämförelsen har
misslyckats. Under raderna står då att jämförelsen misslyckades, med knappen Försök igen (#812), och i Köpt kanin är
försäljningen låst till dess. Har handläggaren skrivit i det går det inte att spara förrän det är skickat eller avbrutet, och Hoppa över
frågar innan texten tas bort.

Båda mejlen går genom `…/fraga-besattning`. Frågan går till besättningen i kaninens nummer. Mejlet om att pappret
behöver rättas går till `holder`, kaninens uppfödare, och för en ny kanin till besättningen i numret på pappret. Ett svar med ett
nytt foto blir ett nytt dokument i samma ärende, se
[Svara avsändaren och fråga uppfödaren](#svara-avsändaren-och-fråga-uppfödaren).

`…/avstamning` svarar också med `holder`, besättningen som den jämförda kaninen föddes i (i Köpt kanin den som har
kaninen), `"sold": true` när kaninen är såld (formuläret har då inget mejl om pappret: breven skrivs efter Spara), och raden
`birth_date` med `tip` när året i numret ("Numret börjar med 22, så kaninen är född 2022.") inte är det
inskrivna. Tipset ges bara för ett nummer i formen besättning-ÅÅ, kullnummer och plats, med ett år
till och med i år, och inte när kaninens kull i Stamboken har ett annat år.

### `POST /api/v2/inkorg/{id}/dokument/{dok}/provspara`

Vad `…/spara` skulle skriva, i ord, så att handläggaren ser det före klicket (Jonas 2026-11-30: "vad är
det som kommer hända när jag trycker på vidare"). Kroppen är densamma som till `…/spara`. Sparandet körs
med samma kod och samma kontroller, läses av och rullas sedan tillbaka. Inget sparas, och ingen cache
byggs om.

```json
{
  "plan": [
    "Kaninen registreras som G1-2512 med pappersintyg 1234.",
    "En ny kull skapas, kull 1 år 2025 i G1: far G2-1711, mor G1-1911, född 2025-05-10. Parningsdatum blir 2025-04-09.",
    "Kullen har sedan 5 födda och 4 levande efter 6 veckor.",
    "Efter Spara visas fotot igen: dölj säljare och köpare och bekräfta maskningen, så läggs en kopia av intyget på kaninens sida. Visar intyget en försäljning registrerar du den också där."
  ],
  "refused": false
}
```

- **`ny_kanin`:**
  - vilket nummer och intyg kaninen får;
  - om individnumret på pappret är inskrivet för hand, alltså varken det bildtolkningen läste eller det insändaren skrev: `Numret G1-2511 är
    inskrivet för hand. Kontrollera det mot intyget.`, och med en tolkning att den inte läste något (#602). Läste den ett
    annat nummer står det `Bildtolkningen läste G1-2521, inte G1-2511. Kontrollera numret mot intyget.`. Stambokens nummer som valts i nummerrutan räknas inte;
  - om den läggs i en kull som finns, eller om en ny kull skapas, med besättning, kullnummer och
    parningsdatum;
  - kullens antal efter sparandet;
  - med `sale`: `Försäljningen till G1 registreras med datum 2025-08-01.`
- **`pappersintyg`:** om kaninen får intyget, om det ersätter ett digitalt eller ett annat pappersintyg,
  eller om inget ändras och fotot bara kopplas.
- **Avvisar sparandet** är `refused` `true` och `plan` tom, och `problem` är sparandets eget besked
  (`title`, `detail`). Gränssnittet skriver det som det skriver Spara-felet, också en regelnyckel som
  `certificate_quota_exceeded`. Det gäller också åtkomst (sparandets 403) och en post som inte finns
  (404).
- **Nummerkonflikt:** vid `number_conflict` för `ny_kanin` har `plan` en rad om att rutan för olika
  individnummer öppnas. För `pappersintyg` öppnas ingen ruta, och svaret är ett avslag som ovan.
- **`busy`** är `true` när provet fick vänta mer än 2 sekunder på ett lås, alltså när någon annan skriver
  i samma besättning just då. Inget visas förrän handläggaren ändrar något.

- **`mark_dead`** (#931): kullistan har fler levande ungar än kullens antal efter 6 veckor, så sparandet markerar de
  som är för många som döda. Se [Fler ungar än efter 6 veckor](#fler-ungar-än-efter-6-veckor).

Anropet tar samma lås som sparandet och förbrukar id:n i databasen. Ett intygsnummer som redan finns
loggas som vid sparandet. Gränssnittet frågar bara när inget obligatoriskt fält saknas och handläggaren
har ärendet, och aldrig medan ett sparande pågår. Planen är en ögonblicksbild: sparandet prövar allt
igen.

**Fel:** 403 för den som inte arbetar i kön, och 429 vid för många anrop.

### `POST /api/v2/inkorg/{id}/dokument/{dok}/spara`

**Vem:** handläggaren, med posten i läget `tagen`, posten utan `ref_type` och dokumentet av typen
`intyg`, inte sparat än. Rätten att skriva prövas som i [Roller](#roller).

Två sorters anrop, valda med `action`.

#### `"action": "ny_kanin"`: en ny kanin

Registrerar kaninen precis som `POST /api/v2/individual` gör (samma regler och felsvar), alltid
med pappersintyg. Kullen anges med föräldrarna och födelsedatumet; finns den inte skapas den.

Kön kräver mer än `POST /api/v2/individual`: färg, kön och båda antalen ska också finnas, som i
"Registrera kanin" (Jonas beslut 2026-11-27). Går intyget inte att läsa letar handläggaren fram
uppgifterna innan kaninen sparas; ingen kanin sparas med tomma obligatoriska fält. Formuläret
låter inte handläggaren klicka Spara förrän allt är ifyllt.

```json
{
  "action": "ny_kanin",
  "mother": "G1-1911",
  "father": "G2-1711",
  "birth_date": "2025-05-10",
  "litter_size": 5,
  "litter_size6w": 4,
  "paper_number": "G1-2511",
  "paper_certificate": "123456",
  "name": "Stina",
  "sex": "female",
  "color": "viltgrå"
}
```

Vad på intyget som hör till vilket fält:

| På intyget | Fält |
|---|---|
| Kaninens nummer (individnumret) | `paper_number`, krävs, till exempel `G1-2511` |
| Intygsnummer | `paper_certificate`, krävs, högst 20 tecken |
| Namn | `name`, högst 50 tecken |
| Kön | `sex`, krävs: `female`, `male` eller `null` för okänt (nyckeln måste finnas) |
| Födelsedatum | `birth_date`, krävs om `breeding_id` saknas |
| Färg | `color`, krävs: färgens namn som det står i färglistan för genbanken kaninen registreras i (kullens besättning) |
| Kullstorlek (antal födda) | `litter_size`, krävs, minst 1; för en kull som finns lika med kullens |
| Antal levande vid 6 veckor | `litter_size6w`, krävs, minst 1 och högst `litter_size` |
| Mor: nummer | `mother`, krävs om `breeding_id` saknas: en registrerad kanin |
| Far: nummer | `father`, som `mother`; samma genbank som modern |
| Mor och far: namn och färg; far- och morföräldrarna (nummer, namn och färg) | skickas inte. De följer av mor och far i registret. Visa registrets uppgifter bredvid fotot så att handläggaren kan jämföra. |

Valfria fält i övrigt: `breeding_id` (en känd kull, i stället för `mother`, `father` och
`birth_date`), `breed_date` (parningsdatum; standard 31 dagar före födseln), `position` (platsen i
kullen), `color_note`, `eye_color`, `claw_color`, `belly_color` (de tre sista har fält i formuläret, #729; tolkningen
läser dem inte), `hair_notes`, `rex` (boolean, standard false) och `resolution`.

Kullen skapas i moderns besättning, och kaninen föds där. Kaninen måste vara minst 42 dagar.

**Försäljningen med kaninen (#602).** Har köparen skickat in intyget, står kaninen efter sparandet i
uppfödarens besättning. Med `"sale": {"date": "2025-08-01", "buyer": "G1"}` registreras försäljningen till
postens besättning i samma anrop, med samma regler som `…/overlat` och utan köparens kontaktuppgifter.
Besättningen väljs av servern; `buyer` är den som formuläret visade, och är det inte längre postens svarar
servern 409 "Ärendets besättning har ändrats. Ladda om sidan." Avvisas försäljningen sparas ingenting, inte
heller kaninen: 400 med `field: "sale"` (datum som saknas eller är fel, `buyer` som saknas, en post utan besättning, en post där intyget inte ger en försäljning, alltså
en post med `ref_type` eller en årsblankett, eller försäljningens egna regler, till exempel tidigast 43 dagar
efter födseln). Posten får händelserna `sparad` med `ny_kanin` och `overlatelse`, och `missing_proof` som vid
`…/overlat`. Eftersom kaninen då är såld går registreringen inte att ångra eller rätta från dokumentet
("Kaninen är såld. Registreringen kan inte ångras."): "När du sparar" visar allt före klicket.
Formuläret visar fältet Säljdatum när numrets besättning inte är postens. Datumet som bildtolkningen läste
fylls inte i av sig självt, utan knappen "Använd datumet på fotot: …" fyller i det. Läste den inget datum står
"Står inget säljdatum på intyget? Fråga uppfödaren och den som skickade in innan du sparar." Spara heter då
"Spara kaninen och försäljningen". En kanin vars uppfödarbesättning (`origin_herd`) är postens är aldrig köpt,
också när den saknar en rad för födseln.

**Svar 201:** svaret från `POST /api/v2/individual` och dessutom posten och dokumentet:

```json
{
  "individual": { "…": "kaninen, som GET /api/v2/individual/{nummer}" },
  "certificate": "123456",
  "certificate_error": null,
  "breeding": {"id": 88, "litter_number": 1, "created": true},
  "item": { "…": "posten i listform" },
  "document": { "…": "dokumentet, status sparad" }
}
```

**Fel:** som `POST /api/v2/individual`, bland annat:

| Status | När |
|---|---|
| 400 | `Välj färg.`, `Välj kön: hona, hane eller okänt.`, `Ange antal födda (minst 1).`, `Ange antal levande vid 6 veckor (minst 1).`, `Antal levande vid 6 veckor kan inte vara fler än antal födda.`, och efter registreringens egna kontroller `Välj en färg ur genbankens lista.` (färgen finns inte i listan för genbanken kaninen registreras i) `Kullen har N födda i Stamboken.` (en kull som finns har ett annat antal födda än pappret, och raden står inte i `registry_kept`; har den inget tar den pappersintygets), `Kullen har redan N kaniner i Stamboken.` (pappersintygets antal födda rymmer inte kullens kaniner och den nya) och `Kullen har N levande efter 6 veckor i Stamboken.` (kullens bekräftade antal är ett annat än papprets; ett preliminärt ersätts av papprets) (med `field`, inget sparas); `Välj mor och far bland registrerade kaniner.` (en unge utan föräldrar), ett datum, en kullstorlek eller ett individnummer som saknas eller är fel |
| 403 | anroparen får inte registrera i moderns besättning (`Modern finns inte i en besättning där du får registrera kaniner.` eller `Åtkomst nekad`) |
| 409, `title: "number_conflict"` | pappersintygets individnummer stämmer inte med det Stamboken ger. Svaret har kontrollens fält: `stamboken_number`, `paper_number`, `check_status`, `conflicts`, `choices`, `actions`. Inget sparas. Visa skillnaden; väljer handläggaren Stambokens nummer, skicka samma anrop med `"resolution": {"expected_number": "<stamboken_number>", "choice": "use_stamboken_number"}`. Kaninen sparas då utan intyget, som väntar på ett rättat (ovan). Stämmer pappret, lämna posten till genbanksansvarig. |
| 409, `title: "litter_order_conflict"` | kullen är född före en kull som redan har kullnummer det året |
| 409, `title: "Conflict"` | intygsnumret används redan |
| 422, `title: "too_young"` | kaninen är yngre än 42 dagar |

`POST /api/v2/individual/number-check` och `GET /api/v2/individual/suggest-number` prövar ägarens
och genbanksansvarigs rätt, inte hjälparens. En hjälpare får därför kontrollen genom 409-svaret från `…/spara`.

#### `"action": "pappersintyg"`: pappersintyget på en kanin som finns

```json
{"action": "pappersintyg", "individual": "G1-2511", "paper_certificate": "123456", "paper_number": "G1-2511"}
```

`individual` är kaninens nummer i Stamboken, `paper_number` numret som står på intyget. En
hjälpare får bara sätta intyget på en kanin som saknar intyg.

**Ett foto av intyget kaninen redan har.** Har kaninen redan just det intygsnumret skrivs ingenting i
registret: dokumentet kopplas till kaninen, så att kopian kan läggas på den med
[maskningen](#maskning-och-kopian-på-kaninen). Det gäller de flesta kaniner från det gamla registret.
Också en hjälpare får koppla, för en kanin i en genbank där hen är hjälpare och inte i GX1/MX1
(Jonas 2026-11-26), liksom genbanksansvarig och admin. `paper_number` måste vara kaninens nummer.
Händelsen `sparad` loggas som vid andra sparanden, men ingen rad i `inbox_operation`, eftersom inget
skrevs.

**Svar 200:** `{"individual": <kaninen>, "item": <post>, "document": <dokument>}`.

**Fel:** 400 utan intygsnummer eller individnummer, eller när intygsnumret redan finns
(`Individual certificate already exists`); 403 när anroparen inte får ändra kaninen eller kaninen
redan har ett annat intyg och anroparen inte är genbanksansvarig eller admin, och när en kanin med
just det intyget ligger utanför anroparens genbanker; 404 när kaninen inte finns;
409 när kaninen redan har ett intyg (just det, ett annat eller ett digitalt) men `paper_number` inte
är exakt kaninens nummer (inget sparas eller kopplas);
409 `number_conflict` när `paper_number` inte är kaninens nummer i Stamboken (eller finns på en annan
kanin), med samma fält som ovan. `resolution` läses inte här: kaninens nummer är redan satt och
pappret kan inte rätta det, så ett intyg med ett annat nummer lämnar handläggaren till
genbanksansvarig (`hos_genbanksansvarig`).

**För båda:** 409 när posten inte är anroparens, inte är `tagen`, har `ref_type`, eller
dokumentet inte är ett osparat intyg, och när dokumentet redan gäller en annan kanin (se nedan);
400 för okänd `action`.

**Ett dokument, en kanin.** Det första som sparas genom ett dokument (en ny kanin, ett
pappersintyg eller en försäljning) binder dokumentet till den kaninen, och det gör också en
försäljningsbegäran från dokumentet som väntar eller är godkänd. Ett avslag eller en återtagen begäran
släpper bindningen. Säljaren (eller genbanksansvarig efter eskaleringen) avslår, och köparen eller postens
handläggare tar tillbaka (`…/dra-tillbaka`, nedan). Medan begäran väntar går en försäljning genom dokumentet (`…/overlat`) bara till begärans köpare,
och den godkänner begäran när Min besättning listar den (eller posten öppnas medan den väntar). Allt som sparas genom det
sedan måste gälla samma kanin (409 `Dokumentet gäller G1-2111. …`), och ett dokument bär högst en
registrering och en försäljning. Är en kanin såld genom dokumentet kan en ny kanin inte sparas från
det. Efter sparandet har dokumentet
`status: "sparad"`. Det blir klart först när maskningen är bekräftad.

## Registrera en försäljning

### `GET /api/v2/inkorg/{id}/kanin/{nummer}/forsaljningar`

Kaninens aktiva flyttar (`TRANSFER`, `CORRECTION`), för panelen: visar beviset en försäljning som redan
är registrerad, och har den köparen? `buyer` är `present`, `none` eller `removed` (köparen raderad eller
gallrad: panelen frågar inte efter den igen), aldrig namn eller ort. För den som
arbetar i kön och får läsa kaninen; 404 annars.

```json
{"sales": [{"herd": "GX1", "date": "2026-10-03", "kind": "TRANSFER", "buyer": "present"}]}
```

`buyer` är också `member` när köparen är en medlem utan besättning i genbanken (#507).

### `GET /api/v2/kopare/medlem`

Hittar medlemmen som köper en kanin utan besättning i genbanken (#507). Varje uppslag loggas i `audit_log`
(`kopare_medlem_uppslag`, träffarnas `member_id`, aldrig sökorden). Bara aktiva personer i aktiva medlemskap.

- Den som läser matrikeln: `?search=` med samma ordsökning som medlemslistan. Svaret har `member_id`, `name`,
  `first_name`, `last_name`, `member_number` och `herds`.
- Alla andra inloggade: `?nummer=<medlemsnummer>&efternamn=<text>`, exakt efternamn (trimmat, skiftlägesokänsligt),
  högst 30 uppslag per timme och användare (den som arbetar i kön är undantagen). Svaret har bara `member_id`, `name` ("Förnamn E.") och `herds`. Två personer i samma hushåll kan matcha; användaren
  väljer. Ingen träff: 404. `?search=` ger 403.
- `?genebank=<id>` begränsar `herds` till den genbanken; `herds` är medlemskapets aktiva besättningar
  (`{"genebank_id", "herd"}`), så svaret säger direkt om medlemmen har besättning i kaninens genbank.

En försäljning till en medlem visas i kaninens historik som `"buyer": {"member": true, "name": "Förnamn Efternamn"}`
för den som läser matrikeln och för medlemskapets egna konton, annars `"name": null`.

### `GET` och `POST /api/v2/kopta-kaniner`

Kaniner som en medlem har köpt och som väntar i GX1/MX1 tills medlemmens besättning tar emot dem (#507). Inloggad
användare. En kanin räknas när dess senaste aktiva rad är en försäljning till GX1/MX1 med `buyer_member`, köparen är en
aktiv person i ett aktivt medlemskap som användaren själv är aktiv i (familjemedlemmar räknas), och medlemskapet har en
aktiv besättning i kaninens genbank. Kaniner utan besättning i genbanken ingår inte, och inte heller kaniner utan
intyg (de får bara finnas utanför genbanken), döda kaniner eller ogiltigförklarade.

`GET` svarar:

```json
{"rabbits": [{"number": "G1-2111", "name": "Pelle", "genebank": "Gotland", "bought_on": "2026-12-07",
              "herd": "G2", "move_date": "2026-12-10"}]}
```

`POST {"individuals": ["G1-2111", ...]}` flyttar kaninerna till `herd` som en `TRANSFER`, alla eller ingen. En kanin som
inte finns i användarens lista ger 409. `move_date` är besättningens `start_date`, dock aldrig före köpdagen och aldrig
efter dagens datum (Europe/Stockholm). Saknas `start_date`, eller är besättningens årsrapport inlämnad för det år som
datumet hamnar i, är datumet dagens. Svaret är `{"moved": [...]}` med samma objekt som `GET`. Behörigheten är rollen
`buyer_member` i policytabellen: bara `TransferIndividual` från GX1/MX1, och bara till medlemskapets egen besättning.

### Ångra eller rätta en registrering från ett dokument

Handläggaren som registrerade kaninen från dokumentet kan ångra eller rätta den inom sju dagar om
handläggaren fortfarande har ärendet. Ett stängt ärende öppnas hos samma handläggare. Ett avslag
rullar tillbaka också återöppningen. De vanliga spärrarna för registreringen gäller.

På ärendets detaljsida har dokumentet då fältet `registration` med `individual_id` och `values`.
Skicka id:t från den sidan även om en ny kanin sedan har fått samma nummer. Följande tre
POST-anrop finns under `/api/inkorg/{id}/dokument/{dok}` och `/api/v2/inkorg/{id}/dokument/{dok}`.

| Anrop | Skicka | Resultat |
|---|---|---|
| `angra` | `individual_id`, visat `number`, eventuellt `reason` | Kaninen och dess plats släpps. Den maskade kopian tas bort från dokumentet och originalet kan sparas om. Svaret innehåller `number`, `litter_deleted`, `kept`, `item` och `document`. |
| `ratta` | `individual_id`, `shown` (de värden formuläret visade), `values` (de rättade uppgifterna), eventuellt `reason` | Rättar samma kanin. Antal födda och levande vid sex veckor på pappret ska stämma med målkullen. Svaret innehåller registreringen, `item` och `document`. Ärendet stängs när alla dokument är klara. |
| `provratta` | Samma som `ratta` | Samma kontroll och svarskuvert som vid provsparande. Alla skrivningar rullas tillbaka. |

Ångras registreringen, från ärendet eller från kaninens sida (#803), släpps alla intygsdokument som
pekar på kaninen i poster utan `ref_type`: `individual`, `done_at`, kopian, kontrollen, de sparade
numren och en makulerad försäljnings `herd_tracking_id` tas bort, och dokumentet går att spara om från originalet. Ett ärende i läget `klar` öppnas då
(`tagen`, eller `ny` utan handläggare), och handläggaren får notisen `registrering_angrad` när någon
annan ångrade. Skräp, dubbletter och övriga lägen ändras inte. En handläggare som inte längre får
arbeta med posten tas bort när ärendet öppnas, och får ingen notis. En väntande kull i årsrapporten
som fick modern genom ärendets köp väntar på köpet igen. En försäljningsbegäran för en ångrad kanin
räknas inte längre.

Ett släppt dokument sparas bara med `seen_undo` = `registration_undone.id` i `…/spara` och
`…/provspara` (409 annars: registreringen har ångrats sedan sidan laddades) och bara så länge
originalet finns. `…/maskning` nekar ett `seen_individual_id` som inte är dokumentets kanin, och en
jämförelse utan id efter en ångring. En tolkning av ett årsrapportfoto som blir klar efter
ångringen jämförs inte med den ångrade kaninen.

Ett dokument vars original är raderat behåller kopplingen och kopian, som är den enda bilden av
pappret, och ärendet står kvar i sitt läge. Detsamma gäller årsrapportens foton. Svaret har då
`individual` `null`: en ångrad kanins interna nummer lämnar aldrig inkorgen. Dokumentet har
`registration_undone` (`id`, `at`, `by`) så länge det visar den ångrade registreringen, annars `null`; ett
släppt dokument som sedan avfärdats eller gjorts klart har `null`.
En annan kanin som får numret ärver ingen kopia.
Vid rättelse bredvid pappret sparas de rättade numren på just det dokumentet. Andra foton
behåller de nummer som lästes från dem.

### `POST /api/v2/inkorg/{id}/dokument/{dok}/overlat`

Registrerar att kaninen sålts, med samma regler som försäljningen på kaninens sida.

```json
{"individual": "G1-2511", "herd": "G2", "date": "2026-10-03"}
```

En köpare utanför föreningen:

```json
{"individual": "G1-2511", "herd": "GX1", "date": "2026-10-03", "buyer": {"name": "…", "town": "…", "contact_consent": false, "membership_optin": false}}
```

| Fält | |
|---|---|
| `individual` | kaninens nummer |
| `herd` | köparens besättningsnummer. En köpare utanför föreningen: genbankens besättning för kaniner sålda utanför genbanken, `GX1` (gotlandskanin) eller `MX1` (mellerudskanin). |
| `date` | försäljningsdatumet |
| `buyer` | valfritt, bara till GX1/MX1: köparen utanför föreningen ([ADR-0016](adr/0016-agarbyte-flytt-dag-0-och-berattigat-intresse.md)). `name` och `town` krävs, och `postal_address` när den som registrerar varken är genbanksansvarig eller admin; `email` och `phone` bara med `contact_consent` eller `membership_optin`. Annars 400. Med `buyer` går också GX1 till GX1, för genbanksansvarig och admin. När beviset kopplas till en försäljning som redan finns sätts köparen på den bara om försäljningen saknar köpare (registrerad i gamla appen); har den redan en köpare blir svaret 409. Köparen kan också vara en medlem utan besättning i kaninens genbank (#507): `{"member": <member_id>}`, bara den nyckeln. Inga kontaktuppgifter sparas, inget köparmejl skickas och ingen orsak till att beviset saknas krävs; försäljningen får `herd_tracking.buyer_member`. 400 om medlemmen inte finns eller inte är aktiv (`Member.end_date` tom och medlemskapet `active`), eller om medlemskapet har en aktiv besättning i kaninens genbank ("Köparen har en besättning i genbanken. Välj den besättningen i stället."; koden nämns inte). Kopplas beviset till en försäljning som redan har köparens kontaktuppgifter byts de mot medlemmen, men bara av den som läser matrikeln (admin, matrikeladmin, genbanksansvarig; annars 403): kontakten raderas, köparen räknas inte som borttagen, och beviset och fotot ligger kvar. "Beviset visar en kanin till" kopierar medlemmen. Medlemmen hittas med `GET /api/v2/kopare/medlem` |
| `from_photo` | valfritt, `true` när panelen fylldes i från fotots läsning ([Säljare och köpare](#tolkning)). Har dokumentet inte längre någon `sale` blir svaret 409 "Läsningen har ändrats, fyll i köparen igen." Utan fältet prövas inget |

**Vem:** handläggaren, med samma krav på posten som för `…/spara` men för alla dokumenttyper.
En hjälpare får sälja kaniner i sin genbank som en ägare får.

**Bevis.** Är dokumentet ett försäljningsbevis (`doc_type: "bevis"`) blir det klart och kopplas
till försäljningens rad (`herd_tracking_id`). Annars registreras försäljningen ändå, och posten
får `missing_proof: true` ("bevis saknas"). Kommer beviset senare, eller är försäljningen redan
registrerad någon annanstans (till exempel på kaninens sida), skickas det med `…/overlat` med samma
kanin, köpare och datum: det kopplas då till den aktiva försäljningen som redan finns, utan att den
registreras igen, och `missing_proof` blir `false` när ingen försäljning i posten längre saknar bevis. Den som kopplar måste få sälja kaninen, som för en försäljning.

**Korrigering.** Ligger datumet före kaninens senaste händelse är det en korrigering. Den gör
bara genbanksansvarig för kaninens genbank och admin, och anropet skriver då in försäljningen på
sin plats i historiken. Alla andra får 400.

**Svar 200:**

```json
{"individual": { "…": "kaninen" }, "herd_tracking_id": 512, "item": { "…": "posten" }, "document": { "…": "dokumentet" }}
```

**Fel:**

| Status | När |
|---|---|
| 400 | besättning eller datum saknas eller är okänd; `title: "Ogiltig försäljning"` med försäljningens regler: datumet i framtiden, före 43 dagars ålder eller före kaninens senaste händelse, en annan genbank, en kanin utan intyg till en annan besättning än GX1/MX1, kaninen finns redan där |
| 403 | anroparen får inte sälja kaninen |
| 404 | kaninen finns inte |
| 409 | som för `…/spara`; en försäljning är redan registrerad genom dokumentet, eller en försäljningsbegäran från det är godkänd; `from_photo` utan läsning; eller besättningshistoriken skulle bli motsägelsefull (med `rows`) |

## Maskning och kopian på kaninen

Kopian på kaninen är originalet vridet `rotation` + `straighten` grader medurs (ram F, se
[Dokument](#dokument) i objekten), med svarta rektanglar över det
som ska döljas, och beskuret till ramen när det finns en. Den ska inte visa andra personuppgifter
än uppfödarens.

**Ramen** (`copy_frame`) är den del av fotot som kopian behåller. På det gröna handskrivna intyget
är det överdelen, ned till säljaren och köparen, så att deras uppgifter hamnar utanför kopian. De
svarta rektanglarna täcker det som ändå syns innanför ramen. Originalet och tolkningen av det
ändras inte. En ram som täcker hela fotot (minst 99 %) lämnar inget utanför och räknas som ingen
ram. I arbetsvyn tar bara ramens kant och hörn emot musen; inne i ramen flyttar ett drag fotot.

**Rektanglarna** och ramen anges i bråkdelar av bilden *efter* vridningen och upprätningen: `x` och `y` är det övre
vänstra hörnet, `w` och `h` bredd och höjd, alla mellan 0 och 1, och rektangeln måste ligga inom
bilden. `{"x": 0, "y": 0.5, "w": 1, "h": 0.5}` täcker den nedre halvan. Kopian görs i den ordningen:
originalet vrids, rektanglarna målas svarta, och sedan beskärs bilden till ramen. Gränssnittet
förhandsvisar kopian genom att rita ramen och rektanglarna över det vridna originalet och dämpa
fotot utanför ramen.

**Vilken kopia kaninen visar:** den vars maskning först bekräftades senast (`done_at`, sedan id). En
omgjord maskning ändrar inte ordningen. Dokumentet i objekten har då `shown_copy`
(`{item_id, document_id, replaced_on_confirm}`) när kaninens sida visar ett annat dokuments kopia,
annars `null`, och inkorgen säger det före och efter bekräftelsen. `replaced_on_confirm` är sant för
ett dokument som öppnats igen: det saknar `done_at`, så dess kopia visas när det bekräftas.

### `POST /api/v2/inkorg/{id}/dokument/{dok}/maskning`

Bekräftar vridningen, upprätningen, rektanglarna och ramen tillsammans och gör kopian av just dem.
För ett foto från årsrapporten eller registreringsdialogen kommer maskningen efter `…/kontrollerad`:
arbetsvyn visar den när `checked` är satt, och den stänger posten (ett foto av ett digitalt intyg
avfärdas i stället, se ovan). Utan en kontroll som gäller svarar
maskningen 409, också när en genbanksansvarig gör om kopian. Arbetsvyn bekräftar maskningen först
när fotot har visats. `matches_registry` kräver att dokumentet sparades med både intygsnummer och
individnummer; ett foto från årsrapporten som sparades före #463 saknar individnumret och kan
maskas men inte märkas kontrollerat.

```json
{"rotation": 90, "straighten": 2.5, "mask_rects": [], "copy_frame": {"x": 0, "y": 0, "w": 1, "h": 0.6667}}
```

| Fält | |
|---|---|
| `rotation` | krävs: 0, 90, 180 eller 270 grader medurs |
| `straighten` | vinkeln som rektanglarna och ramen ritades i, från −15 till 15 som i `PATCH`. Krävs när dokumentets `straighten` inte är 0 (400 annars, innan någon kopia görs); utelämnad eller `null` är annars 0 |
| `mask_rects` | krävs: rektanglarna i bråkdelar av bilden vriden `rotation` + `straighten` grader. Får inte vara `null` |
| `copy_frame` | valfritt: ramen som kopian beskärs till, i bråkdelar av samma bild, minst 0,1 bred och hög. Utelämnad eller `null`: hela fotot |
| `no_personal_data` | `true` krävs när `mask_rects` är en tom lista och `copy_frame` saknas eller täcker hela fotot (minst 99 %), utom för det nya intyget (`intyg_b`): intyget visar ingen säljare eller köpare |
| `cert_format` | valfritt: intygets format, som sparas tillsammans med kopian. Utelämnat: formatet som står på dokumentet. Det är formatet som avgör om kopian får vara hela fotot utan `no_personal_data`. Ett digitalt format (`digitalt_v2`, `v1_pdf`), angivet eller sparat, ger 409 och ingen kopia; en kopia som redan finns står kvar |
| `seen_cert_format` | valfritt: formatet som vyn visade som sparat. Står ett annat format på dokumentet nu svarar anropet 409 och ingen kopia görs, så att en flik som laddades före en rättelse inte ersätter den rättade kopian |
| `seen_mask_version` | valfritt: dokumentets `mask_version` när handläggaren började maska. Har en annan maskning sparats sedan dess svarar anropet 409 och kopian står kvar: ladda om sidan och börja från den nyare |
| `matches_registry` | `true` när handläggaren har jämfört intyget med registret och de stämmer. Ger kaninen märkningen "Intyget kontrollerat" (se nedan). Handläggaren kryssar i det själv varje gång, också när kopian görs om. Gränssnittet visar "Förslag: stämmer" när tolkningen läste kaninens eget nummer och intygsnumret (båda `läst`) och ingen kontroll gick emot, men handläggaren avgör (Jonas 2026-11-26). Utelämnat eller `false`: ingen märkning. Kaninen måste ha kvar det intygsnummer och individnummer som fotot sparades med (`saved_certificate`, `saved_number`), annars 409: kontrollen gäller det intyg handläggaren jämförde. 409 också när dokumentets senaste `sparad` har `paper_wrong` (#775) |

Vridningen, vinkeln, rektanglarna och ramen sparas på dokumentet i samma transaktion som kopian görs, också
en ram som saknas: en kopia som görs om utan ram är hela fotot. Det som redan står på dokumentet
(från `PATCH`) används inte: kopian visar exakt det som skickades. Likaså
`matches_registry`: varje anrop sätter `verified_at` och den som bekräftade (`verified_by`) på nytt,
eller tar bort dem. Görs kopian om utan `matches_registry` försvinner märkningen. Kaninen läses under
sitt lås. En ny kopia sparas under ett nytt filnamn, och den gamla filen tas bort efter commit; går
det inte loggas det, svaret är ändå 200, och nattjobbet tar filen.

**Vem:** handläggaren medan posten är öppen. Har dokumentet redan en kopia får också
genbanksansvarig för kaninens genbank och admin göra om den, i alla lägen och också när posten är
stängd eller någon annan har den, så att en felaktig kopia kan rättas. Dokumentet måste vara ett
sparat intyg (`individual` satt). Den som gör kopian måste dessutom ha en roll i kaninens genbank:
genbanksansvarig, admin eller hjälpare i den genbanken (403 annars), också när hjälparen just har
sålt kaninen till GX1/MX1 genom posten. Det spelar
roll för ett mejl utan genbank, som vem som helst i kön kan ta. En hjälpare som inte har en roll i
kaninens genbank lämnar posten till genbanksansvarig.

Dokumentet blir klart (`status: "klar"`, `has_copy: true`). Posten förblir öppen (#599): handläggaren gör den
`klar` med `…/lage`, och då får uppladdaren notisen `klar` och mejlet `inlasning.klar`, en gång per post: en post som
öppnas igen och stängs på nytt berättar inte igen. Bara ett foto från årsrapporten stängs fortfarande av maskningen.
Varje anrop loggas som händelsen `kopia`, med `stammer` (`true` eller `false`) och `format`.

**Svar 200:** `{"item": <post>, "document": <dokument>}`.

**Fel:** 400 när `rotation` eller `mask_rects` saknas eller är ogiltiga, när `straighten` är ogiltig eller saknas på ett upprätat foto, när `copy_frame` inte ligger
inom bilden eller är smalare eller lägre än 0,1, när `cert_format` är ogiltigt, eller när `mask_rects` är
tom utan `copy_frame` och utan `"no_personal_data": true` på något annat än det nya intyget; 409 när `seen_cert_format` inte är det sparade formatet, när `seen_mask_version` inte är den sparade maskningen, när dokumentet inte är ett sparat intyg, anroparen inte får göra
kopian eller originalet är raderat.

## Bilderna

Båda svarar med `image/jpeg` och `Cache-Control: no-store, private`. Bilderna ligger utanför den
publika uppladdningskatalogen och nås bara genom de här endpointsen.

**Katalogen.** Originalen och kopiorna ligger i `PRIVATE_UPLOAD_FOLDER` (`/app/skyddat`), som bara
`api` monterar: `./skyddat` på värden. Imagen kör som uid 1001, och Docker skapar en saknad
källkatalog som root, så skapa den före första starten, som `./uppladdningar`, ägd av uid 1001 och
utan läsrätt för andra: `install -d -o 1001 -g 1001 -m 700 skyddat skyddat-test`. Demons `api-test`
har en egen, `./skyddat-test`, aldrig produktionens: dess nattjobb tar bort filer som demodatabasen
inte pekar på. Går katalogen inte att skriva i loggar API:t ett fel med katalogens namn vid
starten, och varje inskick misslyckas tills den är rättad.

### `GET /api/v2/inkorg/{id}/dokument/{dok}/original`

Originalet. **Vem:** de som arbetar i kön. Varje hämtning loggas som händelsen `original_visat`.
**404** (`Originalet är raderat.`) när originalet är gallrat eller raderat på begäran; inget loggas då.

### `GET /api/v2/individual/{nummer}/paper-certificate`

Kaninens pappersintyg: den senaste kopian som gjorts från ett intyg för kaninen. **Vem:** den som
får hämta kaninens intyg i dag, alltså ägaren, uppfödaren (ursprungsbesättningen),
genbanksansvarig och admin. En genbankshjälpare ser originalet i kön men inte den här.

**Fel:** 403 för den som inte får se intyget; 404 när kaninen inte finns eller inte är
tillgänglig, eller saknar ett inläst pappersintyg (`Kaninen har inget inläst pappersintyg.`).
Gränssnittet kan använda 404 för att dölja "Pappersintyg" på kaninens sida, med `HEAD` på samma adress:
samma status (200, 403 eller 404) utan bilden.

**Märkningen.** `GET /api/v2/individual/{nummer}` har `paper_certificate_checked`: tiden då kopian
som visas (den senaste) bekräftades med `matches_registry`, så länge kaninen har kvar det
pappersintyg som jämfördes; annars `null`. Alla som ser kaninen ser märkningen "Intyget
kontrollerat" (Jonas 2026-11-26); själva kopian bara de som får se intyget. Märkningen hör till
kopian som visas: tas den bort (`…/kopia`, som också tar bort bekräftelsen) visas nästa kopia med sin
egen bekräftelse eller ingen, och görs den om utan bekräftelsen försvinner märkningen. Får kaninen
ett annat intyg, digitalt eller ett annat pappersnummer, försvinner märkningen också. En kanin som
har ett digitalt intyg bredvid ett gammalt pappersnummer visar det digitala, och får ingen märkning
(409 vid `matches_registry`).

Vad märkningen betyder, och det enda den betyder: handläggaren X kryssade vid tiden T i att fotot av
intyget N för kaninen R stämmer med registret. Den visas bara så länge kaninen fortfarande heter R och
har pappersintyget N, och inte har något digitalt intyg. Ändras annat på kaninen efteråt, till exempel
namn eller föräldrar, står märkningen kvar: den säger vad som stämde när det jämfördes, inte att
allt i registret är oförändrat sedan dess.

## Svara avsändaren och fråga uppfödaren

### `POST /api/v2/inkorg/{id}/fraga-besattning`, `…/svara` och `…/fraga-genbanksansvarig`

**Vem:** handläggaren, med posten i läget `tagen` eller när den redan väntar på svar på en fråga (#758). Ett
[byte av kön](#byte-av-kön-på-en-kanin-med-intyg) har ingen
handläggare: där får den som avgör det använda `…/svara` medan ärendet är öppet, och läget ändras inte.

`…/fraga-besattning` är "Fråga någon annan" med valet uppfödaren och mejlar innehavaren av besättningen som handläggaren
väljer, i en genbank där handläggaren arbetar.
`…/svara` är "Svara" och mejlar den som skickade in. `…/fraga-genbanksansvarig` är "Fråga någon annan" med
valet genbanksansvariga och mejlar genbankens andra genbanksansvariga. Varje mottagare har en egen adress,
så att ett äldre API avvisar en fråga det inte känner till i stället för att mejla någon annan.
Den gamla `…/fraga`, som mejlade innehavaren av postens besättning, finns inte längre.
Alla tar samma fält:

```json
{"text": "Står det G1-2112 eller G1-2113?", "document": 31, "crop": {"x": 0, "y": 0, "w": 0.5, "h": 0.25}, "rotation": 90, "straighten": 0}
```

| Fält | |
|---|---|
| `text` | krävs, högst 2000 tecken |
| `to` | valfritt; finns det måste det vara `innehavaren` på `…/fraga-besattning`, `avsandaren` på `…/svara` och `genbanksansvarig` på `…/fraga-genbanksansvarig` |
| `herd` | krävs på `…/fraga-besattning`: besättningen vars innehavare får frågan, med bokstav (G1274 eller G 1274), så att formuläret visar den som får frågan. En kod som finns i flera genbanker avvisas, eftersom formuläret inte kan säga vilken |
| `held_rabbit` | valfritt på `…/fraga-besattning`: kaninens id, när mejlet handlar om en kanin i Stamboken. Med `new_paper_for` ska `herd` vara besättningen kaninen föddes i, annars 409 (#870). Utan det prövas under lås att den fortfarande har kaninen, annars 409 med var den står nu, om handläggaren arbetar i den genbanken, och ingenting skickas (#813). Sidan jämför då raderna igen. Utan `held_rabbit` prövas inget |
| `new_paper_for` | valfritt på `…/fraga-besattning`: id för intyget som uppfödaren ombeds rätta (#832), se [Spara det intyget visar](#spara-det-intyget-visar). 404 när dokumentet inte hör till posten |
| `paper_letter` | valfritt med `new_paper_for`: `vanta`, `ratta` eller `klart`, brevet till den som har en såld kanin, se [Breven när kaninen är såld](#breven-när-kaninen-är-såld) |
| `seen_paper` | krävs med `vanta` och `ratta`: vad brevet skrevs från, se samma avsnitt |
| `by_hand` | valfritt: `true` när handläggaren har ringt eller postat brevet. Inget mejl skickas |
| `crop` | valfritt: utsnittet av fotot som frågan gäller, en rektangel som i [Maskning](#maskning-och-kopian-på-kaninen) (bråkdelar av bilden efter dokumentets sparade vridning och upprätning, som sparas med frågan) |
| `document` | krävs med `crop`: dokumentet som utsnittet är ur |
| `rotation`, `straighten` | krävs med `crop`: vridningen och vinkeln som utsnittet ritades i. Är de inte längre dokumentets svarar API:t 409 (`Fotot har vridits sedan utsnittet ritades.`) och ingenting skickas |

Frågan sparas som händelsen `fraga`, och mejlet `inlasning.fraga` köas:

- **`…/svara`:** till samma mottagare som postens andra mejl (se [Mejl](#mejl)): uppladdarens
  konto, länkens medlem för foton från årsrapportens länk, eller adressen en mejlad post kom från,
  men bara när Gmail har godkänt den (`sender_authenticated`). Mottagaren måste ha en
  giltig e-postadress: ett konto den i matrikeln eller sin egen ([mejl.md](mejl.md#mejl-till-ett-konto)). Det krävs ingen besättning.
  Ämnesraden är "Om ditt inskick till Stamboken (ärende 12)". Detaljsvaret visar mottagaren i
  `reply_to` (kontots eller medlemmens namn, eller adressen), och `null` när ingen kan få mejlet.
- **`…/fraga-besattning`:** till innehavaren av `herd` enligt matrikeln (medlemskapets huvudmedlem). API:t
  väljer aldrig själv: postens besättning är avsändarens, ofta en köpares, och inte uppfödarens.
  Gränssnittet fyller i dokumentets `breeder_herd`, som handläggaren kan ändra. Det är besättningen
  som kaninen kommer från: ursprungsbesättningen för kaninen som dokumentet är bundet till (den sparade,
den sålda eller den i en försäljningsbegäran som väntar eller är godkänd), annars besättningen i numret som
  förslaget hittade, annars besättningen som lästs i numret eller som säljarens på ett tolkat intyg
  (inte på ett dokument vars typ har ändrats sedan tolkningen), och bara när `…/fraga-besattning`
  hittar samma besättning på koden. Ett nummer som lästs utan bokstav söks bara bland postens genbanks
  besättningar, och bara en träff räknas. Den är `null` när
  ingen av dem finns i Stamboken, när den är postens egen besättning, eller för en läsare som inte
  arbetar i postens genbank; då skriver handläggaren besättningen. Ämnesraden är "Fråga om ett inskick till Stamboken (ärende 12)".
- **`…/fraga-genbanksansvarig`:** ett mejl till varje genbanksansvarig för postens genbank, utom den
  som frågar, med en giltig e-postadress. Ämnesraden är "Fråga från inkorgen i Stamboken (ärende 12)".

Med `crop` bifogas utsnittet som JPEG, skuret ur originalet när mejlet skickas, utom när originalet
hunnit raderas. Är frågans text gallrad när mejlet ska gå stoppas det. En fråga till innehavaren
eller till genbanksansvarig stoppas också när posten har stängts, och en fråga till genbanksansvarig när
mottagaren inte längre är genbanksansvarig för postens genbank, och en fråga till innehavaren när
besättningen har bytt innehavare sedan frågan ställdes. Ett svar till avsändaren går ändå, eftersom det kan vara
svaret som avslutar posten ("Besvarat"). Posten blir `vantar_uppfodare`.

**En fråga till medan posten väntar (#758).** Frågan sparas med `further: true`, och läget, `state_changed_at` och
påminnelserna ändras inte: väntan är den första frågans. `waiting_on` är den första frågans mottagare. En fråga till
genbanksansvarig räknas som deras att besluta om också när den kom senare, och det första svaret på någon av
frågorna gör posten `tagen`. Ett sent svar på en fråga från en tidigare väntan avslutar inte den nya: det läggs på
posten och handläggaren får notisen, men läget står kvar. En uppfödare som själv skickade in, till exempel genom
årsrapportens länk, avslutar väntan genom att svara på mejlet till besättningens innehavare. Detsamma gäller varje mejlsvar medan posten väntar på en
försäljningsbegäran, och ett svar från någon annan än avsändaren medan posten är ofullständig. Väntar posten på en försäljningsbegäran, en förälder eller en komplettering är det 409.
Har ingen fråga i väntan kommit fram börjar nästa fråga en ny väntan.

Svaret kommer till föreningens brevlåda. Det läggs på posten som händelsen `svar`, med svarets
foton som nya dokument, bara när Gmail har godkänt avsändarens domän och avsändaren är den som
fick frågan (också en genbanksansvarig), postens avsändare (uppladdarens
konto, länkens medlem eller den mejlade postens adress) eller besättningens innehavare. Ett konto känns igen både på sin adress i matrikeln och på kontots. Väntade posten på svaret
(`vantar_uppfodare`) eller var den `ofullstandig` blir den `tagen` igen, och handläggaren får notisen
`svar`. Mejlen om en ofullständig post ber avsändaren svara med det som saknas. Annars blir svaret en egen post med `maybe_item` (se
[Mejlade poster](#mejlade-poster)).

**Svar 200:** posten i listform.

**Fel:** 400 utan text eller med för lång text, med ett `to` som inte hör till adressen, med `crop`
utan `document`, med en rektangel utanför bilden, eller på `…/fraga-besattning` utan `herd` eller med en
besättning som inte finns; 403 när anroparen inte arbetar i kön, eller inte i genbanken som den valda
besättningen hör till (`…/fraga-besattning`); 404 när dokumentet inte hör till
posten; 409 när anroparen inte är handläggare, posten varken är `tagen` eller väntar på svar på en fråga, avsändaren inte kan få mejl
(`…/svara`), besättningen saknar innehavare med e-post i matrikeln eller har inte längre kaninen i `held_rabbit` (`…/fraga-besattning`), eller postens genbank
saknas eller inte har någon annan genbanksansvarig med e-post (`…/fraga-genbanksansvarig`).

## Byte av kön på en kanin med intyg

Könet står på intyget, och uppfödaren har intygat det (#368). Så länge kaninen finns kvar i besättningen där den
föddes ändrar ägaren och skötaren könet direkt under Ändra uppgifter (`PATCH /api/individual/{nummer}`), och
genbanksansvarig för kaninens genbank och admin gör det alltid. Regeln är kommandot `ChangeSex` i
behörighetstabellen (`individual_policy.py`), så den gäller varje skrivväg, också gamla appens
`PATCH /api/individual`. Med ett pappersintyg säger sidan efteråt att pappret ska rättas. Ett digitalt intyg
uppdaterar uppfödaren med **Uppdatera intyget** under intyget på kaninens sida, som alltid finns där för
uppfödaren och anropar `PATCH /api/v2/certificates/update/{nummer}`. Har
kaninen bytt besättning skickar ägaren och skötaren i stället ett ärende,
som blir en post i inkorgen: `kind` `kontroll`, `ref_type` `kon`, `ref_id` kaninens id och `ref_data`
`{"before": "female", "after": "male"}`, med avsändaren som `sender`. Avsändarens förklaring (frivillig, högst
1000 tecken) är postens `message`, aldrig i `ref_data` eller i ett mejl. Posten har inga dokument och avgörs med
**Godkänn** eller **Avslå**, i ärendet (#682) eller på kaninens sida, genom samma anrop
(`POST …/kon/{item_id}`): två som avgör samtidigt ger ett beslut, och den andra får 409. `…/lage` ger 409, så
posten stängs bara av beslutet och öppnas aldrig igen.

Den som får avgöra ärendet kan fråga avsändaren (`…/svara`, utan att ta posten). Posten står kvar i sitt läge.
Svaret på frågan eller på kvittot, liksom en kommentar i Mina inskick, hamnar i ärendet som händelsen `svar`.
Foton i ett sådant svar sparas inte (inget arbetar eller gallrar ett dokument i ärendet): de står som
`not_saved_reasons`.

Kön visar inga andra knappar för posten: `…/ta`, `…/ta-over`, `…/tilldela`, `…/fraga-besattning` och
`…/fraga-genbanksansvarig` ger 409, och "Tilldela besättning" tar inte med den. Registreringen av en kanin med ett
väntande ärende kan inte ångras (`POST /api/v2/bunny/{id}/unpromote` ger 409 `sex_request_open`) förrän ärendet är
avgjort. Genbanksansvariga i genbanken får notisen `ny_post`, inte hjälparna.
`PATCH /api/v2/certificates/update/{nummer}` prövar ett nytt kön mot samma regel. Ersätter den ett v1-intyg
arkiveras originalet först, som i `flask certificates reissue-v1`. Saknas originalet, eller är det ett annat intygs
fil, ger den 409 och skriver ingenting; går S3 inte att nå ger den 503.

Efter ett godkänt ärende rättar genbanksansvarig för kaninens genbank, eller admin, intyget med **Rätta intyget**
(`POST /api/v2/certificates/correct/{nummer}`, #375). Det nya intyget har uppfödaren kvar som intygare och raden
"Rättat av", och auditloggen får en rad om vem som rättade. Ett v1-intyg rättas inte så (409).

Kaninen (`GET /api/v2/individual/{nummer}`) har `sex_editor` (`true` för den som avgör ärenden),
`sex_by_request` (`true` för den som har kaninen men bara får ändra könet genom ett ärende),
`can_issue_certificate` (`true` för uppfödaren, som uppdaterar intyget), `can_correct_certificate` (`true` för
genbanksansvarig och admin, som rättar det) och `sex_request`, det öppna ärendet
eller `null`:
`{"item_id": 12, "before": "female", "after": "male", "received_at": "…", "sender": "Testa Testsson"}`. Det visas för den som
får ändra kaninen; `sender` bara för en `sex_editor`.

### `POST /api/v2/individual/{nummer}/kon`

**Vem:** ägaren och skötaren, prövat mot besättningens id (en besättningskod är unik bara inom sin
genbank). `{"id": 31, "sex": "male", "reason": "Hon har byggt bo."}`, med kaninens id från sidan; `reason` får
utelämnas.
**Svar 201:** `{"item_id": 12}`. Avsändaren får kvittot `inlasning.kvitto` ("Vi har fått din begäran om kön på
G1-2112 (ärende 12)": kaninen, ändringen och att könet inte är ändrat än, aldrig förklaringen), en gång per ärende
och inte utan e-postadress eller med mejlen avstängda.
**Fel:** 400 för ett annat kön än `female` eller `male`, eller en för lång förklaring; 403 för den som inte får ändra kaninen; 404;
409 när numret hör till en annan kanin, anroparen får ändra könet direkt (kaninen saknar intyg eller finns kvar
i besättningen där den föddes, eller anroparen är genbanksansvarig eller admin), kaninen redan har könet, är förälder i en kull, eller ett ärende redan väntar.

### `POST /api/v2/individual/{nummer}/kon/{item_id}`

**Vem:** genbanksansvarig för kaninens genbank, admin. `{"approve": true}` sparar könet som
genbanksansvarigs ändring (`ChangeSex` i kommandologgen); `{"approve": false, "reason": "…"}`
avslår, och skälet (högst 1000 tecken) visas för avsändaren. Båda stänger posten (`klar`), loggar
händelsen `kon_godkand` eller `kon_avslagen` (med `reason`) och ger avsändaren notisen `klar` och
mejlet `inlasning.kon`.
**Svar 200:** `{"decision": "godkand"}` eller `{"decision": "avslagen"}`.
**Fel:** 400 utan `approve` eller utan skäl; 403; 404 när ärendet inte gäller kaninen; 409 när ärendet
redan är avgjort, kaninen har bytt till ett tredje kön sedan ärendet skickades eller är förälder i en kull. Har
kaninen redan fått det begärda könet (genbanksansvarig ändrade det direkt) stänger ett godkännande posten utan
att skriva något.

Postens detalj och Mina inskick har `sex_change`:
`{"before": "female", "after": "male", "number": "G1-2112", "decision": "avslagen", "reason": "…"}`.
`number` är kaninens nummer nu; `decision` och `reason` (avslagets skäl) är `null` tills ärendet är avgjort.
Postens detalj har dessutom `name` (kaninens namn), `moved_to` (besättningen kaninen har flyttat till sedan
ärendet skickades, annars `null`) och `may_decide` (`true` för den som får avgöra ett öppet ärende), `reason_purged` (`true` när förklaringen är gallrad). Listan har
på samma post `sex_change` med `number`, `before` och `after`.

## Försäljningsbegäran från en post (#374)

Ett intyg på en kanin som redan står i Stamboken hos en annan besättning än postens behöver en
försäljning. `GET /api/v2/inkorg/{id}` ger då dokumentet `held_elsewhere`, bara för den som arbetar
postens genbank:
`{"id": 812, "number": "G2-2501", "name": "Kanel", "herd": "G2", "decides": false, "waiting": null}`.
Bara ett intyg som inte är avfärdat har det. Kaninen är dokumentets egen, eller den tolkningen läste: först
individnumret, också där tolkningen var osäker och med mellanslag i stället för bindestreck ("M1173 2511"),
sedan intygsnumret, pappersintygets eller det digitala. Båda slås upp i postens genbank. Har handläggaren
skickat en begäran från dokumentet visar `held_elsewhere` den så länge den väntar. `herd` kan vara GX1 eller MX1, och då går begäran direkt till
genbanksansvarig. `waiting` är begäran som redan väntar från den besättningen till postens
(`{"id": 5, "herd": "G2", "escalated": false, "from_item": true, "undated": false, "request": null, "item": null}`).
`undated` säger att begäran saknar säljdatum och att säljaren inte har angett något (#761), `escalated` att den ligger hos genbanksansvarig, och `from_item` att posten skickade den, så att handläggaren kan dra tillbaka den. För en genbanksansvarig är `request` begäran som i `sale_request` nedan när den skickades från
posten, så att hen svarar i säljarens ställe direkt på posten (#450). En annan posts begäran, eller köparens egen
från Min besättning, besvaras på sin egen post: `item` är id:t för dess öppna eskaleringspost. `decides` är sant när begäran skulle gå till genbanksansvarig och
användaren är genbanksansvarig för postens besättning: då registreras försäljningen direkt (se nedan). En begäran till en
tidigare innehavare räknas inte, eftersom en ny begäran ersätter den. En post för en annan funktion (`ref_type`:
anmält köp, kön, årsrapportens foto) och en post med en årsblankett får inget `held_elsewhere`, eftersom
årsrapporten läser deras väntan.

I intygsformuläret är **Köpt kanin** ett tredje val bredvid **Ny kanin** och **Pappersintyg på en kanin som
finns** (Jonas 2026-12-06). Det är förvalt när dokumentet har `held_elsewhere` eller fotot är ett digitalt
intyg (`cert_format` `digitalt_v2` eller `v1_pdf`), och visar kaninen, säljdatum och knappen som skickar begäran.
Förvalet följer en inläsning som kommer senare, tills handläggaren har valt eller skrivit något.

**En kollega som skickar in har inte köpt något (#701).** Arbetar avsändaren i inkorgen när posten kommer in
(uppladdarens konto, eller en adress som Gmail har bekräftat och som hör till någon som arbetar i kön) får
händelsen `inkommen` `colleague: true`, så att svaret står kvar när adressen är raderad; en äldre post bedöms
när den läses. Ett mejl som en kollega skickar eller vidarebefordrar räknas så. En uppladdning i Stamboken
räknas så bara när postens besättning är kollegans egen (`own_herds` på händelsen, besättningarnas id): en
uppladdning för någon annans besättning, eller utan besättning, räknas som en medlems. Besättningen läses som
den är nu, så en post som flyttas eller får sin besättning senare bedöms efter den.

Detaljen ger `from_colleague` per dokument (inte för ett foto som någon annan har lagt till med ett svar, om det inte
är uppfödarens svar på mejlet om att rätta ett av kollegans intyg, `new_paper_for`): då
är **Köpt kanin** aldrig förvalt, `sale_missing` är `null`, en ny kanin född i en annan besättning sparas utan
**Försäljningen till**, och panelen **Köpt kanin** under maskningen visas bara för en begäran som väntar. Är intyget
sparat som fel (#870) finns den hopfälld under **Är kaninen köpt?**, eftersom det måste sparas före försäljningen.
**Köpt kanin** går att välja som vanligt. Ett köp anmält i årsrapporten (`ref_data.from_herd`) räknas aldrig
så, och inte heller en försäljning som har registrerats genom dokumentet. En medlems mejl som en kollega har
skickat vidare är medlemmens bara när adressen finns i matrikeln (#698).

Ett sparat eller
klart intyg med `held_elsewhere` visar samma panel under maskningen. Ett dokument ger en begäran: medan den väntar
svarar POST 409. Ett dokument bär också en försäljning: när en försäljning är registrerad genom det
(`…/overlat`) eller en begäran från det är godkänd, finns ingen `held_elsewhere`, och POST svarar 409.

### `GET /api/v2/inkorg/{id}/forsaljningsbegaran/kanin?q=…`

**Vem:** handläggaren. Kaninen i postens genbank som `q` anger: individnumret (också `M1173 2511`) eller
intygsnumret, pappersintygets (före det digitala, och mellanslag räknas inte) eller det digitala. Svaret har samma form som `held_elsewhere`. 404 när ingen
kanin i genbanken har numret, 409 när kaninen redan står i postens besättning, är död eller saknar intyg, och
400 när posten saknar besättning.

### `POST /api/v2/inkorg/{id}/forsaljningsbegaran`

**Vem:** handläggaren, med posten i läget `tagen`, eller i `vantar_uppfodare` när posten väntar på sina
försäljningsbegäranden (ingen fråga är skickad sedan den senaste begäran), och en besättning vald. Detaljen ger
då `waits_for_sales: true`, och handläggaren skickar en begäran för nästa intyg utan Arbeta vidare (#450).
Kroppen är
`{"document": 31, "number": "G2-2501", "seller": "G2", "buyer": "G1", "sale_date": "2026-06-01"}`. Kaninen är den
formuläret visade: dokumentets `held_elsewhere` eller den handläggaren sökte fram, och `number` slås upp som
`q` ovan. `seller` och `buyer` är besättningarna som formuläret visade. Har något av dem ändrats sedan dess blir svaret 409.

Begäran går från besättningen som har kaninen till postens besättning, med postens uppladdare som den
som bad. Samma regler gäller som när köparen själv begär kaninen (`sale_request.py`). Säljaren
får notisen `forsaljning_begard` och mejlet `forsaljning.begaran`, och avsändaren får
`forsaljning.skickad` och, om hen har ett konto, notisen `forsaljning_skickad` (mejlet länkar till Min
besättning bara då). Posten går till
`vantar_uppfodare`, med händelsen `forsaljning` (`{"request": 5, "number": "G2-2501", "seller": "G2"}`).
Svaret är 201 `{"id": 5, "escalated": false}`. Kan säljaren inte få frågan går begäran direkt till
genbanksansvarig (`"escalated": true`, se nedan), och `forsaljning.skickad` säger det utan att säga varför:
att säljaren inte kan få frågan, eller att kaninen är såld utanför genbanken.

**Okänt säljdatum (#761).** Med `"date_unknown": true` i stället för `sale_date` skickas begäran utan datum, och
`sale_date` är `null` tills säljaren eller genbanksansvarig skriver det. `forsaljning.begaran`, påminnelsen och texten
på notisen `forsaljning_begard` säger att datumet saknas, och `forsaljning.skickad` ber avsändaren svara med datumet.
`…/godkann` utan datum svarar 400 för fältet `sale_date`, också för genbanksansvarig. Reglerna om datumet (43 dagar,
kull hos säljaren, Finns kvar) prövas när datumet kommer. När begäran skickas prövas de som om kaninen såldes i dag,
så att bara en kanin som inget datum kan gälla för nekas. Har säljaren redan rapporterat försäljningen till
besättningen i årsrapporten är svaret 409. `decide` och `signed` registrerar direkt och kräver datum, och köparens egen begäran
och Anmäl köp i årsrapporten tar inte `date_unknown`. En vanlig försäljning till köparen ger begäran försäljningens
datum. Påminnelsen och de 14 dagarna räknas från begärans dag. Årsrapporten räknar begäran till ett år först när datumet
finns, men visar den under "Köp du har begärt" medan den väntar.

Med `"decide": true` registrerar genbanksansvarig försäljningen direkt (#450). Det kräver att användaren är
genbanksansvarig för postens besättning (annars 403) och att säljaren inte kan få frågan, vilket prövas igen
under låset (annars 409). Ingen ny post skapas i kön. Försäljningen registreras som när genbanksansvarig
godkänner i säljarens ställe, och svaret är 201 med `"state": "godkand"`. Händelsen `forsaljning` får
`"direct": true`, och historiken säger att försäljningen registrerades direkt. Avsändaren får
`forsaljning.svar` och inte `forsaljning.skickad`. Vid genbanksansvarigs direktregistrering säger `forsaljning.svar` att
genbanksansvarig har registrerat försäljningen, inte godkänt den (#479). Säljaren i genbanken får `forsaljning.avgjord` om
huvudmedlemmen har e-post. Säljarens huvudmedlem får också notisen `forsaljning_registrerad` om hen har ett konto, med eller utan
e-post, när medlemskapet är aktivt (Jonas 2026-12-07). Försäljningen spåras till
intyget som andra skrivningar genom posten ("inlagd från foto av"), så posten gallras inte bort.

Med `"signed": true` anger handläggaren att säljaren har undertecknat försäljningen på intyget (#734, Jonas
2026-12-27). Då registreras försäljningen direkt fast säljaren går att nå, och alla som handlägger posten får göra
det, också en genbankshjälpare. Det ersätter regeln i #450 att en nåbar säljare alltid får frågan. Utan `signed`
är svaret 409 som förut. Undantagen:

- Kaninen står i GX1 eller MX1: reglerna för `decide` gäller, så en genbankshjälpare får 403.
- Intyget är digitalt eller det nya tomma intyget (`cert_format` `v1_pdf`, `digitalt_v2`, `intyg_b`), som saknar
  ruta för säljarens underskrift: 409. Är formatet inte angivet godtas uppgiften.
- Formatet är inte angivet, men numren på fotot är ett digitalt intygs: 409, tills handläggaren har valt formatet.
- Säljaren eller genbanksansvarig har sagt nej till en begäran om samma försäljning, också en som är tillbakadragen:
  403 för en genbankshjälpare, också med `…/overlat` från intyget. Genbanksansvarig får registrera.
- `compared_rabbit` (kaninens `id` i `held_elsewhere` när handläggaren svarade) är en annan kanin än den som har numret nu: 409.
- Kaninen har en händelse från säljaren på säljdatumet eller senare, till exempel Finns kvar den 31 december: 400
  för fältet `sale_date`. En försäljningsbegäran går i stället till genbanksansvarig.
- En begäran eller en försäljning från årsrapporten väntar redan för kaninen: 409. Handläggaren drar tillbaka
  postens egen begäran först. Köparens egen begäran från Min besättning besvaras av säljaren eller genbanksansvarig.

Händelsen `forsaljning` får `"direct": true` och `"signed": true`, och historiken skriver att handläggaren angav
underskriften. `forsaljning.svar` till avsändaren och `forsaljning.avgjord` till säljarens huvudmedlem säger att
säljaren har undertecknat försäljningen på intyget, inte att genbanksansvarig har registrerat eller godkänt den.
Ett intyg som redan är sparat, med maskningen bekräftad eller inte, registreras på samma sätt: en gjord kopia
ligger kvar och posten blir klar.

När begäran tar slut får posten händelsen `forsaljning_slut` (`{"request": 5, "state": "avvisad", "note": "…"}`),
också när den inte längre väntar, så att Ångra inte lägger tillbaka en väntan som är över. Ett svar gör
dokumentet klart och tar bort försäljningen som lästes av fotot. Ett godkännande på en öppen post gör i stället
pappersintygets foto till kaninens (`individual`), som **Pappersintyg på en kanin som finns**, och kopian
återstår: handläggaren gör posten klar när maskningen är bekräftad (#602, #599). Fotot sparas som med `…/spara`, med händelsen
`sparad` (`action` `pappersintyg`) utan användare, eftersom Stamboken sparade det. `saved_number` är kaninens
nummer bara när tolkningen läste samma nummer på pappret, annars `null`, så att kopian inte märks som kontrollerad
mot registrets eget nummer. Varje svar får `told` i händelsen: om `forsaljning.svar` nådde avsändaren. Har alla
postens dokument ett sådant svar, eller är avfärdade, får avsändaren inget `inlasning.klar` när handläggaren gör
posten klar. Ett digitalt intyg får ingen kopia och blir klart som förut, också när formatet inte är angivet men
intygsnumret på fotot eller numret handläggaren sökte med är ett digitalt intygs (händelsen `forsaljning` sparar det
sökta numret som `searched`). Är originalet raderat görs ingen kopia, och dokumentet blir klart. Händelsen får `document`, också när
dokumentet redan var avfärdat. Vid en direkt registrering har händelsen `"direct": true` och anteckningen
"Genbanksansvarig registrerade försäljningen direkt.", eftersom ingen begäran skickades (Jonas 2026-12-08), eller
"Försäljningen registrerades utan fråga till säljaren." när säljaren har undertecknat på intyget (#734). Ett sparat
intyg vars kopia inte är gjord behåller sitt steg. En post som väntar på sina begäranden fortsätter vänta så
länge någon av dem väntar (#450). Annars flyttas posten bara medan den väntar på sina begäranden, alltså när
ingen senare fråga har skickats, eller när handläggaren har den (`tagen`) och inget dokument återstår. Ingen av
dem stänger posten medan en annan av postens begäranden väntar, och inte heller det sista dokumentet som blir
klart på annat sätt (en bekräftad maskning, ett avfärdat foto). Ett godkännande skriver säljarens och köparens
huvudmedlem på dokumentet, också på ett avfärdat, som när en försäljning sparas från det, så att radering av någon av dem hittar fotot. Svarar säljaren stängs posten (`klar`), utom när ett godkänt pappersintygs kopia återstår, och svaret går till avsändaren med
`forsaljning.svar`, inte `inlasning.klar`. Avsändaren får inget eget mejl när huvudmedlemmens mejl redan
har nått hen, via samma konto, medlem eller adress. Har posten fler dokument som inte är klara, eller drar
köparen eller handläggaren tillbaka begäran, blir posten i stället `tagen` igen. Handläggaren får notisen
`svar`, också när posten redan har lämnat väntan, utom när hen själv drog tillbaka begäran. En vanlig försäljning till postens besättning stäms av när posten öppnas
eller Min besättning listar begäran, med samma lås som säljarens svar. Den stänger posten med
`inlasning.klar`. Medan begäran väntar räknas posten inte som att den väntar på avsändaren, även om en
tidigare fråga gick dit.

### `POST /api/v2/inkorg/{id}/forsaljningsbegaran/{begäran}/dra-tillbaka`

Postens handläggare drar tillbaka en försäljningsbegäran som posten har skickat medan den väntar, till exempel
en som skickades om fel kanin (Jonas 2026-12-07). Begäran blir `atertagen` som när köparen drar tillbaka den,
och säljaren får besked på samma sätt (Jonas 2026-12-09). Säljarens notis `forsaljning_begard` om begäran
ersätts av `forsaljning_atertagen`. Har mejlet `forsaljning.begaran` gått till säljaren (status `sending`,
`sent` eller `logged`) får säljaren också mejlet `forsaljning.atertagen`, "Försäljningen av … behöver inte
godkännas". Gick det aldrig, får säljaren inget mejl. En öppen eskaleringspost för den stängs. Posten blir `tagen` igen när den väntade och ingen
annan av dess begäranden väntar, och intyget kan ge en ny begäran. **Svar 200** `{"state": "atertagen"}`. **404** när begäran inte är postens, **403** när den gäller en genbank som anroparen inte arbetar i, **409**
när anroparen inte är handläggare, posten är stängd, begäran redan är besvarad, kaninen redan står i köparens
besättning eller begäran just har gått till genbanksansvarig (försök igen).

### Hos genbanksansvarig

En begäran som säljaren inte kan få går direkt till genbanksansvarig: när huvudmedlemmen i säljarens
besättning saknar e-post eller ett aktivt medlemskap (`saknar_epost`), och när kaninen står i GX1 eller MX1
(`utanfor`). Det gäller både köparens egen begäran och handläggarens. Har huvudmedlemmen ett konto men ingen
e-post i matrikeln får kontot ändå notisen `forsaljning_begard`. En begäran som säljaren inte har svarat på
får en påminnelse 7 dagar efter begärans dag (`forsaljning.paminnelse`, en gång, med dagen då den går vidare) och
går till genbanksansvarig efter 14 dagar (`frist`). Det gör det dagliga jobbet `sale_request_deadlines`
(klockan 07, `sale_request.run_deadlines`), som räknar svenska kalenderdagar. Jobbet prövar också säljaren igen varje dag:
har huvudmedlemmen tappat e-posten eller medlemskapet går begäran direkt dit (`saknar_epost`). Under låsen
stämmer det av en vanlig försäljning till köparen, som listan gör, också för en begäran som redan är hos
genbanksansvarig. Går en begäran fel loggas den, och jobbet
fortsätter med nästa.

Hos genbanksansvarig betyder en post i köpets genbank: `kind` `kontroll`, `ref_type` `forsaljningsbegaran`,
`ref_id` begärans id, köparens besättning som `herd` och `ref_data` `{"why": "frist"}`, utan avsändare och
utan dokument. Det finns högst en sådan post per begäran. Genbanksansvariga i genbanken får notisen `ny_post`.
Posten avgörs i sig själv, inte med köns knappar: `…/ta`, `…/ta-over`, `…/tilldela`, `…/lage`,
`…/fraga-besattning` och `…/svara` ger 409, och "Tilldela besättning" tar inte med den.
`GET /api/v2/inkorg/{id}` ger `ref_data` `null` för posten, så att skälet bara syns för dem som arbetar
genbanken, och för dem `sale_request`, med begärans fält som i Min besättnings lista
(`id`, `number`, `name`, `sale_date`, `state`, `reason`, `herd` och `holder_name` för köparen, `escalated`),
säljarens besättning i `seller`, skälet i ord i `why` och `decides`. `decides` är `true` för
genbanksansvarig i köparens genbank och admin medan begäran väntar.

Begäran väntar kvar medan posten är öppen. Säljaren kan fortfarande svara och köparen dra tillbaka den.
Genbanksansvarig svarar i säljarens ställe med samma `…/godkann` och `…/avvisa` som säljaren, och får
404 innan begäran har gått dit. Gick begäran till genbanksansvarig medan ett svar väntade på kaninens lås blir
svaret 409 ("Begäran har just gått till genbanksansvarig. Ladda om sidan och försök igen."): posten låses aldrig
efter kaninen. Ett godkännande registrerar försäljningen från säljarens besättning, också
från GX1 eller MX1. Köparen får `forsaljning.svar`, som säger att genbanksansvarig har svarat, och händelsen
`forsaljning_slut` får anteckningen "Genbanksansvarig har godkänt försäljningen." (eller avvisat). Varje slut
stänger posten (`klar`) med `forsaljning_slut` och `lage`. Säljarens huvudmedlem får mejlet `forsaljning.avgjord`
när genbanksansvarig har svarat (inte för GX1/MX1, som saknar huvudmedlem). Också en genbanksansvarig som själv
är köpare får svara (Jonas 2026-12-05). Den som svarade står som `decided_by` på begäran, som `actor` på
försäljningens kommando (`TransferIndividual`) och på postens händelser. En stängd post gallras som ett meddelande, 13 månader efter stängningen.

Min besättnings lista ger `escalated` på varje rad. Köparen ser "hos genbanksansvarig" och säljaren att
frågan ligger där men att hen fortfarande kan svara.

## Mejlade poster

Jobbet `inbox_gmail` läser föreningens brevlåda var femte minut när `INLASNING_GMAIL=on` (drift
och inställningar: [inkorg-gmail.md](inkorg-gmail.md)). Varje mejl i inkorgen blir en av:

- en studs: mejlkön markerar mejlet som `bounced` ([mejl.md](mejl.md)). En studs som inte går
  att koppla till ett mejl blir en post av typen `meddelande`;
- ett autosvar: ingenting;
- ett svar på ett mejl om en post: läggs på posten (se [Svara avsändaren och fråga uppfödaren](#svara-avsändaren-och-fråga-uppfödaren));
- ett svar på avsändarens eget mejl som blev en post, ett tillägg: läggs på posten (se nedan);
- en ny post, `mail` med bilagor och `meddelande` utan.

En ny post får avsändarens adress i `sender_address`, mejlets text i `message` (en HTML-text
utan taggar; bara de första 100 000 tecknen läses och högst 10 000 sparas) och en gissad besättning. Bilagorna går genom samma kontroller som en uppladdning
([Ladda upp](#ladda-upp)): JPEG, PNG, WebP, HEIC och PDF, högst 25 MB styck (lika stort som Gmail låter en avsändare bifoga; Gmail tar emot större) och högst 10 bilder
per mejl. En bild vars kortaste sida är under 200 bildpunkter (en logotyp i signaturen, en
spårningspixel) är inget dokument. Övriga bilagor sparas inte, men deras namn står i händelsen `inkommen`. Ett foto som
skickats inbäddat i texten räknas som en bilaga. Genbanksansvarig och hjälpare i postens
genbank får notisen `ny_post`, alla i kön när genbanken är okänd.

Ett tillägg känns igen på det första mejlets Message-ID (#578): det mejl som tillägget svarar på
(In-Reply-To) räknas först, sedan References med det närmaste först. Ett svar på någon annans svar
i tråden gäller alltså den andras post. Ett svar på avsändarens eget svar på vårt mejl hittar posten
genom vårt mejl längre upp i References, och läggs på den som ett svar på vårt mejl. En ny
post sparar sitt mejls Message-ID som en sha256-hash i `message_id_hash`; poster från före #578 har
ingen. Tillägget läggs på posten som `svar` med `uploader`, som ett svar på vårt mejl till
avsändaren, bara när det kommer från samma adress som det första mejlet, Gmail har godkänt
avsändarens domän för båda mejlen och posten är öppen. Avsändaren skriver Message-ID själv, så
har flera poster samma hash gäller avsändarens egen öppna post först.

Ett mejl som någon som arbetar i kön vidarebefordrar får den ursprungliga avsändaren (#601):
`sender_address`, medlem, besättning och genbank är den avsändarens, och den som vidarebefordrade är
`user` på händelsen `inkommen`, med `forwarded: true`, aldrig postens `sender_user`. Allt detta krävs,
och annars blir posten den vidarebefordrandes som vanligt:

- Gmail har godkänt den vidarebefordrandes domän;
- adressen hör till ett aktivt konto som arbetar i kön (kontots `email` eller `google_email`, eller
  `email` eller `workspace_email` på kontots medlem);
- den ursprungliga adressen finns hos en aktiv medlem i matrikeln;
- den ursprungliga adressen hör inte till någon som arbetar i kön (samma fyra adresser som ovan,
  #698): en kollegas mejl som skickas vidare är den vidarebefordrandes;
- mejlet anger en enda ursprunglig avsändare: Från-raden i Gmails block "Forwarded message", bara det
  yttersta, och From i de bifogade mejlen (`message/rfc822`). Texten i ett vidarebefordrat mejl är
  skriven av någon annan, så två olika adresser, en Från-rad från ett annat mejlprogram ovanför
  blocket, ett ämne som börjar med "Re:" eller "Sv:", eller ett block i ett HTML-citat räcker för
  att avstå.

Inget kvitto skickas. Texten i ett bifogat mejl läggs efter mejlets egen text i `message`, vem som
än skickar det. En uppföljning från den som vidarebefordrade, i samma tråd, läggs på posten som `svar` med
`sender_user`, `question: null` och `forwarder: true`: den besvarar ingen fråga, och en post som väntar på
svar eller är `ofullstandig` fortsätter vänta.

Ett mejl som ser ut som ett svar men inte får läggas på posten (avsändaren är inte godkänd, är
någon annan, eller posten är stängd) blir en ny post med `maybe_item` i händelsen `inkommen`.
Gränssnittet visar "Det här kan vara ett svar i ärende 12". Handläggaren avgör.

### `POST /api/v2/inkorg/{id}/flytta-svar` och `…/angra-flytt`

**Vem:** den som arbetar i båda posternas genbank. Har någon annan mejlets post nekas flytten (409).

**Begäran:** `flytta-svar` på mejlets post: `{"to": 12}`. `angra-flytt` på posten som svaret ligger i: `{"event": 40}`,
händelsen `svar`.

Mejlets text och foton flyttas till posten 12 som en händelse `svar`, och mejlets post stängs som `dubblett` av den (#412).
Kopplingen kan bygga på bara ärendenumret i ämnesraden, så gränssnittet visar vem som skrev bredvid vem posten väntar på.

- Ett foto av ett rättat intyg kan flyttas på samma sätt till ärendet som väntar på det (`answer_to.corrects`), också när det
  kom som en `upload`. `detail` har då `corrects`, kaninens id. Det avslutar väntan på svar på brevet om den kaninens
  intyg, vem som än skickade fotot, men inte när ärendet bara väntar på svar om en annan kanins intyg. Väntar det på båda
  gäller samma som för andra svar: det första avslutar väntan. Från kaninens sida sker flytten av sig själv, utan `moved_by`.
- Annars bara till postens egen `maybe_item`, i samma genbank eller från en post utan genbank, och bara när båda är öppna.
- 409 när ett foto i mejlet är sparat eller avfärdat eller väntar på en försäljning, när mejlets post har fått egna svar
  eller själv väntar på något (bara `ny` och `tagen` går att flytta), och när posten 12 är en könsändring eller en
  försäljningsbegäran hos genbanksansvarig. Ett mejl med foton går inte in i någon post med `ref_type`: där går de inte
  att spara.
- Svaret räknas som vilket svar som helst: det avslutar väntan, och handläggaren får notisen `svar`. Ett mejl som kom
  före frågorna eller begäran som posten väntar på avslutar inte väntan, och inte heller ett svar på en äldre fråga.
- `detail` har utöver det vanliga `moved_from`, `moved_by`, `received_at` (när mejlet kom), `before` (lägena före flytten),
  `unknown_sender` när avsändaren är okänd (en uppladdning har `sender_user`) och `unverified` när Gmail inte godkände den. Adressen står aldrig
  där. `colleague`, `shared_address` och `forwarded` följer med från mejlets `inkommen`; med `shared_address` visas inget
  namn.
  `uploader` sätts aldrig, så svaret visas inte i Mina inskick för den andra postens avsändare. Den som laddade upp ett
  flyttat foto ser sitt eget inskick, och får `klar` när ärendet som fotot ligger i är klart.
- Texten, ämnet och namnen på det som inte sparades flyttas, de kopieras inte: de gallras med posten de ligger i. När
  avsändaren raderas försvinner texten och fotona också där, även om avsändaren blev känd först efter flytten. Raderas
  köparen i en försäljning från ett flyttat foto försvinner adressen också från mejlets post. En flytt väntar på en
  radering som pågår. Mejlets post gallras först när posten 12 inte har något original kvar, så att en radering hittar
  vems fotot är.
- Ett foto som tolkas medan det flyttas tolkas om i den nya posten.
- `angra-flytt` går så länge inget foto är sparat, avfärdat eller väntar på en försäljning, texten finns och mejlets post
  inte är gallrad. Väntan kommer tillbaka om inget annat än andra flyttar har hänt sedan dess, och inget av de svaren
  också skulle ha avslutat den (`ends_wait`). Kan den tidigare
  handläggaren inte längre få mejlets post blir den `ny`. Den behåller sin adress i 30 dagar efter flytten, och öppnas bara med `angra-flytt`.

**Svar 200:** posten där svaret nu ligger, i listform.

### `GET /api/v2/inkorg/status`

**Vem:** de som arbetar i kön. För larmet överst i kön.

```json
{"gmail": {"enabled": true, "last_run_at": "2026-11-14T08:05:00+00:00", "last_error": null, "alarm": false,
           "spam_unread": 0}}
```

`last_run_at` är den senaste körningen som gick igenom, och `last_error` felet från den senaste
körningen: ett mejl som inte gick att läsa (efter tre körningar i rad får det etiketten "Fel vid
inläsning" i brevlådan) eller en körning som avbröts. `alarm` är sant när `last_error` finns, eller när
läsningen är på och inte har gått igenom de senaste 20 minuterna. Gränssnittet visar då en rad
överst i kön. `spam_unread` är antalet olästa mejl i brevlådans skräppost vid senaste körningen
(`null` innan den första); kön visar dem på en egen rad, utan larm. Svar på våra mejl tas ur
skräpposten av jobbet ([inkorg-gmail.md](inkorg-gmail.md)).

## Mina inskick

### `GET /api/v2/inkorg/mina-inskick`

**Vem:** inloggad. Anroparens egna inskick, nyast först, i klartext. Anropet ändrar ingenting.

`POST /api/v2/inkorg/mina-inskick/sedda` markerar anroparens notiser av typen `klar` som
lästa och svarar `{"read": <antal>}`. Sidan "Mina inskick" anropar det från webbläsaren när den
visas, inte när servern bygger sidan: varken en länk till listan eller en hämtning av sidan
ska kunna kvittera någons notiser.

```json
{
  "items": [
    {"id": 12, "status": "klart", "received_at": "2026-11-14T08:01:02+00:00", "herd": "G1", "documents": 2, "individuals": ["G1-2511"],
     "sex_change": null, "exchange": [{"kind": "fraga", "at": "2026-11-15T09:00:00+00:00", "text": "Vilket år?"},
                                      {"kind": "svar", "at": "2026-11-15T12:00:00+00:00", "text": "2025."}],
     "waiting_for_you": false, "dismissed": [{"n": 2, "doc_type": "intyg", "digital": true,
                                              "text": "Intyg 2: Avfärdat. Intyget finns redan digitalt i Stamboken, så fotot behövs inte."}]}
  ]
}
```

| `status` | Visa | Postens läge |
|---|---|---|
| `mottaget` | Mottaget | `ny` |
| `under_arbete` | Under arbete | `tagen`, `vantar_foralder`, `hos_genbanksansvarig` |
| `fragat` | Vi har frågat dig något | `vantar_uppfodare`, `ofullstandig` |
| `klart` | Klart | `klar`, inget dokument avfärdat |
| `delvis_avfardat` | Delvis avfärdat | `klar`, något men inte alla dokument avfärdade |
| `avfardat` | Avfärdat | `klar`, alla dokument avfärdade |
| `avslutat` | Avslutat | `dubblett`, `skrap`; en post vars foton flyttades till en annan post (`…/flytta-svar`) är `under_arbete` tills den är stängd och får sedan dess läge |

`individuals` är numren på kaninerna som sparats från uppladdarens egna dokument i inskicket (inte från
någon annans svar på posten, Jonas 2026-12-09), eller kaninen ett byte av kön gäller;
länka till kaninens sida. `sex_change` är ett byte av kön, se
[Byte av kön](#byte-av-kön-på-en-kanin-med-intyg), annars `null`.
`exchange` är våra mejl till uppladdaren och uppladdarens egna svar, äldst först: `kind`, `at`
och `text`. `fraga` är ett mejl från "Svara avsändaren" (`…/svara`) eller anteckningen när posten
markerades ofullständig, och `svar` är uppladdarens svar.

- Ett svar är uppladdarens bara när mejlläsaren märkte det med `uploader` när det kom in. Svaret
  ska komma från uppladdarens adress i matrikeln eller från kontots, och svara på ett mejl som vi skickade till uppladdaren, till exempel
  från "Svara avsändaren", mejlet om ofullständig post eller påminnelsen. Svaret sparas då som
  uppladdarens (`sender_user`), också när en medlem har samma adress, så att den medlemmens radering
  inte tar det. Också en länks medlem och en mejlad posts avsändare får `uploader` när de svarar på vårt
  mejl till dem från den adressen (#463), och en mejlad posts avsändare när hen svarar på sitt eget mejl
  (#578, se [Mejlade poster](#mejlade-poster)). Bara ett sådant svars dokument räknas som avsändarens i
  `dismissed`, `individuals` och mejlet `inlasning.klar`; ett gallrat svar har ingen märkning och räknas
  inte.
- Andra svar visas inte. Det gäller svar som bara hittades på "(ärende N)", svar från en annan adress
  och svar från tiden före märkningen. En adress kan vara delad, eller ha bytt ägare, så adressen
  ensam avgör inte vems svaret är.
- Ett svar utan text, till exempel med bara bilder, har `text` `null`.
- Frågor till uppfödaren eller genbanksansvarig visas inte, och inte heller svaren på dem eller
  andras svar.
- En gallrad rad visas inte, och inte heller ett svar som kommer senare på en gallrad fråga från
  "Svara avsändaren".
  Gallringen tar texten och vem som svarade.
- Svaret har inga fält för namn, handläggare eller adresser. Texten visas som den mejlades, så det
  som handläggaren skrev i frågan syns för uppladdaren.
- `dismissed` är de avfärdade dokumenten (Jonas 2026-12-09), numrerade i den ordning de kom in, så att
  uppladdaren ser vilket det gäller: `n`, `doc_type` och `digital`. `digital` är `true` för ett foto
  av ett digitalt intyg (`cert_format` `digitalt_v2` eller `v1_pdf`). Sidan skriver "Intyg 2:
  Avfärdat. Intyget finns redan digitalt i Stamboken, så fotot behövs inte." och utan `digital` bara
  "Intyg 2: Avfärdat." (för det som inte är ett intyg "Bild 2"); raden står i `text`, och notisen `klar`
  och mejlet `inlasning.klar` säger detsamma. Ett dokument räknas som avfärdat när det senaste beskedet om det var att det
  avfärdades (`PATCH` `dismissed`) eller fick sin kopia borttagen (`…/kopia`), och det är klart utan
  kopia. En inmatad årsblankett och ett foto från årsrapporten som stängdes vid kontrollen före #463
  är klara men inte avfärdade. Bara uppladdarens egna dokument räknas och numreras: ett foto i någon
  annans svar på posten visas inte, och inte heller `avfardat` eller `delvis_avfardat` beror på det.
  Ett köp som anmäldes med foto har inga sådana rader: fotot tittas bara på.
- `question` är texten i en [fråga om en kanin](#fråga-om-en-kanin), annars `null`.
- `waiting_for_you` är `true` när vi väntar på uppladdarens svar: posten är markerad ofullständig,
  eller den senaste frågan gick till uppladdaren. Sidan ber om ett svar bara då. `fragat` räcker
  inte, eftersom läget är detsamma när frågan gick till uppfödaren.

Den som skickade in med mejl eller via årsrapportens länk har ingen sida Mina inskick och ser
frågorna bara i sin mejl.

## Notiser

Alla har notiser, också den som bara laddar upp. Notiserna gäller poster och nyast kommer först.

| `kind` | `text` | Till |
|---|---|---|
| `ny_post` | Nytt ärende i inkorgen | genbanksansvarig och hjälpare i postens genbank (alla i kön när genbanken är okänd) |
| `tilldelad` | En post har tilldelats dig | den som får posten |
| `overtagen` | Någon har tagit över din post | den som hade posten |
| `lamnad` | En post har lämnats till genbanksansvarig | genbanksansvariga i postens genbank |
| `foralder_inlagd` | Föräldern är inlagd, och posten väntar inte längre | handläggaren |
| `registrering_angrad` | En registrering från ett av dina ärenden har ångrats | handläggaren, när någon annan ångrade på kaninens sida och ärendet har något att spara om (#803) |
| `svar` | Ett svar har kommit in | handläggaren, också för en kollegas svar på **Be en kollega titta** (#409); genbanksansvariga i postens genbank när posten saknar handläggare |
| `titta` | En kollega vill att du tittar på ett ärende | den som handläggaren har bett titta (#409) |
| `klar` | Ditt inskick är klart, eller Ditt inskick är behandlat när något av uppladdarens dokument är avfärdat; då har notisen `lines`, samma rader som `dismissed` i [Mina inskick](#mina-inskick) ("Intyg 2: Avfärdat. …") | uppladdaren; länka till Mina inskick, inte till kön |
| `star_still` | En post har stått still i 14 dagar | genbanksansvariga i postens genbank (alla genbanksansvariga och admin när genbanken är okänd) |
| `folj_upp` | Det är dags att följa upp ett ärende | handläggaren, den dag som är vald med "Påminn mig" (#743); genbanksansvariga i postens genbank när handläggaren inte längre får arbeta med posten |
| `vantat_7` | Ett ärende har väntat i 7 dagar | handläggaren; genbanksansvariga i postens genbank när posten saknar handläggare (#407) |
| `vantat_14` | Ett ärende har väntat i 14 dagar | genbanksansvariga i postens genbank (#407) |
| `omfordelad` | Ett ärende har flyttats från dig till någon annan | den som blir av med ärendet när någon annan tilldelar det (#741) |
| `kopare_borttagen` | En köpare har tagit bort sina uppgifter | genbanksansvariga i försäljningens genbank, med kaninens nummer i `individual_number` och utan `item_id`; se [Raderingslänken](mejl.md#raderingslänken) |
| `forsaljning_begard` | En köpare ber dig godkänna en försäljning | kontot för huvudmedlemmen i besättningen som har kaninen (#374), med kaninens nummer och utan `item_id`; länkar till Min besättning |
| `forsaljning_godkand` | Försäljningen är registrerad | köparen som skickade begäran, eller avsändaren av ärendet, med kaninens nummer, när försäljningen är godkänd eller registrerad direkt; länkar till kaninen |
| `forsaljning_avvisad` | Försäljningen är inte godkänd | köparen som skickade begäran, med kaninens nummer; länkar till Min besättning, där skälet står |
| `forsaljning_skickad` | Försäljningsbegäran är skickad | uppladdaren av ett ärende som handläggaren skapat en försäljningsbegäran från; länkar till Min besättning |
| `forsaljning_atertagen` | Försäljningen behöver inte godkännas | kontot för säljarbesättningens huvudmedlem i stället för `forsaljning_begard`, när köparen eller postens handläggare drar tillbaka begäran (Jonas 2026-12-09); med kaninens nummer, länkar till Min besättning |
| `forsaljning_registrerad` | En kanin från din besättning är registrerad som såld | kontot för säljarbesättningens huvudmedlem när försäljningen har registrerats direkt från en post eller genbanksansvarig har godkänt den i säljarens ställe, också utan e-postadress (Jonas 2026-12-07); med kaninens nummer, länkar till kaninen |
| `kull_kan_slutforas` | Köpet av {nummer} är registrerat. Nu kan du slutföra kullen efter {namn}. | #584: kontot för köparbesättningens huvudmedlem och kontona som sparade kullarna, om de har tillgång till besättningen och inte redan fått den sedan kullen sparades, när honan som en kull i rapporten väntade på kommer in i besättningen på eller före kullens födelsedag; aldrig i sammandraget; länkar till Årsrapport |
| `kull_registreras` | Köpet av {nummer} är registrerat. Registrera kullen efter {namn} under Kullar och parningar. Kullen räknas inte i årsrapporten. | samma, när kullens runda har stängt; länkar till Kullar och parningar |
| `mejladress` | Mejl från Stamboken går nu till adressen i matrikeln: {adressen} | #748, en enda gång (Jonas 2026-12-27): konton vars person har ett aktivt medlemskap och en annan adress i matrikeln än på kontot. `tell_of_register_address` körs vid varje start av riktiga stamboken, men skapar inget om någon sådan notis finns; adressen läses när notisen visas (är kontot bortkopplat från personen står det att mejlen går till kontots adress). Aldrig i sammandraget; länkar till Kontaktuppgifter i Min profil |

En notis blir läst när posten öppnas (`GET /api/v2/inkorg/{id}`), när Mina inskick öppnas
(notiser av typen `klar`) eller genom `…/notiser/las`.

### `GET /api/v2/inkorg/notiser`

Parametrar: `unread=1` bara olästa; `limit` (1–200, standard 50) och `offset`.

```json
{
  "notices": [
    {"id": 40, "kind": "ny_post", "text": "Nytt ärende i inkorgen", "item_id": 12, "individual_number": null, "herd": null, "created_at": "2026-11-14T08:01:02+00:00", "read_at": null}
  ],
  "unread": 3
}
```

`herd` finns bara på notiserna om en försäljningsbegäran (#374): säljarens besättning för
`forsaljning_begard`, annars köparens. Länken till Min besättning öppnar den besättningen.

### `GET /api/v2/inkorg/notiser/antal`

För räknaren vid Notiser i menyn: `{"unread": 3, "works_in_queue": true}`.

### `GET /api/v2/inkorg/behover-dig`

För siffran vid Inkorg i menyn (#743): `{"needs_you": 2}`, samma tal som i den grupperade listan. 403 som för kön.
Menyn läser den för varje sida man går till, när en åtgärd har läst om sidan och när man trycker på Inkorg.

### `POST /api/v2/inkorg/notiser/las`

`{"ids": [40, 41]}` läser de notiserna, `{"all": true}` alla. Andras notiser påverkas aldrig.
**Svar 200:** `{"read": 2, "unread": 1}`. **400** utan `ids` eller `all`.

### `GET` och `PUT /api/v2/inkorg/notiser/installning`

Om notiserna också ska komma per mejl, i det dagliga sammandraget. `PUT` med
`{"mail_enabled": false}`. **Svar 200:** `{"mail_enabled": false}`. Standard är `true`. Notiserna
syns i Stamboken oavsett.

## Fråga om en kanin

`POST /api/v2/individual/<nummer>/fraga` med `{"id": 123, "text": "…"}` är **Skriv till genbanksansvarig** på
kaninens sida (#676): det som ägaren inte kan ändra där, som födelsedatum och föräldrar. **Svar 201:** `{"id": 12}`,
ärendets nummer. Den som har åtkomst till besättningen där kaninen finns får fråga, högst 2000 tecken och högst
fem gånger per kanin och besättning (sedan 409). Samma fråga igen medan ärendet är öppet ger samma ärende. `id` är
kaninen som sidan visar; har numret gått till en annan kanin, eller ändras det medan frågan skickas, blir svaret 409.

Ärendet har `kind` `meddelande`, utan bilder, med `ref_data.kaninfraga` `{individual_id}` och texten "Fråga om
G1-2511: …". Ärendet länkar till kaninen (`mentioned_individuals`) via dess id, också om numret har ändrats sedan
dess. Mina inskick visar texten (`question`). Genbanksansvarig svarar med
[Svara avsändaren](#svara-avsändaren-och-fråga-uppfödaren) och rättar kaninen på dess egen sida. Ärendet gallras som
andra meddelanden, 13 månader efter att det stängts.

## Mejl

Mejlen går genom mejlkön ([mejl.md](mejl.md)) och köas i samma transaktion som ändringen.

- **`inlasning.klar`** till uppladdaren när posten blir `klar`. Ämnesraden är
  "G1-2511 är inlagd i Stamboken (ärende 12)", "Dina kaniner är inlagda i Stamboken
  (ärende 12)" eller "Ditt inskick är klart (ärende 12)", och mejlet listar numren på kaninerna från
  uppladdarens egna dokument, som Mina inskick,
  och länkar till `/stamboken/inskick`. Är något av uppladdarens dokument avfärdat (Jonas
  2026-12-09) är ämnesraden "Ditt inskick är behandlat (ärende 12)", och mejlet listar
  kaninerna under "Inlagt i Stamboken:" och sedan samma rader som Mina inskick, till exempel
  "Intyg 2: Avfärdat. Intyget finns redan digitalt i Stamboken, så fotot behövs inte." Mejlet
  byggs när det skickas, så det säger hur posten står då. Öppnas posten igen innan mejlet gått stoppas det; blir
  en öppnad post klar igen går ett nytt mejl. En mejlad post har ingen uppladdare: mejlet går
  då till avsändarens adress, utan länken, men bara när Gmail har godkänt avsändaren
  (`sender_authenticated`). Det gäller också de två mejlen nedan.
- **`inlasning.kvitto`** till avsändaren av ett mejl med bilder: "Vi har fått 2 bilder.
  Genbanksansvarig lägger in dem." med ämnesraden "Vi har fått dina bilder (ärende 12)". Bara
  när Gmail har godkänt avsändarens domän (SPF eller DKIM), och högst ett per avsändare och dygn.
  Ett textärende från årsrapporten (en förälder som saknas eller Få hjälp, se
  [årsrapporten](arsrapport.md#få-hjälp-473)) får texten "Vi har fått ditt meddelande. Genbanksansvarig
  läser det och svarar dig." med ämnesraden "Vi har fått ditt meddelande (ärende 12)".
  Samma kvitto får den som har klickat **Skriv till genbanksansvarig** på kaninens sida, se
  [Fråga om en kanin](#fråga-om-en-kanin).
- **`inlasning.fraga`** till avsändaren eller besättningens innehavare, se
  [Svara avsändaren och fråga uppfödaren](#svara-avsändaren-och-fråga-uppfödaren).
- **`inlasning.dod_unge`** till huvudmedlemmen i besättningen kullen är född i, när handläggarens sparande har markerat
  ungar som döda (#931). Det säger vilka, och länkar till kullen i Min besättning. En unge som handläggaren valde
  beskrivs med nummer, kön och färg. Har uppfödaren också skickat in ärendet väntar mejlet, och `inlasning.klar` säger
  det i stället. Är ärendet inte stängt efter ett dygn går det för sig. Det stoppas om registreringen har ångrats eller
  raderna har ändrats sedan dess, om besättningen har fått en annan huvudmedlem, och skickas inte till en handläggare
  som själv är uppfödaren.
- **`inlasning.kon`** till avsändaren av ett ärende om kön när det är avgjort, se
  [Byte av kön på en kanin med intyg](#byte-av-kön-på-en-kanin-med-intyg). Ämnesraden är "G1-2112 är nu
  hane i Stamboken (ärende 12)" eller "Könet på G1-2112 ändras inte (ärende 12)", och ett avslag har
  skälet. Mejlet länkar till `/stamboken/inskick`. Kvittot när ärendet skickas är `inlasning.kvitto`.
- **`inlasning.ofullstandig`** till uppladdaren, eller till avsändarens adress för en mejlad post,
  när posten markeras `ofullstandig`. Ämnesraden är "Något saknas i ditt inskick (ärende 12)", och
  mejlet har handläggarens anteckning och datumet då posten tas bort (se [Gallring](#gallring)).
  Raden i mejlkön har bara postens och händelsens id; anteckningen läses ur händelsen när mejlet går,
  och är den gallrad går mejlet utan den. Mejlet stoppas om posten inte längre är `ofullstandig`.
- **`inlasning.paminnelse`** till samma mottagare, en gång, när posten fortfarande är `ofullstandig`
  11 månader efter postens gallringsstart: "Påminnelse: något saknas i ditt inskick (ärende 12)", med samma
  anteckning, om den finns kvar, och datum. Nattjobbet `inbox_purge` köar det.
- **`notis.sammandrag`** kl. 07 varje dag till var och en som har olästa notiser som inget
  sammandrag tagit med och som inte stängt av mejlet. Det listar de olästa notiserna med
  ärendenummer och länkar till `/stamboken/inkorg`. Notiser av typen `klar` och notiserna om en
  försäljningsbegäran (`forsaljning_*`) tas aldrig med: de har sina egna mejl.

Gränssnittet ska därför ha Mina inskick på `/stamboken/inskick` och kön på `/stamboken/inkorg`.

## Tolkning

Fotot av ett intyg kan läsas av en bildmodell på servern, och handläggaren får ett förslag i
formuläret. Förslaget är bara ifyllda fält: inget sparas förrän handläggaren klickar Spara.

**Gången.**

- Ett nytt dokument av typen `intyg` väntar (`vantar`) när tolkningen är på, liksom ett dokument
  som byter typ till `intyg` och ett som får "Tolka igen".
- Ett foto vars kortsida är under 1000 bildpunkter (`MIN_READ_SIDE`) är för litet för handskriften
  och får `for_litet` i stället. Det tolkas inte av sig självt. Handläggaren ser varför och kan be om
  ett större foto, skriva av fälten eller klicka "Tolka igen", som tolkar det ändå.
- Schemaläggarens jobb `inbox_interpret` tar varje minut det äldsta väntande intyget i en öppen
  post, om inget sparats från det: ett dokument per körning. Fotot vrids och rätas upp som
  handläggaren gjort det (`rotation` + `straighten`), men beskärs aldrig till kopians ram, som
  skär bort säljaren och köparen. Det skalas ned till högst 2 000 bildpunkter på längsta sidan och förstärks (grön kanal, delad
  med bakgrunden, sträckt kontrast). Ingen databastransaktion eller -anslutning hålls medan
  modellen läser.
- Varje fält i schemat har en största längd (20 tecken, namn och färg 60, intygsnumret 21: ett mer än
  registret tar, så att det längsta numret aldrig töms). Modellen kan då inte upprepa samma text i ett
  fält tills svaret kapas (#120).
- Svaret hålls först mot schemat: okända nycklar tas bort, ett värde av fel typ räknas som saknat,
  ett värde som fyller hela sin längd är en sådan upprepning och blir tomt (oläsligt), en text
  utan egen längd (säljaren och köparen) kortas till 200 tecken, och NUL-tecken tas bort. Det sparas sedan i `interpretation`,
  förslaget i `proposal`, tolkaren i `interpreter` och tiden i `interpreted_at`. Ett dokument får två försök, sedan är det `misslyckad`.
  Ett svar som kapats vid `num_predict` blir `misslyckad` direkt: ett nytt försök vid temperatur 0 kapas på samma sätt.
- Vrids, rätas upp, köas om eller ändras dokumentet medan modellen läser kastas svaret, och dokumentet
  väntar kvar.

**Kontrollerna** (`app/utils/inbox_proposal.py`). Modellen gissar hellre än lämnar ett fält tomt,
så hur säkert ett fält är avgörs av kontrollerna mot registret, aldrig av modellen:

1. Nummer, datum och antal normaliseras: nummer med och utan mellanslag och bokstav, datum som
   ÅÅMMDD, D/M-ÅÅ och ÅÅÅÅ-MM-DD, "st" i antal. En bokstav läst som siffra (S för 5, O för 0, l för
   1) ger aldrig `läst`.
2. Bara postens genbank söks: kaniner byter aldrig genbank. Ett mejl vars avsändare matrikeln inte
   ger en genbank (adressen finns inte där, eller medlemskapet har besättningar i båda genbankerna
   eller ingen) har ingen genbank; då söks den genbank vars besättningar börjar med bokstaven som
   lästes före kaninens besättningsnummer (G eller M). Postens genbank, som avgör vem som får ta
   posten, sätts från det lästa bara när alla intyg i en ny post pekar ut samma andra genbank (se
   [Flytta till rätt genbank](#flytta-till-rätt-genbank)). Börjar individnumret på intyget med en
   annan bokstav än genbankens nummer säger en kontroll det: antingen är bokstaven fel läst eller
   posten i fel genbank, och det ser handläggaren på fotot.
3. En förälder är bekräftad när numret finns och förälderns egna föräldrar i registret stämmer
   med intyget, minst en av dem och ingen emot. Fel kön eller ett annat namn i registret gör
   föräldern osäker. Kullsyskon har samma föräldrar och födelsedatum, och en felläst siffra landar
   på ett av dem: en förälder med ett kullsyskon av samma kön är bekräftad bara när namnet på
   intyget är dess eget. Förnamnet (orden före "von", "v.", "av", "af", "från" eller "fr.") ska då vara läst
   ord för ord, och inget av orden får likna ett ord i syskonets namn eller i kennelnamnet. En likhet
   ger alltid tvekan, aldrig en bekräftelse. Därför är "Max v. Ekudden" bekräftad när brodern heter
   Mats von Ekudden, men inte Vega när systern heter Vera. Börjar båda namnen med samma ord
   ("Ekuddens Max" och "Ekuddens Stella") ska det också vara läst, men bara orden efter det jämförs.
   "Max Ekudden" och "Stella Ekudden" ger tvekan: inget säger att det sista ordet är kennelnamnet. Far- och morföräldrar föreslås bara under en bekräftad förälder. Står något
   annat på intyget markeras hela grenen, eftersom det lika gärna kan vara föräldern som är fel
   läst. Är en far- eller morförälder inläst med förälderns eget nummer (mormor som mor) har
   modellen läst fel ruta: ingen kanin är sin egen förälder. Då blir grenen osäker i stället för
   avviker. Den rutan jämförs inte med registret, inte heller en ruta med den andra förälderns
   nummer (modellen läste föräldrarnas rad två gånger), och föräldern används inte för att hitta
   kullen. Den andra rutan jämförs som vanligt.
4. Ett nummer ett tecken fel ger registrets nummer som `härlett`, om bara en kanin passar.
5. Kaninens eget nummer: årssiffrorna mot födelsedatumet och numret mot kullen (samma kontroll
   som pappersnumret vid registreringen), och intygsnumret ska vara ledigt. Ett nummer slås upp
   först som skrivet och sedan som registreringen skriver det (G1-25011 är G1-2511): finns en kanin
   med någon av stavningarna föreslås inget annat nummer. Inget nummer föreslås heller när kullens
   intygskvot är fylld, och en kontroll säger det. Numren jämförs på besättning, år, kull och plats. Sparandet
   av en ny kanin nekas (409, `paper_number`) när en kanin i samma kull (mor och födelsedatum) har numret, utan att
   erbjuda ett annat. Har den en annan kull, eller går kullen inte att avgöra, får nummerprövningen fråga.
6. Där intyget och registret skiljer sig blir fältet `avviker`, med båda värdena. Förslaget
   väljer aldrig.

Tolkningen säger inte vilka värden som är överstrukna eller rättade på intyget. En lista över
dem prövades och togs bort 2026-11-15: modellen fyllde den med upprepningar tills svaret klipptes.
Modellen ombeds läsa det som gäller, och kontrollerna mot registret avgör. Finns kaninen redan i
Stamboken prövas den på samma sätt: föräldrarna mot registret, kön och namn, och namnet enligt punkt 3
när kaninen har ett kullsyskon av samma kön, eller av vilket kön som helst när könet på intyget inte är entydigt läst ("Hane?"). Är ett syskons förnamn exakt det lästa, med eller utan kennelnamnet, blir det alltid tvekan. Ett annat födelsedatum än kullens gör den `avviker`, utan värde.
Har den digitalt intyg och går allt igenom blir förslaget bara "finns redan med digitalt intyg". Ger tolkningen inte två
bekräftade föräldrar hjälper registret: en förälder som hittats, eller uppladdarens besättning när
ingen förälder gick att läsa, ger sina kullar. En bekräftad förälder går före en som bara hittats. En enda kull född det lästa datumet fyller i mor och
far som `härlett`; annars listas kullarna i `checks`.

Ett foto från årsrapporten som tolkas efter att kaninen sparats jämförs med den kaninen, vilket
nummer som än lästes. Varje fält i formuläret får ett värde: `läst` när det stämmer med det som
registrerades, `avviker` med det registrerade värdet när det inte gör det, och `osäker` när det är
överstruket eller inte går att läsa. Kontrollerna är desamma som för en kanin som redan finns.
Tolkades fotot innan kaninen sparades, jämförs den sparade tolkningen med kaninen när fotot kopplas
till den, utan någon ny tolkning.

**Säljare och köpare.** Förut skulle tolkningen inte skriva av intygets nedre del, och den vanliga
läsningen ber fortfarande om det: "Säljarens och köparens uppgifter ska inte skrivas av". Jonas
ändrade regeln 2026-11-27, så att försäljningen på ett gammalt intyg kan fyllas i (regel 5 b):

- Den vanliga läsningen sparas först, i en egen kort transaktion. Sedan läser modellen säljaren och
  köparen i ett andra anrop, med ett eget litet schema (`SALE_SCHEMA`: säljarens besättningsnummer,
  köparens namn, utdelningsadress, postnummer, ort, e-post och besättningsnummer, och datumet) och
  en egen prompt. Säljarens namn och telefonnumret skrivs aldrig av. Huvudschemat är oförändrat: ett
  längre schema fick modellen att upprepa ett fält tills svaret klipptes. Dör jobbet under det andra
  anropet finns den vanliga läsningen kvar, och inget försök går åt.
- Svaret hålls mot schemat som det första. Dessutom stryks ett fält som inte kan vara det det
  säger: en e-post som inte har formen av en adress, ett postnummer som inte är fem siffror
  (mellanslag går bra), en säljares besättning som inte är ett besättningsnummer och varje värde
  med ett telefonnummer i, också ett skrivet med 0046 eller med andra streck och mellanslag (U+2010
  till U+2015, minustecknet och hårt mellanslag). Samma telefonkontroll gäller köparens postadress
  när en försäljning sparas. Det som återstår sparas i `interpretation.forsaljning`.
- Bara intyg i kön läses så, i en post utan `ref_type`. Foton som skickas in genom årsrapporten för
  ett köp av en kanin som saknas i Stamboken (S7) blir en vanlig uppladdning och läses så. Ett foto
  från årsrapporten som kontrollerar en registrerad kanin, och ett foto till en köpanmälan, läses
  aldrig så. Ett foto som inte tolkas (`for_litet`) får ingen andra läsning heller, förrän "Tolka
  igen" läser det. Misslyckas det andra anropet, eller är svaret tomt, står den vanliga läsningen kvar
  utan säljare och köpare.
- Det andra anropet görs bara om försäljningen fortfarande kan sparas från dokumentet: det är ett
  intyg, inte klart, ingen försäljning är sparad från det, originalet och läsningen finns kvar och
  posten är öppen. Det prövas under postens lås före anropet och igen innan svaret sparas. Redan när
  dokumentet tas prövas under låset att posten inte har stängts och dokumentet inte blivit klart.
  Har posten stängts, eller dokumentet avfärdats, bytt typ, blivit klart eller fått en försäljning
  sedan läsningen började, sparas inte svaret, också om posten har öppnats igen (postens historik
  avgör). "Tolka igen" efter en försäljning läser alltså bara kaninen.
- Förslaget får `sale`: `buyer_herd` (`{"herd": "G123", "found": true}` när köparens
  besättningsnummer finns i genbanken som det står; annars numret som det lästes, med `"found":
  false` och en kontroll "Köparens besättning … finns inte i genbanken"), `buyer` (`name`,
  `postal_address` som gata och postnummer, `town` och `email`, som de lästes), `date` (ÅÅÅÅ-MM-DD
  när datumet går att tolka), `seller_herd` (som det lästes) och `checks`. Säljarens besättning
  jämförs med kaninens ursprungsbesättning, registrets eller, när registret inte bekräftar kaninens
  nummer, den lästa: en annan besättning "avviker", och utan registrets nummer "kan inte bekräftas".
- Inget av det är säkert. Försäljningspanelen visar det under "Från fotot", och "Fyll i från fotot"
  lägger in det först när handläggaren klickar: besättningen när den finns i genbanken, annars
  köparen utanför föreningen med e-posten bara för föreningens mejl (`notice_only`) för en
  försäljning utan försäljningsbevis (från 2027 med en vald orsak). Köparen börjar då från tomma fält.
  Byter handläggaren till försäljningsbeviset, försvinner e-posten från fotot, så att den aldrig
  blir en kontaktadress; en e-post som handläggaren ändrat står kvar. Finns
  besättningen som lästes inte i genbanken töms besättningen och köparen, och panelen ber
  handläggaren välja. Telefon och köparens kryss fylls aldrig i. Ändras eller försvinner läsningen
  (posten stängdes och öppnades igen) töms det som fylldes i från den, och sparandet skickar
  `from_photo`, så att servern nekar en försäljning vars läsning är borta. När försäljningen är
  sparad visar panelen bara det.
- Bara köns arbetare (admin, genbanksansvariga och hjälpare) får `sale`, i `GET …/{id}` och i
  svaren på dokumentets åtgärder. De ser redan originalet. Uppladdaren ser inte posten, och varken
  "Mina inskick" eller årsrapportens ärenden visar tolkningen.
- `sale` och `interpretation.forsaljning` tas bort när en försäljning sparas från dokumentet
  (`…/overlat`; köparen finns sedan i `buyer_contact` under sina egna regler), när dokumentet blir
  klart, avfärdas eller byter typ från intyg, och när posten stängs. Gallringen och raderingen tar
  hela tolkningen med originalet, som förut.

**Inställningar** (`.docker/api-variables.env`):

| Variabel | Värde | Standard |
|---|---|---|
| `INLASNING_TOLKARE` | `av` (ingen tolkning) eller `gemma` (Gemma i Ollama) | `av` |
| `INLASNING_MODELL` | modellens namn i Ollama | `gemma4` |
| `OLLAMA_URL` | Ollama-servern | `http://ollama:11434` |

**Driften.** Modellen körs i tjänsten `ollama` i `docker-compose.production.yml` och
`docker-compose.local-production.yml`. Den startar bara med profilen `tolkning`, så varken en vanlig
`up`, e2e-stacken eller pytest-stacken startar den. Tjänsten publicerar ingen port: bara `api` når
den, på `http://ollama:11434`. Den får högst 6 processorer, laddar ur modellen efter fem minuter
utan arbete (`OLLAMA_KEEP_ALIVE=5m`) och sparar modellerna i volymen `ollama_models`. Att slå på
tolkningen:

1. Starta tjänsten: `docker compose -f docker-compose.production.yml --profile tolkning up -d ollama`.
2. Hämta modellen en gång: `docker compose -f docker-compose.production.yml exec ollama ollama pull gemma4`.
3. Sätt `INLASNING_TOLKARE=gemma` i `.docker/api-variables.env` och starta om `api`.

Medan modellen läser behöver Ollama omkring 8,5 GB minne, utöver resten av stacken; mät med
`docker stats` att allt ryms innan tolkningen slås på. Ett foto tar minuter utan grafikkort, så
kön tolkas i bakgrunden och förslaget är bara handläggarens.

Med `av` kommer dokumenten in med `interpretation_status: "av"`, och kön fungerar som utan
tolkning. Ett okänt värde räknas som `av`. Tolkaren är ett gränssnitt, `interpret(bild, schema) ->
dict` i `app/utils/inbox_interpreter.py`, och en andra tolkare läggs till i `INTERPRETERS`. En
tolkare som skickar foton från servern kräver styrelsens beslut och ett avtal först.

### Var fälten sitter på fotot

Arbetsvyn ritar en ram på fotot runt fältet för raden som handläggaren arbetar med (#834): den öppna raden under "Att
avgöra", eller den som senast hade fokus. Ett svar från servern flyttar den inte från en rad som handläggaren har gått
till själv. Färganteckning visar färgens ruta. Ramen visas inte medan ett utsnitt till ett mejl ramas in. Servern räknar ut rutorna när
fotot har kommit in, och dokumentet har dem i `field_frames`:

```json
{
  "field_frames": {
    "paper_number": [[0.0961, 0.1758], [0.5297, 0.1751], [0.5301, 0.2047], [0.0963, 0.2055]],
    "father": [[0.0966, 0.3584], [0.5311, 0.3579], [0.5318, 0.4146], [0.0969, 0.4152]]
  }
}
```

- Varje ruta är fyra hörn, `[x, y]`, i läsordning på blanketten: övre vänstra, övre högra, nedre högra
  och nedre vänstra. Fotot är sällan taget rakt uppifrån, så rutan är en fyrhörning: rita den
  som en polygon.
- `x` och `y` är bråkdelar av fotot som det visas med dokumentets `rotation` och `straighten` (ram F, som
  `mask_rects`). API:t räknar om rutorna varje gång, så svaret på `PATCH` har dem för den nya
  vridningen. Visar vyn en vridning som inte är sparad än gäller de inte: rita ingen ram förrän svaret
  har kommit.
- Rutorna gäller originalet (`…/original`), inte den beskurna kopian på kaninen.
- Nycklarna är fälten i `proposal.fields`: `paper_number`, `name`, `sex`, `birth_date`, `color`,
  `eye_color`, `claw_color`, `belly_color`, `litter_size`, `litter_size6w`, `father`, `mother`, `farfar`,
  `farmor`, `morfar` och `mormor`. Rutan för en förälder täcker numret och namnet. Intygsnumret
  (`paper_certificate`) har ingen ruta.
- Ett fält utan nyckel har ingen ram: det finns inte på blanketten, syns inte på fotot eller sitter för
  osäkert. `null` betyder att fotot visas utan ramar: det är inte läst än, inget fält gick att placera, eller
  originalet är raderat. Vyn behöver inte skilja dem åt.
- Den som får se originalet får se rutorna: de finns bara i svaren till dem som arbetar i kön.

**Så räknas de ut** (`app/utils/inbox_frames.py`). Tesseract läser fotot på servern, och bara orden i
blankettens tryckta etiketter ("Namn", "Kön", "Farfar") behålls. Allt annat som lästes kastas direkt, utan att
sparas eller loggas. Blankettens karta passas in efter etiketterna och ger rutorna, som sparas i fotots egna
bildpunkter (`inbox_document.field_frames`). Kartorna ligger i `app/utils/data/inbox_forms.json`: det gröna
handskrivna intyget, den äldre handskrivna blanketten, som saknar ögonfärg, klofärg och färg på buken, och
datormallen. Det nya pappersintyget och de digitala intygen har ingen karta och får inga rutor.

**En ram på fel ställe är värre än ingen.** Rutor sparas bara när

- minst 16 etiketter sitter rätt, och de är minst tre fjärdedelar av blankettens ord som lästes på fotot,
- minst fyra av dem sitter på var sida om blankettens mitt, och de täcker minst en fjärdedel av dess höjd: en
  enda kolumn säger för lite om var den andra ligger,
- nio av tio etiketter ligger inom 0,15 radhöjder från där de andra etiketterna säger att de ska ligga, och
- rutan flyttar sig mindre än 0,2 radhöjder när en femtedel av etiketterna tas bort, vilken femtedel det än är.

Den blankett som flest etiketter passar är den på fotot. Klarar den inte gränserna sparas inga rutor, även om en
annan blankett gör det. Det gäller också när ett ord som blanketten bara har en gång lästes på två ställen: då
ligger det mer än ett intyg på fotot.

Ett enskilt fält lämnas bort när det når utanför fotot, när ingen etikett lästes på dess egen rad (eller på
raderna både ovanför och nedanför), och när två blanketter passar in men har fältet på olika ställen. En
förälder eller far- och morförälder får ingen ruta om rubriken ovanför ("Farmor") inte lästes.

**När.** Jobbet `inbox_interpret` läser ett foto per körning, före bildtolkningen och aldrig samtidigt med den.
Fotot som bildtolkningen tar härnäst går först, annars det äldsta som väntar. Det gäller samma intyg som
tolkningen (`readable`), också när tolkningen är avstängd och när fotot är för litet för den. Ligger fotot på
sidan prövas de andra kvartsvridningarna, högst två minuter per foto. Går läsningen fel, eller tar den för lång tid, visas fotot utan
ramar och ärendet påverkas inte. Ett foto utan rutor läses igen när handläggaren vrider eller rätar upp det
och vid "Tolka igen", som kräver att bildtolkningen är på. Rutor som finns gäller i alla vridningar och räknas inte om.

## Gallring

Nattjobbet `inbox_purge` (kl. 03:45 i schemaläggarens ledare, `app/utils/inbox_purge.py`) gallrar kön.
Varje regel körs för sig, så att en regel som fallerar inte hoppar över de andra, och en regel som körs
igen ändrar ingenting. En månad är 365,25/12 dagar avrundat uppåt till hela dagar, som i
kommandologgen: 12 månader är 366 dagar och 13 månader 396.

**Gallringsstart.** Originalen, texten och `ofullstandig` räknar från den senaste av tre tidpunkter:
när posten kom in, avsändarens senaste svar på den (händelsen `svar`, som också lägger till bilder och
text på en gammal post) och när posten senast markerades `ofullstandig`.

| Vad | Gallras |
|---|---|
| Originalet till ett intyg eller bevis (`doc_type` `intyg`, `bevis`) | `INLASNING_ORIGINAL_MANADER` månader (standard 12) efter postens gallringsstart (se nedan), i alla lägen |
| Originalet till ett dokument med `purge_after` satt, utom en årsblankett | när tidpunkten har passerat, också före månaderna. Tolkningen och förslaget går med originalet. Årsrapporten sätter den på varje sida av en årsblankett när blanketten matas in, eftersom fotot visar bankkonto och underskrift, men fotot av en inmatad årsblankett sparas tills styrelsen har beslutat hur länge (#568) |
| Bevisets original | också när kaninen sålts vidare: en senare `TRANSFER` från köparens besättning som inte är makulerad. Försäljningens rad i besättningshistoriken står kvar |
| Det som en anonymisering inte såg (`purge_erased_members`): en anonymiserad medlem som köpare och foton som visar medlemmen eller hör till en försäljning till medlemmen | varje natt, se [En person raderas](#en-person-raderas) |
| Postens `message` samt `text`, `subject`, `note`, `not_saved`, `not_saved_reasons`, `sender_member`, `sender_user` och `uploader` i händelserna | samtidigt som originalen, för en post som har dokument. Händelserna står kvar med typ, tid och person |
| Händelsen `anteckning`, och `varfor` ("Varför?") i en `lage` | 12 månader efter att den skrevs (`purge_notes`). Övrig textgallring efter ålder rör dem inte |
| Händelsen `oppnad` | 13 månader efter händelsen |
| Förklaringen (`message`) i ett avgjort byte av kön, och texten i dess frågor, svar och avslag | 12 månader efter stängningen (`purge_sex_reasons`) |
| En stängd post av typen `meddelande` eller `mail` utan dokument, även när mejlet bara hade en länkad bild eller avvisade bilagor, ett avgjort byte av kön (med allt som hör till) och en avslutad försäljningsbegäran hos genbanksansvarig, samt en uppladdning vars foton har flyttats till en annan post (#878) | 13 månader efter stängningen; en post vars mejl har flyttats till en annan post (#412) tidigast när den posten inte har något original kvar |
| En post i läget `skrap` | 30 dagar efter stängningen |
| Ett foto från årsrapporten som hålls för ett köp eller en kanin (`ref_data` `syfte`) och inte har skickats, blivit en anmälans eller bundits till en kanin | ett dygn efter att det kom in, med sin fil, om inget har sparats från det i kön |
| En post i läget `ofullstandig` | 12 månader efter postens gallringsstart; mejl när den markeras och efter 11 månader (se [Mejl](#mejl)) |
| `sender_address` på en stängd post | när inget mejl till avsändaren väntar, senast 30 dagar efter stängningen, också när Gmail-läsningen är avstängd |
| `gmail_processed` | 60 dagar |
| `member_change_request`, årsrapportens kontaktändringar (en e-poständring från blankett har den gamla och den nya adressen) | 30 dagar efter att raden bekräftats, förfallit eller återkallats |
| Kopian på kaninen och spåret i `inbox_operation` | aldrig |

- En post raderas med sina dokument, händelser, notiser och original, och mejlkön glömmer avsändarens
  adress (`forget_recipient("inbox_sender", id)`). En post där något dokument har lagts på en kanin (en
  kopia, en registrering, en försäljning, eller någon skrivning som har en rad i `inbox_operation`)
  raderas aldrig, så att spåret "inlagd från foto av" behåller sitt dokument. När en sådan post skulle
  ha raderats gallras i stället alla dess original och dess text.
- Ett bevis med två kaniner (#507) behåller fotot när bara den ena kaninens köpare tas bort (försäljningen ångras,
  kaninen dör, gallring) och den andra försäljningen ännu har en köpare. Raderas båda köparna i samma anrop, eller
  köparen begär radering, tas fotot bort.
- Originalen till andra dokumenttyper (`arsblankett`, `annat`) gallras bara med sin post.
- En post med en inmatad årsblankett (en `arsblankett` med `purge_after` och sitt original kvar) raderas inte av nattjobbet, inte
  heller i läget `skrap` eller `ofullstandig`. Den gallras som en post där något lagts på en kanin: dess
  andra original och dess text tas bort, men blankettens sidor behåller sina original tills styrelsen har
  beslutat hur länge fotot sparas (#568). En inmatad sida kan inte byta typ.
- `original_path` släpps i databasen innan filen tas bort, och bara filer direkt i `inkorg/original/`
  under `PRIVATE_UPLOAD_FOLDER` tas bort. Loggen visar antal, aldrig namn eller sökvägar.
- En fil direkt i `inkorg/original/` eller `inkorg/kopia/` som ingen rad pekar på och som är äldre än
  ett dygn tas bort av nattjobbet: en borttagning som misslyckades efter commit, ett inskick som
  rullades tillbaka eller en halvskriven fil. Ett dygn, så att ett inskick som pågår aldrig rörs.
- När originalet är borta har dokumentet `has_original: false`, `…/original` svarar 404 och kopian kan
  inte göras om. Kopian på kaninen visas som förut. Tolkningens svar (`interpretation`) och förslaget
  (`proposal`) är en avskrift av fotot och raderas med originalet, också vid radering på begäran.
  Rutorna på fotot (`field_frames`) raderas samtidigt.

**Inställning** (`.docker/api-variables.env`): `INLASNING_ORIGINAL_MANADER`, hela månader, minst 1,
standard 12.

### En person raderas

Anteckningar om personen (`about_member`, `about_user`) tas bort, liksom alla anteckningar och `varfor` i de
poster vars text raderas för personen, också vid radering på begäran (`…/radera-original` och en köpare
utanför föreningen). En person som bara nämns i texten hittas inte.

När en person anonymiseras i matrikeln (`anonymize_person`) raderas originalen till de dokument där
personen är sparad som säljare eller köpare, och texten i deras poster. Det gäller också varje dokument som är
kopplat till en försäljning till personen som medlem (#507), på plats 1 eller 2, även ett som kopplades innan ett
senare bevis angav medlemmen som köpare, och ett som pekar på en rad som en rättelse sedan ersatte eller som en
ångring återställde, men inte en rad med en annan medlem som köpare. När ett intyg sparas är
säljaren innehavaren av kaninens ursprungsbesättning (intyget är uppfödarens) och köparen innehavaren
av besättningen kaninen står i nu, om det är en annan av föreningens. Vid en försäljning är säljaren
innehavaren av säljarens besättning och köparen innehavaren av köparens besättning vid en försäljning
till en medlem; de står kvar om intyget sparas efter försäljningen genom samma dokument. När en årsblankett
matas in sparas besättningens innehavare som säljare på blankettens sidor, om ingen redan står där. Innehavaren är medlemskapets
huvudmedlem i matrikeln. Finns en kopia är den det enda som blir kvar, med säljar- och köparblocket
täckt.

Nattjobbet gör om det som anonymiseringen inte såg, när en försäljning eller ett bevis sparades i samma stund
(`purge_erased_members`, #507). En försäljning som har en anonymiserad medlem som köpare förlorar medlemmen, och
foton som visar medlemmen raderas som ovan. Köpare med kontaktuppgifter rör regeln inte.

Det personen själv har skickat in raderas också: poster där personen är den matchade avsändaren av ett
mejl eller den som skickade (`member`, också foton och köpanmälningar som skickats genom
årsrapporten) och poster som personens konto har laddat upp. En sådan post som inte har lagt något på
en kanin raderas med sina filer. En post som har det står kvar utan original, text,
`sender_address` och `message_id_hash`, och mejl till avsändaren som ännu inte har gått stoppas (`cancelled`), och mejlkön
glömmer adressen. På andras ärenden rensas fritexten i de svar som vid inläsningen kopplades till
personen eller personens konto. Ämne, svarstext, avvisade filnamn och bilageskäl tas bort tillsammans
med avsändarkopplingen. Händelsens tid och dokumentreferenser finns kvar.

Avsändarkopplingen sparas från och med driftsättningen. Svar på andras ärenden som lästes in
tidigare saknar kopplingen och rensas därför inte när avsändaren anonymiseras.

### `POST /api/v2/inkorg/{id}/dokument/{dok}/radera-original`

Samma sak för ett dokument på begäran, till exempel när en köpare utanför föreningen ber om det.
Originalet raderas, postens text också, och händelsen `original_raderat` loggas. Ett nytt anrop loggas
igen men har inget mer att radera.

**Vem:** genbanksansvarig för postens genbank och admin (en post utan genbank: alla
genbanksansvariga), i alla lägen.

**Svar 200:** `{"item": <post i listform>, "document": <dokument>}`.

**Fel:** 403 för en hjälpare och för den som inte arbetar i kön; 404 när posten inte finns eller
dokumentet inte hör till den.

### `DELETE /api/v2/inkorg/{id}/dokument/{dok}/kopia`

Tar bort dokumentets maskade kopia, till exempel när den är dåligt maskad och originalet är raderat,
så att `…/maskning` inte kan göra om den, eller när fotot visar ett digitalt intyg (knappen "Ta bort
kopian" i arbetsvyn, efter en fråga på sidan). Kopian försvinner från kaninens sida och filen raderas
efter commit, och dokumentet räknas som avfärdat. Valfri kropp `{"cert_format": "digitalt_v2"}` eller
`"v1_pdf"` sparar formatet med (400 för ett annat), och dokumentet blir klart, också i en post som
öppnats igen; är alla dokument klara stängs posten. `seen_cert_format` är formatet som vyn visade som
sparat: står ett annat format på dokumentet nu (någon har rättat det och gjort om kopian) svarar anropet
409 och inget tas bort. Händelsen `kopia_borttagen` loggas med formatet, utan fritext.

**Vem:** genbanksansvarig för kaninens genbank och admin, i alla lägen. Bekräftelsen
(`verified_at`, `verified_by`) tas bort med kopian.

**Svar 200:** `{"item": <post i listform>, "document": <dokument>}`.

**Fel:** 403 för en hjälpare och för den som inte arbetar i kön; 404 när posten inte finns eller
dokumentet inte hör till den; 409 när dokumentet inte har någon kopia.

## Gränser och sådant gränssnittet behöver veta

- En fil får vara högst 25 MB och en begäran till uppladdningen högst 50 MB allt som allt, filer och
  formulär tillsammans: lika mycket som nginx släpper igenom på uppladdningssidorna
  (`client_max_body_size 50M` i en egen location; resten av sajten har 10M). Next.js
  släpper igenom lika mycket till Server Actions och middleware (`bodySizeLimit` och
  `proxyClientMaxBodySize` i `next.config.js`). Ett större inskick nekas med 413 (problem+json när
  begäran når Flask, annars nginx egen sida), så gränssnittet räknar filernas storlek före
  sändningen (högst 25 MB per fil och 48 MB allt som allt) och ber om ett nytt inskick för resten.
  Kaninens foto och årsrapportens foto tar högst 26 MB (en fil och formuläret), Tyck till 9 MB och
  resten av API:t 11 MB.
- Telefonens filväljare: `<input type="file" accept="image/*,application/pdf" multiple>` ger både
  kamera och bildbibliotek.
- Bilderna kräver inloggningens cookie. Använd dem som `src` i samma ursprung, eller hämta dem
  genom servern.
- Ordlistans termer gäller i gränssnittet: "Uppfödare", "Genbanksansvarig", "Pappersintyg",
  "Intygsnummer". Endpointen heter `…/overlat`, men i gränssnittet är det en försäljning.
