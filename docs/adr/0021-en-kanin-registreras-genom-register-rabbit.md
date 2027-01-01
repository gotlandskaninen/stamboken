---
status: "accepted"
date: 2026-12-06
decision-makers: Jonas
---

# ADR-0021: En kanin registreras genom register_rabbit

## Kontext och problem

Fyra vägar skapade en registrerad kanin med var sin uppsättning kontroller:
Lägg till kanin (`POST /api/v2/individual`), registrering av en kullistrad
(promote), inkorgen och årsrapporten. Samma regel gällde olika på olika håll:
promote avgjorde behörighet med `can_edit` på besättningskoden, de andra med
ägarskap av besättningen, och kontroller av kön, färg och kullens antal fanns
bara på någon av vägarna.

## Alternativ

* En funktion som alla vägar anropar (valt).
* Ett `PolicyCommand` enligt [ADR-0015](0015-individual-write-commands.md):
  avvisat, eftersom ett kommando skriver en kanin som redan finns, medan en
  registrering skapar kaninen och, om kullen är ny, kullen, och måste låsa kullen
  och året innan något finns att lägga ett kommando på.
* Kontrollerna kvar i varje route: avvisat, eftersom varje ny väg måste
  upprepa dem och de har redan glidit isär.

## Beslut

Valt alternativ: en funktion, `register_rabbit` i `app/utils/registration.py`,
eftersom reglerna då finns på ett ställe och en ny väg inte kan hoppa över
dem.

Regler för dagligt arbete:

1. Varje väg som skapar en registrerad kanin anropar `register_rabbit`. Ingen
   skapar `Individual` med individnummer på annat sätt.
2. Anroparen skickar `may(herd)`, ett villkor som avgör varje besättning
   funktionen skriver i. Den vanliga regeln är `may_register(user, herd)`
   (admin, genbankens manager, eller den som har tillgång till besättningen).
   Årsrapporten begränsar den till rapportens besättning.
3. Anroparen kan skicka `created(individual)`, som körs i registreringens
   transaktion, för det som ska bli kvar eller försvinna tillsammans med
   kaninen (kvitto, foto).
4. Funktionen körs i en egen `DATABASE.atomic()`: en vägran lämnar inget
   skrivet. Den commitar inte, rör inte cachen och utfärdar inte intyget;
   anroparen gör det efter sin commit (`finish_registration`).
5. En vägran är ett `RosterActionError` med titel och, där den gäller ett
   fält, `field`. Formulären visar serverns `detail` där de saknar egen text.
6. Digitalt intyg avgörs på nytt när det signeras, på den låsta kaninen: en
   försäljning som registrerats efter commit eller en preliminär kull ger
   `certificate_error`, inget intyg.

**Tillägg 2026-12-15 (#429).** Vid rättelse återregistrerar `register_rabbit` den frigjorda kaninraden, och anroparen signerar ett digitalt intyg i samma transaktion.

**Tillägg 2026-12-31 (#870).** Med `paper_waits` prövar `register_rabbit` intygsnumret som vanligt men skapar kaninen
utan intyg. Bara inkorgen använder det, och bara när handläggaren har svarat att intyget är fel och raden fortfarande
skiljer från Stamboken. Ärendet väntar tills det rättade intyget är inlagt eller fotot avfärdat, så kaninen glöms inte
bort. En köpt kanin sparas också så, med sin försäljning, och kaninens sida visar en varning tills intyget är rättat.

### Konsekvenser

* Bra, eftersom en regel ändras på ett ställe och gäller alla vägar.
* Bra, eftersom behörigheten är densamma i promote och Lägg till kanin.
* Dåligt, eftersom funktionen är lång; kontrollerna ligger i den i
  ordning och delas inte upp förrän en väg behöver en delmängd.

### Bekräftelse

`app/tests/test_registration.py`: samma tillåt och nekat i promote och
`POST /api/v2/individual` för varje roll.

## Ändringslogg

| Datum | Författare | Förändring |
|-------|------------|------------|
| 2026-12-06 | Jonas | Skapad |
| 2026-12-31 | Jonas | Tillägg: registrering utan ett felaktigt intyg (#870) |
