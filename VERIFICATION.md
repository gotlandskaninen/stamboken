# Verifiera en UI-ändring

Det som är särskilt för Stamboken när en ändring i gränssnittet kontrolleras: roller, bredder,
testdata, lokal körning och var CI lägger bilderna. Skillen `verify-ui` läser filen. Hur testerna
fungerar och reglerna för nya e2e-tester står i [TESTING.md](TESTING.md).

## Tillåtna miljöer

- **Lokalt:** en egen stack med seedad testdata, se [Köra lokalt](#köra-lokalt).
- **GitHub Actions:** arbetsflödena på PR:en.
- **Aldrig** gotlandskaninen.se eller någon annan server, inte heller testmiljön där: den är en kopia av
  riktiga uppgifter. Kör aldrig pytest mot en stack du klickar i, testerna tömmer databasen.
- Logga bara in med testkontona nedan. Mejl skickas inte: stacken kör `MAIL_MODE=log`.

## Roller och testkonton

Kontona skapas av [`app/cli/create_test_users.py`](app/cli/create_test_users.py), där lösenorden står.
I specar importeras de från `TEST_USERS` i [`next-app/e2e-shared/auth.ts`](next-app/e2e-shared/auth.ts), utom
`test-mk-manager`, `test-mk-owner`, `test-dual` och `test-family`: lägg till dem där när en spec behöver dem.
Besättningarna gäller den seedade stacken.

| Konto | Roll |
|---|---|
| `test-admin` | administratör |
| `test-gk-manager`, `test-mk-manager` | genbanksansvarig för gotlandskanin, för mellerudskanin |
| `test-gk-helper` | genbankshjälpare, gotlandskanin |
| `test-gk-owner`, `test-gk-owner-promoted` | uppfödare i G1274 med ägarroll; den andra har `v2_prod_access` |
| `test-mk-owner`, `test-dual` | uppfödare i M1220; i både G1274 och M1220 |
| `test-empty` | uppfödare i G1500, som saknar kaniner |
| `test-member` | huvudmedlem, G1274 genom medlemskapet |
| `test-family` | familjemedlem i samma medlemskap, utan egen tillgång till besättningen |
| `test-keeper` | skötare med tillgång till G1274; har en annan e-postadress i matrikeln än på kontot |
| `test-buyer`, `test-newcomer` | medlem med besättningen G9960; medlem utan besättning |

Rollen matrikeladministratör har inget testkonto. Ge den i adminpanelen på din egen stack när den
behöver prövas. Årsrapportens egna konton (`seed-…`) skrivs ut av `flask seed arsrapport`.

### Vem som inte får

Pröva minst en roll utan behörighet för varje område som ändringen rör.

| Område | Får | Pröva utan behörighet | Ska ge |
|---|---|---|---|
| Allt under `/stamboken` och `/medlem`, utom kontrollsidan nedan | inloggade | utloggad | inloggningen, med `return_to` |
| Kontrollsidan `/stamboken/verifiera/<uuid>` (QR på intyget) | alla, också utloggade | – | aldrig inloggningen; ett okänt id får ett besked på sidan |
| Min besättning | den som har en besättning | `test-newcomer` | skickas till sin startsida |
| Någon annans besättning (`?herd=`) | alla inloggade får läsa | `test-empty` på G1274 | inga knappar som ändrar |
| Kaninens sida, ändra | den som har tillgång till besättningen (också skötare och familjemedlem med tillgång), genbankens ansvariga, administratör | `test-empty` på en kanin i G1274 | sidan går att läsa men inte ändra |
| Annonsera från kaninens sida | huvudmedlemmen, skötare och familjemedlem med tillgång | `test-gk-owner` (bara den äldre ägarrollen) | ingen länk Annonsera, och texten "Ditt konto är inte kopplat till medlemsregistret." |
| Svara på en annons för besättningar | aktiv medlem med tillgång till en aktiv besättning i genbanken, genbankens ansvariga, administratör | `test-newcomer` | får läsa men inte svara |
| Blanketter | besättning, genbanksansvarig, administratör | `test-newcomer` | "Blanketterna är för dig som har en besättning." |
| Genetik | genbanksansvarig, administratör | `test-gk-owner` | "Den här sidan är till för genbanksansvariga." |
| Inkorg, Registrera, Handbok, årsrapportens status | genbankshjälpare, genbanksansvarig, administratör | `test-gk-owner` | 404-sidan |
| Adminpanelen: besättningar, genbanker, köpare, bilder, utskick | genbanksansvarig, administratör | `test-gk-helper` | 404 |
| Adminpanelen: användare, system | administratör | `test-gk-manager` | 404 |
| Matrikeln, statistik, ansökningar | matrikeladministratör, genbanksansvarig, administratör | `test-gk-helper` | "Du har ingen behörighet till matrikeln." |
| Matrikeln, ändra medlemskap och personer, exportera | matrikeladministratör, administratör | `test-gk-manager` | får läsa, och koppla eller skapa besättningar i sin egen genbank, men inte ändra medlemskapet eller exportera |
| Matrikelguiden | matrikeladministratör, administratör | `test-gk-manager` | 404 |

På en sida som rollen får läsa räcker det inte att den öppnas: kontrollera också att knappar och uppgifter
som rollen inte ska ha saknas. Hjälparen ser till exempel årsrapportens status utan telefonnummer.

De publika sidorna, också annonserna, läses av alla: pröva dem utloggad och som medlem. Projektet har ingen
gemensam spec som går igenom alla sidor per roll, så skriv nekandet i specen för området.

Rör ändringen uppgifter i en viss genbank, pröva också `test-mk-manager` mot gotlandskaninens data.
Behörigheten avgörs i Flask ([ADR-0014](docs/adr/0014-authorization-model.md)), så ett nytt API-anrop
behöver också ett pytest för rollen som nekas.

## Bredder

| Område | Bredd | Källa |
|---|---|---|
| Uppfödarens sidor och de publika sidorna | 375 × 812 först, sedan en bredd mellan 640 och 899 (till exempel 768 × 1024) och 1280 × 900 | [ADR-0010](docs/adr/0010-mobile-first-responsive-strategy.md) |
| Sidor för genbanksansvariga, matrikeln och adminpanelen | 1280 × 900 först; 375 × 812 ska gå att läsa | ADR-0010 |
| Stambokens meny | 1279 och 1280 px: där byter den mellan låda och länkar | `WIDE_NAV` i `nav-items.ts`, `mobilmeny.spec.ts` |
| De publika sidornas meny | 899 och 900 px, av samma skäl | `PublicNav.tsx`, `MobileDrawer.client.tsx` (`md`) |

Playwright-konfigurationen har inga projekt per bredd. Varje spec sätter sin egen, med
`test.use({ viewport: … })` eller `page.setViewportSize`. Lägg till `hasTouch` och `isMobile` när
tryckytor och fält ska mätas (`touch-targets.spec.ts`).

## Testdatans lägen

Allt är påhittat. `flask seed create` och `flask seed arsrapport` i [`app/cli/seed.py`](app/cli/seed.py)
är källan.

- **Besättningar:** G1274 med omkring 20 aktiva kaniner, G1398, G1500 (tom), M1220, M940; G95 och M1603
  (inaktiva); GX1 och MX1 (utanför genbanken).
- **Kaniner:** utan kön (G1274-2114), död (G1274-2011), såld till en annan besättning (G1274-2312), utan
  färg, utan intyg, med gammalt nummerformat.
- **Kullar:** 14 ungar, 0 ungar, en pågående dräktighet i M1220.
- **Årsrapporten:** en runda för 2025 som ingen genbank har aktiverat, och inga svar. Aktivera den som
  genbanksansvarig på statussidan innan du provar som uppfödare. G9001 är ett vanligt fall, G9002 en pappersblankett i
  inkorgen, G9003 ingen e-post, G9004 183 kaniner. M9001–M9007, M9101 och M9102 är typfallen i
  `arsrapport-typer.spec.ts`; M9201–M9203 hör till de personliga länkarna.
- **Saknas i seeden:** medlemsansökningar och annonser, som specarna skapar själva, och CMS-sidor: `/kontakt` och
  de andra föreningssidorna svarar 404 tills de är inlagda enligt
  [docs/local-cms-testing.md](docs/local-cms-testing.md).

Specarna `mutation-*` och `arsrapport-*` ändrar data. `arsrapport-runda.spec.ts` kräver en nyseedad databas
där ingen har aktiverat rundan. När testdatan inte längre stämmer: riv stacken och börja om.

## Köra lokalt

Kör bara de specar du har ändrat. Hela sviten körs i Actions.

Arbeta i en egen worktree. Alla kommandon körs i dess rot eller i `next-app/`, för `docker compose` väljer stack
efter katalogen.

**Portar.** Stacken tar 80, 443, 3000, 5432 och 9090, så bara en ryms på datorn åt gången. Kontrollera att de
är lediga. Skriver kommandot ut något, är porten upptagen: se vems det är med `docker ps`, och stoppa aldrig
någon annans stack.

```bash
ss -ltn | grep -E ':(80|443|3000|5432|9090)\s'
```

**Stacken.** Spara det här som `docker-compose.override.yml` i roten, med ditt ämne i `name`. Filen är
gitignorerad och läses automatiskt. Finns det redan en där, är checkouten någon annans: ta en egen worktree.

Filen gör stacken ofarlig: den läser bara mallarna `.env.default`, så att en kopia av produktionens
inställningar i `.docker/` aldrig används (med dem kan API:t läsa och slänga föreningens mejl och skriva till
det riktiga bildlagret). Databaser och uppladdade bilder ligger i egna volymer, och bilderna av programmen har
egna namn.

```yaml
name: stamboken-<ämne>
services:
  database:
    env_file: !override [.docker/database-variables.env.default]
    volumes: !override ["pg:/var/lib/postgresql"]
  cms-database:
    env_file: !override [.docker/cms-database-variables.env.default]
    volumes: !override ["cmspg:/var/lib/postgresql"]
  s3backend:
    image: ${COMPOSE_PROJECT_NAME}-s3backend
    volumes: !override ["s3:/data"]
  api:
    env_file: !override [.docker/database-variables.env.default, .docker/api-variables.env.default]
    environment:
      - RATELIMIT_ENABLED=false
      - ANNONSER=${ANNONSER:-true}
      - LINK_SECRET=local-throwaway
      - HERDBOOK_HOST=https://localhost
      - AUTHCONFIGFILE=/app/tests/auth.ini.test
    volumes: ["public:/app/uppladdningar", "private:/app/skyddat"]
  next-app:
    image: ${COMPOSE_PROJECT_NAME}-next-app
    env_file: !override [.docker/next-app-variables.env.default]
    environment: [CMS_ADMIN_EMAIL=test-admin@test.local]
    volumes: ["public:/app/uppladdningar"]
  nginx:
    ports: !override ["127.0.0.1:80:80", "127.0.0.1:443:443"]
    volumes: !override
      - ./nginx/herdbook.conf:/etc/nginx/user_conf.d/herdbook.conf:ro
      - certs:/etc/letsencrypt
      - ca:/etc/local_ca
      - public:/app/uppladdningar:ro
volumes: {pg: , cmspg: , s3: , public: , private: , certs: , ca: }
```

Starta och seeda. Avbryt om ett kommando misslyckas. `COMPOSE_PROJECT_NAME` i skalet går före `name` i filen, så
utan de första raderna kan kommandona träffa en annan stack:

```bash
set -e
unset COMPOSE_PROJECT_NAME COMPOSE_FILE
test "$(docker compose config | head -1)" = "name: stamboken-<ämne>"
mkdir -p config logs uppladdningar skyddat
docker compose build api next-app s3backend
docker compose run --rm -T api python3 -c "from utils.database import init, DATABASE; DATABASE.connect(reuse_if_open=True); init()"
docker compose up -d
timeout 180 bash -c 'until curl -sf http://localhost:9090/api/health; do sleep 2; done'
docker compose exec -T api flask seed create
docker compose exec -T api flask seed arsrapport
docker compose exec -T api python3 -m cli.create_test_users
```

**Specar.** Playwright använder den server som svarar på port 3000, vems den än är. Kontrollera därför att
`docker compose ps` visar både `api` och `next-app` innan du kör. Låset är samma som i `scripts/ci-local.sh`:

```bash
cd next-app && pnpm install --frozen-lockfile
flock /tmp/stamboken-ci-local.lock env E2E_API_URL=http://localhost:9090 \
  E2E_API_CONTAINER="$(docker compose -p stamboken-<ämne> ps -q api)" \
  pnpm exec playwright test medlem-behorighet touch-targets --reporter=list
```

Filnamnets början väljer inloggning: `admin-`, `manager-`, `public-` (utloggad), `mutation-` (uppfödare
som ändrar data), och allt annat som uppfödare. `arsrapport-lank` kör utloggad.

**Klicka.** Använd `playwright-cli` med en egen session och ett eget värdnamn, så att kakorna inte delas
med andra stackar på `localhost`:

```bash
echo '{"browser":{"contextOptions":{"viewport":{"width":375,"height":812},"hasTouch":true,"isMobile":true,"ignoreHTTPSErrors":true}}}' > telefon.json
echo '{"browser":{"contextOptions":{"viewport":{"width":1280,"height":900},"ignoreHTTPSErrors":true}}}' > dator.json
playwright-cli -s=<ämne> open --config=telefon.json http://<ämne>.localhost:3000/auth/sign-in
playwright-cli -s=<ämne> snapshot
playwright-cli -s=<ämne> screenshot --filename=<fil>.png
```

Byt till `dator.json` för 1280 px. `resize` ändrar bara bredden, och utan `hasTouch` visas inte telefonens större
knappar och fält (`pointer: coarse`).

Hela sidan på en bild: `screenshot --full-page --filename=<fil>.png`. Kör kommandona från en katalog utanför
repot, annars hamnar bilderna i arbetskopian.

Annonserna är på i stacken. Pröva läget där de är av med
`ANNONSER=false docker compose up -d api && docker compose restart next-app`, och slå på dem igen med samma
kommando utan `ANNONSER=false`. Utan omstarten visar menyn och forumsidan det gamla läget i upp till en minut.

**Via nginx** på `https://localhost` öppnar du det som port 3000 inte klarar: genetiksidorna, uppladdade foton
(kaninens foto och profilbilden) och kortadressen `/G1274-2312`. På port 3000 döljs ett foto som inte gick att
hämta, så felet syns inte, och `mutation-rabbit-photos` faller lokalt av samma skäl. Certifikatet är självsignerat;
båda konfigurationerna ovan godtar det.

**Riv** när du är klar:

```bash
playwright-cli -s=<ämne> close
env -u COMPOSE_FILE docker compose -p stamboken-<ämne> down -v
```

Det sista kommandot tar bort stackens databaser och bilder. Skriv alltid ut namnet på din egen stack.

## Skärmbilder från CI

En vanlig grön PR lämnar **inga** skärmbilder. Det som finns:

| Artefakt | Arbetsflöde | När |
|---|---|---|
| `manual-screenshots` | `manual-screenshots.yml` | Körningen är grön och någon bild har ändrats. Manualen och handboken finns i 375 och 1280 px, matrikelguiden och stegen i kodinloggningen bara i 1280 |
| `manual-screenshots-report` | `manual-screenshots.yml` | Bara när körningen är röd |
| `playwright-nextjs-report-1` till `-4` | `playwright.yml` | Bara när den delen är röd: rapport med bild av testet som föll, och spår om det kördes om. `public-code-login` sparar ingetdera |
| `playwright-legacy-report` | `playwright.yml` | Alltid, men bilder bara av test som föll |

`manual-screenshots.yml` körs av sig självt bara när skärmbildsskripten ändras. För en annan PR startar
du det på grenen, väntar tills det är grönt och hämtar bilderna. Agenternas botkonto får inte starta
arbetsflöden (403), så be en person om det första steget, eller ta bilderna lokalt som i [Klicka](#köra-lokalt):

```bash
gh workflow run manual-screenshots.yml --repo gotlandskaninen/stamboken --ref <gren>
gh run list --repo gotlandskaninen/stamboken --workflow manual-screenshots.yml --branch <gren> -L 1
gh run download <run-id> --repo gotlandskaninen/stamboken -n manual-screenshots -D "$(mktemp -d)"
```

En sida som saknas i `next-app/e2e/manual/screenshots.spec.ts` får du ta bilder av lokalt. Hur
bilderna läggs in i manualen står i [docs/manual/README.md](docs/manual/README.md).

## Kända fällor

- **Status 200 är inte tillåtelse.** Årsrapportens status svarar 200 även för den som nekas, eftersom
  sidan strömmas, och matrikeln svarar 200 med texten om behörighet. Kontrollera vad sidan visar.
- **Konsolfel och 500-svar fäller testet** i specarna som importerar `test` från `e2e-shared/test.ts`: alla i
  `e2e/` utom `e2e/admin/` och demosviten. I de sviter som inte använder den, och när du klickar, läser du
  konsolen själv.
- **Tillgänglighetstestet är rådgivande.** `a11y-axe.spec.ts` blir aldrig rött. Läs körningens sammanfattning.
- **Adminpanelens och demons sviter körs inte i CI** (`playwright.admin.config.ts`,
  `playwright.demo.config.ts`). Ändrar du adminpanelen måste rollerna prövas lokalt.
- **Riktiga Stamboken och testmiljön:** stacken ovan har bara det ena API:t och börjar i riktiga Stamboken. Ett
  konto med `v2_prod_access` kan byta läge i menyn, men då finns ingen testmiljö bakom. Växlingen testas av `e2e-access/` i jobbet `Playwright — Legacy (advisory)`, som inte stoppar en PR.
- **`Playwright — Next.js` är inte ett obligatoriskt villkor** i GitHub. Vänta på det ändå.
- **Kodinloggningen är avstängd i stacken**, men på i CI (`KODINLOGGNING`, `SJALVSKAPAT_KONTO_PROD`).
  Inloggningssidan ser därför annorlunda ut lokalt.
- **Specar som bara går i Actions:** `public-code-login`, `arsrapport-lank`, `mutation-kop-draktig-hona` och
  andra som använder en fixtur med kravet `FLASK_ENV=testing`. Fixturen vägrar annars, och det ska den göra.
- **Grönt i Actions betyder inte att allt kördes.** `manager-audit-timeline` och delar av `litter-roster` hoppas
  alltid över, och `public-next-steps` och en del av `landing` när CMS-sidorna saknas. Läs efter `skipped` för
  flödet du ändrar.
- **Inloggningssidan hämtar Googles knapp** från accounts.google.com, och lokalt ger den fel i konsolen. De är inte
  ändringens fel.
- **Designens källor:** repot har varken PRODUCT.md eller DESIGN.md. Granska mot `next-app/src/styles/tokens.css`,
  [ADR-0009](docs/adr/0009-stamboken-design-system.md), `docs/design/` och [docs/ORDLISTA.md](docs/ORDLISTA.md).
- **Den röda rutan "Issue"** nere till vänster är Next.js utvecklingsverktyg, inte en del av sidan. Läs vad
  den säger, men rapportera den inte som layoutfel.

## Per PR och per release

**Varje PR som ändrar gränssnittet:** specar i samma PR för flödena den ändrar, med varje berörd roll, en roll
utan behörighet, bredderna i tabellen och kantfallen, och rapporten nedan som kommentar på PR:en.

**Design:** varje UI-PR kör impeccables detektor på de ändrade sidorna, i 375 och 1280 px. En ny sida och ett
omgjort flöde får också `/impeccable critique`. Detektorn är `~/.claude/skills/impeccable/scripts/impeccable`, nedan
`impeccable`. Så här når den sidan:

- **Utan inloggning:** `impeccable detect --viewport 375x812 http://<ämne>.localhost:3000/<sida>`, och en gång till
  med `--viewport 1280x900`.
- **Bakom inloggning:** lägg till `"launchOptions":{"args":["--remote-debugging-port=<port>"]}` under `browser` i
  `telefon.json` och `dator.json` ([Köra lokalt](#köra-lokalt)). Öppna sidan inloggad med `playwright-cli` och kör
  `impeccable detect --cdp <port> --target <del av adressen>`, en gång per fil. Fönstrets bredd gäller, för
  `--viewport` går inte ihop med `--cdp`. Med bara adressen granskas inloggningssidan i stället.
- **En körning på källfilerna räcker inte:** den prövar varken kontrast eller textstorlek.

`cream-palette` är designsystemets bakgrund: räkna inte med den. Övriga fynd rättas, eller står med skälet på raden
**Design** i rapporten.

**Före en release:** `main` är grön också i Playwright, `manual-screenshots.yml` har körts på `main`, och
`docs/legacy-regression-testing.md` är följd. Releasens nya och omgjorda sidor har fått `/impeccable critique`.

**Klicka för hand:**

- **Varje UI-PR:** huvudflödet en gång, i 375 och 1280 px. Roller och kantfall prövas av specarna.
- **En ny sida, ett omgjort flöde och före en release:** hela genomklickningen, med varje berörd roll och varje
  kantfall i båda bredderna.

**Rapporten** har exakt den här formen, avsnitt 9 i `verify-ui`. Alla rader är med, men `FEL` bara när det finns ett
fel. Är detektorn eller critique inte körd står skälet på raden **Design**. Allt annat som inte är gjort står med
skälet på **Inte verifierat**.

```markdown
### Verifiering <PR>, <datum>, <commit>
CI: <länk till körningen>, skärmdumpar: <artefakt>
Roller: <roll, roll, roll (utan behörighet)>   Bredder: <1280, 375, …>
Nya eller ändrade specar: <fil: vad den kontrollerar>
- [x] <flöde> som <roll>, <bredd>: <prövat av spec | sett i skärmdump | klickat> → <resultat>
- [x] utan behörighet: <meddelandet som visas>
- [x] udda data: <läge> → <resultat>
- [ ] FEL: <vad>, <steg>, <skärmdump> → issue #… / fix i <commit>
Konsol och nätverk: inga fel | <fel>
Design: impeccable detect <n fynd>, critique <poäng eller "ej körd: skäl">
Klickat för hand: <vad och varför det inte kunde vara en spec>
Inte verifierat: <vad och varför>
```
