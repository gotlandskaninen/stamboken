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
I specar importeras de från `TEST_USERS` i [`next-app/e2e-shared/auth.ts`](next-app/e2e-shared/auth.ts).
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
| `test-keeper` | skötare med tillgång till G1274 |
| `test-buyer`, `test-newcomer` | medlem med besättningen G9960; medlem utan besättning |

Rollen matrikeladministratör har inget testkonto. Ge den i adminpanelen på din egen stack när den
behöver prövas. Årsrapportens egna konton (`seed-…`) skrivs ut av `flask seed arsrapport`.

### Vem som inte får

Pröva minst en roll utan behörighet för varje område som ändringen rör.

| Område | Får | Pröva utan behörighet | Ska ge |
|---|---|---|---|
| Allt under `/stamboken` och `/medlem` | inloggade | utloggad | inloggningen, med `return_to` |
| Min besättning | den som har en besättning | `test-newcomer` | skickas till sin startsida |
| Kaninens sida, ändra | besättningens uppfödare, genbanksansvarig | `test-empty` på en kanin i G1274 | sidan går att läsa men inte ändra |
| Blanketter | besättning, genbanksansvarig, administratör | `test-newcomer` | "Blanketterna är för dig som har en besättning." |
| Genetik | genbanksansvarig, administratör | `test-gk-owner` | "Den här sidan är till för genbanksansvariga." |
| Inkorg, Registrera, Handbok, årsrapportens status | genbankshjälpare, genbanksansvarig, administratör | `test-gk-owner` | 404-sidan |
| Adminpanelen: besättningar, genbanker, köpare, bilder, utskick | genbanksansvarig, administratör | `test-gk-helper` | 404 |
| Adminpanelen: användare, system | administratör | `test-gk-manager` | 404 |
| Matrikeln, statistik, ansökningar | matrikeladministratör, genbanksansvarig, administratör | `test-gk-helper` | "Du har ingen behörighet till matrikeln." |
| Matrikelguiden | matrikeladministratör, administratör | `test-gk-manager` | 404 |

Rör ändringen uppgifter i en viss genbank, pröva också `test-mk-manager` mot gotlandskaninens data.
Behörigheten avgörs i Flask ([ADR-0014](docs/adr/0014-authorization-model.md)), så ett nytt API-anrop
behöver också ett pytest för rollen som nekas.

## Bredder

| Område | Bredd | Källa |
|---|---|---|
| Uppfödarens sidor och de publika sidorna | 375 × 812 först, sedan 1280 × 900 | [ADR-0010](docs/adr/0010-mobile-first-responsive-strategy.md) |
| Sidor för genbanksansvariga, matrikeln och adminpanelen | 1280 × 900 först; 375 × 812 ska gå att läsa | ADR-0010 |
| Ändrad layout på uppfödarens sidor | dessutom en bredd från 640 px och en från 900 px | ADR-0010 |
| Menyn och sidhuvudet | 1279 och 1280 px: där byter menyn mellan låda och länkar | `WIDE_NAV` i `nav-items.ts`, `mobilmeny.spec.ts` |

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
- **Årsrapporten:** en öppen gotländsk runda för 2025. G9001 har vanliga svar, G9002 en pappersblankett i
  inkorgen, G9003 ingen e-post, G9004 183 kaniner. M9001–M9007, M9101 och M9102 är typfallen i
  `arsrapport-typer.spec.ts`; M9201–M9203 hör till de personliga länkarna.
- **Saknas i seeden:** medlemsansökningar, CMS-sidor och annonser. Specarna skapar det de behöver.

Specarna `mutation-*` och `arsrapport-*` ändrar data, och några av dem kräver en nyseedad databas. Börja
om med `docker compose down -v` när testdatan inte längre stämmer.

## Köra lokalt

Kör bara de specar du har ändrat. Hela sviten körs i Actions.

**Portar.** Playwright går mot `localhost:3000` och Flask på `:9090`, och grundfilen tar dessutom 5432, 80
och 443. Bara en sådan stack ryms på datorn åt gången. Se efter vem som har portarna först, och stoppa
aldrig någon annans stack:

```bash
docker ps --format '{{.Names}}\t{{.Ports}}' | grep -E ':(3000|9090|5432|80|443)->'
```

**Stacken.** Spara det här som `docker-compose.override.yml` i roten. Filen är gitignorerad och läses
automatiskt. Den lägger databaserna i namngivna volymer, ger bilderna egna namn så att andra checkouts
behåller sina, slår på det CI slår på, håller nginx borta från nätverket och monterar bara den nginx-fil som
stacken klarar.

```yaml
services:
  database:
    volumes: !override ["pg:/var/lib/postgresql"]
  cms-database:
    volumes: !override ["cmspg:/var/lib/postgresql"]
  s3backend:
    image: ${COMPOSE_PROJECT_NAME}-s3backend
    volumes: !override ["s3:/data"]
  api:
    environment:
      - RATELIMIT_ENABLED=false
      - ANNONSER=true
      - LINK_SECRET=local-throwaway
  next-app:
    image: ${COMPOSE_PROJECT_NAME}-next-app
  nginx:
    ports: !override ["127.0.0.1:80:80", "127.0.0.1:443:443"]
    volumes: !override
      - ./nginx/herdbook.conf:/etc/nginx/user_conf.d/herdbook.conf:ro
      - certs:/etc/letsencrypt
      - ca:/etc/local_ca
      - ./uppladdningar:/app/uppladdningar:ro
volumes: {pg: , cmspg: , s3: , certs: , ca: }
```

