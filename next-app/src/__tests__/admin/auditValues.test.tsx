import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import {
  auditDiff,
  auditValue,
  type DiffPart,
} from "@/app/(app)/stamboken/(dashboard)/admin/_lib/auditValues";
import { AuditDiff } from "@/components/audit/AuditDiff";
import { AuditLogClient } from "@/app/(app)/stamboken/(dashboard)/admin/system/audit/AuditLogClient";

afterEach(cleanup);

const refs = {
  user_id: { "12": "Tova Testsson (konto 12)" },
  herd_id: { "5": "G1 (besättning 5)" },
  genebank_id: { "1": "Gotland (genbank 1)" },
  conveys_herd_ids: { "5": "G1 (besättning 5)" },
};

describe("auditValue", () => {
  it.each([
    ["user_id", 12, "Tova Testsson (konto 12)"],
    ["user_id", 99, "99"],
    ["user_id", "[borttagen]", "[borttagen]"],
    ["conveys_herd_ids", [5, 6], "G1 (besättning 5), 6"],
    ["conveys_herd_ids", [], "Inga"],
    ["is_active", true, "Ja"],
    ["is_active", false, "Nej"],
    ["rex", true, "Rex"],
    ["rex", false, "Normal"],
    ["sex", "female", "Hona"],
    ["fate", "culled", "Slaktad"],
    ["bodyfat", "low", "Mager"],
    ["action", "last", "Köparens uppgifter lästes"],
    ["kind", "BIRTH", "Född"],
    ["no_proof_reason", "annan", "Annan orsak"],
    ["email_privacy", "private", "Endast genbanksansvarig"],
    ["role", "skotare", "Skötare"],
    ["membership_status", "inactive", "Inaktiv"],
    ["source", "paper", "Pappersblanketten"],
    ["physical_address", "Provgatan 1||Visby", "Provgatan 1, Visby"],
    ["physical_address", "||", "—"],
    ["phone", null, "—"],
    ["phone", "", "—"],
    ["litter_number", 0, "0"],
    ["birth_date", "2026-06-10", "2026-06-10"],
    // with an offset: Swedish time, also across midnight. Without: as it stands.
    [
      "rules_accepted_at",
      "2026-06-10T22:30:00.12+00:00",
      "2026-06-11 00:30:00",
    ],
    ["voided_at", "2026-06-10T22:30:00.123456", "2026-06-10 22:30:00"],
    ["nagot_nytt", "ett värde", "ett värde"],
    ["nagot_nytt", { is_active: true }, "Aktiv: Ja"],
    ["fate", "okant_ode", "okant_ode"],
  ])("%s %j is %s", (field, value, text) => {
    expect(auditValue(field, value, refs)).toBe(text);
  });

  it("keeps the three meanings of contact_pending apart", () => {
    expect(auditValue("contact_pending", null)).toBe(
      "Inte jämförda med matrikeln",
    );
    expect(auditValue("contact_pending", [])).toBe("Inget att stämma av");
    expect(auditValue("contact_pending", ["name", "physical_address"])).toBe(
      "Namn, Adress",
    );
  });

  it("says that an empty upper limit in Provparning is no limit", () => {
    expect(auditValue("inbreeding_check_max", 6)).toBe("6");
    expect(auditValue("inbreeding_check_max", null)).toBe("Ingen övre gräns");
  });

  it("writes the roles out, from the JSON the column holds", () => {
    const roles = [
      { level: "admin" },
      { level: "manager", genebank: 1 },
      { level: "owner", herd: 7 },
    ];
    const text =
      "Administratör, Genbanksansvarig: Gotland (genbank 1), Besättningsägare: 7";
    expect(auditValue("privileges", JSON.stringify(roles), refs)).toBe(text);
    expect(auditValue("privileges", "[]")).toBe("Inga roller");
    expect(auditValue("privileges", "inte json")).toBe("inte json");
  });

  it("says that a value is not in the log, instead of that it is empty", () => {
    expect(auditValue("email", undefined)).toBe("Värdet visas inte i loggen");
  });
});

/** The parts as text, the changed ones in brackets. */
const marked = (sides: [DiffPart[], DiffPart[]]) =>
  sides.map((parts) =>
    parts.map((p) => (p.changed ? `[${p.text}]` : p.text)).join(""),
  );

