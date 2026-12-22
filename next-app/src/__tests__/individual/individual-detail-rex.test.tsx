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
import type { RegistrationStatus } from "@/components/individual/RegistrationBox";
import type { Individual } from "@/redux/api/apiSlice";
import { LocalizationProvider } from "@mui/x-date-pickers/LocalizationProvider";
import { AdapterDateFns } from "@mui/x-date-pickers/AdapterDateFns";

const {
  updateIndividual,
  requestSexChange,
  decideSexChange,
  updateCertificate,
  showSnackbar,
  search,
  mode,
  user,
} = vi.hoisted(() => ({
  updateIndividual: vi.fn(),
  showSnackbar: vi.fn(),
  requestSexChange: vi.fn(),
  decideSexChange: vi.fn(),
  updateCertificate: vi.fn(),
  search: { value: "edit=true" },
  mode: { value: "prod" },
  user: { value: { is_admin: true } as Record<string, unknown> },
}));
vi.mock("@/app/(app)/stamboken/(dashboard)/individ/[number]/actions", () => ({
  updateIndividual,
  getGenebankHerds: vi.fn(() => new Promise(() => {})),
  voidHerdTracking: vi.fn(),
  correctHerdTracking: vi.fn(),
  undoHerdTrackingOperation: vi.fn(),
  requestSexChange,
  decideSexChange,
  updateCertificate,
}));
vi.mock(
  "@/app/(app)/stamboken/(dashboard)/individ/[number]/audit-types",
  () => ({}),
);
vi.mock("@/app/(app)/stamboken/(dashboard)/min-besattning/actions", () => ({
  getColors: vi.fn().mockResolvedValue({}),
  getCorrectionLitters: vi
    .fn()
    .mockResolvedValue([{ id: 2, birth_date: "2024-06-16" }]),
  suggestIndividualNumber: vi
    .fn()
    .mockResolvedValue({ success: true, data: { available_positions: [1] } }),
}));
vi.mock("@/components/audit/AuditTimeline", () => ({ default: () => null }));
vi.mock("@/components/herd/IndividualCard", () => ({
  IndividualCard: () => null,
}));
vi.mock("@/components/individual/PedigreeSection", () => ({
  PedigreeSection: () => null,
}));
vi.mock("@/components/individual/HealthSection", () => ({
  HealthSection: () => null,
}));
vi.mock("@/components/individual/HerdHistorySection", () => ({
  HEADING_ID: "herd-history-heading",
  HerdHistorySection: () => null,
}));
vi.mock("@/components/individual/NotesSection", () => ({
  NotesSection: ({ formData }: { formData: Partial<Individual> }) => (
    <p>{formData.notes}</p>
  ),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(search.value),
}));
vi.mock("@/lib/mode-context", () => ({ useMode: () => mode.value }));
vi.mock("@/lib/user-context", () => ({
  useUser: () => user.value,
}));
vi.mock("@/components/SnackbarProvider", () => ({
  useSnackbar: () => ({ showSnackbar }),
}));
vi.mock("@/contexts/NotificationContext", () => ({
  useNotifications: () => ({ addNotification: vi.fn() }),
}));

import { IndividualDetail } from "@/app/(app)/stamboken/(dashboard)/individ/[number]/individual-detail";
import { loadFormData, saveFormData } from "@/utils/editFormStorage";

beforeAll(async () => {
  await import("@/i18n");
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  localStorage.clear();
  search.value = "edit=true";
  mode.value = "prod";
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
  it.each(["prod", "demo"])(
    "sparar rex och visar den efter omläsning (%s)",
    async (env) => {
      mode.value = env;
      updateIndividual.mockResolvedValue({ success: true });
      const { rerender } = render(ui(individual));
      fireEvent.click(screen.getByRole("radio", { name: "Rex" }));
      fireEvent.click(screen.getByRole("button", { name: "Spara" }));
      await waitFor(() =>
        expect(updateIndividual).toHaveBeenCalledWith(
          "G1-2401",
          expect.objectContaining({ rex: true }),
          env,
        ),
      );
      // Omläsning: servern ger tillbaka individen med rex true
      rerender(ui({ ...individual, rex: true }));
      await waitFor(() => expect(screen.getByText("Rex")).toBeDefined());
      expect(screen.queryByRole("radio")).toBeNull(); // redigeringen stängd efter sparat
    },
  );
});

