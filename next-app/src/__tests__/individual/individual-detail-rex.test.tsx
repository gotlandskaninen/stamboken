import React from "react";
import { describe, it, expect, afterEach, beforeAll, vi } from "vitest";
import {
  render,
  screen,
  cleanup,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import { ThemeProvider, createTheme } from "@mui/material/styles";
import type { Individual } from "@/redux/api/apiSlice";
import { LocalizationProvider } from "@mui/x-date-pickers/LocalizationProvider";
import { AdapterDateFns } from "@mui/x-date-pickers/AdapterDateFns";

const { updateIndividual, search, user } = vi.hoisted(() => ({
  updateIndividual: vi.fn(),
  search: { value: "edit=true" },
  user: { value: { is_admin: true } as Record<string, unknown> },
}));
vi.mock("@/app/(app)/stamboken/(dashboard)/individ/[number]/actions", () => ({
  updateIndividual,
  getGenebankHerds: vi.fn(() => new Promise(() => {})),
  voidHerdTracking: vi.fn(),
  correctHerdTracking: vi.fn(),
  undoHerdTrackingOperation: vi.fn(),
}));
vi.mock(
  "@/app/(app)/stamboken/(dashboard)/individ/[number]/audit-types",
  () => ({}),
);
vi.mock("@/app/(app)/stamboken/(dashboard)/min-besattning/actions", () => ({
  getColors: vi.fn().mockResolvedValue(null),
}));
vi.mock("@/components/audit/AuditTimeline", () => ({ default: () => null }));
vi.mock("@/components/herd/IndividualCard", () => ({
  IndividualCard: ({ actions }: { actions?: React.ReactNode }) =>
    actions ?? null,
}));
vi.mock("@/components/individual/PedigreeSection", () => ({
  PedigreeSection: () => null,
}));
vi.mock("@/components/individual/HealthSection", () => ({
  HealthSection: () => null,
}));
vi.mock("@/components/individual/HerdHistorySection", () => ({
  HerdHistorySection: () => null,
}));
vi.mock("@/components/individual/NotesSection", () => ({
  NotesSection: () => null,
}));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(search.value),
}));
vi.mock("@/lib/user-context", () => ({
  useUser: () => user.value,
}));
vi.mock("@/lib/mode-context", () => ({ useMode: () => "demo" }));
vi.mock("@/components/SnackbarProvider", () => ({
  useSnackbar: () => ({ showSnackbar: vi.fn() }),
}));
vi.mock("@/contexts/NotificationContext", () => ({
  useNotifications: () => ({ addNotification: vi.fn() }),
}));

import { IndividualDetail } from "@/app/(app)/stamboken/(dashboard)/individ/[number]/individual-detail";
import { saveFormData } from "@/utils/editFormStorage";

beforeAll(async () => {
  await import("@/i18n");
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  localStorage.clear();
  search.value = "edit=true";
  user.value = { is_admin: true };
});

const individual = {
  id: 1,
  number: "G1-2401",
  herd: "G1",
  genebank_id: 1,
  alive: true,
  rex: false,
} as Individual;

const ui = (ind: Individual) => (
  <ThemeProvider theme={createTheme()}>
    <IndividualDetail individual={ind} history={null} />
  </ThemeProvider>
);

describe("individual-detail päls", () => {
  it("sparar rex och visar den efter omläsning", async () => {
    updateIndividual.mockResolvedValue({ success: true });
    const { rerender } = render(ui(individual));
    fireEvent.click(screen.getByRole("radio", { name: "Rex" }));
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    await waitFor(() =>
      expect(updateIndividual).toHaveBeenCalledWith(
        "G1-2401",
        expect.objectContaining({ rex: true }),
        "demo",
      ),
    );
    // Omläsning: servern ger tillbaka individen med rex true
    rerender(ui({ ...individual, rex: true }));
    await waitFor(() => expect(screen.getByText("Rex")).toBeDefined());
    expect(screen.queryByRole("radio")).toBeNull(); // redigeringen stängd efter sparat
  });
});

