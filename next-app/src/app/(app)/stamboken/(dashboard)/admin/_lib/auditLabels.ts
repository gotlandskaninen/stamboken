// Svenska etiketter för audit-datats råa DB-termer.
// Okända värden faller tillbaka på råsträngen.
// Nycklarna täcker alla 12 tabeller i AUDITED_TABLES
// (app/utils/database.py:2434-2451) + audit_log (som bara REDACT-rader rör).
export const TABLE_LABELS: Record<string, string> = {
  individual: "Kaniner",
  breeding: "Parningar",
  bunny: "Ungar",
  herd: "Besättningar",
  herd_tracking: "Besättningshistorik",
  weight: "Viktmätningar",
  bodyfat: "Hullmätningar",
  individualdisease: "Sjukdomsnoteringar",
  color: "Färger",
  hbuser: "Användare",
  genebank: "Genbanker",
  authenticators: "Inloggningsmetoder",
  audit_log: "Aktivitetslogg",
  // rader som koden skriver själv (AuditLog.create)
  buyer_contact: "Köpare",
  digitalcertificatev2: "Digitala intyg",
  sale_proposal: "Försäljningar i årsrapporten",
  sale_request: "Köpbegäranden",
  member: "Personer",
  membership: "Medlemskap",
  rabbit_photo: "Bilder",
};

export const OPERATION_LABELS: Record<string, string> = {
  INSERT: "Skapad",
  UPDATE: "Ändrad",
  DELETE: "Borttagen",
  SYSTEM: "Systemhändelse",
  REDACT: "Gallring",
  READ: "Uttag",
};

// "Skapad av admin" / "Ändrad av admin" — läsbar fras i radhuvudet.
const OPERATION_PREPOSITION: Record<string, string> = {
  INSERT: "Skapad av",
  UPDATE: "Ändrad av",
  DELETE: "Borttagen av",
  SYSTEM: "Utförd av",
  REDACT: "Utförd av",
  READ: "Hämtat av",
};

// Uttagen loggas med record_id "export-<action>-<utc>" (log_export, app/blueprints/common.py).
const EXPORT_TITLES: Record<string, string> = {
  avelsprioritet: "Uttag: Avelsprioritet (CSV)",
  "avelsprioritet-lista": "Uttag: Avelsprioritet (listan på skärmen)",
  matr: "Uttag: matrikeln (MATR)",
  "blankett-datormall": "Uttag: datormallen för genbanksintyg",
  "blankett-forsaljningsbevis": "Uttag: tomt försäljningsbevis",
  forsaljningsbevis: "Uttag: förtryckt försäljningsbevis",
  "address-list": "Uttag: adresslistan till tryckeriet",
  koharen: "Uttag: Koharens lista över besättningar",
  "koharen-annonser": "Uttag: annonser till Koharen",
  kopare_medlem_uppslag: "Uppslag: medlem som köpare",
  bild: "Uttag: en bild till föreningen",
};

export const tableLabel = (t: string) => TABLE_LABELS[t] ?? t;
export const operationLabel = (op: string) => OPERATION_LABELS[op] ?? op;
export const operationPhrase = (op: string, by: string) =>
  `${OPERATION_PREPOSITION[op] ?? `${op} av`} ${by}`;

// Systemhändelser skriver markörrader med konstruerade record_id:n
// (t.ex. "mass-logout-<utc>") — visa en begriplig titel i stället för
// "Användare #mass-logout-…".
// `title` är vad raden gäller, uppslaget av servern (titles, app/utils/audit_refs.py);
// numret står kvar för filtret "Postens id".
export function rowTitle(
  tableName: string,
  recordId: string,
  title?: string,
): string {
  if (title) return `${title} (id ${recordId})`;
  if (recordId.startsWith("mass-logout-")) {
    return "Massutloggning — alla sessioner";
  }
  if (recordId.startsWith("purge-user-")) {
    return "Gallring av användardata";
  }
  if (recordId.startsWith("purge-ip-")) {
    return "Gallring av IP-adresser";
  }
  const exported = /^export-(.+)-\d{4}-\d{2}-\d{2}T/.exec(recordId);
  if (exported) {
    return EXPORT_TITLES[exported[1]] ?? `Uttag: ${exported[1]}`;
  }
  return `${tableLabel(tableName)} #${recordId}`;
}

