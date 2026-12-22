import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
const sendTestMail = vi.fn();
const saveRound = vi.fn();
vi.mock("@/app/(app)/stamboken/(dashboard)/arsrapport/actions", () => ({
  activateGenebank: vi.fn(),
  saveRound: (...a: unknown[]) => saveRound(...a),
  sendTestMail: (...a: unknown[]) => sendTestMail(...a),
}));

import { RoundPanel } from "@/app/(app)/stamboken/(dashboard)/arsrapport/status/[year]/RoundPanel";
import type { Round } from "@/app/(app)/stamboken/(dashboard)/arsrapport/lib";

afterEach(() => {
  cleanup();
  sendTestMail.mockReset();
});

const round: Round = {
  year: 2026,
  start_date: "2026-12-31",
  deadline: "2027-01-31",
  end_date: "2027-03-01",
  is_active: true,
  genebanks: [
    {
      genebank_id: 1,
      activated_at: "2026-12-01T10:00:00+01:00",
      activated_by: { id: 1, name: "Test Admin" },
      send_at: "2026-12-31",
      sent_at: null,
    },
  ],
};
const show = (canEdit: boolean) =>
  render(
    <RoundPanel
      year={2026}
      genebankId={1}
      genebankName="Gotland"
      round={round}
      canEdit={canEdit}
      recipients={{ med_epost: 190, utan_epost: 5 }}
      env="demo"
    />,
  );

describe("RoundPanel invitation", () => {
  it("says how many herds the invitation reaches and how many get the form by post", () => {
    show(true);
    expect(
      screen.getByText(
        /Inbjudan går till 190 besättningar\.\s+5 saknar e-post och får blanketten med post\./,
      ),
    ).toBeTruthy();
  });
  it("sends the test mail to the manager and says so", async () => {
    sendTestMail.mockResolvedValue({ ok: true, data: { queued: true } });
    show(true);
    fireEvent.click(screen.getByText("Skicka provmejl till mig"));
    await waitFor(() =>
      expect(sendTestMail).toHaveBeenCalledWith(2026, 1, "demo"),
    );
    expect(await screen.findByText(/Provmejlet är på väg/)).toBeTruthy();
  });
  it("gives a helper the count but no test mail button", () => {
    show(false);
    expect(screen.getByText(/Inbjudan går till 190/)).toBeTruthy();
    expect(screen.queryByText("Skicka provmejl till mig")).toBeNull();
  });
  it("shows no count once the invitations are sent", () => {
    render(
      <RoundPanel
        year={2026}
        genebankId={1}
        genebankName="Gotland"
        round={{
          ...round,
          genebanks: [
            { ...round.genebanks[0], sent_at: "2026-12-31T07:00:00+01:00" },
          ],
        }}
        canEdit
        recipients={null}
        env="demo"
      />,
    );
    expect(screen.queryByText(/Inbjudan går till/)).toBeNull();
    expect(screen.getByText(/Inbjudningarna skickades/)).toBeTruthy();
  });
  it("says 1 besättning for one herd", () => {
    render(
      <RoundPanel
        year={2026}
        genebankId={1}
        genebankName="Gotland"
        round={round}
        canEdit
        recipients={{ med_epost: 1, utan_epost: 1 }}
        env="demo"
      />,
    );
    expect(
      screen.getByText(
        /Inbjudan går till 1 besättning\.\s+1 saknar e-post och får blanketten med post\./,
      ),
    ).toBeTruthy();
  });
  it("shows a helper the count before the round is activated, without the button", () => {
    render(
      <RoundPanel
        year={2026}
        genebankId={1}
        genebankName="Gotland"
        round={{ ...round, genebanks: [] }}
        canEdit={false}
        recipients={{ med_epost: 190, utan_epost: 5 }}
        env="demo"
      />,
    );
    expect(screen.getByText(/Inbjudan går till 190/)).toBeTruthy();
    expect(screen.queryByText("Skicka provmejl till mig")).toBeNull();
  });
});

describe("RoundPanel activation box", () => {
  it("tells the manager that old answers do not count for the Koharen list", () => {
    render(
      <RoundPanel
        year={2026}
        genebankId={1}
        genebankName="Gotland"
        round={{ ...round, genebanks: [] }}
        canEdit
        recipients={null}
        env="demo"
      />,
    );
    expect(
      screen.getByText(
        "Listan i Koharen tar bara med besättningar vars innehavare har svarat ja i årsrapporten, i profilen eller på blanketten. Svaren från årsrapporterna för 2025 och tidigare räknas inte, så den första listan kan bli kortare än förut.",
      ),
    ).toBeTruthy();
    expect(screen.getByText("Aktivera")).toBeTruthy();
  });
});