Starta och seeda, med ett eget projektnamn:

```bash
export COMPOSE_PROJECT_NAME=stamboken-<ämne>
for f in .docker/*.env.default; do cp --update=none "$f" "${f%.default}"; done
mkdir -p config logs uppladdningar skyddat
docker compose build api next-app s3backend
docker compose run --rm -T api python3 -c "from utils.database import init, DATABASE; DATABASE.connect(reuse_if_open=True); init()"
docker compose up -d
timeout 180 bash -c 'until curl -sf http://localhost:9090/api/health; do sleep 2; done'
docker compose exec -T api flask seed create
docker compose exec -T api flask seed arsrapport
docker compose exec -T api python3 -m cli.create_test_users
```

**Specar.** Kör dem bakom samma lås som `scripts/ci-local.sh`, som använder samma portar:

```bash
cd next-app && pnpm install --frozen-lockfile
flock /tmp/stamboken-ci-local.lock env E2E_API_CONTAINER="$COMPOSE_PROJECT_NAME-api-1" \
  pnpm exec playwright test medlem-behorighet touch-targets --reporter=list
```

Filnamnets början väljer inloggning: `admin-`, `manager-`, `public-` (utloggad), `mutation-` (uppfödare
som ändrar data), och allt annat som uppfödare.

**Klicka.** Använd `playwright-cli` med en egen session och ett eget värdnamn, så att kakorna inte delas
med andra stackar på `localhost`:

```bash
playwright-cli -s=<ämne> open http://<ämne>.localhost:3000/auth/sign-in
playwright-cli -s=<ämne> resize 375 812
playwright-cli -s=<ämne> snapshot
playwright-cli -s=<ämne> screenshot --filename=<fil>.png
```

Genetiksidorna behöver nginx: öppna dem på `https://localhost` och godta det självsignerade certifikatet.

**Riv** när du är klar:

```bash
playwright-cli -s=<ämne> close
docker compose down -v
```

## Skärmbilder från CI

En vanlig grön PR lämnar **inga** skärmbilder. Det som finns:

| Artefakt | Arbetsflöde | När |
|---|---|---|
| `manual-screenshots` | `manual-screenshots.yml` | Körningen är grön. Bara bilder i manualen, handboken och matrikelguiden vars pixlar ändrats, i 375 och 1280 px |
| `playwright-nextjs-report-1` till `-4` | `playwright.yml` | Bara när den delen är röd: rapport med bild och spår av testet som föll |
| `playwright-legacy-report` | `playwright.yml` | Alltid, men bilder bara av test som föll |

`manual-screenshots.yml` körs av sig självt bara när skärmbildsskripten ändras. För en annan PR startar
du det på grenen, väntar tills det är grönt och hämtar bilderna:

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
- **Ingen gemensam fixtur för konsolfel.** Specarna importerar `test` direkt från Playwright, så ett fel i
  konsolen eller ett misslyckat anrop fäller inget test. Läs konsolen när du klickar.
- **Tillgänglighetstestet är rådgivande.** `a11y-axe.spec.ts` blir aldrig rött. Läs körningens sammanfattning.
- **Adminpanelens och demons sviter körs inte i CI** (`playwright.admin.config.ts`,
  `playwright.demo.config.ts`). Ändrar du adminpanelen måste rollerna prövas lokalt.
- **Riktiga Stamboken och testmiljön:** stacken ovan har bara det ena API:t och visar alltid riktiga Stamboken.
  Växlingen testas av `e2e-access/` i jobbet `Playwright — Legacy (advisory)`, som inte stoppar en PR.
- **`Playwright — Next.js` är inte ett obligatoriskt villkor** i GitHub. Vänta på det ändå.
- **Kodinloggningen** (`public-code-login.spec.ts`) hoppas över lokalt, och `arsrapport-lank.spec.ts` kräver
  en container med namnet `test-api` och en fil med länkar. Båda körs i Actions.
- **Den röda rutan "Issue"** nere till vänster är Next.js utvecklingsverktyg, inte en del av sidan. Läs vad
  den säger, men rapportera den inte som layoutfel.

## Per PR och per release

**Varje PR som ändrar gränssnittet:** specar för flödena den ändrar i samma PR, en roll utan behörighet,
båda bredderna, udda data, och checklistan från `verify-ui` som kommentar på PR:en.

**Före en release:** `main` är grön också i Playwright, `manual-screenshots.yml` har körts på `main`, och
`docs/legacy-regression-testing.md` är följd.

Hur mycket som dessutom klickas för hand på varje PR är inte avgjort, se
[#721](https://github.com/gotlandskaninen/stamboken/issues/721).
