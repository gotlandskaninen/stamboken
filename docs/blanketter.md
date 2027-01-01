# Blanketterna under Resurser

`/stamboken/blanketter` visar föreningens blanketter för den som har en besättning (och för genbanksansvarig och
systemansvarig), med blanketten för årsrapporten, datormallen och det tomma försäljningsbeviset. Årsrapportens blankett hämtas från `GET /api/v2/arsrapport/blankett.pdf` (`docs/arsrapport.md`) och beviset hämtas från den publika adressen (nedan). `GET /api/v2/blanketter/<namn>.pdf` lämnar ut filen och skriver en rad i aktivitetsloggen.

Filerna byggs i föreningens driftrepo och läggs under `PRIVATE_UPLOAD_FOLDER/blanketter/`, aldrig i det här repot:

| Adress | Fil |
|---|---|
| `datormall.pdf` | `genbanksintyg-datormall.pdf` |
| `forsaljningsbevis.pdf` | `forsaljningsbevis.pdf` |

En ny version ersätter filen med samma namn, så att adressen står kvar. Filen ska vara läsbar för API:ts användare.
Saknas den svarar adressen 404.

Det tomma försäljningsbeviset kan alla hämta utan inloggning, eftersom det inte innehåller några personuppgifter:
`GET /api/v2/blanketter/publik/forsaljningsbevis.pdf` (på hemsidan `https://gotlandskaninen.se/api/v2/blanketter/publik/forsaljningsbevis.pdf`).
Det är samma fil som ovan och loggas inte per användare. `datormall.pdf` kräver fortfarande inloggning.

## Avelsråden

`/stamboken/avelsrad` visar avelsråden för alla inloggade. Texten är en Markdown-fil,
`PRIVATE_UPLOAD_FOLDER/avelsrad/avelsrad.md`, som läggs på servern och aldrig i det här repot. På servern ska den
ligga i både `skyddat/` och testmiljöns `skyddat-test/`, läsbar för API:ts användare. En ny version ersätter filen
och syns vid nästa sidladdning. HTML i filen visas inte. Saknas filen säger sidan det.
