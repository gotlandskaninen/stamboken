import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

import { Receipt } from "@/app/(app)/stamboken/(dashboard)/arsrapport/Receipt";
import type {
  Receipt as ReceiptData,
  ReportView,
} from "@/app/(app)/stamboken/(dashboard)/arsrapport/lib";
import { submittedReport, view } from "./fixtures";

afterEach(cleanup);

// the receipt Skicka returned: submission 2, which reported one dead rabbit
const receipt: ReceiptData = {
  submission_id: 2,
  report_id: 1,
  created_at: "2027-01-04T13:32:00+00:00",
  source: "login",
  summary: { kvar: 0, doda: 1, salda: 0, ej_angivna: 0 },
  matrikel: [],
  warnings: [],
};

// the view has submission 1 (one rabbit kept), 2 or 3
const at = (submission_id: number | null): ReportView["report"] =>
  submission_id === null ? null : { ...submittedReport(), submission_id };

const show = (r: ReceiptData | null, report: ReportView["report"]) =>
  render(
    <Receipt
      view={view({ report })}
      receipt={r}
      hasDraft={false}
      busy={false}
      onChange={vi.fn()}
      onWithdraw={vi.fn()}
      refreshed
    />,
  );

const stat = (label: RegExp) =>
  screen.getAllByText(label)[0].parentElement!.textContent;

describe("Receipt's numbers and rabbit by rabbit list", () => {
  it("keeps the receipt's numbers while the view has the submission before it", () => {
    // Codex on #435: a fetch that began before Skicka comes back after it
    show(receipt, at(1));
    expect(screen.queryByText("Det här rapporterades")).toBeNull();
    expect(stat(/^Död$/)).toContain("1");
  });

  it("keeps the receipt's numbers while the view has no report yet", () => {
    show(receipt, at(null));
    expect(stat(/^Död$/)).toContain("1");
  });

  it("counts from the view once it has this submission or a later one", () => {
    // a retried Skicka returns the first one's receipt; a manager's rejection writes a later one
    show({ ...receipt, submission_id: 1 }, at(3));
    expect(screen.getByText("Det här rapporterades")).toBeTruthy();
    expect(
      screen
        .getAllByRole("link", { name: /Finns kvar/ })[0]
        .getAttribute("href"),
    ).toBe("#rapport-kvar");
  });
});
