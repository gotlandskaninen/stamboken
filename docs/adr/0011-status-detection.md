---
status: "accepted"
date: 2026-11-06
decision-makers: Jonas
---

# ADR-0011: Statusdetektering och dödsorsaksanalys

## Kontext och problem

Kaniner är Aktiva (`is_active`, från `Individual.active` i
`app/utils/database.py`: registrerad, levande, inte kastrerad, en BIRTH-,
TRANSFER- eller ATTESTATION-händelse, eller intygsdatumet `certificate_date`, inom 13 månader och i en aktiv
besättning inom genbanken), Inaktiva (levande men inte aktiva), Döda (har
dödsdatum) eller Döda (uppskattad)
(har `death_note` men inget `death_date`). I befintlig data har många kaniner
`death_note` utan `death_date`, `death_note` innehåller ofta ett årtal
(t.ex. "2018 bet ofta"), dödsorsaker uttrycks olika (slakt, avlivning,
rymning) och `alive` kan vara `false` utan `death_date`.

## Alternativ

* Endast visa Aktiv/Inaktiv: avvisat, eftersom information om dödsorsak går
  förlorad
* Kräva exakt `death_date`: avvisat, eftersom hundratals kaniner då skulle
  sakna status
* Intelligent parsing med prioritetsordning (valt)

## Beslut

Valt alternativ: "Intelligent parsing med prioritetsordning", eftersom det
ger mest nytta av befintlig data. Logiken finns i `rabbitState` och `rabbitAge`
i `next-app/src/lib/rabbit.ts` och används på kaninens sida. Min besättning visar en förenklad status (Aktiv, Såld, Död,
Inaktiv) via `rabbitStatus` i `min-besattning-ui.tsx`
([ADR-0009](0009-stamboken-design-system.md)).

1. Statusprioritet, högst först:

   ```text
   1. death_date finns        → "Död YYYY-MM-DD" / "Slaktad …" / "Avlivad …"
   2. Försvunnen keywords     → "Försvunnen cirka YYYY"
   3. Slaktad keywords        → "Slaktad cirka YYYY"
   4. Avlivad keywords        → "Avlivad cirka YYYY"
   5. death_note + !alive     → "Död cirka YYYY"
   6. !is_active              → "Inaktiv"
   7. is_active               → "Aktiv"
   ```

2. Keywords (gemener): Försvunnen: "rymt", "rymde", "försvann", "stulen".
   Slaktad: "slakt", "kött" + `butchered === true`. Avlivad: "avliv".
3. Året tas bara från början av `death_note`, följt av blanksteg eller
   komma (regex `^(19\d{2}|20\d{2})[\s,]`). Årtal mitt i texten ignoreras.
4. Åldern för döda kaniner räknas till dödsdatumet. Saknas det, och kaninen är
   död med `death_note`, uppskattas slutet: mitten av året i anteckningen,
   annars senaste händelsen i besättningshistoriken plus ett år. Finns inget av
   dem visas ingen ålder. Uppskattningar skrivs med "cirka".

### Konsekvenser

* Bra, eftersom användare ser dödsorsak (Slaktad/Avlivad/Försvunnen) direkt.
* Bra, eftersom ungefärlig ålder beräknas även utan exakt dödsdatum.
* Dåligt, eftersom `death_note` kan feltolkas och nya formuleringar inte
  fångas utan underhåll.
* Bra, eftersom "cirka YYYY" inte kan läsas som ett exakt datum.

## Mer information

* [ADR-0009: Stambokens designsystem för all UI](0009-stamboken-design-system.md)
* [DEVELOPMENT_GUIDE.md](../DEVELOPMENT_GUIDE.md) – "Datavalidering mot verklighet"

## Ändringslogg

| Datum | Författare | Förändring |
|-------|------------|------------|
| 2025-12 | Jonas | Beslutat |
| 2026-10-27 | Jonas | Baslinje inför publik export |
| 2026-11-06 | Jonas | MADR-format, kortad |
| 2026-12-23 | Jonas | Texten skrivs ut på sidan i stället för i en tooltip (#676) |