describe("RoundPanel without an open round", () => {
  it("says a round that closed without activation is closed, with nothing to do", () => {
    render(
      <RoundPanel
        year={2025}
        genebankId={1}
        genebankName="Gotland"
        round={{ ...round, year: 2025, end_date: "2026-03-30", genebanks: [] }}
        closed
        canEdit
        recipients={null}
        env="demo"
      />,
    );
    expect(screen.getByText("Rundan 2025 är stängd")).toBeTruthy();
    expect(screen.queryByText("Aktivera")).toBeNull();
    expect(screen.queryByText("Skicka provmejl till mig")).toBeNull();
  });
  it("fills a new round's dates with the defaults", () => {
    render(
      <RoundPanel
        year={2026}
        genebankId={1}
        genebankName="Gotland"
        round={null}
        canEdit
        recipients={null}
        env="demo"
      />,
    );
    expect(screen.getByLabelText("Öppnar")).toHaveProperty(
      "value",
      "2026-12-31",
    );
    expect(screen.getByLabelText("Stänger")).toHaveProperty(
      "value",
      "2027-03-30",
    );
  });
});

describe("RoundPanel with an activated round missing a date", () => {
  it("saves the shown default with Spara datum", async () => {
    saveRound.mockResolvedValue({ ok: true });
    render(
      <RoundPanel
        year={2026}
        genebankId={1}
        genebankName="Gotland"
        round={{ ...round, end_date: null }}
        canEdit
        recipients={null}
        env="demo"
      />,
    );
    const save = screen.getByText("Spara datum") as HTMLButtonElement;
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    await waitFor(() =>
      expect(saveRound).toHaveBeenCalledWith(2026, {}, "demo"),
    );
  });
});

describe("RoundPanel invitation day (#654)", () => {
  afterEach(() => vi.useRealTimers());

  // send_at 2026-12-31; Stockholm is UTC+1 in winter
  it.each([
    ["before the chosen day", "2026-12-20T12:00:00Z", "31 december 2026"],
    ["on the day before 07", "2026-12-31T05:59:00Z", "31 december 2026"],
    ["on the day from 07", "2026-12-31T06:00:00Z", "1 januari 2027"],
    ["after the day, from 07", "2027-01-10T12:00:00Z", "11 januari 2027"],
    ["after the day, before 07", "2027-01-10T23:30:00Z", "11 januari 2027"],
  ])("activated %s", (_, now, day) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(now));
    show(true);
    expect(
      screen.getByText((t) =>
        t.includes(`Inbjudningarna skickas ${day} kl. 07`),
      ),
    ).toBeTruthy();
  });

  it("waits for a first day moved past the chosen day", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-20T12:00:00Z"));
    render(
      <RoundPanel
        year={2026}
        genebankId={1}
        genebankName="Gotland"
        round={{ ...round, start_date: "2027-01-05" }}
        canEdit
        recipients={null}
        env="demo"
      />,
    );
    expect(
      screen.getByText((t) =>
        t.includes("Inbjudningarna skickas 5 januari 2027 kl. 07"),
      ),
    ).toBeTruthy();
  });

  it("promises no day when the round closes before the next run", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2027-03-01T12:00:00Z"));
    show(true);
    expect(
      screen.getByText((t) => t.includes("Inbjudningarna har inte skickats")),
    ).toBeTruthy();
    expect(screen.queryByText((t) => t.includes("kl. 07"))).toBeNull();
  });
});

describe("RoundPanel invitation line and the clock (#654)", () => {
  afterEach(() => vi.useRealTimers());
  const panel = (r: Round) => (
    <RoundPanel
      year={2026}
      genebankId={1}
      genebankName="Gotland"
      round={r}
      canEdit
      recipients={null}
      env="demo"
    />
  );
  const says = (text: string) =>
    screen.getByText((t) => t.includes(text), { selector: "p" });

  it("keeps the day of the round data when rendered again after 07", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2027-03-01T05:59:00Z"));
    const { rerender } = render(panel(round));
    vi.setSystemTime(new Date("2027-03-01T06:01:00Z"));
    rerender(panel(round));
    expect(says("Inbjudningarna skickas 1 mars 2027 kl. 07")).toBeTruthy();
  });

  it("counts an activation read after 07 from then, on a page opened before", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2027-01-10T05:59:00Z"));
    const { rerender } = render(panel({ ...round, genebanks: [] }));
    vi.setSystemTime(new Date("2027-01-10T06:01:00Z"));
    rerender(panel({ ...round }));
    expect(says("Inbjudningarna skickas 11 januari 2027 kl. 07")).toBeTruthy();
  });

  it.each(["start_date", "end_date"] as const)(
    "promises no day without %s",
    (key) => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-12-20T12:00:00Z"));
      render(panel({ ...round, [key]: null }));
      expect(
        says(
          "Inbjudningarna skickas inte förrän rundan har första och sista dag",
        ),
      ).toBeTruthy();
      expect(screen.queryByText((t) => t.includes("kl. 07"))).toBeNull();
    },
  );

  it("says a closed round never sent them", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2027-03-02T12:00:00Z"));
    render(panel(round));
    expect(
      says("Inbjudningarna skickades inte innan rundan stängde"),
    ).toBeTruthy();
  });
});
