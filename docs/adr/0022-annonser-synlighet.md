---
status: "accepted"
date: 2026-12-26
decision-makers: Jonas
---

# ADR-0022: Vem ser vad i annonserna

## Kontext och problem

Kaninannonserna är publika sidor med data ur stamboken och ett sätt att nå en
privatperson. Vi behöver bestämma vem som får läsa vad, vem som får annonsera,
hur en läsare utan konto kan skriva till säljaren och vilken databas sidorna
läser. Funktionen slås på med flaggan `ANNONSER`; utan den svarar allt i
`app/blueprints/annonser.py` 404, utom `status`.

## Alternativ

* Alla läser annonsen, målgruppen styr kontakten (valt).
* Målgruppen styr vem som får läsa: avvisat, eftersom en annons då inte når dem
  som ännu inte är medlemmar.
* Behörighet efter de gamla rollerna i `privileges`: avvisat, eftersom rätten
  till en besättning kommer från medlemskapet.

## Beslut

Regler för dagligt arbete (`utils/annonser.py`, `utils/annonser_kontakt.py`):

1. **Två nivåer av vad som syns.** Alla läser en publicerad annons. En aktiv
   medlem, en genbanksansvarig och en administratör får dessutom individnumret,
   föräldrarnas nummer, intygsnumret och födelsedatumet, oavsett vem annonsen
   säljs till. Säljaren kan visa den annonserade kaninens individnummer för alla.
   I filen till Koharen, med de annonser som har krysset för tidningen, står
   individnumret och födelsedatumet också, och föräldrarnas namn (numret bara om
   namnet saknas). En bild är med bara om den är vald i annonsen och föreningen
   får använda den. **Säljaren väljer bilderna** (#841): en annons visar bara
   valda bilder på kaninen eller kullen. Mors och fars profilbild visas utan val
   när föräldern står i säljarens besättning, annars bara om föreningen får
   använda den. Regeln prövas när annonsen visas och gäller också bildens
   adress. **I en kullannons** ser alla när ungarna
   är födda, för köparen behöver veta hur gamla de är. Föräldrarnas nummer ser
   bara samma läsare som ovan, och säljaren kan inte visa dem för alla.
2. **Målgruppen** (`alla`, `medlem`, `besattning`) avgör vem som får kontakta
   säljaren, aldrig vem som får läsa. Genbanksansvarig för rasen och
   administratören får alltid kontakta.
3. **Servern avgör.** Vyerna byggs nyckel för nyckel för den som frågar. Sidan
   döljer aldrig något den har fått.
4. **Rätten att annonsera en kanin** kommer från medlemskapet och dess tillgång till
   besättningen: huvudmedlemmen, eller en person med giltig behörighet till
   besättningen (familjemedlem eller skötare). Aldrig `privileges`. Bara den
   som gjorde annonsen ändrar den. Andra med rätt till besättningen får ta bort
   den. Genbanksansvarig och administratör får ta bort en publicerad annons med
   en motivering, men inte skriva eller ändra åt någon annan. En sökes-annons
   kräver bara ett aktivt medlemskap, och bara medlemmar kan svara på den.
5. **Koden i kontaktformuläret** visar att en e-postadress är skrivarens, för
   ett enda meddelande. Den loggar inte in någon. Den sparas i `ad_message`,
   skilt från inloggningens koder. Den räknas fram på samma sätt, och giltighetstid,
   antal försök och spärren `refuse_unsafe` delas med inloggningen.
6. **Värdnamnet, inte lägeskakan, väljer databas.** Alla anrop från Next till
   `marknad` görs med `byHost` (`lib/marknad-server.ts`). Säljarens formulär
   visas bara när `sb_mode` är värdens läge (`HostGate`), eftersom bilder och
   försäljningsdialog följer `sb_mode`.

### Konsekvenser

* Bra, eftersom en ny kolumn inte syns förrän någon lägger till den i en vy.
* Bra, eftersom en köpare utan konto kan nå säljaren utan att få ett konto.
* Dåligt, eftersom ett nummer som visats för alla kan finnas kvar hos
  sökmotorer en tid.

### Bekräftelse

`app/tests/test_annonser*.py`.

## Ändringslogg

| Datum | Författare | Förändring |
|-------|------------|------------|
| 2026-12-26 | Jonas | Skapad |
| 2026-12-27 | Jonas | Kullannonser i regel 1 |
