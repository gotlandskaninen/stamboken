---
status: "proposed"
date: 2026-11-06
decision-makers: Jonas
---

# ADR-0017: Kommandologg och ångra för skrivningar på individ

## Kontext och problem

`audit_log` fångar varje ändrad rad med en trigger, och managers kan
återställa en rad därifrån. För användare räcker det inte. En rad beskriver
kolumner, inte avsikter, så den säger inte vilken regel en omvändning ska
prövas mot. `changed_by` är text som byts mot en pseudonym vid radering, och
inget kopplar en ångring till det den ångrar.
[ADR-0015](0015-individual-write-commands.md) gör skrivningar på individ till
ett kommando per avsikt, körda av en central skrivare, så kommandot är en
naturlig enhet för ångra.

## Alternativ

* Härdad återställning ur `audit_log`: avvisat, eftersom raden saknar avsikt,
  stabil aktör och koppling till det ångrade, och varje kopplad kolumn
  (kullnummer, intyg, BIRTH-raden) måste spärras för hand.
* Tre kolumner i `audit_log`: avvisat, eftersom den delade triggerfunktionen
  måste ändras och ångra blir beroende av hur `audit_log` gallras.
* Event sourcing: avvisat, eftersom varje läsväg kräver projektioner som hålls
  synkrona med händelserna, vilket är för dyrt.
* Egen tabell för kommandon (valt)

## Beslut

Valt alternativ: "Egen tabell för kommandon", eftersom semantiken blir tydlig,
tabellerna förblir sanningen för genetik, legacy-API och exporter, och
mönstret redan finns i herd-tracking. Varje kommando som skriver loggas i en
egen tabell, `individual_command`. Att ångra är ett eget kommando, `Undo`,
som går genom samma skrivare och samma policytabell som det ångrade.

Regler:

1. **Egen tabell.** Skrivaren loggar varje kommando som ändrar något, med
   `operation_id`, kommando, individ, aktör, tid, före- och eftervärden för de
   kolumner kommandot ändrade, `request_id` (ett per anrop, delat av
   kommandona i en legacy-PATCH) och `undoes`. Förevärdet läses innan
   nollningen körs. Ett eko loggas inte.
   `audit_log` och dess trigger ändras inte. Årsrapport och försäljning delar
   `operation_id` med sin herd-tracking-rad. En BIRTH-rad som ersätts när
   ursprung eller kull byts får ett eget id, tills de kommandona blir
   ångringsbara.
2. **Aktören är en härledd roll.** `ACTOR` finns i policytabellen men härleds
   bara när ett `Undo` prövas mot den loggade raden: användaren är den som
   körde kommandot. En skötare med skötaravtal har ett eget konto och ångrar
   sina egna ändringar. Rollen ger ingen annan rätt.
3. **Tre nivåer.**
   * Ångra: den som gjorde ändringen, inom 7 dagar, utan orsak.
   * Rättelse: manager för nuvarande genbank eller admin, med orsak och utan
     åldersgräns.
   * Återställning: admin, ur `audit_log`, för det som aldrig gick via
     kommandon. Den ingår inte här.
4. **Vad som går att ångra.** Beskrivning (utan foto), dödsfall, nollade fält
   och årsrapport. Övriga kommandon loggas men vägras med 400. En ångring
   nekas med 409 om någon har ändrat samma fält efteråt, och den prövar
   policyn på nytt mot dagens rad. Om en årsrapport är ångrad avgörs av
   herd-tracking, eftersom raden också kan makuleras och återställas där.
5. **Herd-tracking stramas åt på samma sätt.** Andra än managers kan bara
   makulera rader de själva har registrerat.
6. **GDPR.** Aktören är en FK till `hbuser` och följer `purge_user_audit_pii`.
   Raden pseudonymiseras och raderas inte, så historiken går att läsa.
   Fritexten i loggen rensas efter 13 månader, och direkt för en användare som
   rensas. En ångring som skulle återställa rensad text nekas.

### Konsekvenser

* Bra, eftersom användare kan ångra sina egna ändringar utan att managers
  behöver gå in, och historiken går att läsa efter att ett konto har rensats.
* Bra, eftersom ångra och rättelse prövas mot samma policytabell som
  skrivningen.
* Dåligt, eftersom det blir en tabell till och ett skrivsteg till i varje
  kommando. Skrivningar utanför kommandona (kull, besättning, konto, skript)
  går bara att rätta eller återställa tills deras domäner får kommandon.
* Dåligt, eftersom fritexten finns i två loggar och `audit_log`s kopia inte
  rensas av den här ändringen.
* Dåligt, eftersom dubbelklick inte stoppas: servern skapar `operation_id`. Ett
  id från klienten per formulär kommer med gränssnittet.

### Bekräftelse

