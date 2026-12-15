import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import {
  ReportForm,
  forgetTabWrites,
} from "@/app/(app)/stamboken/(dashboard)/arsrapport/ReportForm";
import type { PendingLitter } from "@/app/(app)/stamboken/(dashboard)/arsrapport/lib";
import { submittedReport, view } from "./fixtures";
import "@/i18n";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
afterEach(() => {
  cleanup();
  forgetTabWrites();
  localStorage.clear();
});
const title = "Kullar som väntar på modern";
const mother = { id: 21, number: "G9002-2411", name: "Kanel" };
const father = { id: 34, number: "G9002-2421", name: "Peppar" };
const states = ["vantar", "klar", "inaktuell"] as const;
const rows: PendingLitter[] = states.map((state, index) => ({
  id: index + 1,
  mother,
  father,
  state,
  birth_date: "2026-05-14",
  litter_size: 4,
  litter_size6w: null,
}));
const ok = <T,>(data: T) => Promise.resolve({ ok: true as const, data });
const actions = {
  saveDraft: vi.fn(),
  dryRun: vi.fn(),
  submitReport: vi.fn(),
  withdrawReport: vi.fn(),
  reportPurchase: vi.fn(),
  sendPurchasePhotos: vi.fn(),
  findPurchaseRabbit: vi.fn(),
  searchPurchaseRabbits: vi.fn(),
  requestPurchase: vi.fn(),
  getGenebankHerds: vi.fn(),
  getMothers: () =>
    ok({ honor: [{ ...mother, vantande: true, fran: "G9002" }] }),
  getFathers: () => ok({ hanar: [father] }),
  addLitter: () =>
    ok({ pending_id: 1, litters: [], vantande_kullar: rows.slice(0, 1) }),
  changeLitter: vi.fn(),
  deletePendingLitter: vi.fn(() => ok({ vantande_kullar: rows.slice(0, 2) })),
  dryRunCompletion: vi.fn(),
  submitCompletion: vi.fn(),
};

it("shows the seller and explains the pending mother's litter before and after saving", async () => {
  render(<ReportForm env="demo" view={view()} actions={actions} />);
  fireEvent.click(screen.getByRole("button", { name: "Lägg till kull" }));
  await screen.findByRole("option", {
    name: "G9002-2411 – Kanel – väntar på överföring från G9002",
  });
  fireEvent.change(screen.getByLabelText("Mor"), {
    target: { value: String(mother.id) },
  });
  expect(
    screen.getByText(
      "Modern står inte i din besättning än. Kullen sparas och väntar tills köpet är registrerat. Sedan slutför du den här.",
    ),
  ).toBeTruthy();
  fireEvent.keyDown(screen.getByRole("combobox", { name: "Far" }), {
    key: "ArrowDown",
  });
  fireEvent.click(
    await screen.findByRole("option", { name: "G9002-2421 – Peppar" }),
  );
  fireEvent.change(screen.getByLabelText("Född"), {
    target: { value: "2026-05-14" },
  });
  fireEvent.change(screen.getByLabelText("Antal födda"), {
    target: { value: "4" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Spara kullen" }));
  expect(
    (await within(screen.getByRole("dialog")).findByRole("status")).textContent,
  ).toMatch(/väntar/);
  fireEvent.click(screen.getByRole("button", { name: "Klart" }));
  expect(screen.getByRole("heading", { name: title })).toBeTruthy();
});

it.each([true, false])(
  "shows the three states and removes the inactive litter (link %s)",
  async (link) => {
    render(
      <ReportForm
        env="demo"
        link={link || undefined}
        view={view({ vantande_kullar: rows })}
        actions={actions}
      />,
    );
    expect(screen.getByRole("heading", { name: title })).toBeTruthy();
    const waiting = screen
      .getByText("väntar på att köpet registreras")
      .closest("li")!;
    expect(waiting.textContent).toMatch(/14 maj 2026/);
    expect(waiting.textContent).toContain(mother.number);
    expect(waiting.textContent).toContain(father.number);
    expect(
      screen.getByText("Nu finns Kanel i din besättning. Slutför kullen."),
    ).toBeTruthy();
    const obsolete =
      "Köpet av Kanel är inte registrerat. Ta bort kullen eller skriv till genbanksansvarig.";
    const row = screen.getByText(obsolete).closest("li")!;
    fireEvent.click(within(row).getByRole("button", { name: "Ta bort" }));
    await screen.findByText("Nu finns Kanel i din besättning. Slutför kullen.");
    expect(actions.deletePendingLitter).toHaveBeenCalledWith(
      "G9001",
      2026,
      3,
      "demo",
    );
    expect(screen.queryByText(obsolete)).toBeNull();
  },
);

it("shows the section on the herd's form and hides it on paper and in completion", () => {
  const ordinary = view({ vantande_kullar: rows });
  const form = render(
    <ReportForm env="demo" view={ordinary} actions={actions} />,
  );
  expect(screen.getByRole("heading", { name: title })).toBeTruthy();
  form.unmount();
  const paper = render(
    <ReportForm
      env="demo"
      view={{
        ...ordinary,
        access: "helper",
        source: "paper",
        item: {
          id: 5,
          received_at: "2027-01-03T10:00:00Z",
          state: "tagen",
          account_end: "12",
        },
      }}
      actions={actions}
      paper={{
        documentIds: [8],
        intygPending: false,
        archive: vi.fn(),
        leave: vi.fn(),
      }}
      post={5}
    />,
  );
  expect(
    screen.getByRole("heading", { name: "Kullar under 2026" }),
  ).toBeTruthy();
  expect(screen.queryByRole("heading", { name: title })).toBeNull();
  paper.unmount();
  render(
    <ReportForm
      env="demo"
      view={{
        ...ordinary,
        report: {
          ...submittedReport(),
          can_complete_missing: true,
          not_stated: [2],
        },
      }}
      actions={actions}
    />,
  );
  expect(screen.queryByRole("heading", { name: title })).toBeNull();
});