// Svenska etiketter för de råa DB-kolumnnamnen i changed_fields/old_data/
// new_data. Kolumnerna kommer från AUDITED_TABLES
// (app/utils/database.py:2434-2451). Grunden är AD_FIELD_LABELS i
// stamboken-drift:docs/design/design_handoff_admin/surfaces/admin-ui.jsx:4-12.
//
// OBS de känsliga nycklarna sist: värdena stryps redan server-side
// (SENSITIVE_AUDIT_KEYS, app/utils/data_access.py:3591-3608) men
// changed_fields stryps INTE — mappningen garanterar att ett rått
// kolumnnamn aldrig renderas i DOM:en (14-audit-log-viewer.spec.ts:63-64).
export const FIELD_LABELS: Record<string, string> = {
  // hbuser
  username: "Användarnamn",
  fullname: "Fullständigt namn",
  email: "E-post",
  validated: "Webbkurs genomförd",
  v2_prod_access: "Riktiga stamboken",
  is_active: "Aktiv",
  privileges: "Roller",
  last_active: "Senast aktiv",
  uuid: "Unikt id",
  profile_picture: "Profilbild",
  google_name: "Google-namn",
  google_email: "Google-e-post",
  google_picture: "Google-bild",
  use_google_picture: "Använd Google-bild",
  rules_accepted_at: "Kontoregler godkända",
  rules_version: "Kontoreglernas version",
  rules_sha256: "Kontoreglernas kontrollsumma",
  name_on_check_page: "Namn på kontrollsidan",
  contact_on_bevis: "Kontaktuppgifter på försäljningsbeviset",
  // herd
  herd: "Besättningsnummer",
  herd_id: "Besättning",
  herd_name: "Besättningsnamn",
  name: "Namn",
  genebank: "Genbank",
  genebank_id: "Genbank",
  inbreeding_good_max: "Provparning: bra upp till (%)",
  inbreeding_check_max: "Provparning: utred närmare upp till (%)",
  membership_id: "Medlemskap",
  start_date: "Startdatum",
  physical_address: "Adress",
  location: "Ort",
  coordinates: "Koordinater",
  email_verified: "E-post bekräftad",
  www: "Hemsida",
  mobile_phone: "Mobiltelefon",
  wire_phone: "Fast telefon",
  latitude: "Latitud",
  longitude: "Longitud",
  bank_account_type: "Kontotyp",
  bank_account_number: "Kontonummer",
  bank_name: "Bank",
  contact_member_id: "Kontaktperson",
  contact_pending: "Kontaktuppgifter att stämma av",
  // individual
  origin_herd_id: "Ursprungsbesättning",
  certificate: "Intyg",
  certificate_date: "Intygsdatum",
  digital_certificate: "Digitalt intyg",
  foot_ring: "Benring",
  microchip: "Chipnummer",
  number: "Individnummer",
  sex: "Kön",
  color_id: "Färg",
  color_note: "Färganteckning",
  death_date: "Dödsdatum",
  death_note: "Dödsorsak",
  notes: "Anteckningar",
  eye_color: "Ögonfärg",
  claw_color: "Klofärg",
  belly_color: "Bukfärg",
  hair_notes: "Hårlag",
  rex: "Päls",
  has_photo: "Har foto",
  butchered: "Slaktad",
  castration_date: "Kastreringsdatum",
  voided: "Makulerad",
  voided_at: "Makulerad den",
  // breeding + bunny
  breeding_id: "Parning",
  breeding_herd_id: "Parningsbesättning",
  mother_id: "Mor",
  father_id: "Far",
  breed_date: "Parningsdatum",
  breed_notes: "Parningsanteckningar",
  birth_date: "Födelsedatum",
  birth_notes: "Födelseanteckningar",
  litter_size: "Kullstorlek",
  litter_size6w: "Kullstorlek 6 v",
  litter_size6w_preliminary: "Kullstorlek 6 v är preliminär",
  litter_number: "Kullnummer",
  bunny_id: "Kullplats (id)",
  slot_order: "Ordning i kullen",
  label: "Benämning",
  observed_sex: "Observerat kön",
  observed_color: "Observerad färg",
  fate: "Öde",
  individual_id: "Kanin",
  created_at: "Skapad",
  updated_at: "Uppdaterad",
  // weight / bodyfat / sjukdom / besättningshistorik / färg
  weight_id: "Vägning (id)",
  weight: "Vikt",
  weight_date: "Vägningsdatum",
  bodyfat_id: "Hullmätning (id)",
  bodyfat: "Hull",
  bodyfat_date: "Hullmätningsdatum",
  individual_disease_id: "Sjukdomsnotering (id)",
  disease_id: "Sjukdom",
  diagnosis_date: "Diagnosdatum",
  healthy_date: "Friskdatum",
  from_herd_id: "Från besättning",
  signature: "Signatur",
  herd_tracking_date: "Datum",
  herd_tracking_id: "Händelse (id)",
  // herd_tracking 999.5 — holder_contact_id is only ever shown as an id
  kind: "Händelsetyp",
  operation_id: "Åtgärd",
  voided_by_user_id: "Ångrad av",
  voided_reason: "Anledning till ångring",
  voided_operation_id: "Ångrad i åtgärd",
  restored_operation_id: "Återställd i åtgärd",
  restored_at: "Återställd den",
  yearly_herd_report_id: "Årsrapport",
  transfer_id: "Försäljning",
  holder_contact_id: "Köparkontakt (id)",
  buyer_member_id: "Köpare (medlem)",
  buyer_removed: "Köparens uppgifter borttagna",
  no_proof_reason: "Försäljningsbevis saknas",
  access_code_id: "Rapportlänk (id)",
  voided_by_access_code_id: "Ångrad via rapportlänk (id)",
  comment: "Kommentar",
  // authenticators
  user_id: "Användare",
  auth_id: "Inloggningsmetod (id)",
  auth: "Inloggningsmetod",
  // systemhändelser (markörrader, app/utils/data_access.py:4159-4165)
  sessions_cleared: "Avslutade sessioner",
  rows_redacted: "Rensade rader",
  // rader som koden skriver själv: uttag, köpare och intyg
  action: "Händelse",
  actor_id: "Konto",
  photo_id: "Bild",
  ads: "Annonser",
  individual: "Kanin",
  individuals: "Kaniner",
  numbers: "Individnummer",
  reason_numbers: "Individnummer i skälen",
  member_ids: "Personer",
  rows: "Antal rader",
  fee_reminder: "Avgiftspåminnelse",
  buyer: "Köpare",
  replaces: "Ersätter intyg (id)",
  // känsliga kolumner — får aldrig visas med sitt råa namn
  auth_data: "Inloggningsuppgifter (dolda)",
  password_hash: "Lösenord (dolt)",
  password: "Lösenord (dolt)",
  salt: "Lösenord (dolt)",
  registration_key: "Registreringsnyckel (dold)",
};

