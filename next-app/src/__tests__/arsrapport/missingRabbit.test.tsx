import "@testing-library/jest-dom/vitest";
import "@/i18n";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { ReportForm } from "@/app/(app)/stamboken/(dashboard)/arsrapport/ReportForm";
import { PurchaseDialog } from "@/app/(app)/stamboken/(dashboard)/arsrapport/PurchaseDialog";
import { draftKey } from "@/app/(app)/stamboken/(dashboard)/arsrapport/AddRabbit";
import { view } from "./fixtures";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("@/app/(app)/stamboken/(dashboard)/arsrapport/rabbitActions", () => ({
  getFormSetup: vi.fn(async () => ({
    ok: true,
    data: { aktor: "test", farger: [] },
  })),
  findRabbit: vi.fn(),
  suggestNumber: vi.fn(),
}));

const title = "Lägg till en kanin som saknas";
const found = {
  ok: true,
  data: { number: "G9002-2501", name: null, herd: "G9002" },
};
const missing = {
  ok: false,
  problem: { status: 422, extensions: { code: "inte_i_stamboken" } },
};
const alreadyHere = {
  ok: false,
  problem: {
    status: 409,
    detail: "G9001-2501 står redan i din besättning.",
    extensions: { field: "number" },
  },
};
const beforeOpening = view({
  access: "manager",
  round: { ...view().round, open: false, start_date: "2999-12-31" },
});
const actions = {
  saveDraft: vi.fn(),
  dryRun: vi.fn(),
  submitReport: vi.fn(),
  withdrawReport: vi.fn(),
  reportPurchase: vi.fn(),
  sendPurchasePhotos: vi.fn(),
  findPurchaseRabbit: vi.fn(),
  requestPurchase: vi.fn(),
  getGenebankHerds: vi.fn(async () => ({ success: true as const, herds: [] })),
};

function openReport(report = view()) {
  render(<ReportForm env="demo" view={report} actions={actions} />);
  fireEvent.click(screen.getByRole("button", { name: title }));
}

async function lookUp(number: string) {
  fireEvent.change(screen.getByLabelText("Kaninens nummer"), {
    target: { value: number },
  });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Fortsätt" }));
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
});
afterEach(cleanup);

describe("a rabbit missing from the annual report", () => {
  it("offers one button under the list", () => {
    render(<ReportForm env="demo" view={view()} actions={actions} />);
    const button = screen.getByRole("button", { name: title });
    expect(screen.getByText("Saknas en kanin?").nextElementSibling).toBe(
      button,
    );
    expect(screen.queryByText("Anmäl köpet")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Lägg till kanin från intyget" }),
    ).toBeNull();
  });

  it("sends a request to the herd that holds the rabbit", async () => {
    actions.findPurchaseRabbit.mockResolvedValue(found);
    actions.requestPurchase.mockResolvedValue({
      ok: true,
      data: { id: 7, escalated: false },
    });
    openReport();
    await lookUp("G9002-2501");
    fireEvent.change(await screen.findByLabelText("Säljdatum"), {
      target: { value: "2026-07-01" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Skicka begäran till G9002" }),
    );
    expect(
      await screen.findByText(/Begäran är skickad till G9002/),
    ).toBeInTheDocument();
    expect(actions.findPurchaseRabbit).toHaveBeenCalledWith(
      "G9001",
      2026,
      "G9002-2501",
      "demo",
    );
    expect(actions.requestPurchase).toHaveBeenCalledWith(
      "G9001",
      2026,
      {
        number: "G9002-2501",
        seller: "G9002",
        date: "2026-07-01",
      },
      "demo",
    );
    expect(actions.reportPurchase).not.toHaveBeenCalled();
    expect(refresh).toHaveBeenCalled();
  });

  it("opens registration for an unlisted rabbit born here, even before purchases open", async () => {
    actions.findPurchaseRabbit.mockResolvedValue(missing);
    localStorage.setItem(
      draftKey("demo", "test", "G9001", 2026),
      JSON.stringify({
        saved_at: Date.now(),
        drafts: [
          {
            id: 1,
            form: { paper_number: "G9001-2502", name: "Annan kanin" },
            where: null,
          },
        ],
      }),
    );
    openReport(beforeOpening);
    await lookUp(" g9001-2501 ");
    expect(
      await screen.findByLabelText(/^Individnummer på pappret/),
    ).toHaveValue("G9001-2501");
    expect(screen.getByLabelText(/^Namn/)).toHaveValue("");
    expect(screen.queryByRole("dialog", { name: title })).toBeNull();
  });

  it("offers registration after the lookup says an own number is already in the herd", async () => {
    actions.findPurchaseRabbit.mockResolvedValue(alreadyHere);
    openReport();
    await lookUp(" g9001-2501 ");
    expect(screen.getByRole("alert")).toHaveTextContent(
      alreadyHere.problem.detail,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Registrera kaninen från intyget" }),
    );
    expect(
      await screen.findByLabelText(/^Individnummer på pappret/),
    ).toHaveValue("G9001-2501");
  });

  it("asks for the certificate photo and sale date for an unlisted rabbit from another herd", async () => {
    actions.findPurchaseRabbit.mockResolvedValue(missing);
    openReport();
    await lookUp("G9002-2501");
    expect(await screen.findByLabelText("Foto 1")).toHaveAttribute(
      "type",
      "file",
    );
    expect(screen.getByLabelText("Säljdatum")).toHaveAttribute("type", "date");
  });

  it.each([found, missing])(
    "keeps a purchase from being sent before the round opens ($ok)",
    async (result) => {
      actions.findPurchaseRabbit.mockResolvedValue(result);
      openReport(beforeOpening);
      await lookUp("G9002-2501");
      expect(
        await screen.findByText("Köpet kan anmälas medan rapporten är öppen."),
      ).toBeInTheDocument();
      expect(screen.queryByLabelText("Säljdatum")).toBeNull();
      expect(screen.getByRole("button", { name: /^Skicka/ })).toBeDisabled();
    },
  );

  it.each([
    [missing, "Kontakta genbanksansvarig för att registrera kaninen."],
    [alreadyHere, alreadyHere.problem.detail],
  ] as const)(
    "shows only the lookup message when registration is unavailable ($0.problem.status)",
    async (result, message) => {
      render(
        <PurchaseDialog
          open
          ownHerd="G9001"
          year={2026}
          genebankId={1}
          canNotify
          loadHerds={actions.getGenebankHerds}
          find={vi.fn().mockResolvedValue(result)}
          send={vi.fn()}
          request={vi.fn()}
          sendPhotos={vi.fn()}
          upload={vi.fn()}
          onClose={vi.fn()}
          onSent={vi.fn()}
        />,
      );
      await lookUp("G9001-2501");
      expect(await screen.findByRole("alert")).toHaveTextContent(message);
      expect(
        screen.queryByRole("button", {
          name: "Registrera kaninen från intyget",
        }),
      ).toBeNull();
      expect(screen.getByLabelText("Kaninens nummer")).toHaveValue(
        "G9001-2501",
      );
      expect(screen.queryByLabelText("Foto 1")).toBeNull();
    },
  );
});
