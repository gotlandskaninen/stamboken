import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

import { Receipt } from "@/app/(app)/stamboken/(dashboard)/arsrapport/Receipt";
import type { Receipt as ReceiptData } from "@/app/(app)/stamboken/(dashboard)/arsrapport/lib";
import { submittedReport, view } from "./fixtures";

afterEach(cleanup);

const receipt: ReceiptData = {
  submission_id: 2,
  report_id: 1,
  created_at: "2027-01-04T13:32:00+00:00",
  source: "login",
  summary: { kvar: 0, doda: 1, salda: 0, ej_angivna: 0 },
  matrikel: [],
  warnings: [],
};

const show = (r: ReceiptData | null, refreshed: boolean) =>
  render(
    <Receipt
      view={view({ report: submittedReport() })}
      receipt={r}
      hasDraft={false}
      busy={false}
      onChange={vi.fn()}
      onWithdraw={vi.fn()}
      refreshed={refreshed}
    />,
  );

describe("Receipt's rabbit by rabbit list", () => {
  it("waits for the view of the new submission right after Skicka", () => {
    // Codex on #435: the receipt counts the new submission, the view still has the one before it
    show(receipt, false);
    expect(screen.queryByText("Det här rapporterades")).toBeNull();
    expect(screen.queryByRole("link", { name: /Död/ })).toBeNull();
  });

  it("counts from the view once it is fetched again, not from a retry's receipt", () => {
    // Opus on #435: a retried Skicka returns the first submission's receipt
    show(
      { ...receipt, summary: { kvar: 0, doda: 5, salda: 0, ej_angivna: 0 } },
      true,
    );
    expect(screen.queryByText("5")).toBeNull();
  });

  it("shows the list and links the numbers once the view is fetched again", () => {
    show(receipt, true);
    expect(screen.getByText("Det här rapporterades")).toBeTruthy();
    show(null, false);
    expect(
      screen
        .getAllByRole("link", { name: /Finns kvar/ })[0]
        .getAttribute("href"),
    ).toBe("#rapport-kvar");
  });
});