* En tillståndsmaskin (Hypothesis) mot en modell visar att en ångring nekas med
  409 när fältet inte längre har eftervärdet.
* Ångra låser loggraden och rensningen tar samma radlås, så en samtidig
  rensning inte skrivs tillbaka av en ångring.
* Tabelltest: för alla andra kommandon än `Undo` ger `ACTOR` samma svar som
  utan.

## Tillägg 2026-11-14 (årsrapport v2, fråga 15)

Den som har rätt till en årsrapport (ägare, skötare, genbanksansvarig, admin
och en hjälpare genom en post hon har tagit) får makulera och ångra de rader
som rapportens inskick skrev, så länge rundan är öppen, oavsett vem som skrev
dem och hur gamla de är. Rätten prövas på rapportnivå, i årsrapportens modul
utils/arsrapport.py. Den når kommandona som `Role.RAPPORT` tillsammans med
rapportens operations-id (`report_ops`), och en rad eller ett kommando utanför
dem vägras. Den vanliga makuleringen, `Undo` och "Ångra död" vägrar
rapportens rader för alla utom genbanksansvarig och admin och hänvisar till
Ändra. Koden som aktör (`access_code_id`) kom i steg 3, se tillägget 2026-11-16.

## Tillägg 2026-11-16 (årsrapport v2, steg 3): aktören kan vara en rapportkod

Den som öppnar den personliga länken i inbjudan har inget konto. Länkens kod
(`report_access_code`) kan därför vara aktör, och `execute` tar en `CodeActor`
där den tog en användare. Loggraden i `individual_command` får då
`actor = NULL` och `access_code_id` satt, och exakt en av de två finns
(`individual_command_actor_check`). Herd-tracking-rader som koden skriver får
`signature = NULL` och `access_code_id`, och rader den makulerar får
`voided_by_access_code_id`. Spåret pekar på koden, som pekar på besättningen,
rundan och huvudmedlemmen som fick länken.
Länken är sidan rapport med koden efter ett #-tecken: webbläsaren skickar aldrig fragmentet, så koden
syns i ingen serverlogg. Sidan växlar in koden med ett POST-anrop till API:ets oppna-väg.

Koden har en enda roll, `Role.RAPPORT`, och `ReportGrant` med en kod ger den bara
för en kanin som finns i kodens besättning nu och står på rapportens lista.
En kanin som såldes vidare och godkändes ligger i en annan besättning, och
länken når den inte längre. Policytabellen ger `RAPPORT` raden `Entry` (aldrig
i GX1/MX1) och raderna för `RecordAttestation`, `RecordDeath` och
`SetMeasurements`, och `Undo` som förut för rapportens egna operationer.
Allt annat är nekat: utfärda intyg, byta nummer, flytta mellan kullar,
beskrivning och försäljning.

En aktör jämförs med art och id, aldrig med id ensamt (`actor_key`): en kod och
en användare kan ha samma nummer, och en gammal och en ny kod för samma
besättning är olika aktörer. Därför ger `actor_role` `ACTOR` bara åt den som
skrev raden.

Fritexten i loggraden rensas efter 13 månader som för användare. En kodrad har
ingen användare att pseudonymisera, och koden följer med rapporten.

## Tillägg 2026-12-15 (#429): registreringsposten

`register_rabbit` ([ADR-0021](0021-en-kanin-registreras-genom-register-rabbit.md))
skriver en rad `RegisterRabbit` i `individual_command`, i samma transaktion som
kaninen (`app/utils/registration_post.py`). Posten säger vad registreringen
gjorde, så att den kan ångras utan att gissa: kaninens nummer, pappersintygets
nummer och BIRTH-raden, raden i kullistan och dess öde före, om kullen skapades eller en öppen parning
fick sin födsel, kullens antal, kullnummer och datum före och efter, och var
registreringen gjordes.

* Posten innehåller bara id:n, nummer, antal och datum. Namn, fritext och
  köpares uppgifter skrivs aldrig i den, så rensningen efter 13 månader har inget
  att ta bort. När ett konto raderas står aktörens id kvar som pseudonym, som
  för andra rader.
* Posten är inget kommando i policytabellen, och `Undo` nekar den med 400. Att
  ångra en registrering blir ett eget kommando.
* En kanin som registrerats före tillägget, eller i gamla appen
  (`add_individual`), saknar post. Dess registrering går inte att ångra.

## Tillägg 2026-12-15 (#429): ångra en registrering

`UndoRegistration` (`app/utils/registration_undo.py`) släpper kaninen och kullen
som registreringen gjorde och skriver en rad: `undoes` är första postens
`operation_id`, `before` den senaste postens `after`, `after` det nya numret
(gravstensnumret) och kullen som släpptes. Raden har policyrader för
`ADMIN`, `MANAGER_CURRENT`, `OWNER` och `CARETAKER`, i besättningen där kaninen
registrerades också efter en försäljning, så att säljaren får veta att kaninen
är såld. En handläggare (`HANDLAGGARE`) får bara ångra en registrering hon gjort
själv, från ärendet den kom från.