describe("auditDiff", () => {
  it.each([
    // lists: what was added or removed
    [
      "contact_pending",
      ["name", "physical_address"],
      ["physical_address"],
      ["[Namn], Adress", "Adress"],
    ],
    ["contact_pending", ["name"], [], ["[Namn]", "Inget att stämma av"]],
    [
      "contact_pending",
      null,
      ["name"],
      ["Inte jämförda med matrikeln", "[Namn]"],
    ],
    [
      "contact_pending",
      null,
      [],
      ["[Inte jämförda med matrikeln]", "[Inget att stämma av]"],
    ],
    [
      "privileges",
      '[{"level":"viewer","genebank":1}]',
      '[{"level":"viewer","genebank":1},{"level":"admin"}]',
      [
        "Läsrätt: Gotland (genbank 1)",
        "Läsrätt: Gotland (genbank 1), [Administratör]",
      ],
    ],
    // an address: its parts, so the postcode that stays is not marked
    [
      "physical_address",
      "Provgatan 1|621 41|Visby",
      "Provgatan 1|621 41|",
      ["Provgatan 1, 621 41, [Visby]", "Provgatan 1, 621 41"],
    ],
    // words in a text
    [
      "notes",
      "Lugn hona med fin päls.",
      "Lugn och trygg hona med fin päls.",
      ["Lugn hona med fin päls.", "Lugn [och trygg] hona med fin päls."],
    ],
    ["notes", "Hej", "Hej då", ["Hej", "Hej [då]"]],
    // a note stays as written, also when it looks like a time or a list
    [
      "notes",
      "2026-03-19T13:05:07+01:00",
      "2026-03-19 13:05:07",
      ["[2026-03-19T13:05:07+01:00]", "[2026-03-19 13:05:07]"],
    ],
    ["notes", "[]", null, ["[[]]", "—"]],
    ["notes", "En rad", "En\nrad", ["[En rad]", "[En\nrad]"]],
    ["name", "Alva", "Ture", ["[Alva]", "[Ture]"]],
    // one value for another
    ["is_active", true, false, ["[Ja]", "[Nej]"]],
    ["user_id", 12, 13, ["[Tova Testsson (konto 12)]", "[13]"]],
    [
      "breeding_id",
      "kull 1 född 2025-05-10",
      "kull 2 född 2025-05-10",
      ["[kull 1 född 2025-05-10]", "[kull 2 född 2025-05-10]"],
    ],
    // empty is nothing removed or added
    ["color_note", null, "vit tass", ["—", "[vit tass]"]],
    ["color_note", "vit tass", null, ["[vit tass]", "—"]],
    ["color_note", null, "", ["—", "—"]],
    [
      "email",
      undefined,
      undefined,
      Array(2).fill("Värdet visas inte i loggen"),
    ],
  ])("%s: %j to %j", (field, before, after, expected) => {
    expect(marked(auditDiff(field, before, after, refs))).toEqual(expected);
  });

  it("marks a very long text whole instead of comparing it for seconds", () => {
    const long = (last: string) => `${"ord ".repeat(2000)}${last}`;
    const [before, after] = auditDiff("notes", long("a"), long("b"));
    expect(before).toEqual([{ text: long("a"), changed: true }]);
    expect(after).toEqual([{ text: long("b"), changed: true }]);
  });
});

describe("AuditDiff", () => {
  it("says removed and added in words, not only with colour", () => {
    render(
      <AuditDiff
        fields={[{ key: "notes", label: "Anteckningar" }]}
        before={{ notes: "gammal text" }}
        after={{ notes: "ny text" }}
      />,
    );
    const [before, after] = screen.getAllByRole("cell");
    expect(before).toHaveTextContent("Borttaget: gammal text");
    expect(before.querySelector("del")).toHaveTextContent("gammal");
    expect(after).toHaveTextContent("Tillagt: ny text");
    expect(after.querySelector("ins")).toHaveTextContent("ny");
  });

  it("shows a created row's values without marks", () => {
    const { container } = render(
      <AuditDiff
        fields={[{ key: "sex", label: "Kön" }]}
        before={null}
        after={{ sex: "male" }}
      />,
    );
    expect(screen.getByRole("cell")).toHaveTextContent("Hane");
    expect(screen.queryByText("Före")).not.toBeInTheDocument();
    expect(container.querySelector("ins")).toBeNull();
  });
});

it("says what happened to a buyer, also when the row names changed fields", () => {
  render(
    <AuditLogClient
      rows={[
        {
          id: 1,
          table_name: "sale_proposal",
          record_id: "5",
          operation: "UPDATE",
          old_data: null,
          new_data: { action: "invandning" },
          changed_fields: ["buyer"],
          changed_by: "",
          changed_at: "2026-12-01T10:00:00+00:00",
        },
      ]}
      total={1}
      page={1}
      perPage={50}
      filters={{
        table: "",
        record_id: "",
        changed_by: "",
        from: "",
        to: "",
        op: "",
      }}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: /#5/ }));
  expect(screen.getByText("Köparen invände")).toBeInTheDocument();
});

it("titles the admin log's rows and keeps the raw data as it was stored", () => {
  render(
    <AuditLogClient
      rows={[
        {
          id: 1,
          table_name: "herd",
          record_id: "5",
          operation: "UPDATE",
          old_data: { herd_id: 5, contact_pending: ["name"] },
          new_data: { herd_id: 5, contact_pending: [] },
          changed_fields: ["contact_pending"],
          changed_by: "admin",
          changed_at: "2026-12-01T10:00:00+00:00",
        },
      ]}
      refs={refs}
      titles={{ "1": "Besättning G1" }}
      total={1}
      page={1}
      perPage={50}
      filters={{
        table: "",
        record_id: "",
        changed_by: "",
        from: "",
        to: "",
        op: "",
      }}
    />,
  );
  const row = screen.getByRole("button", { name: /Besättning G1 \(id 5\)/ });
  expect(row).toHaveTextContent("Kontaktuppgifter att stämma av");
  fireEvent.click(row);
  expect(screen.getByText("Namn").tagName).toBe("DEL");
  fireEvent.click(screen.getByRole("button", { name: "Visa rådata" }));
  expect(
    screen.getByText(/"contact_pending": \[\s*"name"/),
  ).toBeInTheDocument();
});