describe("individual-detail namn och kön (#368)", () => {
  it("ett utkast med namn och kön skickar namnet men inte könet när kaninen har intyg", async () => {
    updateIndividual.mockResolvedValue({ success: true });
    search.value = ""; // the draft is restored when the page opens outside edit mode
    saveFormData("demo", "G1-2401", {
      name: "Nytt",
      sex: "male",
      notes: "ny",
      id: 1,
    });
    render(ui({ ...individual, is_registered: true }));
    fireEvent.click(await screen.findByRole("button", { name: "Spara" }));
    await waitFor(() => expect(updateIndividual).toHaveBeenCalled());
    const payload = updateIndividual.mock.calls[0][1];
    expect(payload).not.toHaveProperty("sex");
    expect(payload).toMatchObject({ name: "Nytt", notes: "ny", herd: "G1" });
  });

  it("ett utkast med bara kön sparar inget när kaninen har intyg", () => {
    search.value = "";
    saveFormData("demo", "G1-2401", { sex: "male", id: 1 });
    render(ui({ ...individual, is_registered: true }));
    expect(screen.queryByRole("button", { name: "Spara" })).toBeNull();
    expect(updateIndividual).not.toHaveBeenCalled();
  });

  it.each([
    ["en annan kanin med samma nummer", { id: 999 }],
    ["före utkasten bar kaninens id", {}],
  ])("ett utkast från %s kastas", (_, draft) => {
    search.value = "";
    saveFormData("demo", "G1-2401", {
      name: "Den förra kaninens namn",
      ...draft,
    });
    render(ui({ ...individual, is_registered: false }));
    expect(screen.queryByRole("button", { name: "Spara" })).toBeNull();
    expect(localStorage.getItem("herdbook-edit-demo-G1-2401")).toBeNull();
  });

  it("köpanmälans länk öppnar försäljningen en gång", () => {
    search.value = "salj=1&till=G2&datum=2026-01-01&miljo=demo";
    const replace = vi.spyOn(window.history, "replaceState");
    render(
      <LocalizationProvider dateAdapter={AdapterDateFns}>
        {ui({ ...individual, can_transfer: true })}
      </LocalizationProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Avbryt" }));
    expect(replace).toHaveBeenCalledWith(null, "", "/");
    replace.mockRestore();
  });

  it("en köpanmälan från den andra miljön öppnar inte försäljningen", () => {
    search.value = "salj=1&till=G2&datum=2026-01-01&miljo=prod";
    render(
      <LocalizationProvider dateAdapter={AdapterDateFns}>
        {ui({ ...individual, can_transfer: true })}
      </LocalizationProvider>,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("sidan öppnad med ?edit=true tar fram utkastet", () => {
    saveFormData("demo", "G1-2401", { name: "Nytt", id: 1 }); // search is edit=true
    render(ui({ ...individual, is_registered: false }));
    expect(
      (screen.getByRole("textbox", { name: "Namn" }) as HTMLInputElement).value,
    ).toBe("Nytt");
    expect(localStorage.getItem("herdbook-edit-demo-G1-2401")).not.toBeNull();
  });

  it("ett utkast från den andra miljön tas inte fram", () => {
    search.value = "";
    saveFormData("prod", "G1-2401", { name: "Nytt", id: 1 });
    render(ui({ ...individual, is_registered: false }));
    expect(screen.queryByRole("button", { name: "Spara" })).toBeNull();
    expect(localStorage.getItem("herdbook-edit-prod-G1-2401")).not.toBeNull();
  });

  it("en skötare öppnar Redigera och sparar namn och kön när kaninen saknar intyg", async () => {
    updateIndividual.mockResolvedValue({ success: true });
    search.value = "";
    user.value = { is_owner: ["G1"] }; // is_owner lists the herds the user may edit, a caretaker's too
    render(ui({ ...individual, is_registered: false, sex: "female" }));
    fireEvent.click(screen.getByRole("button", { name: "Redigera" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Namn" }), {
      target: { value: "Prefix Fullt Namn" },
    });
    fireEvent.mouseDown(screen.getByRole("combobox", { name: "Kön" }));
    fireEvent.click(screen.getByRole("option", { name: "Hane" }));
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    await waitFor(() =>
      expect(updateIndividual).toHaveBeenCalledWith(
        "G1-2401",
        expect.objectContaining({
          name: "Prefix Fullt Namn",
          sex: "male",
          id: 1,
        }),
        "demo",
      ),
    );
  });
});

describe("raden om intyget efter ett nytt namn (#368)", () => {
  const certified = {
    ...individual,
    is_registered: true,
    name: "Gammal",
    digital_certificate: "100001",
    current_certificate: { verification_token: "t", issued_at: "2026-01-01" },
  } as Individual;
  const line = /Intyget visar namnet från när det utfärdades/;

  // `page` is the rabbit the page shows; the server answers with the rabbit as saved.
  async function rename(page: Individual, saved: Partial<Individual> = {}) {
    updateIndividual.mockResolvedValue({
      success: true,
      individual: { ...page, name: "Nytt namn", ...saved },
    });
    render(ui(page));
    fireEvent.change(screen.getByRole("textbox", { name: "Namn" }), {
      target: { value: "Nytt namn" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    await waitFor(() => expect(updateIndividual).toHaveBeenCalled());
  }

  it.each([
    ["ett v2-intyg", {}],
    ["ett v1-intyg", { current_certificate: null }],
    ["en v2-rad utan intygsnummer", { digital_certificate: null }],
  ])("%s får raden", async (_, saved) => {
    await rename(certified, saved);
    expect(await screen.findByText(line)).toBeDefined();
  });

  it("ett pappersintyg får ingen rad", async () => {
    await rename({
      ...certified,
      certificate: "12345",
      digital_certificate: null,
      current_certificate: null,
    });
    expect(screen.queryByText(line)).toBeNull();
  });

  it("ett intyg som utfärdats medan formuläret var öppet ger raden", async () => {
    await rename({ ...individual, name: "Gammal" } as Individual, {
      digital_certificate: "100002",
    });
    expect(await screen.findByText(line)).toBeDefined();
  });

  it("en sparad anteckning ger ingen rad, också när namnet bytts i en annan flik", async () => {
    updateIndividual.mockResolvedValue({
      success: true,
      individual: { ...certified, name: "Från andra fliken", notes: "ny" },
    });
    search.value = "";
    saveFormData("demo", "G1-2401", { notes: "ny", id: 1 });
    render(ui(certified));
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    await waitFor(() => expect(updateIndividual).toHaveBeenCalled());
    expect(screen.queryByText(line)).toBeNull();
  });
});