// Samma kolumnnamn, annat ord: en händelse i historiken ångras, en kanin makuleras.
const TABLE_FIELD_LABELS: Record<string, Record<string, string>> = {
  herd_tracking: { voided_at: "Ångrad den", herd_id: "Till besättning" },
};

/**
 * Svensk etikett för ett DB-kolumnnamn. Faller tillbaka i tur och ordning
 * på: exakt träff → "<fält>_privacy" (herd har tio sådana kolumner) →
 * "<fält>_id" (peewees FK-kolumnnamn) → råsträngen.
 */
export function fieldLabel(field: string, table?: string): string {
  const exact =
    (table && TABLE_FIELD_LABELS[table]?.[field]) || FIELD_LABELS[field];
  if (exact) return exact;
  if (field.endsWith("_privacy")) {
    return `${fieldLabel(field.slice(0, -"_privacy".length))} (synlighet)`;
  }
  if (field.endsWith("_id")) {
    const base = FIELD_LABELS[field.slice(0, -"_id".length)];
    if (base) return base;
  }
  return field;
}

// ---- Matrikelns ändringslogg (matrikel_audit, #244) ----
// Åtgärderna skrivs av write_matrikel_audit (app/utils/matrikel.py,
// app/blueprints/members.py, memberships.py, member_applications.py,
// app/utils/arsrapport.py, app/cli/members.py). Okända faller tillbaka på
// råsträngen.
export const MATRIKEL_ACTION_LABELS: Record<string, string> = {
  membership_created: "Medlemskap skapat",
  membership_updated: "Medlemskap ändrat",
  membership_status_changed: "Status ändrad",
  member_number_changed: "Medlemsnummer ändrat",
  membership_retired: "Medlemskap avslutat",
  herd_membership_linked: "Besättning kopplad",
  person_added: "Person tillagd",
  person_updated: "Person ändrad",
  person_removed: "Person borttagen",
  person_reactivated: "Person aktiv igen",
  person_anonymized: "Person anonymiserad",
  main_member_changed: "Huvudmedlem bytt",
  person_user_linked: "Konto kopplat",
  person_user_unlinked: "Konto bortkopplat",
  grant_created: "Åtkomst given",
  grant_renewed: "Åtkomst förnyad",
  grant_revoked: "Åtkomst återkallad",
  kontakt_andrad: "Kontaktuppgifter ändrade",
};

