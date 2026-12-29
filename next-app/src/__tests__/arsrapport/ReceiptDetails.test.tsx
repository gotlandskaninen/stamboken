import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { Receipt } from "@/app/(app)/stamboken/(dashboard)/arsrapport/Receipt";
import type {
  Receipt as ReceiptData,
  ReportView,
} from "@/app/(app)/stamboken/(dashboard)/arsrapport/lib";
import { submittedReport, view } from "./fixtures";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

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
    />,
  );

const stat = (label: RegExp) =>
  screen.getAllByText(label)[0].parentElement!.textContent;

const conditions = [
  [
    "hane",
    "Stamboken räknar ingen okastrerad hane i G9001 den 31 december 2026.",
    "Har du en? Tryck Ändra och lägg till den.",
  ],
  [
    "hona",
    "Stamboken räknar ingen okastrerad hona i G9001 den 31 december 2026.",
    "Har du en? Tryck Ändra och lägg till den.",
  ],
  [
    "kull",
    "Ingen kull med minst en unge född 2026 är registrerad i G9001.",
    "Har du fått en kull? Tryck Ändra och lägg till kullen.",
  ],
  [
    "i_tid",
    "Rapporten räknas inte som inkommen i tid för stödet. Sista dag är 31 januari 2099.",
    "",
  ],
] as const;

describe("Receipt's support conditions", () => {
  it.each(conditions)(
    "explains only the failed condition %s",
    (key, reason, hint) => {
      const villkor = {
        hane: true,
        hona: true,
        kull: true,
        i_tid: true,
        [key]: false,
      };
      show(null, { ...submittedReport(), villkor });
      expect(
        screen.getByText([reason, hint].filter(Boolean).join(" ")),
      ).toBeTruthy();
      for (const [other, text] of conditions) {
        if (other !== key)
          expect(screen.queryByText(text, { exact: false })).toBeNull();
      }
    },
  );

  it("says the last day was, once it has passed", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2099-02-01T12:00:00Z"));
    const villkor = { hane: true, hona: true, kull: true, i_tid: false };
    show(null, { ...submittedReport(), villkor });
    expect(screen.getByText(/Sista dag var 31 januari 2099\./)).toBeTruthy();
  });

  it("waits for the view of this submission before it explains anything", () => {
    const villkor = { hane: false, hona: true, kull: true, i_tid: true };
    show(receipt, { ...at(1)!, villkor });
    expect(screen.queryByText(/Villkor för stödet/)).toBeNull();
    expect(screen.queryByText(/okastrerad hane/)).toBeNull();
    cleanup();
    show(receipt, { ...at(2)!, villkor });
    expect(screen.getByText(/okastrerad hane/)).toBeTruthy();
  });

  it("lists the four reasons in order without edit instructions on a closed receipt", () => {
    const villkor = { hane: false, hona: false, kull: false, i_tid: false };
    show(null, { ...submittedReport(), villkor, can_change: false });
    let line = screen.getByText(/Villkor för stödet/).nextElementSibling;
    for (const [, reason] of conditions) {
      expect(line?.textContent).toBe(reason);
      line = line!.nextElementSibling;
    }
    expect(screen.queryByRole("button", { name: "Ändra" })).toBeNull();
    expect(screen.queryByText(/Tryck Ändra/)).toBeNull();
  });
});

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

  it("moves a click on a total to its list and leaves the address alone on the report link", () => {
    // there a hash is a report link, and LinkGate would refuse this one (#820)
    window.history.replaceState(null, "", "/rapport");
    show({ ...receipt, submission_id: 1 }, at(3));
    const total = screen.getAllByRole("link", { name: /Finns kvar/ })[0];
    expect(fireEvent.click(total)).toBe(false); // the browser does not follow it
    expect(document.activeElement?.id).toBe("rapport-kvar");
    expect(window.location.hash).toBe("");
    window.history.replaceState(null, "", "/stamboken/arsrapport/G9001/2025");
    expect(fireEvent.click(total)).toBe(true); // signed in it is an ordinary link
    window.history.replaceState(null, "", "/");
  });
});

describe("a litter whose mother came in after the report was sent", () => {
  const waiting = (state: "vantar" | "klar") => ({
    id: 4,
    mother: { id: 21, number: "G9002-2411", name: "Kanel" },
    father: { id: 34, number: "G9002-2421", name: "Peppar" },
    state,
    birth_date: "2026-05-14",
    litter_size: 4,
    litter_size6w: null,
  });
  const showWith = (state: "vantar" | "klar", can_change = true) =>
    render(
      <Receipt
        view={view({
          report: { ...submittedReport(), can_change },
          vantande_kullar: [waiting(state)],
        })}
        receipt={null}
        hasDraft={false}
        busy={false}
        onChange={vi.fn()}
        onWithdraw={vi.fn()}
      />,
    );
  const hint = () => screen.queryByText(/En kull kan slutföras/)?.textContent;

  it("stays in the list, and the way to finish it is named", () => {
    showWith("klar");
    const row = screen.getByRole("row", { name: /Kan slutföras/ });
    expect(row.textContent).toContain("14 maj 2026");
    expect(row.textContent).toContain("G9002-2411Kanel");
    expect(row.textContent).toContain("4 (preliminärt)");
    expect(
      screen.getByRole("heading", { name: "Kullar under 2026 (1)" }),
    ).toBeTruthy();
    expect(hint()).toBe(
      "En kull kan slutföras. Tryck på Ändra och sedan på Slutför kullen.",
    );
  });

  it("names no way while the purchase waits or the report is locked", () => {
    showWith("vantar");
    expect(screen.getByRole("row", { name: /Väntar på köpet/ })).toBeTruthy();
    expect(hint()).toBeUndefined();
    // the condition line does not ask for the litter again (critique 2026-12-16)
    expect(screen.queryByText(/Har du fått en kull\?/)).toBeNull();
    expect(
      screen.getByText(
        /En kull som väntar på köpet räknas för stödet först när du har slutfört den\./,
      ),
    ).toBeTruthy();
    cleanup();
    showWith("klar", false);
    expect(hint()).toBeUndefined();
  });
});

// #565: a member with two herds sends two reports
it("names the herds that are left to report", () => {
  render(
    <Receipt
      view={view({ report: submittedReport() })}
      receipt={null}
      hasDraft={false}
      busy={false}
      onChange={vi.fn()}
      onWithdraw={vi.fn()}
      others={["G9002", "M9003"]}
    />,
  );
  const line = screen.getByText(/kvar att rapportera/);
  expect(line.textContent).toBe(
    "Du har också G9002 och M9003 kvar att rapportera.",
  );
  expect(screen.getByRole("link", { name: "G9002" }).getAttribute("href")).toBe(
    "/stamboken/arsrapport/G9002/2026",
  );
});
