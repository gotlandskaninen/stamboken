# Så underhålls användarmanualen

Manualen är `next-app/public/stamboken/manual/USER_MANUAL.md`, och skärmbilderna
ligger i samma katalog. Hemsidan läser filen vid varje anrop, så en ändrad manual syns
efter nästa release utan något extra steg. Länkar inom manualen skrivs som GitHubs
rubrikankare (`#logga-in`).

På hemsidan har manualen tre slags sidor (issue #817):

- **Startsidan**, `/stamboken-online/manual`, frågar vad läsaren vill göra. Frågorna står i
  `src/lib/manualQuestions.ts`, var och en med det ankare som svarar. Ett avsnitt utan
  fråga hamnar under "Allt annat i manualen". Skriv en fråga när ett nytt avsnitt svarar
  på något som en medlem undrar, med medlemmens egna ord. Byter en rubrik namn faller
  `manualQuestions.test.ts` tills frågan pekar rätt.
  Överst finns ett sökfält. Sökningen (`src/lib/manualSearch.ts`) sker i läsarens
  webbläsare, och det man skriver skickas aldrig någonstans. Den klarar böjningar, stavfel
  och medlemmarnas egna ord, som står i `SYNONYMS`. Hittar en sökning inte rätt: skriv en
  fråga eller lägg till ordet där.
- **En sida per avsnitt**, `/stamboken-online/manual/<ankare>`, som går att skriva ut för
  sig. `src/lib/manualSections.ts` delar filen: en sida per `###`-rubrik med sina `####`,
  men under "Skärmarna" en sida per `####`. En rubrik får bara finnas en gång i manualen,
  annars får den ett annat ankare på sin sida än på GitHub; `manualSections.test.ts`
  stoppar det.
- **Hela manualen**, `/stamboken-online/manual/hela-manualen`, att skriva ut eller söka i
  med webbläsaren.
- **PDF:en** görs när en release byggs (`.github/actions/manual-pdf`) av sidan Hela manualen.
  Den följer med i imagen och ligger på releasen. Knappen Ladda ner visas bara när filen
  finns, så lokalt syns den inte. Avsnitten om annonser säger "inte öppna än" i PDF:en tills
  raden om det tas bort ur texten. Prova lokalt med
  `node scripts/manual-pdf.mjs <adress> <fil>` i `next-app/`.

Länkar till `/stamboken-online/manual#<ankare>`, i Stamboken, mejl och filmer, leder
vidare till avsnittets sida. Skriv nya länkar på samma sätt.

Handboken och guiden för matrikeln har samma tre slags sidor, under `/stamboken/handbok`
och `/medlem/guide`. Där är startsidans länkar avsnittens egna rubriker, så skriv rubriken
som det läsaren vill göra. Texten under en `##`-rubrik blir en egen sida. Sökningens extra
ord står i `HANDBOK_WORDS` och `GUIDE_WORDS`, och texten läses bara genom `readHandbok` och
`readGuide`, som svarar 404 för den som inte får läsa den.

Texten är delad i två filer (issue #491). Manualen är publik och har Del 0 Komma
igång, Del 1 Uppfödare och bilagorna. Handboken för genbanksansvariga,
genbankshjälpare och administratörer, `next-app/content/handbok/HANDBOK.md`, har
inkorgen, rättelserna, genetiken, årsrapportens status och adminpanelen. Den visas
på `/stamboken/handbok` (menyn Administrera → Handbok), bara för den som arbetar i
inkorgen (admin, genbanksansvarig, genbankshjälpare; samma kontroll som Inkorgen),
och andra får 404. Den ligger utanför `public/` som matrikelguiden, och
`outputFileTracingIncludes` i `next.config.js` tar med katalogen i bygget.
Handbokens bilder ligger i samma katalog och serveras av
`/stamboken/handbok/bild/<namn>.png`. Manualen länkar aldrig in i handboken, för
besökaren kan vara utloggad. Handboken länkar till manualen med full adress
(`https://gotlandskaninen.se/stamboken-online/manual#...`), och
`src/__tests__/lib/manualLinks.test.ts` (Vitest) kontrollerar länkarna åt båda
hållen.
Playwright-testet `e2e/public-manual.spec.ts` (projektet public-tests, körs i
Actions) kontrollerar på den renderade sidan att varje sådan länk, och varje länk
från Kom igång in i manualen, landar på en rubrik. Länkar till föreningens webbplats
skrivs med full adress (`https://gotlandskaninen.se/...`) så att de fungerar på
GitHub; sidan gör dem relativa. Tre saker håller manualen i takt med gränssnittet.

## 1. Täckningsgrind: varje sida har ett avsnitt

`scripts/check-manual-coverage.sh` listar varje `page.tsx` under
`next-app/src/app/(app)/stamboken/` och inloggningssidorna under `/auth/` (utom
handbokens egen sida), och kräver att manualen eller handboken
innehåller kommentaren `<!-- route: /stamboken/... -->` för var och en (route-grupper
som `(dashboard)` tas bort, `[param]` behålls). Skriptet körs i CI (`lint.yml`, steget
"Manual coverage") och av `scripts/ci-local.sh` i lint-steget. Saknas ett avsnitt
stoppar det bygget och listar vilka routes som saknas.

Ny sida i appen = nytt avsnitt under rätt del i manualen (uppfödare) eller handboken
(genbanksansvarig, administratör) med kommentaren direkt under rubriken. PR-mallen har raden "Manual: ändrad / ingen användarvänd ändring"; stryk det
som inte gäller.

## 2. Tester som följer manualens steg

`next-app/e2e/manual/mutation-manual-flows.spec.ts` kör tre how-tos steg för steg
(stegens namn är manualens): registrera kull, registrera unge med digitalt intyg,
sälja kanin och ångra. Filen hör till projektet `mutation-tests` i
`playwright.config.ts` och körs därmed i CI:s e2e-steg och av `ci-local.sh`.
Digitala intyg laddas upp till S3, så e2e-stacken har en rustfs-container
(`.docker/rustfs`) precis som dev-stacken.

Lokalt: samma stack som `ci-local.sh` reser i steget e2e-next (postgres, redis, rustfs,
api-test-imagen med `flask seed create` och `cli.create_test_users`) plus `pnpm dev` på
:3000, sedan

```bash
cd next-app && pnpm exec playwright test e2e/manual --project=mutation-tests
```

Testet väljer ett födelsedatum per körning (den 1:a i en udda månad 2025) så att
honans dräktigheter inte överlappar; efter sex körningar mot samma seed behöver
stacken seedas om. Ändras ett steg i manualen ändras motsvarande `test.step` här.

## 3. Skärmbilder

Bilderna tas i GitHub Actions av workflowet `manual-screenshots.yml`, aldrig mot
prod eller demo.gotlandskaninen.se. Workflowet startar samma seedade stack som
Playwright-jobbet, med kodinloggning påslagen, och en nginx-proxy framför Next och
API:t på samma origin (genetiksidan behöver sina avslutande snedstreck). Sedan kör det
flödestesterna ovan, så att kullistan och ett utfärdat intyg finns, och tar alla
bilder i manualen, handboken och guiden.

- `e2e/manual/screenshots.spec.ts` tar varje sida vid 375 px (`-mobil.png`) och
  1280 px (`-desktop.png`). Ett svar med 404 eller en omdirigering till inloggningen
  stoppar testet i stället för att bli en bild.
- `e2e/manual/login-screenshots.spec.ts` tar kodinloggningen: fältet för koden,
  sidan för länken och Skapa mitt konto. Fixturen är densamma som i
  `public-code-login.spec.ts`. Den lägger in ett medlemskap och en besättning och
  körs därför sist (projektet `login`).
  `screenshots.spec.ts` körs två gånger: projektet `manual` tar uppfödarens och den publika
  manualens bilder, projektet `handbok` tar genbanksansvarigs och administratörens
  (rollerna `manager` och `admin`) och lägger dem i `next-app/content/handbok/`.
- `e2e/manual/matrikel-guide-screenshots.spec.ts` tar guidens bilder, se nedan.

Bilderna är Playwrights jämförelsebilder (`toHaveScreenshot`), och
`playwright.manual-screenshots.config.ts` lägger dem bredvid manualen respektive
guiden. Workflowet skriver om varje bild (`--update-snapshots=all`), så ingen bild
blir kvar från en äldre version. Git ser bara de bilder vars pixlar har ändrats.
Jobbets sammanfattning listar dem med antal ändrade pixlar, störst först
(`e2e/manual/changed-pixels.mjs`), och bilder som manualen nämner men som saknas.
Listan är också listan över avsnitt att läsa om. De ändrade bilderna laddas upp som
artefakten `manual-screenshots`.

Några sidor skiljer sig mellan två körningar av samma commit, med några hundra till
några tusen pixlar: tider (ansökningar, aktivitetslogg, aktiva användare,
ändringshistorik), intygets slumpade kod, dagens datum i dialogerna för försäljning
och död, ordningen på lika rankade kaniner på genetiksidan och flikraden i Min
besättning. De står med i listan som små ändringar. Lägg in dem tillsammans med
resten.

Så förs bilderna in:

1. Kör workflowet: Actions → Manual screenshots → Run workflow, på `main` eller på en
   gren. Det körs också av sig självt på en PR som ändrar skärmbildsskripten.
2. Hämta artefakten till en tom katalog utanför repot och kopiera bara PNG-filerna
   till de tre bildkatalogerna, så att en artefakt aldrig skriver över annat i din
   checkout. Hämta bara från en grön körning på `main` eller på en gren du har
   granskat: en PR kan ändra workflowet och därmed vad artefakten innehåller. En röd
   körning laddar inte upp några bilder.

   ```bash
   tmp=$(mktemp -d)
   gh run download <run-id> -n manual-screenshots -D "$tmp"
   cp "$tmp"/next-app/public/stamboken/manual/*.png next-app/public/stamboken/manual/ 2>/dev/null
   cp "$tmp"/next-app/content/handbok/*.png next-app/content/handbok/ 2>/dev/null
   cp "$tmp"/next-app/content/matrikel-guide/*.png next-app/content/matrikel-guide/ 2>/dev/null
   ```

   Lägg bilderna i en PR.

3. Läs om avsnitten som visar de ändrade bilderna.

Bilderna visar seedens påhittade besättningar (Visby Kaninuppfödning, G1274) och
testanvändarna, inga riktiga medlemmar.

## Filmer

Filmerna ligger i CMS:ets mediebibliotek, inte i repot, så att en film kan bytas utan en
release. I manualen är en film en länk som står ensam i ett stycke:

```markdown
[Film: Så gör du årsrapporten](https://gotlandskaninen.se/stamboken-online/manual#film-sa-gor-du-arsrapporten)
```

Hemsidan visar en spelare i stället för länken, med länktexten som rubrik. På GitHub leder
länken till spelaren. Finns filmen inte i mediebiblioteket visar hemsidan ingenting där, och
länken på sidan Årsrapport visas inte heller.

**Lägg in en film:** öppna `/admin` → Media och ladda upp stillbilden (png eller jpg) och
filmen (mp4, högst 25 MB). Öppna **Film i manualen** på filmen och fyll i filmens namn,
formatet och stillbilden. Gör det en gång för det stående formatet (mobil) och en gång för
det liggande (dator). Finns bara ett format visas det överallt.

**Byt en film:** ladda upp den nya som en egen post, med samma filmnamn och format. Den som
sparades senast visas, direkt. Radera sedan den gamla posten: sparar någon den igen visas den på
nytt. Filen på en videopost går inte att byta ut, för ett nekat byte skulle radera filmen.

**En ny film:** lägg till namnet i `FILM_NAMES` i `next-app/src/lib/films.ts` och länken i
manualen.

## Guiden för matrikeln

Medlemsregistret (`/medlem`) har en egen guide för matrikeladministratörer:
`next-app/content/matrikel-guide/GUIDE.md` med skärmbilderna i samma katalog. Den
ligger utanför `public/` eftersom den bara är till för dem som sköter matrikeln:
`/medlem/guide` och bilderna under `/medlem/guide/bild/` visas bara för
administratörer och matrikeladministratörer. Andra inloggade får 404, och den som
inte är inloggad skickas till inloggningen som på alla sidor under `/medlem`.
`outputFileTracingIncludes` i `next.config.js` tar med katalogen i standalone-bygget.
Den publika manualen nämner bara att guiden finns.

Täckningsgrinden ovan kräver ett `<!-- route: /medlem/... -->` i guiden för varje
`page.tsx` under `next-app/src/app/(app)/medlem/` (utom guiden själv). Skärmbilderna
tas av `next-app/e2e/manual/matrikel-guide-screenshots.spec.ts` (projektet `guide`)
med påhittade personer, i samma workflow som manualens bilder. Specen behöver en
nystartad seedad stack: en andra körning lägger in samma personer igen.

## Vid varje release

Texten granskas vid varje release-tagg (Jonas beslut 2026-11-25). Den som taggar
kör workflowet ovan på `main` före taggen och lägger in de ändrade bilderna. Sedan
läser den manualen, handboken och guiden mot releasens PR:er och listan över ändrade bilder, och
rättar texten i samma PR. Grinden i punkt 1 är fortfarande det enda som blockerar en
PR. En agent i CI som föreslår manualtext på varje PR valdes bort samma dag.
