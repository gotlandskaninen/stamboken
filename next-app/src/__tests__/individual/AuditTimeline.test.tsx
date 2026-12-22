import React from "react";
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";

vi.mock(
  "@/app/(app)/stamboken/(dashboard)/individ/[number]/audit-actions",
  () => ({
    revertAuditEntry: vi.fn(),
    restoreRecord: vi.fn(),
  }),
);
vi.mock("@/components/SnackbarProvider", () => ({
  useSnackbar: () => ({ showSnackbar: vi.fn() }),
}));
vi.mock("@/lib/mode-context", () => ({ useMode: () => "prod" }));

import AuditTimeline from "@/components/audit/AuditTimeline";
import type { AuditLogEntry } from "@/app/(app)/stamboken/(dashboard)/individ/[number]/audit-types";

afterEach(cleanup);

const entry = (schema_name: string): AuditLogEntry => ({
  id: 1,
  schema_name,
  operation: "UPDATE",
  changed_fields: ["name"],
  old_data: { name: "Gammal" },
  new_data: { name: "Ny" },
  changed_by: "anna",
  changed_at: "2024-01-02T09:00:00+00:00",
  transaction_id: null,
});

describe("AuditTimeline", () => {
  it("shows the time in Stockholm time, whatever the server's time zone", () => {
    render(
      <AuditTimeline
        tableName="individual"
        recordId={1}
        entries={[entry("public")]}
      />,
    );
    expect(screen.getByText("2024-01-02 10:00:00")).toBeTruthy();
  });

  it("offers undo/restore on trigger rows", () => {
    render(
      <AuditTimeline
        tableName="individual"
        recordId={1}
        entries={[entry("public")]}
      />,
    );
    expect(screen.getByRole("button", { name: /Ångra/ })).toBeTruthy();
    expect(screen.queryByText("Gamla Stamboken")).toBeNull();
  });

  it("shows why a rabbit was registered without a photo, and that the reason is purged in time (#334)", () => {
    const note = {
      reason: "Pappret finns inte kvar",
      created_at: "2026-11-29T09:00:00+00:00",
      changed_by: "anna",
    };
    const { rerender } = render(
      <AuditTimeline
        tableName="individual"
        recordId={1}
        entries={[entry("public")]}
        withoutPhoto={note}
      />,
    );
    expect(screen.getByText("Registrerad utan foto")).toBeTruthy();
    expect(screen.getByText("Anledning: Pappret finns inte kvar")).toBeTruthy();
    rerender(
      <AuditTimeline
        tableName="individual"
        recordId={1}
        entries={[entry("public")]}
        withoutPhoto={{ ...note, reason: null }}
      />,
    );
    expect(
      screen.getByText(
        "Anledningen är borttagen. Den sparas högst 13 månader.",
      ),
    ).toBeTruthy();
    // The note alone, without audit rows: still shown.
    rerender(
      <AuditTimeline
        tableName="individual"
        recordId={1}
        entries={[]}
        withoutPhoto={note}
      />,
    );
    expect(screen.getByText("Anledning: Pappret finns inte kvar")).toBeTruthy();
    expect(screen.queryByText("Ingen ändringshistorik")).toBeNull();
    rerender(
      <AuditTimeline
        tableName="individual"
        recordId={1}
        entries={[entry("public")]}
      />,
    );
    expect(screen.queryByText("Registrerad utan foto")).toBeNull();
  });

  it("names the rabbit's litter and number fields as the page does (#484)", () => {
    render(
      <AuditTimeline
        tableName="individual"
        recordId={1}
        entries={[
          {
            ...entry("public"),
            table_name: "individual",
            changed_fields: ["breeding_id", "number"],
            old_data: {
              breeding_id: "kull 1 född 2025-05-10",
              number: "G1-2511",
            },
            new_data: {
              breeding_id: "kull 2 född 2025-06-20",
              number: "G1-2521",
            },
          },
        ]}
      />,
    );
    expect(screen.getByText("Kull")).toBeTruthy();
    expect(screen.getByText("Nummer")).toBeTruthy();
    expect(screen.queryByText("breeding_id")).toBeNull();
    const added = screen.getByText("kull 2 född 2025-06-20");
    expect(added.tagName).toBe("INS");
  });

  it("shows the colour's name, yes and no, and a value the log does not keep (#663)", () => {
    render(
      <AuditTimeline
        tableName="individual"
        recordId={1}
        entries={[
          {
            ...entry("public"),
            table_name: "individual",
            changed_fields: ["color_id", "has_photo", "name"],
            old_data: { color_id: 3, has_photo: false },
            new_data: { color_id: 99, has_photo: true },
          },
        ]}
        refs={{ color_id: { "3": "Svart (färg 3)" } }}
      />,
    );
    expect(screen.getByText("Svart (färg 3)").tagName).toBe("DEL");
    expect(screen.getByText("99").tagName).toBe("INS"); // gone: the number alone
    expect(screen.getByText("Har foto")).toBeTruthy();
    expect(screen.getByText("Ja").tagName).toBe("INS");
    expect(screen.getAllByText("Värdet visas inte i loggen")).toHaveLength(2);
  });

  it("marks history imported from the old Stamboken and hides undo/restore", () => {
    render(
      <AuditTimeline
        tableName="individual"
        recordId={1}
        entries={[entry("v1")]}
      />,
    );
    expect(screen.getByText("Gamla Stamboken")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Ångra/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Återställ/ })).toBeNull();
  });
});