// Fältnamnen i payloaden; samma ord som formulären på medlemssidan
// (PersonsCard, MembershipFormCard, OrganizationFields).
const MATRIKEL_FIELD_LABELS: Record<string, string> = {
  first_name: "Förnamn",
  last_name: "Efternamn",
  phone: "Telefon",
  role: "Roll",
  workspace_email: "Föreningens e-postadress",
  end_date: "Slutdatum",
  address: "Gatuadress",
  postal_code: "Postnummer",
  city: "Postort",
  postal_address: "Postadress",
  member_number: "Medlemsnummer",
  membership_status: "Status",
  organization_name: "Organisationsnamn",
  organization_number: "Organisationsnummer",
  billing_name: "Fakturamottagare",
  billing_address: "Fakturaadress",
  billing_postal_code: "Fakturapostnummer",
  billing_city: "Fakturapostort",
  billing_email: "E-post för faktura",
  billing_reference: "Fakturareferens",
  payment_note: "Betalningsnotering",
  joined_date: "Medlem sedan",
  publication_consent: "Publiceras i Koharen",
  user_id: "Konto",
  valid_until: "Giltig till",
  // övriga nycklar i payloaden
  person_id: "Person",
  main_member_id: "Huvudmedlem",
  previous_person_id: "Tidigare huvudmedlem",
  new_person_id: "Ny huvudmedlem",
  ended_person_ids: "Avslutade personer",
  conveys_herd_ids: "Besättningar som kontot får åtkomst till",
  source: "Gjordes via",
  grant_id: "Åtkomst (id)",
  revoked_grants: "Återkallade åtkomster",
  created: "Ny besättning",
  application_id: "Ansökan (id)",
  applications_redacted: "Rensade ansökningar",
  request_id: "Ändringsbegäran (id)",
  access_code_id: "Rapportlänk (id)",
  submission_id: "Årsrapport (id)",
  inbox_item_id: "Ärende i inkorgen (id)",
};

export const matrikelActionLabel = (a: string) =>
  MATRIKEL_ACTION_LABELS[a] ?? a;
export const matrikelFieldLabel = (f: string) =>
  MATRIKEL_FIELD_LABELS[f] ?? fieldLabel(f);

/**
 * Fälten en händelse ändrade: nycklarna i before/after och listan "fields",
 * tillsammans. kontakt_andrad bär namnen i "fields" och från pappersblanketten
 * dessutom e-postens före/efter.
 */
export function matrikelChangedFields(
  payload: Record<string, unknown>,
): string[] {
  const { before, after, fields } = payload;
  const keys = (v: unknown) =>
    typeof v === "object" && v !== null && !Array.isArray(v)
      ? Object.keys(v)
      : [];
  const named = Array.isArray(fields) ? fields.map(String) : [];
  return [...new Set([...keys(before), ...keys(after), ...named])];
}

/** Tid i svensk tid, oavsett serverns och webbläsarens tidszon. */
export const formatAuditTime = (iso: string) =>
  new Date(iso).toLocaleString("sv-SE", { timeZone: "Europe/Stockholm" });
