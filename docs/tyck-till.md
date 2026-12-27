# Tyck till

Knappen "Tyck till" i Stamboken tar emot en synpunkt från en medlem eller en
besökare. Servern skapar en GitHub-issue (publik eller privat) medan
medlemmen väntar och lägger sedan ett mejl till föreningen i
[mejlkön](mejl.md) med bilder och kontaktuppgifter. Koden finns i
`app/blueprints/tyck_till.py`, texterna i `app/utils/tyck_till.py` och
GitHub-anropen i `app/utils/github_app.py`.

Fliken "Tyck till" sitter i högerkanten på alla sidor: den publika webbplatsen,
felsidorna, inloggningen, verifieringssidan och Stamboken (`TyckTillTab`, monterad i
respektive layout, så att Stambokens flik vet vem som är inloggad). Den finns
också i kontomenyn, mobilmenyn och sidfoten. På den publika
webbplatsen och inloggningssidan får man alltid det utloggade formuläret. Den
är 44 px bred (minsta tryckyta). Inne i Stamboken är den dold under 720 px och på
pekskärmar som är högst 500 px höga och smalare än 1280 px, alltså en mobil på
tvären (`hideOnPhone` i `dashboard-shell.tsx`, #477), eftersom den täckte knappar;
där öppnas Tyck till från mobilmenyn eller sidfoten. På övriga sidor kan den i
mobilen ligga över en kontroll i högerkanten; man rullar då förbi den.

När en dialog är öppen flyttar fliken in i den (`TyckTillTab` följer vilken
`.MuiDialog-paper` som ligger överst). MUI täcker resten av sidan, döljer den för
skärmläsare och håller kvar fokus i dialogen, så en högre `z-index` räcker inte.
Under 1024 px, och i en dialog som fyller skärmen, är fliken en egen rad längst ned
i dialogen och täcker därför ingenting. En ny dialog behöver ingen egen kod så länge den är en MUI `Dialog`.

## Bilden av sidan

"Ta bild av sidan" tar en bild av det som syns i fönstret vid nuvarande rullning,
också en öppen dialog och sidan bakom den. Är sidan förstorad med två fingrar när
Tyck till öppnas visar bilden bara den del som syntes då, också om sidan rullas
medan rutan är öppen. "Peka på sidan" tar en bild runt det
man pekar på, av sidan eller av bara den översta dialogen om en är öppen. Allt som
döljs byts ut i kopian som blir bilden (`captureView`, `captureAround` och
`hideFilledIn` i `next-app/src/components/tyck-till/pointing.ts`). Själva rutan
(`data-tyck-own`) kommer inte med. Avsändaren ser bilden i formuläret före Skicka.

Kopian ritas orullad. Vid "Ta bild av sidan" flyttas därför det som är fast,
klistrat eller rullat i kopian till där fönstret visar det; sidan får
`data-tyck-pin` och `data-tyck-scroll` medan kopian görs och är sedan som förut.
Med båda knapparna får den också `data-tyck-font`: html-to-image gör texten i
kopian mindre, och `lookAsShown` ger den tillbaka sin storlek så att raderna bryts
som i fönstret. Samma funktion ger platshållare och `<progress>` tillbaka sitt
utseende.

- **Ifyllda fält** visar bara ordet "ifyllt", oavsett sort: `input`, `textarea`,
  `contenteditable`, sökfält med förslag och MUI:s datumfält. Ett fält av okänd sort
  döljs. Tomma fält, kryssrutor, radioknappar och val i listor syns som de är.
- **`data-tyck-till="dolj"`** på ett element byter innehållet mot "dolt", och det
  kommer inte heller med i "Pekade på". Använd det i dialoger och i inkorgen där
  en köpares, säljares, avsändares eller kontaktpersons namn, adress, telefon eller
  e-post står som text, och på foton av intyg och försäljningsbevis. Vanliga sidor
  med medlemmars uppgifter (matrikeln) är inte märkta. På en `canvas` sätts det på elementet runt den, så
  att rutan behåller sin plats.
- **`data-tyck-till="ifyllt"`** på en `<select>` döljer valet som ett ifyllt fält.
  Använd det när valet är en person eller en besättning som köper.

En bild som avsändaren bifogar själv ändras inte.

## Inställningar

| Miljövariabel | Standard | Vad |
|---|---|---|
| `TYCK_TILL_GITHUB` | `logg` | `app` skapar riktiga issues med GitHub-appen. `logg` är en låtsad GitHub som lyckas (utveckling, CI, e2e) och loggar bara repo, rubrik och etiketter. `docker-compose.production.yml` sätter `app` för både api och api-test. |
| `GITHUB_APP_ID`, `GITHUB_APP_INSTALLATION_ID` | tomt | Appens id och installationens id. |
| `GITHUB_APP_KEY` | `/config/github_app_key.pem` | Sökvägen till appens privata nyckel (PEM). |
| `TYCK_TILL_PROJEKT` | `PVT_kwDOFJznr84Bq3Yo` | Organisationsprojektet "Stamboken" (GraphQL-id), dit publika issues läggs. |
| `TYCK_TILL_MOTTAGARE` | `admin@gotlandskaninen.se` | Adressen mejlet går till. |

Är `TYCK_TILL_GITHUB=app` men nyckeln eller id:n saknas svarar endpointen 503.
Det är grinden: ingen separat flagga slår funktionen på eller av.

## Flödet

`POST /api/v2/tyck-till` (multipart, öppen utan inloggning, fel som RFC 9457):

1. Hela anropet får vara högst 9 MB (nginx tar 10 MB på sidorna där dialogen finns), annars 413.
   Formuläret är öppet och kroppen läses före IP-gränsen, så gränsen hålls låg.
2. Fälten kontrolleras: `typ` (`fel` eller `onskemal`), `text` (1 till 5000
   tecken), `inskick_id` (UUID från webbläsaren), `email` (krävs när man inte är
   inloggad, och används om den fylls i), `kontakt` (`1` från den inloggades
   formulär). Utloggad blir alltid privat. Dialogen skickar `kontakt=konto-<id>`
   med id:t för kontot som började skriva; `1` är krysset på en äldre öppen sida.
   `kontakt` utan inloggning nekas med 400 (fältet `kontakt`): sessionen har gått
   ut, och dialogen säger det. Ett annat konto än `<id>` nekas med 400 (fältet
   `konto`), före återanvändning av ett sparat svar, och texten finns kvar.
3. Finns ett sparat svar, eller en köpost för inskicket, returneras det. Annars
   reserveras mappen `PRIVATE_UPLOAD_FOLDER/tyck-till/<inskick_id>/` med ett
   `flock`; ett inskick som redan pågår ger 409. Inget av detta drar på gränserna.
4. Gränserna: inloggad 5 per timme och konto, utloggad 3 per timme och IP och
   30 per timme sammanlagt. De kontrolleras före arbetet men förbrukas först
   när inskicket lyckas (202), så ett avslag eller ett GitHub-fel kostar inget.
   Svarar räknaren inte blir det 503. Det dolda fältet `webbplats` ger samma
   202 men skapar inget, och räknas mot gränserna. Dessutom räknas varje anrop
   som kommer förbi låset: högst 20 per timme och IP, så att avvisade bilder
   inte kan avkodas obegränsat.
5. Ett inskick åt gången per gunicorn-process (annars 503). Bilderna (högst
   fyra, JPEG, PNG, WebP eller HEIC) kodas om utan EXIF och skalas till högst
   2000 bildpunkter på längsta sidan, som i dialogen, eftersom mejlet bär alla bilder.
6. Issuen skapas (efter ett uppslag i båda reposen, publikt först, på en issue
   vars sista rad är `Referens: tt-<8 hex>`, så att ett omförsök efter ett
   förlorat svar inte ger en dublett; hittas en issue gäller dess repo och
   synlighet, oavsett vad omförsöket valde), publika läggs i
   projektet, mejlet köas och svaret sparas. GitHub-anropen har tillsammans
   högst 10 sekunder. Går de inte tas mappen bort och svaret är 503; samma
   `inskick_id` kan skickas igen.

Mejlet (`tyck_till.inskick`) har ämnet `[Tyck till] <repo>#<nummer> <referens>`
och bilderna som bilagor. Raden `Från:` har avsändarens namn och e-postadress,
och `Reply-To` är adressen. Med `kontakt` tas kontots namn och adressen från
matrikeln när mejlet byggs, eller kontots adress om matrikeln ingen har
(`user_address`, se [mejl.md](mejl.md#mejl-till-ett-konto)). `reply_to` i svaret är samma
adress, och formuläret visar den ur `register_email` i `GET /api/user`: "Vi mejlar dig på …" med länken
**Byt adress** till Min profil, i en ny flik så att det man har skrivit står kvar. Länken visas bara när
adressen går att byta där (`can_change_email`, inte utan person och inte för ett friexemplar) och aldrig
i testmiljön. Konto-kortet i Min profil har samma rad (`MailAddressLine`). Formuläret i Stamboken och medlemsregistret skickar det alltid och
visar det i en text i stället för ett val. Finns ingen användbar adress i matrikeln eller på kontot
kan man skriva en, frivilligt. En
sida som öppnades före ändringen och har det gamla krysset tomt skickar inte
`kontakt`, och då går varken namn eller adress med. Det gäller också
formuläret som frågar efter adressen (den publika webbplatsen,
inloggningssidorna, intygens kontrollsida och felsidorna), även för den som är
inloggad.

## Vad som hamnar var

Fritext, typ, generell sida, vad man pekade på, version och enhet går till
issuen. Konto-id, namn, e-post och bilder går bara till mejlet, aldrig till
GitHub. Fritexten ligger i ett kodblock och det man pekade på i en kodrad, så att
`@namn` inte pingar någon. Det man pekade på är elementets text, utan länkkoder,
UUID och e-postadresser, och ett fält beskrivs med sin etikett.
Står avsändarens eget namn (kontots eller medlemsregistrets), användarnamn eller
konto-id i den texten (som i kontoknappen) byts det ut i ärendet, också när texten
är avklippt. En publik issue
får bara elementets typ ("knappen", "rubriken", "raden"), eftersom all text på en
sida, också en rubrik eller en knapp, kan innehålla ett namn. Den privata issuen
får texten med avsändaren utbytt, och mejlet får hela texten.

## Gallring

Nattjobbet `tyck_till_purge` (03:55) tar bort en inskickets mapp 30 dagar efter
inskicket, och en mapp som aldrig fick en köpost efter ett dygn. Mejlen i
admin@ sparas 12 månader efter att synpunkten besvarats eller stängts. Issuen
stängs när synpunkten är besvarad eller klar, och fristen räknas från
stängningen. Manuell rutin, en gång i månaden, som utgår från mejlen: sök
`subject:"[Tyck till]" older_than:12m` i admin@, och för varje mejl kör
`gh issue view <länken i mejlet> --json state,closedAt` (GitHub följer en
flyttad issue). Radera mejlet om issuen stängdes för mer än 12 månader sedan.
Det som finns kvar styr rutinen, så ingen lista kan bli för lång och flyttade
issues kommer med.

## GitHub-appen

Appen ägs av organisationen och installeras på `stamboken` och
`stamboken-drift` med Issues: write och Metadata: read, och på organisationen
med Projects: write (för publika issues). Nyckeln ligger i driftens sops-filer
och monteras som `/config/github_app_key.pem`; den ligger aldrig i
webbläsaren eller i det här repot.