describe("individual-detail namn och kön (#368)", () => {
  it("ett utkast med namn och kön skickar namnet utan könet och begär könet när kaninen har intyg", async () => {
    updateIndividual.mockResolvedValue({ success: true });
    requestSexChange.mockResolvedValue({ success: true });
    search.value = ""; // the draft is restored when the page opens outside edit mode
    saveFormData("prod-G1-2401", {
      name: "Nytt",
      sex: "male",
      notes: "ny",
      id: 1,
    });
    render(
      ui({
        ...individual,
        is_registered: true,
        sex: "female",
        sex_by_request: true,
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Spara" }));
    await waitFor(() => expect(requestSexChange).toHaveBeenCalled());
    const payload = updateIndividual.mock.calls[0][1];
    expect(payload).not.toHaveProperty("sex");
    expect(payload).toMatchObject({ name: "Nytt", notes: "ny", herd: "G1" });
    expect(requestSexChange).toHaveBeenCalledWith("G1-2401", 1, "male", "prod");
    expect(
      await screen.findByText(/Ändringen av kön har skickats/),
    ).toBeDefined();
  });

  it("ett utkast med bara kön begär könet utan att spara något annat", async () => {
    requestSexChange.mockResolvedValue({ success: true });
    search.value = "";
    saveFormData("prod-G1-2401", { sex: "male", id: 1 });
    render(
      ui({
        ...individual,
        is_registered: true,
        sex: "female",
        sex_by_request: true,
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Spara" }));
    await waitFor(() =>
      expect(requestSexChange).toHaveBeenCalledWith(
        "G1-2401",
        1,
        "male",
        "prod",
      ),
    );
    expect(updateIndividual).not.toHaveBeenCalled();
  });

  it("ett utkast med samma kön som kaninen har är ingen ändring", () => {
    search.value = "";
    saveFormData("prod-G1-2401", { sex: "female", id: 1 });
    render(
      ui({
        ...individual,
        is_registered: true,
        sex: "female",
        sex_by_request: true,
      }),
    );
    expect(
      (screen.getByRole("button", { name: "Spara" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  describe("ett utkast med kön när ett könsärende redan väntar (#676)", () => {
    const waiting = {
      ...individual,
      is_registered: true,
      sex: "female",
      sex_by_request: true,
      sex_request: {
        item_id: 7,
        before: "female",
        after: "male",
        received_at: "2026-12-01T10:00:00Z",
        sender: null,
      },
    } as Individual;

    it("öppnar inte formuläret igen vid nästa besök efter Avbryt", () => {
      search.value = "";
      saveFormData("prod-G1-2401", { sex: "male", id: 1 });
      render(ui(waiting));
      fireEvent.click(screen.getByRole("button", { name: "Avbryt" }));
      expect(loadFormData("prod-G1-2401")).toBeNull();
      cleanup();
      render(ui(waiting));
      expect(
        screen.getByRole("button", { name: "Ändra uppgifter" }),
      ).toBeDefined();
      expect(screen.queryByRole("button", { name: "Avbryt" })).toBeNull();
    });

    it("behåller utkastets andra ändringar", () => {
      search.value = "";
      saveFormData("prod-G1-2401", { name: "Nytt", sex: "male", id: 1 });
      render(ui(waiting));
      expect(
        screen.getByText(/Du har ändringar som inte är sparade/),
      ).toBeDefined();
      expect(loadFormData("prod-G1-2401")).toEqual({ name: "Nytt", id: 1 });
    });
  });

  it("ett fel från ärendet visas och kaninens övriga ändringar är sparade", async () => {
    updateIndividual.mockResolvedValue({ success: true });
    requestSexChange.mockResolvedValue({ success: false, error: "Nej" });
    search.value = "";
    saveFormData("prod-G1-2401", { name: "Nytt", sex: "male", id: 1 });
    render(
      ui({
        ...individual,
        is_registered: true,
        sex: "female",
        sex_by_request: true,
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Spara" }));
    await waitFor(() => expect(requestSexChange).toHaveBeenCalled());
    expect(screen.queryByText(/har skickats/)).toBeNull();
    expect(showSnackbar).toHaveBeenLastCalledWith(
      "De andra ändringarna är sparade, men könet skickades inte: Nej",
      "error",
    );
  });

  it("genbanksansvarig sparar könet i PATCH utan ärende", async () => {
    updateIndividual.mockResolvedValue({ success: true });
    search.value = "";
    saveFormData("prod-G1-2401", { sex: "male", id: 1 });
    render(
      ui({
        ...individual,
        is_registered: true,
        sex: "female",
        sex_editor: true,
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Spara" }));
    await waitFor(() =>
      expect(updateIndividual).toHaveBeenCalledWith(
        "G1-2401",
        expect.objectContaining({ sex: "male" }),
        "prod",
      ),
    );
    expect(requestSexChange).not.toHaveBeenCalled();
  });

  it("genbanksansvarig ser beslutsrutan och godkänner", async () => {
    decideSexChange.mockResolvedValue({ success: true });
    search.value = "";
    render(
      ui({
        ...individual,
        is_registered: true,
        sex: "female",
        sex_editor: true,
        sex_request: {
          item_id: 7,
          before: "female",
          after: "male",
          received_at: "2026-12-01T10:00:00Z",
          sender: "Testa Testsson",
        },
      }),
    );
    expect(
      screen.getByText(/Testa Testsson ber att få ändra kön/),
    ).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Godkänn" }));
    await waitFor(() =>
      expect(decideSexChange).toHaveBeenCalledWith(
        "G1-2401",
        7,
        true,
        undefined,
        "prod",
      ),
    );
  });

  it("ett avslag kräver ett skäl", async () => {
    decideSexChange.mockResolvedValue({ success: true });
    search.value = "";
    render(
      ui({
        ...individual,
        is_registered: true,
        sex: "female",
        sex_editor: true,
        sex_request: {
          item_id: 7,
          before: "female",
          after: "male",
          received_at: "2026-12-01T10:00:00Z",
          sender: null,
        },
      }),
    );
    expect(screen.getByText(/Ägaren ber att få ändra kön/)).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Avslå" }));
    const send = screen.getByRole("button", { name: "Skicka avslag" });
    expect((send as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Skäl"), {
      target: { value: "Fel kön" },
    });
    fireEvent.click(send);
    await waitFor(() =>
      expect(decideSexChange).toHaveBeenCalledWith(
        "G1-2401",
        7,
        false,
        "Fel kön",
        "prod",
      ),
    );
  });

  it("andra än genbanksansvarig ser ingen beslutsruta", () => {
    search.value = "";
    render(
      ui({
        ...individual,
        is_registered: true,
        sex_request: {
          item_id: 7,
          before: "female",
          after: "male",
          received_at: "2026-12-01T10:00:00Z",
          sender: null,
        },
      }),
    );
    expect(screen.queryByRole("button", { name: "Godkänn" })).toBeNull();
  });

  it.each([
    ["en annan kanin med samma nummer", { id: 999 }],
    ["före utkasten bar kaninens id", {}],
  ])("ett utkast från %s kastas", (_, draft) => {
    search.value = "";
    saveFormData("prod-G1-2401", { name: "Den förra kaninens namn", ...draft });
    render(ui({ ...individual, is_registered: false }));
    expect(screen.queryByRole("button", { name: "Spara" })).toBeNull();
    expect(localStorage.getItem("herdbook-edit-prod-G1-2401")).toBeNull();
  });

  it("en skötare öppnar Ändra uppgifter och sparar namn och kön när kaninen saknar intyg", async () => {
    updateIndividual.mockResolvedValue({ success: true });
    search.value = "";
    user.value = { is_owner: ["G1"] }; // is_owner lists the herds the user may edit, a caretaker's too
    render(ui({ ...individual, is_registered: false, sex: "female" }));
    fireEvent.click(screen.getByRole("button", { name: "Ändra uppgifter" }));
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
        "prod",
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
    saveFormData("prod-G1-2401", { notes: "ny", id: 1 });
    render(ui(certified));
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    await waitFor(() => expect(updateIndividual).toHaveBeenCalled());
    expect(screen.queryByText(line)).toBeNull();
  });
});

describe("raden om intyget efter ett nytt kön (#368)", () => {
  const breeder = {
    ...individual,
    is_registered: true,
    sex: "female",
    digital_certificate: "100001",
    can_issue_certificate: true,
  } as Individual;

  // The draft has the new sex; the server answers with the rabbit as saved.
  async function saveSex(page: Individual) {
    updateIndividual.mockResolvedValue({
      success: true,
      individual: { ...page, sex: "male" },
    });
    search.value = "";
    saveFormData("prod-G1-2401", { sex: "male", id: 1 });
    render(ui(page));
    fireEvent.click(await screen.findByRole("button", { name: "Spara" }));
    await waitFor(() => expect(updateIndividual).toHaveBeenCalled());
  }

  it("uppfödaren får veta att ett digitalt intyg visar det gamla könet", async () => {
    await saveSex(breeder);
    expect(
      await screen.findByText("Intyget visar det gamla könet."),
    ).toBeDefined();
  });

  it("ett pappersintyg rättas för hand", async () => {
    await saveSex({
      ...breeder,
      certificate: "12345",
      digital_certificate: null,
    } as Individual);
    expect(
      await screen.findByText("Rätta könet på pappersintyget också."),
    ).toBeDefined();
  });

  it("den som inte får utfärda intyg får veta att intyget behåller könet", async () => {
    await saveSex({ ...breeder, can_issue_certificate: false });
    expect(
      await screen.findByText("Intyget visar könet från när det utfärdades."),
    ).toBeDefined();
  });

  it("genbanksansvarig som får rätta intyget får veta att det visar det gamla könet (#375)", async () => {
    const certificate = { verification_token: "t", issued_at: "2026-01-01" };
    await saveSex({
      ...breeder,
      can_issue_certificate: false,
      can_correct_certificate: true,
      current_certificate: certificate,
    } as Individual);
    expect(
      await screen.findByText("Intyget visar det gamla könet."),
    ).toBeDefined();
  });

  it("ett gällande intyg vars nummer har tappats behåller könet", async () => {
    await saveSex({
      ...breeder,
      digital_certificate: null,
      current_certificate: { verification_token: "t", issued_at: "2026-01-01" },
    } as Individual);
    expect(
      await screen.findByText("Intyget visar könet från när det utfärdades."),
    ).toBeDefined();
  });

  it("en kanin utan intyg får ingen rad", async () => {
    await saveSex({ ...breeder, digital_certificate: null } as Individual);
    expect(screen.queryByText(/Intyget visar|pappersintyget/)).toBeNull();
  });
});

describe("frågan om att kasta bort", () => {
  it("börjar på Fortsätt redigera, så att Enter inte kastar något", async () => {
    search.value = "";
    saveFormData("prod-G1-2401", { name: "Nytt", id: 1 });
    render(ui(individual));
    fireEvent.click(screen.getByRole("button", { name: "Avbryt" }));
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "Fortsätt redigera" }),
      ),
    );
    expect(screen.getByRole("dialog").textContent).toContain(
      "ändringar som inte är sparade",
    );
  });
});

describe("utkastet stannar i sin miljö", () => {
  it("ett utkast från produktion öppnas inte i testmiljön, och tvärtom", async () => {
    search.value = "";
    saveFormData("prod-G1-2401", { sex: "male", id: 1 });
    mode.value = "demo";
    render(ui({ ...individual, is_registered: true, sex: "female" }));
    expect(
      await screen.findByRole("button", { name: /Ändra uppgifter/ }),
    ).toBeDefined();
    expect(screen.queryByRole("button", { name: "Spara" })).toBeNull();
    cleanup();
    mode.value = "prod";
    render(ui({ ...individual, is_registered: true, sex: "female" }));
    expect(await screen.findByRole("button", { name: "Spara" })).toBeDefined();
  });

  it("ett utkast från innan utkasten bar miljön öppnas inte", async () => {
    search.value = "";
    saveFormData("G1-2401", { sex: "male", id: 1 }); // either environment could have written it
    render(ui({ ...individual, is_registered: true, sex: "female" }));
    expect(
      await screen.findByRole("button", { name: /Ändra uppgifter/ }),
    ).toBeDefined();
    expect(screen.queryByRole("button", { name: "Spara" })).toBeNull();
  });
});

describe("köpanmälans länk och utkast vid ?edit=true", () => {
  const withPickers = (ind: Individual) => (
    <LocalizationProvider dateAdapter={AdapterDateFns}>
      {ui(ind)}
    </LocalizationProvider>
  );

  afterEach(() => window.history.replaceState(null, "", "/"));

  it("köpanmälans länk öppnar försäljningen en gång", () => {
    search.value = "salj=1&till=G2&datum=2026-01-01&miljo=prod";
    window.history.replaceState(null, "", `/?${search.value}`);
    const replace = vi.spyOn(window.history, "replaceState");
    render(withPickers({ ...individual, can_transfer: true }));
    fireEvent.click(screen.getByRole("button", { name: "Avbryt" }));
    expect(replace).toHaveBeenCalledWith(null, "", "/");
    replace.mockRestore();
  });

  it("en försäljning som stängs efter att användaren gått vidare lämnar nästa sidas adress", () => {
    search.value = "salj=1&till=G2&datum=2026-01-01&miljo=prod";
    render(withPickers({ ...individual, can_transfer: true }));
    window.history.replaceState(null, "", "/min-besattning?herd=G1"); // another page by the time it closes
    const replace = vi.spyOn(window.history, "replaceState");
    fireEvent.click(screen.getByRole("button", { name: "Avbryt" }));
    expect(replace).not.toHaveBeenCalled();
    replace.mockRestore();
  });

  it("en köpanmälan från den andra miljön öppnar inte försäljningen", () => {
    search.value = "salj=1&till=G2&datum=2026-01-01&miljo=demo";
    render(withPickers({ ...individual, can_transfer: true }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("sidan öppnad med ?edit=true tar fram utkastet", () => {
    saveFormData("prod-G1-2401", { name: "Nytt", id: 1 }); // search is edit=true
    render(ui({ ...individual, is_registered: false }));
    expect(
      (screen.getByRole("textbox", { name: "Namn" }) as HTMLInputElement).value,
    ).toBe("Nytt");
    expect(localStorage.getItem("herdbook-edit-prod-G1-2401")).not.toBeNull();
  });
});

describe("individual-detail länkar till egen besättning (#398)", () => {
  const hrefs = () =>
    ["Min besättning", "Alla kaniner"].map((name) =>
      screen.getByRole("link", { name }).getAttribute("href"),
    );

  it("länkar till användarens egen besättning, inte den kaninen står i nu", () => {
    search.value = "";
    user.value = { is_admin: false, is_owner: ["G7"] };
    render(ui({ ...individual, herd: "GX1" }));
    expect(hrefs()).toEqual([
      "/stamboken/min-besattning?herd=G7",
      "/stamboken/min-besattning?herd=G7&tab=individuals",
    ]);
  });

  it("med två besättningar länkar den till den kaninen står i", () => {
    search.value = "";
    user.value = { is_admin: false, is_owner: ["G7", "G8"] };
    render(ui({ ...individual, herd: "G8" }));
    expect(hrefs()).toEqual([
      "/stamboken/min-besattning?herd=G8",
      "/stamboken/min-besattning?herd=G8&tab=individuals",
    ]);
  });

  it("utan egen besättning länkar den till Min besättning utan besättning", () => {
    search.value = "";
    user.value = { is_admin: false, is_owner: null };
    render(ui({ ...individual, herd: "GX1" })); // no herd page to open (#594)
    expect(hrefs()).toEqual([
      "/stamboken/min-besattning",
      "/stamboken/min-besattning?tab=individuals",
    ]);
  });
});

describe("registreringen i kaninens meny", () => {
  const registration: RegistrationStatus = {
    can_undo: true,
    can_correct: true,
    needs_reason: false,
    until: null,
    blocked: null,
    values: {
      number: individual.number!,
      position: 1,
      breeding_id: 2,
      bunny_id: null,
      litter_size: 1,
      litter_size6w: 1,
      sex: "female",
      color: "svart",
      name: null,
      color_note: null,
      eye_color: null,
      claw_color: null,
      belly_color: null,
      hair_notes: null,
      rex: false,
      certificate_type: "digital",
      paper_certificate: null,
      paper_number: null,
    },
  };
  const openMenu = () =>
    fireEvent.click(screen.getByRole("button", { name: "Fler åtgärder" }));

  it.each([true, false])(
    "öppnar båda registreringsåtgärderna när canEdit är %s",
    async (canEdit) => {
      search.value = "";
      user.value = { is_admin: canEdit };
      render(
        <IndividualDetail
          individual={individual}
          history={null}
          registration={registration}
        />,
      );
      openMenu();
      fireEvent.click(
        screen.getByRole("menuitem", { name: "Ångra registreringen" }),
      );
      expect(
        await screen.findByRole("dialog", { name: "Ångra registreringen?" }),
      ).toBeDefined();
      fireEvent.click(screen.getByRole("button", { name: "Avbryt" }));
      openMenu();
      fireEvent.click(
        screen.getByRole("menuitem", { name: "Rätta registreringen" }),
      );
      expect(
        await screen.findByRole("dialog", { name: "Rätta registreringen" }),
      ).toBeDefined();
    },
  );

  it("döljer båda menyvalen när registreringen är spärrad", () => {
    search.value = "";
    render(
      <IndividualDetail
        individual={individual}
        history={null}
        registration={{
          ...registration,
          blocked: { title: "sold", detail: "Kaninen är såld." },
        }}
      />,
    );
    openMenu();
    expect(
      screen.queryByRole("menuitem", {
        name: /Ångra registreringen|Rätta registreringen/,
      }),
    ).toBeNull();
  });
});

describe("individual-detail gammalt nummer (#484)", () => {
  it("säger vilket nummer sidan öppnades med", () => {
    search.value = "";
    render(
      <ThemeProvider theme={createTheme()}>
        <IndividualDetail
          individual={individual}
          history={null}
          renamedFrom="G1-2422"
        />
      </ThemeProvider>,
    );
    expect(screen.getByRole("status").textContent).toBe(
      "G1-2422 är nu G1-2401.",
    );
  });
});

describe("individual-detail länken till kaninens besättning (#594)", () => {
  const inHerd = (herd: string, herd_name: string | null = "Testgården") =>
    ({ ...individual, herd: { herd, herd_name } }) as unknown as Individual;
  const show = (who: Record<string, unknown>, ind: Individual) => {
    search.value = "";
    user.value = who;
    render(ui(ind));
  };
  const href = (name: string) =>
    screen.getByRole("link", { name }).getAttribute("href");

  it("en egen kanin leder till Min besättning för den besättningen", () => {
    show({ is_owner: ["G2", "G1"] }, inHerd("G1"));
    expect(href("Min besättning")).toBe("/stamboken/min-besattning?herd=G1");
    expect(href("Alla kaniner")).toBe(
      "/stamboken/min-besattning?herd=G1&tab=individuals",
    );
  });

  it("en annans kanin leder till dess besättning med nummer och namn", () => {
    show({ is_owner: ["G2"] }, inHerd("G1"));
    expect(href("Besättning G1 · Testgården")).toBe(
      "/stamboken/min-besattning?herd=G1",
    );
    expect(href("Alla kaniner")).toBe(
      "/stamboken/min-besattning?herd=G1&tab=individuals",
    );
    expect(screen.queryByRole("link", { name: "Min besättning" })).toBeNull();
  });

  it("utan besättningsnamn står bara numret", () => {
    show({ is_owner: null }, inHerd("G1", null));
    expect(href("Besättning G1")).toBe("/stamboken/min-besattning?herd=G1");
  });

  it("GX1 har ingen länk för en medlem, men för genbanksansvarig", () => {
    show({ is_owner: ["G2"] }, inHerd("GX1", null));
    expect(screen.queryByRole("link", { name: /GX1/ })).toBeNull();
    expect(href("Min besättning")).toBe("/stamboken/min-besattning?herd=G2");
    cleanup();
    show({ is_manager: [1] }, inHerd("GX1", null));
    expect(href("Besättning GX1")).toBe("/stamboken/min-besattning?herd=GX1");
  });
});

describe("individual-detail dödsrapportering", () => {
  it("visar serverns nej i dialogen, och tar bort det när dialogen öppnas igen", async () => {
    search.value = "";
    const nej =
      "Stamboken visar att kaninen levde 1 november 2026. Dödsdatumet kan inte vara tidigare.";
    updateIndividual.mockResolvedValue({ success: false, error: nej });
    render(
      <LocalizationProvider dateAdapter={AdapterDateFns}>
        {ui(individual)}
      </LocalizationProvider>,
    );
    const open = () => {
      fireEvent.click(screen.getByRole("button", { name: "Fler åtgärder" }));
      fireEvent.click(screen.getByRole("menuitem", { name: "Rapportera död" }));
    };
    open();
    fireEvent.click(
      screen.getByRole("button", { name: "Bekräfta dödsrapportering" }),
    );
    expect((await screen.findByTestId("death-error")).textContent).toBe(nej);
    expect(screen.getByLabelText("Dödsorsak")).toBeDefined(); // dialogen är kvar, med det ifyllda
    const cancel = screen.getByRole("button", { name: "Avbryt" });
    await waitFor(() => expect(cancel).toHaveProperty("disabled", false));
    fireEvent.click(cancel);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    open();
    expect(screen.queryByTestId("death-error")).toBeNull();
  });
});

describe("vad Avbryt och Spara rör (#660)", () => {
  const draft = () => loadFormData("prod-G1-2401");

  it("Avbryt i ett orört formulär lämnar en annan fliks utkast", () => {
    render(ui(individual));
    saveFormData("prod-G1-2401", { name: "Från andra fliken", id: 1 });
    fireEvent.click(screen.getByRole("button", { name: "Avbryt" }));
    expect(screen.queryByRole("button", { name: "Avbryt" })).toBeNull();
    expect(draft()?.name).toBe("Från andra fliken");
  });

  // A draft the server has caught up with must not reopen edit mode on every visit.
  it("Avbryt tar bort det egna utkastet när det inte längre skiljer sig", () => {
    search.value = "";
    saveFormData("prod-G1-2401", { name: "Samma", id: 1 });
    render(ui({ ...individual, name: "Samma" }));
    fireEvent.click(screen.getByRole("button", { name: "Avbryt" }));
    expect(draft()).toBeNull();
  });

  it.each([
    ["ett tömt tomt fält skickas inte med", undefined, {}],
    ["ett värde som töms med avsikt sparas", "Vit fläck", { color_note: "" }],
  ])("%s", async (_, before, expected) => {
    search.value = "";
    updateIndividual.mockResolvedValue({ success: true });
    saveFormData("prod-G1-2401", { color_note: "", rex: true, id: 1 });
    render(ui({ ...individual, color_note: before } as Individual));
    fireEvent.click(await screen.findByRole("button", { name: "Spara" }));
    await waitFor(() => expect(updateIndividual).toHaveBeenCalled());
    expect(updateIndividual.mock.calls[0][1]).toEqual({
      ...expected,
      rex: true,
      herd: "G1",
      id: 1,
    });
  });
});

describe("utkastet bär bara avsedda ändringar (#660)", () => {
  const draft = () => loadFormData("prod-G1-2401");
  const named = (name: string) => ({ ...individual, name }) as Individual;
  const type = (value: string) =>
    fireEvent.change(screen.getByRole("textbox", { name: "Namn" }), {
      target: { value },
    });
  const otherTab = () =>
    saveFormData("prod-G1-2401", { name: "Från andra fliken", id: 1 });
  const cancel = () =>
    fireEvent.click(screen.getByRole("button", { name: "Avbryt" }));

  it.each(["omladdning", "nya props"])(
    "ett återställt fält skriver inte över serverns nya värde (%s)",
    async (how) => {
      updateIndividual.mockResolvedValue({ success: true });
      const { rerender, unmount } = render(ui(named("Gammalt")));
      fireEvent.click(screen.getByRole("radio", { name: "Rex" }));
      type("Annat");
      type("Gammalt");
      if (how === "omladdning") {
        unmount();
        render(ui(named("Nytt på servern")));
      } else {
        rerender(ui(named("Nytt på servern")));
      }
      fireEvent.click(await screen.findByRole("button", { name: "Spara" }));
      await waitFor(() => expect(updateIndividual).toHaveBeenCalled());
      expect(updateIndividual.mock.calls[0][1]).toEqual({
        rex: true,
        herd: "G1",
        id: 1,
      });
    },
  );

  it("ett återställt fält lämnar inget eget utkast", () => {
    render(ui(named("Gammalt")));
    type("Annat");
    expect(draft()?.name).toBe("Annat");
    type("Gammalt");
    expect(draft()).toBeNull();
  });

  it("återställning rör inte ett utkast som en annan flik har sparat sedan dess", () => {
    render(ui(named("Gammalt")));
    type("Annat");
    otherTab();
    type("Gammalt");
    expect(draft()?.name).toBe("Från andra fliken");
  });

  it.each([
    ["efter att ett fält återställts", false],
    ["efter ett återläst utkast utan skillnader", true],
  ])("Avbryt rör inte en annan fliks utkast %s", (_, restored) => {
    if (restored) {
      saveFormData("prod-G1-2401", { name: "Gammalt", id: 1 });
    }
    render(ui(named("Gammalt")));
    if (!restored) {
      type("Annat");
      type("Gammalt");
    }
    otherTab();
    cancel();
    expect(draft()?.name).toBe("Från andra fliken");
  });
});

describe("individual-detail namnet på ett ställe (#676)", () => {
  const heading = () => screen.getByRole("heading", { level: 1 }).textContent;

  it("visar Namnlös, och numret bara en gång, för en kanin utan namn", () => {
    search.value = "";
    render(ui(individual));
    expect(heading()).toBe("Namnlös");
    expect(screen.getAllByText("G1-2401")).toHaveLength(1);
  });

  it("den som inte får redigera får ingen redigering av ?edit=true", () => {
    user.value = { is_owner: ["G2"] };
    render(ui({ ...individual, name: "Saga" }));
    expect(heading()).toBe("Saga");
    expect(screen.queryByRole("button", { name: "Spara" })).toBeNull();
    expect(screen.queryByRole("textbox", { name: "Namn" })).toBeNull();
  });

  it.each(["före besöket", "med formuläret öppet"])(
    "den som har förlorat redigeringsrätten %s ser serverns värden, inte utkastet",
    (when) => {
      search.value = "";
      saveFormData("prod-G1-2401", {
        eye_color: "Röd",
        notes: "Osparad anteckning",
        id: 1,
      });
      const saga = { ...individual, eye_color: "Brun" } as Individual;
      const sold = { is_owner: ["G2"] };
      if (when === "före besöket") {
        user.value = sold;
        render(ui(saga));
      } else {
        const { rerender } = render(ui(saga));
        expect(screen.getByRole("button", { name: "Spara" })).toBeDefined();
        user.value = sold;
        rerender(ui({ ...saga }));
      }
      expect(screen.queryByRole("button", { name: "Spara" })).toBeNull();
      expect(screen.getByText("Brun")).toBeDefined();
      expect(screen.queryByText("Röd")).toBeNull();
      expect(screen.queryByText("Osparad anteckning")).toBeNull();
    },
  );

  it("lämnar fokus på Ändra uppgifter efter Spara", async () => {
    updateIndividual.mockResolvedValue({ success: true });
    render(ui({ ...individual, name: "Saga" }));
    expect(heading()).toBe("Ändra uppgifter");
    fireEvent.click(screen.getByRole("radio", { name: "Rex" }));
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "Ändra uppgifter" }),
      ),
    );
    expect(heading()).toBe("Saga");
  });
});
