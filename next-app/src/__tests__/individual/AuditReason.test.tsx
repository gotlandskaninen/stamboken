import React from "react";
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";

vi.mock(
  "@/app/(app)/stamboken/(dashboard)/individ/[number]/audit-actions",
  () => ({ revertAuditEntry: vi.fn(), restoreRecord: vi.fn() }),
);
vi.mock("@/components/SnackbarProvider", () => ({
  useSnackbar: () => ({ showSnackbar: vi.fn() }),
}));
vi.mock("@/lib/mode-context", () => ({ useMode: () => "prod" }));

import AuditTimeline from "@/components/audit/AuditTimeline";
import type { AuditLogEntry } from "@/app/(app)/stamboken/(dashboard)/individ/[number]/audit-types";

afterEach(cleanup);

const entry = (over: Partial<AuditLogEntry>): AuditLogEntry => ({
  id: 1,
  operation: "UPDATE",
  changed_fields: ["name"],
  old_data: { name: "Gammal" },
  new_data: { name: "Ny" },
  changed_by: "anna",
  changed_at: "2024-01-02T09:00:00+00:00",
  transaction_id: null,
  ...over,
});

describe("AuditTimeline reason and litter entries (#484)", () => {
  it("shows the reason under an entry that has one", () => {
    render(
      <AuditTimeline
        tableName="individual"
        recordId={1}
        entries={[entry({ reason: "Skrev fel dag" })]}
      />,
    );
    expect(screen.getByText("Anledning: Skrev fel dag")).toBeTruthy();
  });

  it("labels a litter entry Kullen, in Swedish, without revert or restore", () => {
    render(
      <AuditTimeline
        tableName="individual"
        recordId={1}
        entries={[
          entry({
            table_name: "breeding",
            changed_fields: ["birth_date"],
            old_data: { birth_date: "2026-02-01" },
            new_data: { birth_date: "2026-02-03" },
          }),
        ]}
      />,
    );
    expect(screen.getByText("Kullen")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Ångra/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Återställ/ })).toBeNull();
  });
});
