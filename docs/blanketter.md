# Blanketterna under Resurser

`/stamboken/blanketter` visar föreningens blanketter för den som har en besättning (och för genbanksansvarig och
systemansvarig). `GET /api/v2/blanketter/<namn>.pdf` lämnar ut filen och skriver en rad i aktivitetsloggen.

Filerna byggs i föreningens driftrepo och läggs under `PRIVATE_UPLOAD_FOLDER/blanketter/`, aldrig i det här repot:

| Adress | Fil |
|---|---|
| `datormall.pdf` | `genbanksintyg-datormall.pdf` |
| `forsaljningsbevis.pdf` | `forsaljningsbevis.pdf` |

En ny version ersätter filen med samma namn, så att adressen står kvar. Filen ska vara läsbar för API:ts användare.
Saknas den svarar adressen 404.
