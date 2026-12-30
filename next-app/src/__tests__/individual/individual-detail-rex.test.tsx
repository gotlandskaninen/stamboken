import React from "react";
import { describe, it, expect, afterEach, beforeAll, vi } from "vitest";
import {
  act,
  render,
  screen,
  cleanup,
  fireEvent,
  waitFor,
  within,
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
  askAboutRabbit,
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
  askAboutRabbit: vi.fn(),
  search: { value: "edit=true" },
  mode: { value: "prod" },
  user: { value: { is_admin: true } as Record<string, unknown> },
}));
const { getGenebankHerds } = vi.hoisted(() => ({
  getGenebankHerds: vi.fn((): Promise<unknown> => new Promise(() => {})),
}));
const { listPhotos } = vi.hoisted(() => ({
  listPhotos: vi.fn(async () => ({
    ok: true,
    data: {
      photos: [] as unknown[],
      individual_id: 1,
      may_edit: false,
      max: 8,
    },
  })),
}));
vi.mock("@/components/individual/photo-actions", () => ({ listPhotos }));
vi.mock("@/app/(app)/stamboken/(dashboard)/individ/[number]/actions", () => ({
  updateIndividual,
  getGenebankHerds,
  voidHerdTracking: vi.fn(),
  correctHerdTracking: vi.fn(),
  undoHerdTrackingOperation: vi.fn(),
  requestSexChange,
  decideSexChange,
  updateCertificate,
  askAboutRabbit,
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
vi.mock("@/components/individual/PedigreeSection", () => ({
  PedigreeSection: () => null,
}));
vi.mock("@/components/individual/HealthSection", () => ({
  HealthSection: () => null,
  latest: () => undefined,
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
vi.mock("@/components/tyck-till/TyckTillDialog.client", () => ({
  TyckTillLink: () => null,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(search.value),
}));
vi.mock("@/lib/mode-context", () => ({ useMode: () => mode.value }));
vi.mock("@/lib/user-context", () => ({
  useUser: () => user.value,
  useOptionalUser: () => user.value,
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
// a tick after a popstate, when useBackStep has counted its own back() as landed
const tick = async () => {
  await null;
  await new Promise((resolve) => setTimeout(resolve));
};

// jsdom drops a pending history.back() when anything pushes, and useBackStep then ignores every later Back
window.history.back = () => {
  window.history.replaceState(null, "");
  queueMicrotask(() => window.dispatchEvent(new PopStateEvent("popstate")));
};

afterEach(async () => {
  cleanup();
  await tick(); // or the next test's dialog waits for a Back that has passed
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
      await waitFor(() => expect(screen.getByText("Rex.")).toBeDefined());
      expect(screen.queryByRole("radio")).toBeNull(); // redigeringen stängd efter sparat
    },
  );
});

describe("individual-detail namn och kön (#368)", () => {
  it("ett utkast med namn och kön skickar namnet utan könet och begär könet när kaninen har intyg", async () => {
    updateIndividual.mockResolvedValue({ success: true });
    requestSexChange.mockResolvedValue({ success: true });
    search.value = ""; // the draft is restored when the page opens outside edit mode
    saveFormData("prod-1", {
      name: "Nytt",
      sex: "male",
      notes: "ny",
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
    expect(requestSexChange).toHaveBeenCalledWith(
      "G1-2401",
      1,
      "male",
      "prod",
      "",
    );
    expect(
      await screen.findByText(/Din begäran är skickad till genbanksansvarig/),
    ).toBeDefined();
  });

  it("ett utkast med bara kön begär könet utan att spara något annat", async () => {
    requestSexChange.mockResolvedValue({ success: true });
    search.value = "";
    saveFormData("prod-1", { sex: "male" });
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
        "",
      ),
    );
    expect(updateIndividual).not.toHaveBeenCalled();
  });

  it("ett utkast med samma kön som kaninen har är ingen ändring", () => {
    search.value = "";
    saveFormData("prod-1", { sex: "female" });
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
      saveFormData("prod-1", { sex: "male" });
      render(ui(waiting));
      fireEvent.click(screen.getByRole("button", { name: "Avbryt" }));
      expect(loadFormData("prod-1")).toBeNull();
      cleanup();
      render(ui(waiting));
      expect(
        screen.getByRole("button", { name: "Ändra uppgifter" }),
      ).toBeDefined();
      expect(screen.queryByRole("button", { name: "Avbryt" })).toBeNull();
    });

    it("behåller utkastets andra ändringar", () => {
      search.value = "";
      saveFormData("prod-1", { name: "Nytt", sex: "male" });
      render(ui(waiting));
      expect(
        screen.getByText(/Du har ändringar som inte är sparade/),
      ).toBeDefined();
      expect(loadFormData("prod-1")).toEqual({ name: "Nytt" });
    });
  });

  it("ett fel från ärendet visas och kaninens övriga ändringar är sparade", async () => {
    updateIndividual.mockResolvedValue({ success: true });
    requestSexChange.mockResolvedValue({ success: false, error: "Nej" });
    search.value = "";
    saveFormData("prod-1", { name: "Nytt", sex: "male" });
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
    expect(screen.queryByText(/är skickad/)).toBeNull();
    expect(showSnackbar).toHaveBeenLastCalledWith(
      "De andra ändringarna är sparade, men könet skickades inte: Nej",
      "error",
    );
  });

  it("genbanksansvarig sparar könet i PATCH utan ärende", async () => {
    updateIndividual.mockResolvedValue({ success: true });
    search.value = "";
    saveFormData("prod-1", { sex: "male" });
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

  it("ett utkast sparat på numret öppnas inte: ett syskon kan ha haft det", () => {
    search.value = "";
    saveFormData("prod-G1-2401", { name: "Syskonets namn" });
    render(ui({ ...individual, is_registered: false }));
    expect(screen.queryByRole("button", { name: "Spara" })).toBeNull();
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

describe("påminnelsen om intyget efter Spara (#368, #676)", () => {
  const V2 = { verification_token: "t", issued_at: "2026-01-01" };
  const digital = {
    ...individual,
    is_registered: true,
    name: "Gammal",
    sex: "female",
    digital_certificate: "100001",
    current_certificate: V2,
    can_issue_certificate: true,
  } as Individual;
  const paper = {
    ...digital,
    certificate: "12345",
    digital_certificate: null,
    current_certificate: null,
    color_note: "Gammal anteckning",
    eye_color: "Blå",
    claw_color: "Ljus",
    belly_color: "Vit",
    hair_notes: "Kort",
    notes: "Pigg",
  } as Individual;
  const notice = () => screen.findByRole("status");

  // `page` is the rabbit the page shows; the server answers with the rabbit as saved.
  async function save(
    page: Individual,
    values: Partial<Individual>,
    saved: Partial<Individual> = {},
  ) {
    updateIndividual.mockResolvedValue({
      success: true,
      individual: { ...page, ...values, ...saved },
    });
    search.value = "";
    saveFormData("prod-1", { ...values });
    render(ui(page));
    fireEvent.click(await screen.findByRole("button", { name: "Spara" }));
    await screen.findByRole("button", { name: "Ändra uppgifter" });
  }

  it("frågar uppfödaren, och uppdaterar det digitala intyget", async () => {
    updateCertificate.mockResolvedValue({ success: true });
    await save(digital, { name: "Nytt namn", sex: "male" });
    const { textContent } = await notice();
    expect(textContent).toContain("Vill du uppdatera intyget också?");
    expect(textContent).toContain("Du har ändrat namnet och könet.");
    expect(textContent).toContain("Namnet: Gammal → Nytt namn");
    expect(textContent).toContain("Könet: Hona → Hane");
    // the certificate card has the button too
    fireEvent.click(
      within(await notice()).getByRole("button", {
        name: "Uppdatera intyget",
      }),
    );
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
    expect(updateCertificate).toHaveBeenCalledWith("G1-2401", 1, "prod");
  });

  it("behåller frågan när intyget inte gick att uppdatera", async () => {
    updateCertificate.mockResolvedValue({ success: false, error: "Nej" });
    await save(digital, { name: "Nytt namn" });
    fireEvent.click(
      within(await notice()).getByRole("button", {
        name: "Uppdatera intyget",
      }),
    );
    await waitFor(() =>
      expect(showSnackbar).toHaveBeenLastCalledWith("Nej", "error"),
    );
    expect(screen.getByRole("status")).toBeDefined();
  });

  it.each([
    ["namn", { name: "Nytt" }],
    ["kön", { sex: "male" }],
    ["färg", { color: "Blå" }],
    ["färganteckning", { color_note: "Vit fläck" }],
    ["ögonfärg", { eye_color: "Brun" }],
    ["klofärg", { claw_color: "Mörk" }],
    ["bukfärg", { belly_color: "Ljus" }],
    ["päls", { rex: true }],
    ["anteckningar", { notes: "Snäll" }],
  ] as [string, Partial<Individual>][])(
    "påminner om pappret när %s har ändrats",
    async (_, values) => {
      await save(paper, values);
      const { textContent } = await notice();
      expect(textContent).toContain("Ändra på pappersintyget också");
      expect(textContent).toContain("pappersintyg 12345");
      // only some paper forms have a box for the rest
      expect(textContent?.includes("Saknar pappret en ruta")).toBe(
        !("name" in values || "sex" in values || "color" in values),
      );
    },
  );

  it("minns en tidigare ändring när något annat sparas sedan", async () => {
    await save(paper, { name: "Nytt" });
    await notice();
    const next = async (label: string, value: string) => {
      fireEvent.click(screen.getByRole("button", { name: "Ändra uppgifter" }));
      fireEvent.change(screen.getByRole("textbox", { name: label }), {
        target: { value },
      });
      fireEvent.click(screen.getByRole("button", { name: "Spara" }));
      await screen.findByRole("button", { name: "Ändra uppgifter" });
      return (await notice()).textContent;
    };
    const both = await next("Ögonfärg", "Brun");
    expect(both).toContain("Namnet: Gammal → Nytt");
    expect(both).toContain("Brun");
    expect(await next("Namn", "Nyast")).toContain("Namnet: Gammal → Nyast");
  });

  it.each([
    ["namnet har ändrats i en annan flik", { name: "Senare" }, "Senare"],
    [
      "intyget har bytts ut",
      { current_certificate: { ...V2, issued_at: "2026-02-02" } },
      null,
    ],
  ])("när %s räknas det i nästa påminnelse", async (_, saved, name) => {
    await save(digital, { name: "Nytt" });
    expect((await notice()).textContent).toContain("Gammal → Nytt");
    updateIndividual.mockResolvedValue({
      success: true,
      individual: { ...digital, name: "Nytt", eye_color: "Brun", ...saved },
    });
    fireEvent.click(screen.getByRole("button", { name: "Ändra uppgifter" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Ögonfärg" }), {
      target: { value: "Brun" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    await screen.findByRole("button", { name: "Ändra uppgifter" });
    const text = (await notice()).textContent;
    expect(text).toContain("Brun");
    if (name) expect(text).toContain(`Gammal → ${name}`);
    else expect(text).not.toContain("Gammal");
  });

  const bare = {
    ...paper,
    color_note: null,
    eye_color: "",
    claw_color: undefined,
    belly_color: null,
    hair_notes: null,
    notes: null,
  } as unknown as Individual;
  const again = async (label: string, value: string) => {
    fireEvent.click(screen.getByRole("button", { name: "Ändra uppgifter" }));
    fireEvent.change(screen.getByRole("textbox", { name: label }), {
      target: { value },
    });
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    await screen.findByRole("button", { name: "Ändra uppgifter" });
  };

  it.each([
    "color_note",
    "eye_color",
    "claw_color",
    "belly_color",
    "hair_notes",
    "notes",
  ])("påminner inte om pappret när %s fylls i (#730)", async (field) => {
    await save(bare, { [field]: "Nytt" });
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("påminner om ett namn som var tomt, för alla papper har en ruta för det", async () => {
    await save({ ...paper, name: null } as Individual, { name: "Nytt" });
    expect((await notice()).textContent).toContain("Namnet: tomt → Nytt");
  });

  it("påminner när en uppgift töms", async () => {
    await save(paper, { eye_color: "" });
    expect((await notice()).textContent).toContain("Ögonfärgen: Blå → tomt");
  });

  it("nämner bara den uppgift som fanns när båda sorterna ändras", async () => {
    await save({ ...paper, eye_color: "" } as Individual, {
      eye_color: "Brun",
      claw_color: "Mörk",
    });
    const { textContent } = await notice();
    expect(textContent).toContain("Du har ändrat klofärgen i Stamboken.");
    expect(textContent).not.toContain("Brun");
  });

  it("en ifylld uppgift som sedan rättas var fortfarande tom", async () => {
    await save(bare, { eye_color: "Brun" });
    await again("Ögonfärg", "Blå");
    expect(screen.queryByRole("status")).toBeNull();
    await again("Namn", "Nytt");
    const { textContent } = await notice();
    expect(textContent).toContain("Du har ändrat namnet i Stamboken.");
    expect(textContent).not.toContain("Blå");
  });

  it("en uppgift som töms och fylls i igen är en ändring", async () => {
    await save(paper, { eye_color: "" });
    await again("Ögonfärg", "Brun");
    expect((await notice()).textContent).toContain("Ögonfärgen: Blå → Brun");
  });

  it("det digitala intyget frågar även när en uppgift fylls i", async () => {
    await save(digital, { eye_color: "Brun" });
    expect((await notice()).textContent).toContain(
      "Vill du uppdatera intyget också?",
    );
  });

  it("hårlag står inte på ett digitalt intyg", async () => {
    await save(digital, { hair_notes: "Lång" });
    expect(screen.queryByRole("status")).toBeNull();
  });

  it.each([
    [
      "köparen får veta att uppfödaren gör det",
      { can_issue_certificate: false },
      "Bara uppfödaren kan uppdatera intyget.",
    ],
    [
      "genbanksansvarig hänvisas till Rätta intyget (#375)",
      { can_issue_certificate: false, can_correct_certificate: true },
      "Med Rätta intyget, vid Intyg",
    ],
    [
      "ett gällande intyg vars nummer har tappats går inte att uppdatera",
      { digital_certificate: null },
      "Intyget visar uppgifterna från när det utfärdades.",
    ],
  ])("%s", async (_, page, text) => {
    await save({ ...digital, ...page } as Individual, { name: "Nytt" });
    expect((await notice()).textContent).toContain(text);
    expect(
      within(await notice()).queryByRole("button", {
        name: "Uppdatera intyget",
      }),
    ).toBeNull();
  });

  it("testmiljön uppdaterar inga intyg", async () => {
    mode.value = "demo";
    updateIndividual.mockResolvedValue({ success: true, individual: digital });
    render(ui(digital));
    fireEvent.click(screen.getByRole("radio", { name: "Rex" }));
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    expect((await notice()).textContent).toContain(
      "I testmiljön uppdateras inga intyg.",
    );
  });

  it("ett intyg som utfärdats medan formuläret var öppet räknas", async () => {
    await save(
      { ...digital, digital_certificate: null, current_certificate: null },
      { name: "Nytt" },
      { digital_certificate: "100002", current_certificate: V2 },
    );
    expect((await notice()).textContent).toContain("Vill du uppdatera");
  });

  it("en kanin utan intyg får ingen påminnelse", async () => {
    await save({ ...paper, certificate: null }, { name: "Nytt" });
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("ett nytt namn från en annan flik är inte den här flikens ändring", async () => {
    await save(digital, { notes: "ny" }, { name: "Från andra fliken" });
    expect((await notice()).textContent).not.toContain("namnet");
  });
});

describe("frågan om att kasta bort", () => {
  it("börjar på Fortsätt redigera, så att Enter inte kastar något", async () => {
    search.value = "";
    saveFormData("prod-1", { name: "Nytt" });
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
    saveFormData("prod-1", { sex: "male" });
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
    saveFormData("1", { sex: "male", id: 1 }); // either environment could have written it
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
    saveFormData("prod-1", { name: "Nytt" }); // search is edit=true
    render(ui({ ...individual, is_registered: false }));
    expect(
      (screen.getByRole("textbox", { name: "Namn" }) as HTMLInputElement).value,
    ).toBe("Nytt");
    expect(localStorage.getItem("herdbook-edit-prod-1")).not.toBeNull();
  });
});

describe("individual-detail länkar till egen besättning (#398)", () => {
  const hrefs = () =>
    screen
      .getByRole("link", { name: "Kaninerna i min besättning" })
      .getAttribute("href");

  it("länkar till användarens egen besättning, inte den kaninen står i nu", () => {
    search.value = "";
    user.value = { is_admin: false, is_owner: ["G7"] };
    render(ui({ ...individual, herd: "GX1" }));
    expect(hrefs()).toBe("/stamboken/min-besattning?herd=G7&tab=individuals");
  });

  it("med två besättningar länkar den till den kaninen står i", () => {
    search.value = "";
    user.value = { is_admin: false, is_owner: ["G7", "G8"] };
    render(ui({ ...individual, herd: "G8" }));
    expect(hrefs()).toBe("/stamboken/min-besattning?herd=G8&tab=individuals");
  });

  it("utan egen besättning länkar den till Min besättning utan besättning", () => {
    search.value = "";
    user.value = { is_admin: false, is_owner: null };
    render(ui({ ...individual, herd: "GX1" })); // no herd page to open (#594)
    expect(hrefs()).toBe("/stamboken/min-besattning?tab=individuals");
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
    fireEvent.click(screen.getByRole("button", { name: "Mer" }));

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
    // one choice is left, so it stands on the page without a menu
    expect(screen.queryByRole("button", { name: "Mer" })).toBeNull();
    expect(
      screen.queryByText(/Ångra registreringen|Rätta registreringen/),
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
    expect(href("Kaninerna i min besättning")).toBe(
      "/stamboken/min-besattning?herd=G1&tab=individuals",
    );
  });

  it("en annans kanin leder till dess besättning med nummer och namn", () => {
    show({ is_owner: ["G2"] }, inHerd("G1"));
    expect(href("Kaninerna i G1 · Testgården")).toBe(
      "/stamboken/min-besattning?herd=G1&tab=individuals",
    );
  });

  it("utan besättningsnamn står bara numret", () => {
    show({ is_owner: null }, inHerd("G1", null));
    expect(href("Kaninerna i G1")).toBe(
      "/stamboken/min-besattning?herd=G1&tab=individuals",
    );
  });

  it("GX1 har ingen länk för en medlem, men för genbanksansvarig", () => {
    show({ is_owner: ["G2"] }, inHerd("GX1", null));
    expect(screen.queryByRole("link", { name: /GX1/ })).toBeNull();
    expect(href("Kaninerna i min besättning")).toBe(
      "/stamboken/min-besattning?herd=G2&tab=individuals",
    );
    cleanup();
    show({ is_manager: [1] }, inHerd("GX1", null));
    expect(href("Kaninerna i GX1")).toBe(
      "/stamboken/min-besattning?herd=GX1&tab=individuals",
    );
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
    const open = () =>
      fireEvent.click(screen.getByRole("button", { name: "Rapportera död" }));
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
  const draft = () => loadFormData("prod-1");

  it("Avbryt i ett orört formulär lämnar en annan fliks utkast", () => {
    render(ui(individual));
    saveFormData("prod-1", { name: "Från andra fliken" });
    fireEvent.click(screen.getByRole("button", { name: "Avbryt" }));
    expect(screen.queryByRole("button", { name: "Avbryt" })).toBeNull();
    expect(draft()?.name).toBe("Från andra fliken");
  });

  // A draft the server has caught up with must not reopen edit mode on every visit.
  it("Avbryt tar bort det egna utkastet när det inte längre skiljer sig", () => {
    search.value = "";
    saveFormData("prod-1", { name: "Samma" });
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
    saveFormData("prod-1", { color_note: "", rex: true });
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
  const draft = () => loadFormData("prod-1");
  const named = (name: string) => ({ ...individual, name }) as Individual;
  const type = (value: string) =>
    fireEvent.change(screen.getByRole("textbox", { name: "Namn" }), {
      target: { value },
    });
  const otherTab = () => saveFormData("prod-1", { name: "Från andra fliken" });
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
      saveFormData("prod-1", { name: "Gammalt" });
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
      saveFormData("prod-1", {
        eye_color: "Röd",
        notes: "Osparad anteckning",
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

  it("tar bort mellanslag runt namnet, och bara mellanslag är inget namn", async () => {
    updateIndividual.mockResolvedValue({ success: true });
    render(ui({ ...individual, name: "Saga" }));
    const name = () => screen.getByRole("textbox", { name: "Namn" });
    fireEvent.change(name(), { target: { value: "  Kant " } });
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    await waitFor(() => expect(heading()).toBe("Kant"));
    expect(updateIndividual.mock.calls[0][1]).toMatchObject({ name: "Kant" });

    fireEvent.click(screen.getByRole("button", { name: "Ändra uppgifter" }));
    fireEvent.change(name(), { target: { value: "   " } });
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    await waitFor(() => expect(heading()).toBe("Namnlös"));
    expect(updateIndividual.mock.calls[1][1]).toMatchObject({ name: "" });
  });

  it("ett andra ord går att skriva efter namnet", () => {
    render(ui({ ...individual, name: "Saga" }));
    const name = screen.getByRole("textbox", {
      name: "Namn",
    }) as HTMLInputElement;
    for (const key of [" ", "I", "I"])
      fireEvent.change(name, { target: { value: name.value + key } });
    expect(name.value).toBe("Saga II");
    fireEvent.change(name, { target: { value: "Saga " } }); // no change to save
    expect(
      (screen.getByRole("button", { name: "Spara" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it("ett mellanslag sist i namnet återställer inte ett gammalt namn", async () => {
    const saga = { ...individual, name: "Saga" } as Individual;
    const { rerender } = render(ui(saga));
    const type = (label: string, value: string) =>
      fireEvent.change(screen.getByRole("textbox", { name: label }), {
        target: { value },
      });
    type("Namn", "Saga ");
    type("Ögonfärg", "Brun");
    await waitFor(() =>
      expect(loadFormData("prod-1")).toEqual({ eye_color: "Brun" }),
    );
    fireEvent.blur(screen.getByRole("textbox", { name: "Namn" }));
    rerender(ui({ ...saga, name: "Kant" })); // saved in another tab
    updateIndividual.mockResolvedValue({ success: true });
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    await waitFor(() => expect(updateIndividual).toHaveBeenCalled());
    expect(updateIndividual.mock.calls[0][1]).not.toHaveProperty("name");
  });

  it("låser formuläret medan det sparas", async () => {
    let answer = (_: { success: boolean; error?: string }) => {};
    updateIndividual.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    render(ui({ ...individual, name: "Saga" }));
    const name = () => screen.getByRole("textbox", { name: "Namn" });
    fireEvent.change(name(), { target: { value: "Kant" } });
    expect(name().closest("[inert]")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    await waitFor(() =>
      expect(
        document.querySelector("#identity-name")?.closest("[inert]"),
      ).not.toBeNull(),
    );
    await act(async () => answer({ success: false, error: "Nej" }));
    expect((name() as HTMLInputElement).value).toBe("Kant");
    expect(name().closest("[inert]")).toBeNull();
  });

  it("?dod=1 öppnar Rapportera död bara för den som får redigera", () => {
    search.value = "dod=1";
    const { unmount } = render(
      <LocalizationProvider dateAdapter={AdapterDateFns}>
        {ui(individual)}
      </LocalizationProvider>,
    );
    expect(screen.getByRole("dialog")).toBeDefined();
    unmount();
    user.value = { is_owner: ["G2"] };
    render(ui(individual));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("visar det nya namnet direkt efter Spara, och serverns när sidan har lästs om", async () => {
    updateIndividual.mockResolvedValue({ success: true });
    const saga = { ...individual, name: "Saga" } as Individual;
    const { rerender } = render(ui(saga));
    fireEvent.change(screen.getByRole("textbox", { name: "Namn" }), {
      target: { value: "Kant" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    await waitFor(() => expect(heading()).toBe("Kant")); // the page still has the old props
    rerender(ui({ ...saga, name: "Kant af Lau" }));
    expect(heading()).toBe("Kant af Lau");
  });

  it("namnet öppnar formuläret, bara för den som får redigera", () => {
    search.value = "";
    const { unmount } = render(ui({ ...individual, name: "Saga" }));
    fireEvent.click(screen.getByRole("button", { name: "Saga" }));
    expect(document.activeElement).toBe(
      screen.getByRole("textbox", { name: "Namn" }),
    );
    unmount();
    user.value = { is_owner: ["G2"] };
    render(ui({ ...individual, name: "Saga" }));
    expect(heading()).toBe("Saga");
    expect(screen.queryByRole("button", { name: "Saga" })).toBeNull();
  });
});

describe("det som inte går att ändra (#676)", () => {
  const asOwner = () => {
    user.value = { is_owner: ["G1"] };
    render(
      ui({
        ...individual,
        name: "Saga",
        birth_date: "2024-05-01",
        certificate: "12345",
        mother: { number: "G1-2201", name: "Mira" },
        father: null,
      } as Individual),
    );
  };

  it("står under formuläret, och ägaren skriver till genbanksansvarig därifrån", async () => {
    askAboutRabbit.mockResolvedValue({ ok: true, data: { id: 77 } });
    asOwner();
    const locked = screen.getByText("Går inte att ändra här").parentElement!;
    for (const text of [
      "G1-2401",
      "2024-05-01",
      "Mira · G1-2201",
      "Okänd",
      "Pappersintyg 12345",
    ])
      expect(within(locked).getByText(text)).toBeDefined();
    fireEvent.click(
      screen.getByRole("button", { name: "Skriv till genbanksansvarig" }),
    );
    const dialog = screen.getByRole("dialog");
    expect(dialog.textContent).toContain("Vad är fel på Saga, G1-2401");
    fireEvent.change(within(dialog).getByRole("textbox"), {
      target: { value: "Fel far" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Skicka" }));
    expect(await screen.findByText(/ärende 77/)).toBeDefined();
    expect(askAboutRabbit).toHaveBeenCalledWith(
      "G1-2401",
      1,
      "Fel far",
      "prod",
    );
  });

  it("genbanksansvarig rättar i stället för att fråga", () => {
    user.value = { is_manager: [1] };
    render(ui(individual));
    expect(
      screen.getByRole("button", {
        name: "Rätta nummer, kull eller föräldrar",
      }),
    ).toBeDefined();
    expect(
      screen.queryByRole("button", { name: "Skriv till genbanksansvarig" }),
    ).toBeNull();
  });

  it("knappen finns också på kaninens sida, inte för den som bara läser", () => {
    const ask = () =>
      screen.queryByRole("button", { name: "Skriv till genbanksansvarig" });
    search.value = "";
    asOwner();
    expect(ask()).not.toBeNull();
    cleanup();
    user.value = { is_owner: ["G2"] };
    render(ui(individual));
    expect(ask()).toBeNull();
  });
});

describe("Bakåt stänger det som är öppet (#676)", () => {
  const goBack = () =>
    act(async () => {
      await tick();
      window.history.back();
      await tick();
    });
  const press = (name: string) =>
    fireEvent.click(screen.getByRole("button", { name }));

  it("stänger ett orört formulär, och frågar först när något är skrivet", async () => {
    search.value = "";
    render(ui({ ...individual, name: "Saga" }));
    press("Ändra uppgifter");
    await goBack();
    await waitFor(() =>
      expect(screen.queryByRole("textbox", { name: "Namn" })).toBeNull(),
    );

    press("Ändra uppgifter");
    fireEvent.change(screen.getByRole("textbox", { name: "Namn" }), {
      target: { value: "Kant" },
    });
    await goBack();
    await waitFor(() =>
      expect(screen.getByRole("dialog").textContent).toContain("Kasta bort"),
    );
    await goBack(); // the question, not the form
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(
      (screen.getByRole("textbox", { name: "Namn" }) as HTMLInputElement).value,
    ).toBe("Kant");
    press("Avbryt");
    press("Kasta bort");
  });

  it("stänger frågan till genbanksansvarig och låter formuläret stå", async () => {
    user.value = { is_owner: ["G1"] };
    render(ui(individual));
    press("Skriv till genbanksansvarig");
    await goBack();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("textbox", { name: "Namn" })).toBeDefined();
  });

  it("frågan står kvar medan den skickas", async () => {
    let answer = (_: unknown) => {};
    askAboutRabbit.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    user.value = { is_owner: ["G1"] };
    render(ui(individual));
    press("Skriv till genbanksansvarig");
    fireEvent.change(screen.getByRole("textbox", { name: "Din fråga" }), {
      target: { value: "Fel datum" },
    });
    press("Skicka");
    await goBack();
    expect(screen.getByRole("dialog")).toBeDefined();
    await act(async () => answer({ ok: true, data: { id: 7 } }));
    expect(screen.getByRole("dialog").textContent).toContain("ärende 7");
  });
});

describe("individual-detail bilder och intyget (#703)", () => {
  const certified = {
    ...individual,
    digital_certificate: 12,
    current_certificate: {
      issued_at: "2026-05-04T10:00:00",
      verification_token: "t",
    },
    can_view_certificate: true,
  } as unknown as Individual;
  const show = (ind: Individual, hasPaperCertificate = false) => {
    search.value = "";
    return render(
      <ThemeProvider theme={createTheme()}>
        <IndividualDetail
          individual={ind}
          history={null}
          hasPaperCertificate={hasPaperCertificate}
        />
      </ThemeProvider>,
    );
  };
  const pictures = () =>
    screen.queryAllByRole("img").map((img) => img.getAttribute("src"));
  const visa = () => screen.queryByRole("button", { name: "Visa intyget" });
  const photos = async () => {
    await act(async () => {});
    expect(screen.queryByText("Hämtar bilderna…")).toBeNull();
  };

  it("without the right to the certificate there is no trace of it", async () => {
    listPhotos.mockResolvedValueOnce({
      ok: true,
      data: { individual_id: 1, photos: [], may_edit: true, max: 8 },
    });
    show({ ...certified, can_view_certificate: false });
    await photos();
    expect(pictures()).toEqual([]);
    expect(visa()).toBeNull();
  });

  it("shows no paper copy either without the right", async () => {
    show(
      { ...individual, certificate: "8812", can_view_certificate: false },
      true,
    );
    await act(async () => {});
    expect(pictures()).toEqual([]);
    expect(visa()).toBeNull();
  });

  it("shows none in the test environment", async () => {
    mode.value = "demo";
    show(certified);
    await act(async () => {});
    expect(pictures()).toEqual([]);
    expect(visa()).toBeNull();
  });

  it("Visa intyget among the facts opens the digital one, with its PDF", async () => {
    show(certified);
    await photos();
    expect(pictures()).toEqual([
      "/api/v2/certificates/G1-2401/bild?v=2026-05-04T10%3A00%3A00",
    ]);
    expect(screen.queryByRole("link", { name: /Visa intyg/ })).toBeNull();
    fireEvent.click(visa()!);
    const viewer = screen.getByRole("dialog", { name: "Intyg" });
    expect(
      within(viewer)
        .getByRole("link", { name: /Öppna som PDF/ })
        .getAttribute("href"),
    ).toBe("/api/v2/certificates/G1-2401");
  });

  it("keeps Visa intyget and the PDF when the picture cannot be drawn", async () => {
    show(certified);
    await photos();
    fireEvent.error(screen.getByRole("img"));
    expect(pictures()).toEqual([]);
    fireEvent.click(visa()!);
    const viewer = screen.getByRole("dialog", { name: "Intyg" });
    expect(viewer.textContent).toContain(
      "Bilden av intyget gick inte att visa.",
    );
    within(viewer).getByRole("link", { name: /Öppna som PDF/ });
  });

  it("keeps Visa intyget for a paper copy whose picture failed once", async () => {
    show(
      { ...individual, certificate: "8812", can_view_certificate: true },
      true,
    );
    await photos();
    fireEvent.error(screen.getByRole("img"));
    fireEvent.click(visa()!);
    within(screen.getByRole("dialog", { name: "Intyg" })).getByRole("button", {
      name: "Försök igen",
    });
  });

  it("keeps the paper copy open to a rabbit that also has a digital certificate", async () => {
    show({ ...certified, certificate: "8812" }, true);
    await photos();
    expect(pictures()).toHaveLength(1); // the digital one in the row
    const link = screen.getByRole("link", { name: /Visa pappersintyget/ });
    expect(link.getAttribute("href")).toBe(
      "/api/v2/individual/G1-2401/paper-certificate",
    );
    expect(link.getAttribute("target")).toBe("_blank");
    // on a line of their own
    expect(link.parentElement!.childElementCount).toBe(1);
  });

  it("draws an updated certificate anew, also after a failed picture", async () => {
    const view = show(certified);
    await photos();
    fireEvent.error(screen.getByRole("img"));
    view.rerender(
      <ThemeProvider theme={createTheme()}>
        <IndividualDetail
          individual={{
            ...certified,
            current_certificate: {
              ...certified.current_certificate!,
              issued_at: "2026-06-01T10:00:00",
            },
          }}
          history={null}
        />
      </ThemeProvider>,
    );
    await photos();
    expect(pictures()).toEqual([
      "/api/v2/certificates/G1-2401/bild?v=2026-06-01T10%3A00%3A00",
    ]);
  });

  it("makes the photo beside the name no button until the photos are read", async () => {
    listPhotos.mockReturnValueOnce(new Promise(() => {}));
    show({ ...individual, has_photo: true } as Individual);
    await act(async () => {});
    expect(
      screen.queryByRole("button", { name: "Förstora bilden" }),
    ).toBeNull();
    expect(screen.getByRole("img", { name: "G1-2401" })).toBeTruthy();
  });

  it("shows the paper certificate's masked copy, and Visa intyget opens it", async () => {
    show(
      {
        ...individual,
        certificate: "8812",
        can_view_certificate: true,
      } as Individual,
      true,
    );
    await photos();
    expect(pictures()).toEqual([
      "/api/v2/individual/G1-2401/paper-certificate",
    ]);
    fireEvent.click(visa()!);
    expect(screen.getByRole("dialog", { name: "Intyg" })).toBeTruthy();
  });

  it("opens the photo in full size from the top of the page", async () => {
    listPhotos.mockResolvedValueOnce({
      ok: true,
      data: {
        photos: [
          {
            id: "p1",
            first: true,
            allowed: false,
            photographer: null,
            large: false,
            may_tick: false,
            may_untick: false,
          },
        ],
        individual_id: 1,
        may_edit: false,
        max: 8,
      },
    });
    show({ ...individual, has_photo: true } as Individual);
    await photos();
    fireEvent.click(
      screen.getAllByRole("button", { name: "Förstora bilden" })[0],
    );
    expect(screen.getByRole("dialog", { name: "Bild 1 av 1" })).toBeTruthy();
  });
});

describe("försäljningen och bilderna (#703)", () => {
  const PHOTOS = /följer med till den nya ägaren/;
  const ok = (count: number) => ({
    ok: true,
    data: {
      photos: Array.from({ length: count }, (_, i) => ({
        id: `p${i}`,
        first: i === 0,
        allowed: false,
        photographer: null,
        large: false,
        may_tick: false,
        may_untick: false,
      })),
      individual_id: 1,
      may_edit: false,
      max: 8,
    },
  });
  const usual = listPhotos.getMockImplementation()!;

  afterEach(() => {
    listPhotos.mockImplementation(usual);
    getGenebankHerds.mockImplementation(() => new Promise(() => {}));
    window.history.replaceState(null, "", "/");
  });

  async function sell() {
    search.value = "salj=1&till=G2&datum=2026-01-01&miljo=prod";
    getGenebankHerds.mockResolvedValue({
      success: true,
      herds: [{ herd: "G2", herd_name: "Grannen", is_active: true }],
    });
    updateIndividual.mockResolvedValue({ success: true });
    render(
      <LocalizationProvider dateAdapter={AdapterDateFns}>
        {ui({ ...individual, can_transfer: true, is_registered: true })}
      </LocalizationProvider>,
    );
    const dialog = screen.getByRole("dialog");
    await within(dialog).findByTestId("sell-summary");
    // the page's own call and the dialog's
    await waitFor(() => expect(listPhotos).toHaveBeenCalledTimes(2));
    await act(async () => {});
    return dialog;
  }

  it("visar antalet bilder som följer med", async () => {
    listPhotos.mockResolvedValue(ok(3));
    const dialog = await sell();
    expect(dialog.textContent).toContain(
      "Kaninens 3 bilder följer med till den nya ägaren, som får använda dem",
    );
  });

  it("säger inget om bilder vid en flytt till en egen besättning", async () => {
    user.value = { is_owner: ["G1", "G2"] };
    listPhotos.mockResolvedValue(ok(3));
    const dialog = await sell();
    expect(dialog.textContent).not.toMatch(PHOTOS);
  });

  it.each([
    ["svarar med fel", async () => ({ ...ok(0), ok: false })],
    ["kastar", () => Promise.reject(new Error("nät"))],
    [
      "gäller en annan kanin",
      async () => ({ ...ok(3), data: { ...ok(3).data, individual_id: 9 } }),
    ],
  ])(
    "säger inget och går att bekräfta när bildfrågan %s",
    async (_, answer) => {
      listPhotos.mockImplementation(answer);
      const dialog = await sell();
      expect(dialog.textContent).not.toMatch(PHOTOS);
      fireEvent.click(within(dialog).getByRole("checkbox"));
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Bekräfta försäljning" }),
      );
      await waitFor(() =>
        expect(updateIndividual).toHaveBeenCalledWith(
          "G1-2401",
          expect.objectContaining({ herd: "G2" }),
          "prod",
        ),
      );
    },
  );
});