* Fönstret är `UNDO_WINDOW` från kaninens första post. Genbanksansvarig och admin
  har ingen gräns men anger ett skäl (`require_reason`).
* Behörigheten prövas före spärrarna, så den som saknar rätt får 403, eller 404
  när kaninen inte går att läsa, och får aldrig veta att kaninen är såld.
* Låsordning: ärendet, kullens besättningsår, kaninen. Posterna, spärrarna och
  behörigheten läses efter låsen, så den andra av två samtidiga ångra får 409
  `already_undone`.

**Tillägg 2026-12-15 (#429).** `CorrectRegistration` använder samma spärrar och fönster som ångra och låser båda kullarnas besättningsår tillsammans.
När en registrering ångras eller rättas blir det frigjorda individnumret ledigt igen, ett undantag från regeln att pensionerade nummer aldrig delas ut på nytt.

## Tillägg 2026-12-17 (#593): ångra en rättelse av intyget

Genbanksansvarig och admin rättar ett digitalt intyg genom
`POST /api/v2/certificates/correct/<nummer>` ([#375](https://github.com/gotlandskaninen/stamboken/issues/375)).
Rättelsen skriver en rad `CorrectCertificate` i `individual_command`
(`app/utils/certificate_correction.py`), med id:t för intyget den ersatte i `before` och
det nya i `after`. Raden innehåller bara id:n.

* Rättelsen kräver att intyget skiljer sig från registret. Skillnaden läses ur intygets egen
  PDF och jämförs fält för fält med det som ett nytt intyg skulle skriva ut. Utan skillnad
  svarar servern 409, och likaså om skillnaden har ändrats sedan sidan visades. Sidan
  skickar också ett fingeravtryck av alla jämförda värden i registret, så att en ändring
  som jämförelsen inte ser (ett mellanslag där intyget bröt raden) inte signeras osedd.
* `undo_correction` (`POST .../correct/<nummer>/undo`) gör det ersatta intyget gällande
  igen (händelsen `REINSTATE` i
  [ADR-0019](0019-explicit-state-machines.md)) och skriver en rad `Undo` med `undoes`
  satt till rättelsens `operation_id`.
* Den som rättade får ångra inom `UNDO_WINDOW` utan skäl. Genbanksansvarig för kaninens
  genbank och admin får ångra med ett skäl (`require_reason`), utan tidsgräns. Rätten är
  `can_correct_certificate`, samma som för att rätta.
* Bara en rättelse vars intyg fortfarande gäller kan ångras. Ett nyare intyg, ett
  pappersnummer eller en tidigare ångring ger 409.
* Sidan skickar med `correction_version`, som ändras vid varje rättelse och varje ångring
  av en rättelse. En flik från före en sådan ändring får 409, både när den rättar och
  när den ångrar.
* Saknas filen för det ersatta intyget, eller stämmer dess kontrollsumma inte, nekas
  ångringen med 409, och det nuvarande intyget fortsätter gälla.
* En rättelse från före #593 finns bara i audit-loggen (`rattat`). Loggen har rättarens
  namn men inget konto, så ångringen kräver alltid ett skäl. Raden `Undo` får då inget
  `undoes`, men samma intygs-id:n i `before` och `after`.
* `Undo` i den generella vägen (`POST /api/v2/individual-commands/<id>/undo`) nekar
  `CorrectCertificate` med 400, eftersom raden inte finns i `UNDOABLE`.

## Mer information

* [ADR-0014: Behörighetsmodell för Stambokens API](0014-authorization-model.md)
* [ADR-0015: Kommandon per avsikt för skrivningar på individ](0015-individual-write-commands.md)

Rapporten om ändringar och ångra och implementationsplanen finns i föreningens
interna dokumentation.

## Ändringslogg

| Datum | Författare | Förändring |
|-------|------------|------------|
| 2026-10-29 | Jonas | Utkast |
| 2026-11-06 | Jonas | MADR-format, kortad |
| 2026-11-14 | Jonas | Tillägg: årsrapportens rätt att makulera och ångra sina egna rader (`Role.RAPPORT`, `report_ops`) |
| 2026-11-16 | Jonas | Tillägg: rapportkoden som aktör (`CodeActor`, `access_code_id`) |
| 2026-12-15 | Jonas | Tillägg: registreringsposten (`RegisterRabbit`, #429) |
| 2026-12-15 | Jonas | Tillägg: ångra en registrering (`UndoRegistration`, #429) |
| 2026-12-17 | Jonas | Tillägg: ångra en rättelse av intyget (`CorrectCertificate`, #593) |
