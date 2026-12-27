import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";
import {
  fieldLabel,
  matrikelActionLabel,
  matrikelChangedFields,
  matrikelFieldLabel,
  operationLabel,
  operationPhrase,
  rowTitle,
  tableLabel,
} from "@/app/(app)/stamboken/(dashboard)/admin/_lib/auditLabels";

describe("fieldLabel", () => {
  it("translates known columns", () => {
    expect(fieldLabel("fullname")).toBe("Fullständigt namn");
    expect(fieldLabel("v2_prod_access")).toBe("Riktiga stamboken");
    expect(fieldLabel("privileges")).toBe("Roller");
  });

  it("derives the *_privacy and *_id variants", () => {
    expect(fieldLabel("mobile_phone_privacy")).toBe("Mobiltelefon (synlighet)");
    expect(fieldLabel("origin_herd_id")).toBe("Ursprungsbesättning");
    expect(fieldLabel("disease_id")).toBe("Sjukdom");
    expect(fieldLabel("herd_name_id")).toBe("Besättningsnamn");
  });

  it("never returns a raw sensitive column name", () => {
    expect(fieldLabel("password_hash")).toBe("Lösenord (dolt)");
    expect(fieldLabel("auth_data")).toBe("Inloggningsuppgifter (dolda)");
  });

  it("says benring, not fotring (#106)", () => {
    expect(fieldLabel("foot_ring")).toBe("Benring");
  });

  it("words the same column by its table where the meaning differs", () => {
    expect(fieldLabel("voided_at", "individual")).toBe("Makulerad den");
    expect(fieldLabel("voided_at", "herd_tracking")).toBe("Ångrad den");
  });

  it("falls back to the raw column name", () => {
    expect(fieldLabel("nagot_okant_falt")).toBe("nagot_okant_falt");
  });
});

describe("existing exports are unchanged (UserEditClient imports these)", () => {
  it("keeps operationLabel, tableLabel and rowTitle", () => {
    expect(operationLabel("UPDATE")).toBe("Ändrad");
    expect(tableLabel("bunny")).toBe("Ungar");
    expect(rowTitle("hbuser", "176")).toBe("Användare #176");
    expect(rowTitle("individual", "717", "Kanin G1-2511")).toBe(
      "Kanin G1-2511 (id 717)",
    );
    expect(rowTitle("hbuser", "mass-logout-2026-08-21T10:00:00")).toBe(
      "Massutloggning — alla sessioner",
    );
    expect(rowTitle("audit_log", "purge-ip-20261114T034500Z")).toBe(
      "Gallring av IP-adresser",
    );
  });
});

// pytest keeps the list equal to the database (test_audit_refs.py), so a new column fails there and then here.
describe("every audited column", () => {
  const columns: Record<string, string[]> = JSON.parse(
    readFileSync(
      path.resolve(
        __dirname,
        "../../../../app/tests/data/audited_columns.json",
      ),
      "utf-8",
    ),
  );

  it.each(Object.entries(columns))(
    "%s has a Swedish name for each, and no two the same",
    (table, names) => {
      expect(tableLabel(table)).not.toBe(table);
      expect(names.filter((name) => fieldLabel(name, table) === name)).toEqual(
        [],
      );
      const labels = names.map((name) => fieldLabel(name, table));
      expect(labels.filter((l, i) => labels.indexOf(l) !== i)).toEqual([]);
    },
  );
});

describe("export rows (log_export)", () => {
  it("name the download, for the member exports too", () => {
    expect(operationLabel("READ")).toBe("Uttag");
    expect(operationPhrase("READ", "anna")).toBe("Hämtat av anna");
    expect(
      rowTitle(
        "individual",
        "export-avelsprioritet-2026-11-25T14:23:49.113774+00:00",
      ),
    ).toBe("Uttag: Avelsprioritet (CSV)");
    expect(
      rowTitle(
        "individual",
        "export-avelsprioritet-lista-2026-11-25T14:23:49.113774+00:00",
      ),
    ).toBe("Uttag: Avelsprioritet (listan på skärmen)");
    expect(
      rowTitle("membership", "export-matr-2026-11-25T08:00:00+00:00"),
    ).toBe("Uttag: matrikeln (MATR)");
    expect(
      rowTitle("membership", "export-address-list-2026-11-25T08:00:00+00:00"),
    ).toBe("Uttag: adresslistan till tryckeriet");
    expect(
      rowTitle("membership", "export-koharen-2026-11-26T08:00:00+00:00"),
    ).toBe("Uttag: Koharens lista över besättningar");
    expect(
      rowTitle("ad", "export-koharen-annonser-2026-12-27T08:00:00+00:00"),
    ).toBe("Uttag: annonser till Koharen");
    expect(fieldLabel("ads")).toBe("Annonser");
    expect(
      rowTitle("rabbit_photo", "export-bild-2026-12-24T08:00:00+00:00"),
    ).toBe("Uttag: en bild till föreningen");
    expect(tableLabel("rabbit_photo")).toBe("Bilder");
    expect(fieldLabel("photo_id")).toBe("Bild");
    expect(
      rowTitle("membership", "export-nytt-2026-11-25T08:00:00+00:00"),
    ).toBe("Uttag: nytt");
  });
});

describe("herd_tracking 999.5 columns", () => {
  it("labels the new columns and shows the buyer link only as an id", () => {
    expect(fieldLabel("kind")).toBe("Händelsetyp");
    expect(fieldLabel("operation_id")).toBe("Åtgärd");
    expect(fieldLabel("voided_reason")).toBe("Anledning till ångring");
    expect(fieldLabel("voided_by_user_id")).toBe("Ångrad av");
    expect(fieldLabel("voided_operation_id")).toBe("Ångrad i åtgärd");
    expect(fieldLabel("yearly_herd_report_id")).toBe("Årsrapport");
    expect(fieldLabel("transfer_id")).toBe("Försäljning");
    expect(fieldLabel("holder_contact_id")).toBe("Köparkontakt (id)");
  });
});

describe("matrikel log labels (#244)", () => {
  it("labels actions and falls back to the raw action", () => {
    expect(matrikelActionLabel("person_user_linked")).toBe("Konto kopplat");
    expect(matrikelActionLabel("okand_atgard")).toBe("okand_atgard");
  });

  it("finds the changed fields in all three payload shapes", () => {
    expect(
      matrikelChangedFields({
        person_id: 1,
        before: { email: "a@example.com" },
        after: { email: "b@example.com", phone: "1" },
      }),
    ).toEqual(["email", "phone"]);
    expect(matrikelChangedFields({ fields: ["address", "phone"] })).toEqual([
      "address",
      "phone",
    ]);
    expect(matrikelChangedFields({ person_id: 1, user_id: 2 })).toEqual([]);
    // kontakt_andrad from the paper form: e-mail before/after plus the other fields by name (Opus #248)
    expect(
      matrikelChangedFields({
        fields: ["email", "phone", "address"],
        before: { email: "a@example.com" },
        after: { email: "b@example.com" },
      }),
    ).toEqual(["email", "phone", "address"]);
  });

  it("labels matrikel fields before the studbook's", () => {
    expect(matrikelFieldLabel("address")).toBe("Gatuadress");
    expect(matrikelFieldLabel("email")).toBe("E-post");
    expect(matrikelFieldLabel("herd_id")).toBe("Besättning");
  });
});
