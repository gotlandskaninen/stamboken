import React from "react";
import { describe, it, expect, afterEach, vi } from "vitest";
import {
  render,
  screen,
  cleanup,
  fireEvent,
  waitFor,
  within,
  act,
} from "@testing-library/react";
import "@/i18n";
import { RegisterRabbitDialog } from "@/components/herd/RegisterRabbitDialog";
import {
  attachCertificatePhoto,
  chooseCertificatePhoto,
  PHOTO_ITEM_ID,
  tickAttestation,
  uploadedPhoto,
} from "./certificatePhoto";
import { clickInAct, confirmRenumber } from "./clickInAct";

const {
  registerIndividual,
  suggestIndividualNumber,
  askFirstLitter,
  checkIndividualNumber,
  getLitterNumber,
  changeLitterNumber,
  checkLitterOrder,
  renumberLitters,
} = vi.hoisted(() => ({
  registerIndividual: vi.fn(),
  suggestIndividualNumber: vi.fn(),
  // no question unless a test asks for it: clearAllMocks keeps the implementation
  askFirstLitter: vi.fn(async () => ({
    success: true,
    data: { ask: false, high: null as number | null },
  })),
  checkIndividualNumber: vi.fn(),
  getLitterNumber: vi.fn(),
  changeLitterNumber: vi.fn(),
  checkLitterOrder: vi.fn(),
  renumberLitters: vi.fn(),
}));

vi.mock(
  "@/components/register/PaperNumberBoxes",
  () => import("../paperNumberStub"),
);
vi.mock("@/app/(app)/stamboken/(dashboard)/min-besattning/actions", () => ({
  askFirstLitter,
  registerIndividual,
  suggestIndividualNumber,
  checkIndividualNumber,
  getLitterNumber,
  changeLitterNumber,
  checkLitterOrder,
  renumberLitters,
  getColors: vi.fn().mockResolvedValue(null),
  // the renumber explanation is asked for the litter number refusals (#484): nothing blocks here
  getRenumberExplanation: vi.fn(async () => ({
    success: true,
    data: { blocked: false },
  })),
  uploadCertificatePhoto: () => uploadedPhoto(),
}));
vi.mock("@/lib/mode-context", () => ({ useMode: () => "prod" }));
// The signed-in user: the herd's own by default, who may attest a digital certificate
const userNow = vi.hoisted(() => ({
  is_owner: ["G1"] as string[] | null,
  fullname: "Test Testsson" as string | null,
}));
vi.mock("@/lib/user-context", () => ({
  useUser: () => userNow,
  useOptionalUser: () => null, // the check page hint, as without a provider
}));

const parent = (number: string, name: string, sex: string) => ({
  number,
  name,
  sex,
  birth_date: null,
  status: "active",
  herd: "G1",
  color: null,
  has_photo: false,
  litter_size: null,
  litter_size6w: null,
  mother_number: null,
  mother_name: null,
  father_number: null,
  father_name: null,
});

// The parent pickers' search: one doe, one buck
vi.mock("@/redux/api/apiSlice", async () => {
  const actual = await vi.importActual("@/redux/api/apiSlice");
  return {
    ...actual,
    useFetchIndividualsQuery: ({ sex }: { sex: string }) => ({
      currentData: {
        items: [
          sex === "female"
            ? parent("G1-1911", "Saga", "female")
            : parent("G2-1711", "Storm", "male"),
        ],
      },
      isFetching: false,
    }),
  };
});

const suggestion = {
  suggested: "G1-2511",
  suggested_position: 1,
  used_positions: [],
  available_positions: [1, 2, 3, 4, 5, 6, 7, 8, 9],
  current_count: 0,
  max_count: 9,
  limited_by: "ceiling",
  can_register: true,
  certified_count: 0,
  certified_max_count: null,
  past_6w: true,
  can_issue_certificate: false,
  certificate_blocked_reason: "litter_size6w_required",
  breeding_id: null,
  litter_number: 1,
};

afterEach(() => {
  userNow.is_owner = ["G1"];
  userNow.fullname = "Test Testsson";
  cleanup();
  sessionStorage.clear();
  vi.clearAllMocks();
});

// the phone's Back: the event comes from outside React
const back = () =>
  act(() => {
    window.dispatchEvent(new PopStateEvent("popstate"));
  });

// The dialog's selects by their labels (a required label ends in " *")
const select = (name: "Kön" | "Intyg") =>
  screen.getByRole("combobox", { name: (n) => n.startsWith(name) });

// Digitalt is the default everywhere; the paper tests switch to Papper first
function choosePaper() {
  fireEvent.mouseDown(select("Intyg"));
  fireEvent.click(screen.getByRole("option", { name: /Papper/ }));
}

function pick(label: RegExp, option: RegExp) {
  const input = screen.getByRole("combobox", { name: label });
  fireEvent.keyDown(input, { key: "ArrowDown" });
  fireEvent.click(screen.getByRole("option", { name: option }));
}

describe("RegisterRabbitDialog without a litter (Lägg till kanin)", () => {
  it("offers a doe or a buck, not Okänt", () => {
    suggestIndividualNumber.mockResolvedValue({
      success: true,
      data: suggestion,
    });
    render(
      <RegisterRabbitDialog
        open
        onClose={() => {}}
        herdId="G1"
        genebankId={1}
      />,
    );
    fireEvent.keyDown(select("Kön"), { key: "ArrowDown" });
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([
      "Hona",
      "Hane",
    ]);
  });

  it("offers the digital certificate by the mother's herd, where the server puts the new litter, and keeps a paper choice", async () => {
    suggestIndividualNumber.mockResolvedValue({
      success: true,
      data: {
        ...suggestion,
        can_issue_certificate: true,
        certificate_blocked_reason: null,
      },
    });
    render(
      <RegisterRabbitDialog
        open
        onClose={() => {}}
        herdId="G9"
        genebankId={1}
      />,
    );
    // opened from G9, which is not the user's: paper until a mother says otherwise
    expect(select("Intyg").textContent).toBe("Papper");
    pick(/^Mor/, /Saga/); // in G1, the user's herd
    pick(/^Far/, /Storm/);
    const birth = screen
      .getByRole("group", { name: /Födelsedatum/ })
      .parentElement!.querySelector("input")!;
    fireEvent.change(birth, { target: { value: "2025-05-10" } });
    await waitFor(() => expect(suggestIndividualNumber).toHaveBeenCalled());
    // Digitalt opens up, and the paper choice stays until the user changes it
    expect(select("Intyg").textContent).toBe("Papper");
    fireEvent.mouseDown(select("Intyg"));
    await waitFor(() =>
      expect(
        screen
          .getByRole("option", { name: "Digitalt" })
          .getAttribute("aria-disabled"),
      ).toBeNull(),
    );
  }, 20000);

  it("asks for the litter, defaults to digital and sends no breeding_id", async () => {
    suggestIndividualNumber.mockResolvedValue({
      success: true,
      data: suggestion,
    });
    registerIndividual.mockResolvedValue({
      success: true,
      data: {
        individual: { number: "G1-2511", name: null },
        certificate: "100500",
        certificate_error: null,
      },
    });
    render(
      <RegisterRabbitDialog
        open
        onClose={() => {}}
        herdId="G1"
        genebankId={1}
      />,
    );

    expect(
      screen.getByRole("dialog", { name: "Lägg till kanin" }),
    ).toBeDefined();
    expect(screen.getByRole("group", { name: /Födelsedatum/ })).toBeDefined();
    expect(select("Intyg").textContent).toBe("Digitalt");

    pick(/^Mor/, /Saga/);
    pick(/^Far/, /Storm/);
    const birth = screen
      .getByRole("group", { name: /Födelsedatum/ })
      .parentElement!.querySelector("input")!;
    fireEvent.change(birth, { target: { value: "2025-05-10" } });

    await waitFor(() =>
      expect(suggestIndividualNumber).toHaveBeenCalledWith(
        {
          mother: "G1-1911",
          father: "G2-1711",
          birth_date: "2025-05-10",
        },
        undefined,
      ),
    );
    expect(
      await screen.findByRole("dialog", { name: "Registrera kanin — G1-2511" }),
    ).toBeDefined();

    fireEvent.change(screen.getByRole("spinbutton", { name: /Antal födda/ }), {
      target: { value: "5" },
    });
    fireEvent.change(
      screen.getByRole("spinbutton", { name: /Levande i kullen/ }),
      { target: { value: "4" } },
    );
    fireEvent.change(screen.getByRole("textbox", { name: /^Färg(\s*\*)?$/ }), {
      target: { value: "Viltgrå" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Registrera" }));

    await waitFor(() => expect(registerIndividual).toHaveBeenCalledOnce());
    const payload = registerIndividual.mock.calls[0][0];
    expect(payload).not.toHaveProperty("breeding_id");
    expect(payload.open_mating_id).toBeNull(); // the dialog named no mating
    expect(payload.without_photo_reason).toBeUndefined();
    expect(payload).toMatchObject({
      mother: "G1-1911",
      father: "G2-1711",
      birth_date: "2025-05-10",
      litter_size: 5,
      litter_size6w: 4,
      certificate_type: "digital",
    });
    const certificate = await screen.findByRole("link", { name: "Visa intyg" });
    expect(certificate.getAttribute("href")).toBe(
      "/api/v2/certificates/G1-2511",
    );
  }, 20000); // the full MUI dialog renders slowly under the parallel suite

  async function fillLitterAndSave() {
    render(
      <RegisterRabbitDialog
        open
        onClose={() => {}}
        herdId="G1"
        genebankId={1}
      />,
    );
    pick(/^Mor/, /Saga/);
    pick(/^Far/, /Storm/);
    const birth = screen
      .getByRole("group", { name: /Födelsedatum/ })
      .parentElement!.querySelector("input")!;
    fireEvent.change(birth, { target: { value: "2025-05-10" } });
    await screen.findByRole("dialog", { name: "Registrera kanin — G1-2511" });
    fireEvent.change(screen.getByRole("spinbutton", { name: /Antal födda/ }), {
      target: { value: "5" },
    });
    fireEvent.change(
      screen.getByRole("spinbutton", { name: /Levande i kullen/ }),
      { target: { value: "4" } },
    );
    fireEvent.change(screen.getByRole("textbox", { name: /^Färg(\s*\*)?$/ }), {
      target: { value: "Viltgrå" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Registrera" }));
    await waitFor(() => expect(registerIndividual).toHaveBeenCalledOnce());
  }
  const kitRow = (id: number, position: number) => ({
    id,
    position,
    row: position,
    label: null,
    observed_sex: null,
    observed_color: null,
    fate: "undecided",
  });

  it("sends the id of the row that holds the number as expected_row", async () => {
    suggestIndividualNumber.mockResolvedValue({
      success: true,
      data: { ...suggestion, rows: [kitRow(55, 1), kitRow(56, 2)] },
    });
    registerIndividual.mockResolvedValue({ success: false, error: "x" });
    await fillLitterAndSave();
    expect(registerIndividual.mock.calls[0][0].expected_row).toBe(55);
  }, 20000);

  it("sends expected_row 0 when no row holds the number, and also when there are no rows", async () => {
    suggestIndividualNumber.mockResolvedValue({
      success: true,
      data: { ...suggestion, rows: [kitRow(56, 2)] },
    });
    registerIndividual.mockResolvedValue({ success: false, error: "x" });
    await fillLitterAndSave();
    expect(registerIndividual.mock.calls[0][0].expected_row).toBe(0);
    cleanup();
    vi.clearAllMocks();
    suggestIndividualNumber.mockResolvedValue({
      success: true,
      data: suggestion,
    });
    registerIndividual.mockResolvedValue({ success: false, error: "x" });
    await fillLitterAndSave();
    expect(registerIndividual.mock.calls[0][0].expected_row).toBe(0);
  }, 30000);

  it("sends the number it showed for a digital certificate, and reloads on number_changed", async () => {
    suggestIndividualNumber.mockResolvedValue({
      success: true,
      data: suggestion,
    });
    registerIndividual.mockResolvedValue({
      success: false,
      error: "Numret har ändrats, det är nu G1-2512.",
      errorTitle: "number_changed",
      errorNumber: "G1-2512",
    });
    await fillLitterAndSave();
    expect(registerIndividual.mock.calls[0][0].expected_number).toBe("G1-2511");
    await screen.findByText(/Numret har ändrats/);
    expect(suggestIndividualNumber).toHaveBeenCalledTimes(2);
  }, 20000);

  it("shows the server's text on row_changed and reads the rows again", async () => {
    suggestIndividualNumber.mockResolvedValue({
      success: true,
      data: { ...suggestion, rows: [kitRow(55, 1)] },
    });
    registerIndividual.mockResolvedValue({
      success: false,
      error: "Kullistan har ändrats sedan formuläret öppnades.",
      errorTitle: "row_changed",
    });
    await fillLitterAndSave();
    await screen.findByText(/Kullistan har ändrats/);
    expect(suggestIndividualNumber).toHaveBeenCalledTimes(2);
  }, 20000);

  it("says before saving that an open mating gets the birth (#352)", async () => {
    suggestIndividualNumber.mockResolvedValue({
      success: true,
      data: { ...suggestion, open_mating: { id: 7, breed_date: "2025-04-05" } },
    });
    render(
      <RegisterRabbitDialog
        open
        onClose={() => {}}
        herdId="G1"
        genebankId={1}
      />,
    );
    expect(screen.getByText(/Kullen skapas automatiskt/)).toBeDefined();
    pick(/^Mor/, /Saga/);
    pick(/^Far/, /Storm/);
    const birth = screen
      .getByRole("group", { name: /Födelsedatum/ })
      .parentElement!.querySelector("input")!;
    fireEvent.change(birth, { target: { value: "2025-05-10" } });

    expect(
      await screen.findByText(/en parning från 5 april 2025 utan födsel/),
    ).toBeDefined();
    // no new mating 31 days before the birth is made then
    expect(screen.queryByText(/Kullen skapas automatiskt/)).toBeNull();
    registerIndividual.mockResolvedValue({
      success: false,
      error: "Parningen har ändrats sedan formuläret öppnades.",
      errorTitle: "mating_changed",
    });
    fireEvent.change(screen.getByRole("spinbutton", { name: /Antal födda/ }), {
      target: { value: "5" },
    });
    fireEvent.change(
      screen.getByRole("spinbutton", { name: /Levande i kullen/ }),
      { target: { value: "4" } },
    );
    fireEvent.change(screen.getByRole("textbox", { name: /^Färg(\s*\*)?$/ }), {
      target: { value: "Viltgrå" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Registrera födsel och kanin" }),
    );
    await waitFor(() => expect(registerIndividual).toHaveBeenCalledOnce());
    expect(registerIndividual.mock.calls[0][0].open_mating_id).toBe(7);
    // the API found another mating: the dialog asks for the current one before showing why
    await screen.findByText(/Parningen har ändrats/);
    expect(suggestIndividualNumber).toHaveBeenCalledTimes(2);
  }, 20000);

  it("names the open mating on a number conflict too (#352)", async () => {
    suggestIndividualNumber.mockResolvedValue({
      success: false,
      error: "Kullen är född före en kull som redan har kullnummer det året.",
      errorTitle: "litter_order_conflict",
      errorStatus: 409,
      openMating: { id: 7, breed_date: "2025-04-05" },
    });
    render(
      <RegisterRabbitDialog
        open
        onClose={() => {}}
        herdId="G1"
        genebankId={1}
      />,
    );
    pick(/^Mor/, /Saga/);
    pick(/^Far/, /Storm/);
    const birth = screen
      .getByRole("group", { name: /Födelsedatum/ })
      .parentElement!.querySelector("input")!;
    fireEvent.change(birth, { target: { value: "2025-05-10" } });
    expect(
      await screen.findByText(/en parning från 5 april 2025 utan födsel/),
    ).toBeDefined();
  }, 20000);

  it("drops the last answer's mating while the next one is fetched", async () => {
    let answer!: (value: unknown) => void;
    suggestIndividualNumber
      .mockResolvedValueOnce({
        success: true,
        data: {
          ...suggestion,
          open_mating: { id: 7, breed_date: "2025-04-05" },
        },
      })
      .mockImplementationOnce(
        () => new Promise((resolve) => (answer = resolve)),
      );
    render(
      <RegisterRabbitDialog
        open
        onClose={() => {}}
        herdId="G1"
        genebankId={1}
      />,
    );
    pick(/^Mor/, /Saga/);
    pick(/^Far/, /Storm/);
    const birth = screen
      .getByRole("group", { name: /Födelsedatum/ })
      .parentElement!.querySelector("input")!;
    fireEvent.change(birth, { target: { value: "2025-05-10" } });
    await screen.findByText(/en parning från 5 april 2025/);

    fireEvent.change(birth, { target: { value: "2025-06-20" } });
    try {
      await waitFor(() =>
        expect(screen.queryByText(/en parning från/)).toBeNull(),
      );
      expect(
        screen.queryByRole("button", { name: "Registrera födsel och kanin" }),
      ).toBeNull();
    } finally {
      answer({ success: true, data: suggestion }); // settle it, so no later test waits on it
    }
  }, 20000);

  it("asks whether it is the year's first litter, and registers with the chosen number (#513)", async () => {
    const answers = (suggested: string, litter_number: number) => ({
      success: true,
      data: {
        ...suggestion,
        suggested,
        litter_number,
        litter_number_pending: true,
      },
    });
    suggestIndividualNumber.mockImplementation(async (_litter, chosen = 1) =>
      answers(`G1-25${chosen}1`, chosen),
    );
    askFirstLitter.mockResolvedValue({
      success: true,
      data: { ask: true, high: null },
    });
    registerIndividual.mockImplementation(async () => {
      askFirstLitter.mockResolvedValue({
        success: true,
        data: { ask: false, high: null },
      });
      return {
        success: false,
        error: "Årets kullnummer har ändrats sedan du valde.",
        errorTitle: "litter_numbers_changed",
      };
    });
    try {
      render(
        <RegisterRabbitDialog
          open
          onClose={() => {}}
          herdId="G1"
          genebankId={1}
        />,
      );
      pick(/^Mor/, /Saga/);
      pick(/^Far/, /Storm/);
      fireEvent.change(
        screen
          .getByRole("group", { name: /Födelsedatum/ })
          .parentElement!.querySelector("input")!,
        { target: { value: "2025-08-10" } },
      );
      fireEvent.change(
        screen.getByRole("spinbutton", { name: /Antal födda/ }),
        { target: { value: "5" } },
      );
      fireEvent.change(
        screen.getByRole("spinbutton", { name: /Levande i kullen/ }),
        { target: { value: "4" } },
      );
      await screen.findByRole("radio", {
        name: "Nej, det finns tidigare kullar",
      });
      fireEvent.change(
        screen.getByRole("textbox", { name: /^Färg(\s*\*)?$/ }),
        { target: { value: "Viltgrå" } },
      );
      await waitFor(() => expect(suggestIndividualNumber).toHaveBeenCalled());
      const save = screen.getByRole<HTMLButtonElement>("button", {
        name: "Registrera",
      });
      // the number follows the answer: none is shown, and nothing is saved, before it
      expect(screen.queryByText("G1-2511")).toBeNull();
      expect(save.disabled).toBe(true);

      // a paper says its own number
      choosePaper();
      expect(screen.queryByText("Är det årets första kull?")).toBeNull();
      fireEvent.mouseDown(select("Intyg"));
      fireEvent.click(screen.getByRole("option", { name: "Digitalt" }));

      fireEvent.click(await screen.findByRole("radio", { name: /^Nej/ }));
      const which = () =>
        screen.getByRole("textbox", {
          name: /^Vilken kull i ordningen är det\?/,
        });
      fireEvent.change(which(), { target: { value: "2" } });
      await screen.findByText("G1-2521");
      // the last digit picked by the tattoo stays when the answer is corrected
      fireEvent.click(screen.getByRole("button", { name: "Lås upp" }));
      fireEvent.click(
        await screen.findByRole("button", { name: "Ja, lås upp" }),
      );
      fireEvent.mouseDown(
        await screen.findByRole("combobox", { name: "Välj position" }),
      );
      fireEvent.click(screen.getByRole("option", { name: "5" }));
      fireEvent.change(which(), { target: { value: "3" } });
      await screen.findByText("G1-253");
      await waitFor(() => expect(save.disabled).toBe(false));
      fireEvent.click(save);
      await waitFor(() => expect(registerIndividual).toHaveBeenCalledTimes(1));
      expect(registerIndividual.mock.calls[0][0]).toMatchObject({
        certificate_type: "digital",
        litter_number: 3,
        position: 5,
        expected_number: "G1-2535",
      });
      // refused: whether to ask is read again, and the reason stays in view
      await waitFor(() =>
        expect(screen.queryByRole("radio", { name: /^Nej/ })).toBeNull(),
      );
      await screen.findByText("G1-251");
      expect(
        screen.getByText("Årets kullnummer har ändrats sedan du valde."),
      ).toBeDefined();
      fireEvent.change(
        screen
          .getByRole("group", { name: /Födelsedatum/ })
          .parentElement!.querySelector("input")!,
        { target: { value: "2025-08-11" } },
      );
      await waitFor(() =>
        expect(
          screen.queryByText("Årets kullnummer har ändrats sedan du valde."),
        ).toBeNull(),
      );
    } finally {
      askFirstLitter.mockResolvedValue({
        success: true,
        data: { ask: false, high: null },
      });
      suggestIndividualNumber.mockReset();
    }
  }, 20000);

  it("sends the reason of Registrera utan foto with the registration (#334)", async () => {
    suggestIndividualNumber.mockResolvedValue({
      success: true,
      data: suggestion,
    });
    registerIndividual.mockResolvedValue({
      success: true,
      data: {
        individual: { number: "G1-2511", name: null },
        certificate: "100500",
        certificate_error: null,
      },
    });
    render(
      <RegisterRabbitDialog
        open
        onClose={() => {}}
        herdId="G1"
        genebankId={1}
        withoutPhotoReason="Pappret finns inte kvar"
      />,
    );

    expect(
      screen.getByRole("dialog", { name: "Lägg till kanin" }),
    ).toBeDefined();
    expect(screen.getByRole("group", { name: /Födelsedatum/ })).toBeDefined();
    expect(select("Intyg").textContent).toBe("Digitalt");

    pick(/^Mor/, /Saga/);
    pick(/^Far/, /Storm/);
    const birth = screen
      .getByRole("group", { name: /Födelsedatum/ })
      .parentElement!.querySelector("input")!;
    fireEvent.change(birth, { target: { value: "2025-05-10" } });

    await waitFor(() =>
      expect(suggestIndividualNumber).toHaveBeenCalledWith(
        {
          mother: "G1-1911",
          father: "G2-1711",
          birth_date: "2025-05-10",
        },
        undefined,
      ),
    );
    expect(
      await screen.findByRole("dialog", { name: "Registrera kanin — G1-2511" }),
    ).toBeDefined();

    fireEvent.change(screen.getByRole("spinbutton", { name: /Antal födda/ }), {
      target: { value: "5" },
    });
    fireEvent.change(
      screen.getByRole("spinbutton", { name: /Levande i kullen/ }),
      { target: { value: "4" } },
    );
    fireEvent.change(screen.getByRole("textbox", { name: /^Färg(\s*\*)?$/ }), {
      target: { value: "Viltgrå" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Registrera" }));

    await waitFor(() => expect(registerIndividual).toHaveBeenCalledOnce());
    const payload = registerIndividual.mock.calls[0][0];
    expect(payload).not.toHaveProperty("breeding_id");
    expect(payload.without_photo_reason).toBe("Pappret finns inte kvar");
    expect(payload).toMatchObject({
      mother: "G1-1911",
      father: "G2-1711",
      birth_date: "2025-05-10",
      litter_size: 5,
      litter_size6w: 4,
      certificate_type: "digital",
    });
    const certificate = await screen.findByRole("link", { name: "Visa intyg" });
    expect(certificate.getAttribute("href")).toBe(
      "/api/v2/certificates/G1-2511",
    );
  }, 20000); // the full MUI dialog renders slowly under the parallel suite

  it("reaches the conflict when the new litter is born before a numbered one", async () => {
    // No number to suggest (409 litter_order_conflict); the paper's dry run says why
    suggestIndividualNumber.mockResolvedValue({
      success: false,
      error: "Kullen är född före en kull som redan har kullnummer det året.",
      errorTitle: "litter_order_conflict",
      errorStatus: 409,
    });
    const litterOrder = {
      stamboken_number: null,
      paper_number: "G1-2511",
      status: "conflict",
      conflicts: [
        {
          kind: "litter_order",
          paper: "1",
          stamboken: null,
          holder: {
            number: "G1-2511",
            herd: "G1",
            breeding_id: 3,
            litter_number: 1,
            litter: "född 2025-08-01",
          },
        },
      ],
      choices: ["paper_is_right"],
      actions: [
        {
          kind: "litter_order",
          text: "Kullen är född före kull 1 som redan har nummer.",
          self_service: "/stamboken/min-besattning?herd=G1&tab=breeding",
          manager_message:
            "Pappersintyget säger G1-2511, Stamboken ger inget nummer.",
        },
      ],
    };
    checkIndividualNumber.mockResolvedValue({
      success: true,
      data: litterOrder,
    });
    registerIndividual.mockResolvedValue({
      success: false,
      error: "Individnumret på pappersintyget stämmer inte med Stambokens.",
      numberCheck: litterOrder,
    });
    render(
      <RegisterRabbitDialog
        open
        onClose={() => {}}
        herdId="G1"
        genebankId={1}
      />,
    );
    pick(/^Mor/, /Saga/);
    pick(/^Far/, /Storm/);
    const birth = screen
      .getByRole("group", { name: /Födelsedatum/ })
      .parentElement!.querySelector("input")!;
    fireEvent.change(birth, { target: { value: "2025-05-10" } });
    await waitFor(() => expect(suggestIndividualNumber).toHaveBeenCalled());
    fireEvent.change(screen.getByRole("spinbutton", { name: /Antal födda/ }), {
      target: { value: "5" },
    });
    fireEvent.change(
      screen.getByRole("spinbutton", { name: /Levande i kullen/ }),
      { target: { value: "4" } },
    );
    fireEvent.change(screen.getByRole("textbox", { name: /^Färg(\s*\*)?$/ }), {
      target: { value: "Viltgrå" },
    });
    fireEvent.mouseDown(select("Intyg"));
    fireEvent.click(
      within(screen.getByRole("listbox")).getByRole("option", {
        name: /Papper/,
      }),
    );
    await attachCertificatePhoto();
    fireEvent.change(screen.getByRole("textbox", { name: /^Intygsnummer/ }), {
      target: { value: "P-77" },
    });
    fireEvent.change(
      screen.getByRole("textbox", { name: /^Individnummer på pappret/ }),
      { target: { value: "G1-2511" } },
    );
    await waitFor(() => expect(checkIndividualNumber).toHaveBeenCalled());
    const save = screen.getByRole("button", { name: "Registrera" });
    await waitFor(() =>
      expect((save as HTMLButtonElement).disabled).toBe(false),
    );
    fireEvent.click(save);
    const conflict = await screen.findByRole("dialog", {
      name: "Individnumret på pappret stämmer inte med Stamboken",
    });
    expect(
      within(conflict).queryByRole("button", { name: "Pappret rättas" }),
    ).toBeNull();
    expect(
      within(conflict).getByRole("button", { name: "Pappret stämmer" }),
    ).toBeDefined();

    // Back, and Digitalt instead: Registrera stays off, and the form says why
    const why =
      "Kullen är född före en kull som redan har kullnummer det året.";
    const goBack = within(conflict).getByRole<HTMLButtonElement>("button", {
      name: "Tillbaka",
    });
    await waitFor(() => expect(goBack.disabled).toBe(false));
    fireEvent.click(goBack);
    expect(screen.queryByText(why)).toBeNull();
    fireEvent.mouseDown(select("Intyg"));
    fireEvent.click(screen.getByRole("option", { name: "Digitalt" }));
    expect(screen.getByText(why)).toBeDefined();
    const register = screen.getByRole<HTMLButtonElement>("button", {
      name: "Registrera",
    });
    expect(register.disabled).toBe(true);

    // On paper it is open again, but not while another date's answer is awaited
    choosePaper();
    expect(register.disabled).toBe(false);
    suggestIndividualNumber.mockReturnValueOnce(new Promise(() => {}));
    fireEvent.change(birth, { target: { value: "2025-06-10" } });
    await waitFor(() => expect(register.disabled).toBe(true));
  }, 20000);

  it("defaults to Digitalt from a litter, and Digitalt and Papper can both be chosen", async () => {
    suggestIndividualNumber.mockResolvedValue({
      success: true,
      data: {
        ...suggestion,
        breeding_id: 4,
        can_issue_certificate: true,
        certificate_blocked_reason: null,
      },
    });
    render(
      <RegisterRabbitDialog
        open
        onClose={() => {}}
        herdId="G1"
        breeding={{ id: 4, birth_date: "2025-05-10", litter_number: 1 }}
      />,
    );
    await waitFor(() =>
      expect(suggestIndividualNumber).toHaveBeenCalledWith(4, undefined),
    );
    expect(screen.queryByRole("combobox", { name: /^Mor/ })).toBeNull();
    fireEvent.mouseDown(select("Intyg"));
    const options = within(screen.getByRole("listbox"));
    for (const name of [/Digitalt/, /Papper/])
      expect(
        options.getByRole("option", { name }).getAttribute("aria-disabled"),
      ).toBeNull();
    expect(screen.queryByText(/Kommer när digitala intyg/)).toBeNull();
  });

  it("unlocks the litter number of a digital registration, and reads the new number after (#490)", async () => {
    suggestIndividualNumber.mockResolvedValue({
      success: true,
      data: {
        ...suggestion,
        breeding_id: 4,
        can_issue_certificate: true,
        certificate_blocked_reason: null,
      },
    });
    getLitterNumber.mockResolvedValue({
      success: true,
      data: {
        litter_number: 1,
        low: 1,
        high: null,
        registered: 0,
        renumbered: 0,
        may_change: true,
      },
    });
    changeLitterNumber.mockResolvedValue({
      success: true,
      data: { litter_number: 3 },
    });
    render(
      <RegisterRabbitDialog
        open
        onClose={() => {}}
        herdId="G1"
        breeding={{ id: 4, birth_date: "2025-05-10", litter_number: 1 }}
      />,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Lås upp kullnumret" }),
    );
    const unlock = within(
      await screen.findByRole("dialog", { name: "Lås upp kullnumret?" }),
    );
    fireEvent.change(await unlock.findByLabelText("Kullnummer"), {
      target: { value: "3" },
    });
    expect(screen.getByText("Kaninen får numret G1-2531.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Ändra kullnumret" }));
    await waitFor(() =>
      expect(suggestIndividualNumber).toHaveBeenCalledTimes(2),
    );
    expect(changeLitterNumber).toHaveBeenCalledWith(4, 3, "prod", 0);
    expect(screen.queryByText("Lås upp kullnumret?")).toBeNull();
    // MUI shows the form to screen readers again in an effect after the inner dialog is gone (#641)
    await waitFor(() => select("Intyg"));
    // on paper too: the genebank manager registers on paper in a member's herd
    choosePaper();
    expect(
      await screen.findByRole("button", { name: "Lås upp kullnumret" }),
    ).toBeTruthy();
  });

  // A renumber can take the position the user chose: the registration then waits for the user, who sees the new number
  describe("when the renumber took the position the user chose", () => {
    const renumberAway = async (
      moved: boolean,
      readFails = false,
      firstLitter = false,
    ) => {
      const base = {
        ...suggestion,
        breeding_id: 4,
        can_issue_certificate: true,
        certificate_blocked_reason: null,
      };
      suggestIndividualNumber.mockResolvedValueOnce({
        success: true,
        data: base,
      });
      // the first-litter answer reads the suggestion once more before the renumber
      if (firstLitter)
        suggestIndividualNumber.mockResolvedValueOnce({
          success: true,
          data: base,
        });
      suggestIndividualNumber.mockResolvedValue(
        readFails
          ? { success: false, error: "x" }
          : {
              success: true,
              data: {
                ...base,
                suggested: "G1-2522",
                suggested_position: 2,
                used_positions: [1, 3, 4, 5, 6, 7, 8, 9],
                available_positions: [2],
                litter_number: 2,
              },
            },
      );
      registerIndividual
        .mockResolvedValueOnce({
          success: false,
          error: "x",
          errorTitle: "litter_order_conflict",
        })
        .mockResolvedValue({
          success: true,
          data: {
            individual: {
              number: readFails ? "G1-2527" : "G1-2522",
              name: null,
            },
            certificate: "100500",
            certificate_error: null,
          },
        });
      const rabbits = moved
        ? [
            {
              number: "G1-2531",
              new_number: "G1-2521",
              digital: true,
              paper: false,
              sold: false,
            },
          ]
        : [];
      checkLitterOrder.mockResolvedValue({
        success: true,
        data: {
          consistent: false,
          may_renumber: true,
          conflicts: [
            {
              breeding_id: 4,
              current_litter_number: 3,
              suggested_litter_number: 2,
              birth_date: "2025-05-01",
              rabbits,
            },
          ],
          digest: "d1",
        },
      });
      renumberLitters.mockResolvedValue({
        success: true,
        data: { changes: [] },
      });
      if (firstLitter)
        askFirstLitter.mockResolvedValue({
          success: true,
          data: { ask: true, high: 2 },
        });
      render(
        <RegisterRabbitDialog
          open
          onClose={() => {}}
          herdId="G1"
          breeding={{
            id: 4,
            birth_date: "2025-05-10",
            litter_number: firstLitter ? null : 1,
            litter_size: 5,
            litter_size6w: 4,
          }}
        />,
      );
      if (firstLitter)
        fireEvent.click(await screen.findByRole("radio", { name: /^Nej/ }));
      fireEvent.click(await screen.findByRole("button", { name: "Lås upp" }));
      fireEvent.click(
        await screen.findByRole("button", { name: "Ja, lås upp" }),
      );
      fireEvent.mouseDown(
        await screen.findByRole("combobox", { name: "Välj position" }),
      );
      fireEvent.click(screen.getByRole("option", { name: "7" }));
      fireEvent.keyDown(select("Kön"), { key: "ArrowDown" });
      fireEvent.click(screen.getByRole("option", { name: "Hona" }));
      fireEvent.change(
        screen.getByRole("textbox", { name: /^Färg(\s*\*)?$/ }),
        { target: { value: "Viltgrå" } },
      );
      const save = screen.getByRole("button", { name: "Registrera" });
      await waitFor(() => expect(save.hasAttribute("disabled")).toBe(false));
      fireEvent.click(save);
      const confirm = await screen.findByRole("button", {
        name: "Ja, numrera om och registrera",
      });
      await act(async () => {
        fireEvent.click(confirm);
      });
    };
    const waitsForTheUser = async () => {
      expect(
        await screen.findByText(
          "Kullarna är omnumrerade, och platsen du valde i kullen är inte längre ledig. Kontrollera numret och registrera igen.",
        ),
      ).toBeTruthy();
      expect(await screen.findByText("G1-2522")).toBeTruthy();
      expect(registerIndividual).toHaveBeenCalledTimes(1);
      // the next Registrera sends the number shown, without the position that is gone
      const again = screen.getByRole("button", { name: "Registrera" });
      await act(async () => {
        fireEvent.click(again);
      });
      await waitFor(() => expect(registerIndividual).toHaveBeenCalledTimes(2));
      expect(registerIndividual.mock.calls[1][0]).toMatchObject({
        expected_number: "G1-2522",
      });
      expect(registerIndividual.mock.calls[1][0].position).toBeUndefined();
      expect(
        await screen.findByText("Kanin registrerad som G1-2522"),
      ).toBeTruthy();
    };

    it("when nothing else moved", async () => {
      await renumberAway(false);
      await waitsForTheUser();
    }, 20000);

    it("but not when the new suggestion could not be read: the position is still the user's", async () => {
      await renumberAway(false, true);
      await waitFor(() => expect(registerIndividual).toHaveBeenCalledTimes(2));
      expect(registerIndividual.mock.calls[1][0]).toMatchObject({
        position: 7,
      });
      expect(
        screen.queryByText(/platsen du valde i kullen är inte längre ledig/),
      ).toBeNull();
    }, 20000);

    // the renumber numbers the litter, so the year's first-litter question is read again, and the read the
    // renumber awaits gives way to a newer one, which moves the position while the list of moved rabbits is shown
    it("after the list of rabbits that moved, when the litter had no number (#513)", async () => {
      try {
        await renumberAway(true, false, true);
        expect(
          await screen.findByText("G1-2531 blir G1-2521 (digitalt intyg)"),
        ).toBeTruthy();
        await waitFor(() =>
          expect(suggestIndividualNumber.mock.calls.length).toBeGreaterThan(2),
        );
        await act(async () => {
          fireEvent.click(screen.getByRole("button", { name: "Klar" }));
        });
        await waitsForTheUser();
      } finally {
        askFirstLitter.mockResolvedValue({
          success: true,
          data: { ask: false, high: null },
        });
      }
    }, 20000);

    it("but not on Klar when the new suggestion could not be read either", async () => {
      await renumberAway(true, true);
      expect(
        await screen.findByText("G1-2531 blir G1-2521 (digitalt intyg)"),
      ).toBeTruthy();
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Klar" }));
      });
      expect(registerIndividual).toHaveBeenCalledTimes(2);
      expect(registerIndividual.mock.calls[1][0]).toMatchObject({
        position: 7,
        expected_number: "G1-2527",
      });
    }, 20000);

    it("after the list of rabbits that moved, on Klar", async () => {
      await renumberAway(true);
      expect(
        await screen.findByText("G1-2531 blir G1-2521 (digitalt intyg)"),
      ).toBeTruthy();
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Klar" }));
      });
      await waitsForTheUser();
    }, 20000);
  });

  it("keeps the position the user chose through a renumber that moved registered rabbits (#490)", async () => {
    suggestIndividualNumber.mockResolvedValue({
      success: true,
      data: {
        ...suggestion,
        breeding_id: 4,
        can_issue_certificate: true,
        certificate_blocked_reason: null,
      },
    });
    registerIndividual.mockResolvedValue({
      success: false,
      error: "x",
      errorTitle: "litter_order_conflict",
    });
    checkLitterOrder.mockResolvedValue({
      success: true,
      data: {
        consistent: false,
        may_renumber: true,
        conflicts: [
          {
            breeding_id: 4,
            current_litter_number: 3,
            suggested_litter_number: 2,
            birth_date: "2025-05-01",
            rabbits: [
              {
                number: "G1-2531",
                new_number: "G1-2521",
                digital: true,
                paper: false,
                sold: false,
              },
            ],
          },
        ],
        digest: "d1",
      },
    });
    renumberLitters.mockResolvedValue({ success: true, data: { changes: [] } });
    render(
      <RegisterRabbitDialog
        open
        onClose={() => {}}
        herdId="G1"
        breeding={{
          id: 4,
          birth_date: "2025-05-10",
          litter_number: 1,
          litter_size: 5,
          litter_size6w: 4,
        }}
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Lås upp" }));
    fireEvent.click(await screen.findByRole("button", { name: "Ja, lås upp" }));
    fireEvent.mouseDown(
      await screen.findByRole("combobox", { name: "Välj position" }),
    );
    fireEvent.click(screen.getByRole("option", { name: "7" }));
    fireEvent.keyDown(select("Kön"), { key: "ArrowDown" });
    fireEvent.click(screen.getByRole("option", { name: "Hona" }));
    fireEvent.change(screen.getByRole("textbox", { name: /^Färg(\s*\*)?$/ }), {
      target: { value: "Viltgrå" },
    });
    await waitFor(() =>
      expect(
        screen
          .getByRole("button", { name: "Registrera" })
          .hasAttribute("disabled"),
      ).toBe(false),
    );
    fireEvent.click(screen.getByRole("button", { name: "Registrera" }));
    await confirmRenumber();
    expect(
      await screen.findByText("G1-2531 blir G1-2521 (digitalt intyg)"),
    ).toBeTruthy();
    await waitFor(() =>
      expect(suggestIndividualNumber).toHaveBeenCalledTimes(2),
    );
    fireEvent.click(screen.getByRole("button", { name: "Klar" }));
    await waitFor(() => expect(registerIndividual).toHaveBeenCalledTimes(2));
    expect(registerIndividual.mock.calls[1][0]).toMatchObject({ position: 7 });
  }, 20000);

  it("leaves the answer out when the renumber gave the litter its number (#513)", async () => {
    suggestIndividualNumber.mockResolvedValue({
      success: true,
      data: {
        ...suggestion,
        breeding_id: 4,
        can_issue_certificate: true,
        certificate_blocked_reason: null,
      },
    });
    askFirstLitter.mockResolvedValue({
      success: true,
      data: { ask: true, high: 2 },
    });
    registerIndividual
      .mockResolvedValueOnce({
        success: false,
        error: "x",
        errorTitle: "litter_order_conflict",
      })
      .mockResolvedValueOnce({
        success: true,
        data: {
          individual: { number: "G1-2511", name: null },
          certificate: "100500",
          certificate_error: null,
        },
      });
    const conflict = (
      breeding_id: number,
      from: number | null,
      to: number,
    ) => ({
      breeding_id,
      current_litter_number: from,
      suggested_litter_number: to,
      birth_date: "2025-05-01",
      rabbits: [],
    });
    checkLitterOrder.mockResolvedValue({
      success: true,
      data: {
        consistent: false,
        may_renumber: true,
        conflicts: [conflict(4, null, 1), conflict(5, 5, 2)],
        digest: "d1",
      },
    });
    renumberLitters.mockResolvedValue({ success: true, data: { changes: [] } });
    render(
      <RegisterRabbitDialog
        open
        onClose={() => {}}
        herdId="G1"
        breeding={{
          id: 4,
          birth_date: "2025-05-10",
          litter_number: null,
          litter_size: 5,
          litter_size6w: 4,
        }}
      />,
    );
    fireEvent.click(await screen.findByRole("radio", { name: /^Nej/ }));
    fireEvent.keyDown(select("Kön"), { key: "ArrowDown" });
    fireEvent.click(screen.getByRole("option", { name: "Hona" }));
    fireEvent.change(screen.getByRole("textbox", { name: /^Färg(\s*\*)?$/ }), {
      target: { value: "Viltgrå" },
    });
    const save = screen.getByRole("button", { name: "Registrera" });
    await waitFor(() => expect(save.hasAttribute("disabled")).toBe(false));
    fireEvent.click(save);
    await confirmRenumber();
    await screen.findByText(/Kanin registrerad som G1-2511/);
    const sent = registerIndividual.mock.calls.map((c) => c[0].litter_number);
    expect(sent).toEqual([2, undefined]);
    askFirstLitter.mockResolvedValue({
      success: true,
      data: { ask: false, high: null },
    });
  }, 20000);

  it("sends the answer again when someone else put the year in order (#513)", async () => {
    suggestIndividualNumber.mockResolvedValue({
      success: true,
      data: {
        ...suggestion,
        breeding_id: 4,
        can_issue_certificate: true,
        certificate_blocked_reason: null,
      },
    });
    askFirstLitter.mockResolvedValue({
      success: true,
      data: { ask: true, high: 2 },
    });
    registerIndividual
      .mockResolvedValueOnce({
        success: false,
        error: "x",
        errorTitle: "litter_order_conflict",
      })
      .mockResolvedValueOnce({
        success: true,
        data: {
          individual: { number: "G1-2511", name: null },
          certificate: "100500",
          certificate_error: null,
        },
      });
    const conflict = (
      breeding_id: number,
      from: number | null,
      to: number,
    ) => ({
      breeding_id,
      current_litter_number: from,
      suggested_litter_number: to,
      birth_date: "2025-05-01",
      rabbits: [],
    });
    checkLitterOrder.mockResolvedValue({
      success: true,
      data: {
        consistent: false,
        may_renumber: true,
        conflicts: [conflict(4, null, 1), conflict(5, 5, 2)],
        digest: "d1",
      },
    });
    renumberLitters.mockImplementation(async () => {
      checkLitterOrder.mockResolvedValue({
        success: true,
        data: { consistent: true, conflicts: [], digest: "d2" },
      });
      return { success: false, error: "x", errorTitle: "renumber_changed" };
    });
    render(
      <RegisterRabbitDialog
        open
        onClose={() => {}}
        herdId="G1"
        breeding={{
          id: 4,
          birth_date: "2025-05-10",
          litter_number: null,
          litter_size: 5,
          litter_size6w: 4,
        }}
      />,
    );
    fireEvent.click(await screen.findByRole("radio", { name: /^Nej/ }));
    fireEvent.keyDown(select("Kön"), { key: "ArrowDown" });
    fireEvent.click(screen.getByRole("option", { name: "Hona" }));
    fireEvent.change(screen.getByRole("textbox", { name: /^Färg(\s*\*)?$/ }), {
      target: { value: "Viltgrå" },
    });
    const save = screen.getByRole("button", { name: "Registrera" });
    await waitFor(() => expect(save.hasAttribute("disabled")).toBe(false));
    fireEvent.click(save);
    await confirmRenumber();
    await screen.findByText(/Kanin registrerad som G1-2511/);
    const sent = registerIndividual.mock.calls.map((c) => c[0].litter_number);
    expect(sent).toEqual([2, 2]);
    askFirstLitter.mockResolvedValue({
      success: true,
      data: { ask: false, high: null },
    });
  }, 20000);

  it("sends a registration_key with the registration", async () => {
    suggestIndividualNumber.mockResolvedValue({
      success: true,
      data: { ...suggestion, breeding_id: 4, can_issue_certificate: true },
    });
    registerIndividual.mockResolvedValue({ success: false, error: "x" });
    render(
      <RegisterRabbitDialog
        open
        onClose={() => {}}
        herdId="G1"
        breeding={{ id: 4, litter_size: 5, litter_size6w: 4 }}
      />,
    );
    await waitFor(() => expect(suggestIndividualNumber).toHaveBeenCalled());
    fireEvent.change(screen.getByRole("textbox", { name: /^Färg(\s*\*)?$/ }), {
      target: { value: "Viltgrå" },
    });
    const save = screen.getByRole("button", { name: "Registrera" });
    await waitFor(() =>
      expect((save as HTMLButtonElement).disabled).toBe(false),
    );
    fireEvent.click(save);
    await waitFor(() => expect(registerIndividual).toHaveBeenCalledOnce());
    expect(registerIndividual.mock.calls[0][0].registration_key).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-/,
    );
  }, 20000);
});

describe("RegisterRabbitDialog with a pending registration key", () => {
  const litter = {
    id: 4,
    mother: "G1-1911",
    birth_date: "2025-05-10",
    litter_size: 5,
    litter_size6w: 4,
  };
  const KEY = "11111111-1111-4111-8111-111111111111";
  const renderFull = () => {
    suggestIndividualNumber.mockResolvedValue({
      success: true,
      data: {
        ...suggestion,
        breeding_id: 4,
        can_register: false,
        limited_by: "litter_size",
        can_issue_certificate: true,
      },
    });
    render(
      <RegisterRabbitDialog
        open
        onClose={() => {}}
        herdId="G1"
        breeding={litter}
      />,
    );
  };
  const typeColour = async () => {
    await waitFor(() => expect(suggestIndividualNumber).toHaveBeenCalled());
    fireEvent.change(screen.getByRole("textbox", { name: /^Färg(\s*\*)?$/ }), {
      target: { value: "Viltgrå" },
    });
  };

  it("keeps Registrera enabled on a litter that looks full, and resends the key", async () => {
    sessionStorage.setItem("registration-key:prod:G1:G1-1911:2025-05-10", KEY);
    registerIndividual.mockResolvedValue({ success: false, error: "x" });
    renderFull();
    await typeColour();
    const save = screen.getByRole("button", { name: "Registrera" });
    await waitFor(() =>
      expect((save as HTMLButtonElement).disabled).toBe(false),
    );
    fireEvent.click(save);
    await waitFor(() => expect(registerIndividual).toHaveBeenCalledOnce());
    expect(registerIndividual.mock.calls[0][0].registration_key).toBe(KEY);
  }, 20000);

  it("resends a paper registration without asking for the photo again: the server answers with the rabbit it made", async () => {
    sessionStorage.setItem("registration-key:prod:G1:G1-1911:2025-05-10", KEY);
    registerIndividual.mockResolvedValue({ success: false, error: "x" });
    renderFull();
    await typeColour();
    choosePaper();
    fireEvent.change(screen.getByRole("textbox", { name: /^Intygsnummer/ }), {
      target: { value: "P-77" },
    });
    fireEvent.change(
      screen.getByRole("textbox", { name: /^Individnummer på pappret/ }),
      { target: { value: "G1-2521" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Registrera" }));
    await waitFor(() => expect(registerIndividual).toHaveBeenCalledOnce());
    const sent = registerIndividual.mock.calls[0][0];
    expect(sent.registration_key).toBe(KEY);
    expect(sent.certificate_type).toBe("paper");
    expect(sent.photo_item_id).toBeUndefined();
    expect(sent.attested).toBeUndefined();
  }, 20000);

  it("keeps both certificate choices and Registrera when no certificate is left, so the original can be sent again", async () => {
    sessionStorage.setItem("registration-key:prod:G1:G1-1911:2025-05-10", KEY);
    suggestIndividualNumber.mockResolvedValue({
      success: true,
      data: {
        ...suggestion,
        breeding_id: 4,
        can_register: false,
        limited_by: "litter_size",
        can_issue_certificate: false,
        certificate_blocked_reason: "certificate_quota_exceeded",
      },
    });
    render(
      <RegisterRabbitDialog
        open
        onClose={() => {}}
        herdId="G1"
        breeding={litter}
      />,
    );
    await typeColour();
    await waitFor(() =>
      expect(
        (
          screen.getByRole("button", {
            name: "Registrera",
          }) as HTMLButtonElement
        ).disabled,
      ).toBe(false),
    );
    fireEvent.mouseDown(select("Intyg"));
    for (const name of [/Papper/, /Digitalt/])
      expect(
        screen.getByRole("option", { name }).getAttribute("aria-disabled"),
      ).not.toBe("true");
  }, 20000);

  it("does not lift the other conditions: Lägg till kanin still needs the father and the loaded suggestion", async () => {
    sessionStorage.setItem("registration-key:prod:G1:G1-1911:2025-05-10", KEY);
    suggestIndividualNumber.mockResolvedValue({
      success: true,
      data: { ...suggestion, can_register: false, limited_by: "litter_size" },
    });
    render(
      <RegisterRabbitDialog
        open
        onClose={() => {}}
        herdId="G1"
        genebankId={1}
      />,
    );
    pick(/^Mor/, /Saga/);
    const birth = screen
      .getByRole("group", { name: /Födelsedatum/ })
      .parentElement!.querySelector("input")!;
    fireEvent.change(birth, { target: { value: "2025-05-10" } });
    // no father: nothing is asked of the server and the form's save stays out of reach
    await new Promise((r) => setTimeout(r, 50));
    expect(suggestIndividualNumber).not.toHaveBeenCalled();
    const save = screen.queryByRole("button", { name: "Registrera" });
    expect(!save || (save as HTMLButtonElement).disabled).toBe(true);
    pick(/^Far/, /Storm/);
    await waitFor(() => expect(suggestIndividualNumber).toHaveBeenCalled());
  }, 20000);

  it("keeps Registrera disabled on a full litter without a pending key", async () => {
    renderFull();
    await typeColour();
    await waitFor(() =>
      expect(screen.getByText(/matchar redan kullstorleken/)).toBeTruthy(),
    );
    expect(
      (screen.getByRole("button", { name: "Registrera" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  }, 20000);
});

// The paper says kull 1, Stamboken kull 2 (spec 2026-10-30)
const conflictCheck = {
  stamboken_number: "G1-2522",
  paper_number: "G1-2512",
  status: "conflict",
  conflicts: [
    {
      kind: "litter",
      paper: "1",
      stamboken: "2",
      holder: {
        number: "G1-2511",
        herd: "G1",
        breeding_id: 3,
        litter_number: 1,
        litter: "parning 2025-03-03, född 2025-04-03",
      },
    },
  ],
  choices: ["use_stamboken_number", "paper_is_right"],
  actions: [
    {
      kind: "litter",
      text: "Kull 1 år 2025 är kullen parning 2025-03-03, född 2025-04-03 (G1-2511…).",
      self_service: "/stamboken/min-besattning?herd=G1&tab=breeding",
      manager_message: "Pappersintyget säger G1-2512, Stamboken ger G1-2522.",
    },
  ],
};

describe("RegisterRabbitDialog with a paper certificate", () => {
  it("shows Stamboken's number for a zero-padded paper number", async () => {
    suggestIndividualNumber.mockResolvedValue({
      success: true,
      data: {
        ...suggestion,
        breeding_id: 4,
        can_issue_certificate: true,
        certificate_blocked_reason: null,
      },
    });
    // The server answers with the canonical form of what was typed
    checkIndividualNumber.mockResolvedValue({
      success: true,
      data: {
        stamboken_number: "G1-2512",
        paper_number: "G1-2512",
        status: "match",
        conflicts: [],
        choices: [],
        actions: [],
      },
    });
    render(
      <RegisterRabbitDialog
        open
        onClose={() => {}}
        herdId="G1"
        breeding={{
          id: 4,
          birth_date: "2025-05-10",
          litter_number: 1,
          litter_size: 5,
          litter_size6w: 4,
        }}
      />,
    );
    await waitFor(() => expect(suggestIndividualNumber).toHaveBeenCalled());
    choosePaper();
    await attachCertificatePhoto();
    fireEvent.change(
      screen.getByRole("textbox", { name: /^Individnummer på pappret/ }),
      { target: { value: "G1-25012" } },
    );
    expect(
      await screen.findByRole("dialog", { name: "Registrera kanin — G1-2512" }),
    ).toBeDefined();
  }, 20000);

  async function fillPaper(onClose = () => {}) {
    suggestIndividualNumber.mockResolvedValue({
      success: true,
      data: {
        ...suggestion,
        suggested: "G1-2521",
        breeding_id: 4,
        litter_number: 2,
        can_issue_certificate: true,
        certificate_blocked_reason: null,
      },
    });
    checkIndividualNumber.mockResolvedValue({
      success: true,
      data: conflictCheck,
    });
    registerIndividual.mockResolvedValueOnce({
      success: false,
      error: "Individnumret på pappersintyget stämmer inte med Stambokens.",
      numberCheck: conflictCheck,
    });
    render(
      <RegisterRabbitDialog
        open
        onClose={onClose}
        herdId="G1"
        breeding={{
          id: 4,
          birth_date: "2025-05-10",
          litter_number: 2,
          litter_size: 5,
          litter_size6w: 4,
        }}
      />,
    );
    await waitFor(() => expect(suggestIndividualNumber).toHaveBeenCalled());
    choosePaper();
    await attachCertificatePhoto();
    // The paper's number is typed before Stamboken's is shown
    expect(
      screen.getByRole("dialog", { name: "Registrera kanin" }),
    ).toBeDefined();
    const paperNumber = screen.getByRole("textbox", {
      name: /^Individnummer på pappret/,
    });
    expect((paperNumber as HTMLInputElement).value).toBe("");
    fireEvent.change(screen.getByRole("textbox", { name: /^Färg(\s*\*)?$/ }), {
      target: { value: "Viltgrå" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: /^Intygsnummer/ }), {
      target: { value: "P-77" },
    });
    fireEvent.change(paperNumber, { target: { value: "G1-2512" } });
    await waitFor(() =>
      expect(checkIndividualNumber).toHaveBeenCalledWith(
        {
          breeding_id: 4,
          paper_number: "G1-2512",
          paper_certificate: "P-77",
        },
        "prod",
      ),
    );
    expect(
      await screen.findByRole("dialog", { name: "Registrera kanin — G1-2522" }),
    ).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Registrera" }));
    const conflict = await screen.findByRole("dialog", {
      name: "Individnumret på pappret stämmer inte med Stamboken",
    });
    // The choices open once the refused registration has finished
    await waitFor(() =>
      expect(
        (
          within(conflict).getByRole("button", {
            name: "Pappret stämmer",
          }) as HTMLButtonElement
        ).disabled,
      ).toBe(false),
    );
    return conflict;
  }

  it("says at the field that it holds the certificate number (#927)", async () => {
    await fillPaper(vi.fn());
    fireEvent.click(screen.getByRole("button", { name: "Tillbaka" }));
    checkIndividualNumber.mockResolvedValue({
      success: false,
      error: "Det här är intygsnumret. Skriv individnumret här.",
    });
    const field = screen.getByRole("textbox", {
      name: /^Individnummer på pappret/,
    });
    fireEvent.change(field, { target: { value: "G1-23999" } });
    expect(
      await screen.findByText(
        "Det här är intygsnumret. Skriv individnumret här.",
      ),
    ).toBeDefined();
    fireEvent.change(field, { target: { value: "P-77" } });
    expect(
      screen.getByText(/^Det här är intygsnumret\. Skriv individnumret här, /),
    ).toBeDefined();
  }, 20000);

  // drift #165: a mistyped paper number is corrected in the form, not by starting over
  const typed = () => [
    (screen.getByRole("textbox", { name: /^Intygsnummer/ }) as HTMLInputElement)
      .value,
    (
      screen.getByRole("textbox", {
        name: /^Individnummer på pappret/,
      }) as HTMLInputElement
    ).value,
  ];
  const conflictTitle = "Individnumret på pappret stämmer inte med Stamboken";

  it("goes back from the conflict to the form with what was typed (drift #165)", async () => {
    const onClose = vi.fn();
    const conflict = await fillPaper(onClose);
    fireEvent.click(within(conflict).getByRole("button", { name: "Tillbaka" }));
    expect(screen.queryByRole("dialog", { name: conflictTitle })).toBeNull();
    expect(typed()).toEqual(["P-77", "G1-2512"]);
    expect(onClose).not.toHaveBeenCalled();
  }, 20000);

  it("steps back one step at a time on the phone's Back (drift #165)", async () => {
    const onClose = vi.fn();
    const push = vi.spyOn(window.history, "pushState");
    const historyBack = vi.spyOn(window.history, "back");
    try {
      await fillPaper(onClose);
      push.mockClear();
      back();
      expect(screen.queryByRole("dialog", { name: conflictTitle })).toBeNull();
      expect(typed()).toEqual(["P-77", "G1-2512"]);
      expect(onClose).not.toHaveBeenCalled();
      expect(push).toHaveBeenCalledWith({ backStep: true }, ""); // the entry Back took is back
      back();
      expect(onClose).toHaveBeenCalledOnce();
      expect(historyBack).not.toHaveBeenCalled(); // Back took the entry itself
    } finally {
      push.mockRestore();
      historyBack.mockRestore();
    }
  }, 20000);

  it("shows the conflict with no choice made and writes nothing for 'Pappret stämmer'", async () => {
    const conflict = await fillPaper();
    const box = within(conflict);
    expect(box.getByText("Pappret säger: G1-2512")).toBeDefined();
    expect(box.getByText("Stamboken säger: G1-2522")).toBeDefined();
    expect(
      box.getByText(/Kull 1 i Stamboken: parning 2025-03-03/),
    ).toBeDefined();
    expect(box.getByText("Inget sparas förrän du väljer.")).toBeDefined();
    const fix = box.getByRole("button", { name: "Pappret rättas" });
    const right = box.getByRole("button", { name: "Pappret stämmer" });
    // Neither choice is preselected
    expect(fix.className).toBe(right.className);
    expect(document.activeElement).not.toBe(fix);
    expect(registerIndividual.mock.calls[0][0]).toMatchObject({
      breeding_id: 4,
      certificate_type: "paper",
      paper_certificate: "P-77",
      paper_number: "G1-2512",
      resolution: undefined,
      position: undefined,
    });

    fireEvent.click(right);
    expect(box.getByText(/Kull 1 år 2025 är kullen/)).toBeDefined();
    const message = box.getByRole("textbox", {
      name: "Meddelande till genbanksansvarig",
    });
    expect((message as HTMLInputElement).value).toBe(
      "Pappersintyget säger G1-2512, Stamboken ger G1-2522.",
    );
    expect(box.getByRole("link", { name: "Gå dit" }).getAttribute("href")).toBe(
      "/stamboken/min-besattning?herd=G1&tab=breeding",
    );
    expect(registerIndividual).toHaveBeenCalledOnce();
  }, 20000);

  it("registers with Stamboken's number for 'Pappret rättas'", async () => {
    const conflict = await fillPaper();
    registerIndividual.mockResolvedValueOnce({
      success: true,
      data: {
        individual: { number: "G1-2522", name: null },
        certificate: "P-77",
        certificate_error: null,
      },
    });
    fireEvent.click(
      within(conflict).getByRole("button", { name: "Pappret rättas" }),
    );
    await waitFor(() => expect(registerIndividual).toHaveBeenCalledTimes(2));
    expect(registerIndividual.mock.calls[1][0]).toMatchObject({
      paper_number: "G1-2512",
      resolution: {
        expected_number: "G1-2522",
        choice: "use_stamboken_number",
      },
    });
    expect(
      await screen.findByText("Kanin registrerad som G1-2522"),
    ).toBeDefined();
  }, 20000);
});

// Round 2 of the step-4b review: a preliminary count (the count born, until confirmed) is asked for like a
// missing one, and the certificate's count is sent, so it replaces the preliminary one.
describe("RegisterRabbitDialog on a litter with a preliminary count", () => {
  it("asks for alive at 6 weeks and sends it", async () => {
    suggestIndividualNumber.mockResolvedValue({
      success: true,
      data: {
        ...suggestion,
        breeding_id: 4,
        can_issue_certificate: true,
        certificate_blocked_reason: null,
      },
    });
    checkIndividualNumber.mockResolvedValue({
      success: true,
      data: {
        stamboken_number: "G1-2511",
        paper_number: "G1-2511",
        status: "match",
        conflicts: [],
        choices: [],
        actions: [],
      },
    });
    registerIndividual.mockResolvedValue({ success: false, error: "x" });
    render(
      <RegisterRabbitDialog
        open
        onClose={() => {}}
        herdId="G1"
        breeding={{
          id: 4,
          birth_date: "2025-05-10",
          litter_number: 1,
          litter_size: 5,
          litter_size6w: 5,
          litter_size6w_preliminary: true,
        }}
      />,
    );
    await waitFor(() => expect(suggestIndividualNumber).toHaveBeenCalled());
    choosePaper();
    await attachCertificatePhoto();
    fireEvent.change(screen.getByRole("textbox", { name: /^Färg(\s*\*)?$/ }), {
      target: { value: "Viltgrå" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: /^Intygsnummer/ }), {
      target: { value: "P-77" },
    });
    fireEvent.change(
      screen.getByRole("textbox", { name: /^Individnummer på pappret/ }),
      { target: { value: "G1-2511" } },
    );
    await waitFor(() => expect(checkIndividualNumber).toHaveBeenCalled());
    const save = screen.getByRole("button", { name: "Registrera" });
    const count = screen.getByRole("spinbutton", {
      name: /Levande i kullen efter 6 veckor/,
    });
    expect((save as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(count, { target: { value: "3" } });
    await waitFor(() =>
      expect((save as HTMLButtonElement).disabled).toBe(false),
    );
    fireEvent.click(save);
    await waitFor(() =>
      expect(registerIndividual).toHaveBeenCalledWith(
        expect.objectContaining({ breeding_id: 4, litter_size6w: 3 }),
        "prod",
      ),
    );
  }, 20000);
});

describe("RegisterRabbitDialog on a litter without a count born", () => {
  const open = async (litter_size: number | null) => {
    suggestIndividualNumber.mockResolvedValue({
      success: true,
      data: {
        ...suggestion,
        breeding_id: 4,
        can_issue_certificate: true,
        certificate_blocked_reason: null,
      },
    });
    checkIndividualNumber.mockResolvedValue({
      success: true,
      data: {
        stamboken_number: "G1-2511",
        paper_number: "G1-2511",
        status: "match",
        conflicts: [],
        choices: [],
        actions: [],
      },
    });
    registerIndividual.mockResolvedValue({ success: false, error: "x" });
    render(
      <RegisterRabbitDialog
        open
        onClose={() => {}}
        herdId="G1"
        breeding={{
          id: 4,
          birth_date: "2025-05-10",
          litter_number: 1,
          litter_size,
          litter_size6w: 3,
        }}
      />,
    );
    await waitFor(() => expect(suggestIndividualNumber).toHaveBeenCalled());
    choosePaper();
    await attachCertificatePhoto();
    fireEvent.change(screen.getByRole("textbox", { name: /^Färg(\s*\*)?$/ }), {
      target: { value: "Viltgrå" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: /^Intygsnummer/ }), {
      target: { value: "P-77" },
    });
    fireEvent.change(
      screen.getByRole("textbox", { name: /^Individnummer på pappret/ }),
      { target: { value: "G1-2511" } },
    );
    await waitFor(() => expect(checkIndividualNumber).toHaveBeenCalled());
  };

  it("asks for Antal födda, keeps Registrera off until it is filled, and sends it", async () => {
    registerIndividual.mockClear();
    await open(null);
    const save = screen.getByRole("button", { name: "Registrera" });
    const born = screen.getByRole("spinbutton", { name: /^Antal födda/ });
    expect((save as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(born, { target: { value: "5" } });
    await waitFor(() =>
      expect((save as HTMLButtonElement).disabled).toBe(false),
    );
    fireEvent.click(save);
    await waitFor(() =>
      expect(registerIndividual).toHaveBeenCalledWith(
        expect.objectContaining({ breeding_id: 4, litter_size: 5 }),
        "prod",
      ),
    );
  }, 20000);

  it("keeps Registrera off for a count born that is not a whole number", async () => {
    registerIndividual.mockClear();
    await open(null);
    const save = screen.getByRole("button", { name: "Registrera" });
    const born = screen.getByRole("spinbutton", { name: /^Antal födda/ });
    fireEvent.change(born, { target: { value: "5.9" } });
    await waitFor(() => expect((born as HTMLInputElement).value).toBe("5.9"));
    expect((save as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(save);
    expect(registerIndividual).not.toHaveBeenCalled();
  }, 20000);

  it("does not ask when the litter has a count born, and sends none", async () => {
    registerIndividual.mockClear();
    await open(5);
    expect(
      screen.queryByRole("spinbutton", { name: /^Antal födda/ }),
    ).toBeNull();
    const save = screen.getByRole("button", { name: "Registrera" });
    await waitFor(() =>
      expect((save as HTMLButtonElement).disabled).toBe(false),
    );
    fireEvent.click(save);
    await waitFor(() => expect(registerIndividual).toHaveBeenCalled());
    expect(registerIndividual.mock.calls[0][0]).not.toHaveProperty(
      "litter_size",
    );
  }, 20000);
});

it("names the litter and its six-week count when its certificate quota is full", async () => {
  suggestIndividualNumber.mockResolvedValue({
    success: true,
    data: {
      ...suggestion,
      can_issue_certificate: false,
      certificate_blocked_reason: "certificate_quota_exceeded",
      certified_max_count: 2,
    },
  });
  render(
    <RegisterRabbitDialog
      open
      onClose={() => {}}
      herdId="G1"
      breeding={{
        id: 4,
        birth_date: "2026-06-16",
        litter_number: 1,
        mother: "G1-2411",
        father_name: "Storm",
      }}
    />,
  );
  expect(
    await screen.findByText(
      "Kullen efter G1-2411 × Storm, född 16 juni 2026, har 2 levande efter 6 veckor. Stämmer inte antalet? Rätta det under Kullar och parningar, Redigera.",
    ),
  ).toBeDefined();
});

describe("RegisterRabbitDialog Registrera en till", () => {
  it("registers the next rabbit with a new key", async () => {
    suggestIndividualNumber.mockResolvedValue({
      success: true,
      data: { ...suggestion, breeding_id: 4, can_issue_certificate: true },
    });
    const result = (full: boolean) => ({
      success: true,
      data: {
        litter_full: full,
        individual: { id: 1, number: "G1-2511", name: null },
        certificate: "100500",
        certificate_error: null,
      },
    });
    registerIndividual
      .mockResolvedValueOnce(result(false))
      .mockResolvedValueOnce(result(true));
    const onClose = vi.fn();
    render(
      <RegisterRabbitDialog
        open
        onClose={onClose}
        herdId="G1"
        breeding={{ id: 4, litter_size: 5, litter_size6w: 4 }}
      />,
    );
    const registerOne = async () => {
      await waitFor(() => expect(suggestIndividualNumber).toHaveBeenCalled());
      fireEvent.change(
        screen.getByRole("textbox", { name: /^Färg(\s*\*)?$/ }),
        {
          target: { value: "Viltgrå" },
        },
      );
      const save = screen.getByRole("button", { name: "Registrera" });
      await waitFor(() =>
        expect((save as HTMLButtonElement).disabled).toBe(false),
      );
      fireEvent.click(save);
      await screen.findByText("Kanin registrerad som G1-2511");
    };
    await registerOne();
    const receipt = screen.getByRole("dialog");
    expect(receipt.querySelectorAll("button.MuiButton-contained")).toHaveLength(
      1,
    );
    expect(
      screen.getByRole("link", { name: "Visa kanin" }).getAttribute("href"),
    ).toBe("/stamboken/individ/G1-2511");
    expect(
      screen.getByRole("link", { name: "Visa intyg" }).getAttribute("target"),
    ).toBe("_blank");
    expect(screen.getByRole("button", { name: "Stäng" })).toBeDefined();
    expect(screen.getByText("Blev det fel?")).toBeDefined();
    expect(screen.getByRole("button", { name: "Rätta" })).toBeDefined();
    await clickInAct("Registrera en till i kullen");
    await registerOne();
    expect(receipt.querySelectorAll("button.MuiButton-contained")).toHaveLength(
      1,
    );
    expect(screen.queryByRole("button", { name: "Stäng" })).toBeNull();
    await clickInAct("Klar");
    expect(onClose).toHaveBeenCalledOnce();
    const [first, second] = registerIndividual.mock.calls.map(
      (c) => c[0].registration_key,
    );
    expect(first).toBeTruthy();
    expect(second).toBeTruthy();
    expect(second).not.toBe(first);
  }, 20000);

  it("shows the receipt without the error of the try before, also while the page is read again", async () => {
    suggestIndividualNumber.mockResolvedValue({
      success: true,
      data: { ...suggestion, breeding_id: 4, can_issue_certificate: true },
    });
    registerIndividual.mockResolvedValueOnce({
      success: false,
      error: "Kullistan har ändrats.",
      errorTitle: "row_changed",
      errorStatus: 409,
    });
    let pageRead = () => {};
    registerIndividual.mockImplementationOnce(async () => {
      // Next reads the page again in a transition of its own, and React holds every transition until it ends
      React.startTransition(
        () => new Promise<void>((resolve) => (pageRead = resolve)),
      );
      return {
        success: true,
        data: {
          litter_full: false,
          individual: { id: 1, number: "G1-2511", name: null },
          certificate: "100500",
          certificate_error: null,
        },
      };
    });
    render(
      <RegisterRabbitDialog
        open
        onClose={() => {}}
        herdId="G1"
        breeding={{ id: 4, litter_size: 5, litter_size6w: 4 }}
      />,
    );
    await waitFor(() => expect(suggestIndividualNumber).toHaveBeenCalled());
    fireEvent.change(screen.getByRole("textbox", { name: /^Färg(\s*\*)?$/ }), {
      target: { value: "Viltgrå" },
    });
    await clickInAct("Registrera");
    expect(await screen.findByText("Kullistan har ändrats.")).toBeTruthy();
    await clickInAct("Registrera");
    await screen.findByText("Kanin registrerad som G1-2511");
    expect(screen.queryByText("Kullistan har ändrats.")).toBeNull();
    await act(async () => pageRead());
  }, 20000);
});

describe("RegisterRabbitDialog on a litter row that holds the number (no named row)", () => {
  const open = async (rows: Record<string, unknown>[]) => {
    suggestIndividualNumber.mockResolvedValue({
      success: true,
      data: {
        ...suggestion,
        breeding_id: 4,
        can_issue_certificate: true,
        certificate_blocked_reason: null,
        rows,
      },
    });
    checkIndividualNumber.mockResolvedValue({
      success: true,
      data: {
        stamboken_number: "G1-2511",
        paper_number: "G1-2511",
        status: "match",
        conflicts: [],
        choices: [],
        actions: [],
      },
    });
    registerIndividual.mockResolvedValue({ success: false, error: "x" });
    render(
      <RegisterRabbitDialog
        open
        onClose={() => {}}
        herdId="G1"
        breeding={{
          id: 4,
          birth_date: "2025-05-10",
          litter_number: 1,
          litter_size: 5,
          litter_size6w: 3,
        }}
      />,
    );
    await waitFor(() => expect(suggestIndividualNumber).toHaveBeenCalled());
    choosePaper();
    fireEvent.change(screen.getByRole("textbox", { name: /^Färg(\s*\*)?$/ }), {
      target: { value: "Viltgrå" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: /^Intygsnummer/ }), {
      target: { value: "P-77" },
    });
    fireEvent.change(
      screen.getByRole("textbox", { name: /^Individnummer på pappret/ }),
      { target: { value: "G1-2511" } },
    );
    await waitFor(() => expect(checkIndividualNumber).toHaveBeenCalled());
    await attachCertificatePhoto(); // #463: a member's paper has its photo and tick before Registrera asks
    const save = screen.getByRole("button", { name: "Registrera" });
    await waitFor(() =>
      expect((save as HTMLButtonElement).disabled).toBe(false),
    );
    return save;
  };

  it("asks before replacing another sex, and registers on Registrera ändå", async () => {
    const save = await open([
      {
        position: 1,
        row: 3,
        label: "Stina",
        observed_sex: "male",
        observed_color: "Viltgrå",
        fate: "undecided",
      },
    ]);
    fireEvent.click(save);
    await screen.findByText("Raden i kullistan har andra uppgifter");
    expect(
      screen.getByText("G1-2511 hör till rad 3, Stina (hane, Viltgrå)."),
    ).toBeTruthy();
    expect(screen.getByText("Kaninen du registrerar är en hona.")).toBeTruthy();
    expect(
      screen.getByText("Registrerar du den ersätts kön och färg på rad 3."),
    ).toBeTruthy();
    expect(registerIndividual).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Registrera ändå" }));
    await waitFor(() => expect(registerIndividual).toHaveBeenCalledTimes(1));
  }, 20000);

  it("goes back to the form on Avbryt, and says the row's fate", async () => {
    const save = await open([
      {
        position: 1,
        row: 2,
        label: null,
        observed_sex: null,
        observed_color: null,
        fate: "died",
      },
    ]);
    fireEvent.click(save);
    await screen.findByText("G1-2511 hör till rad 2, en unge.");
    expect(screen.getByText("Rad 2 är markerad som död.")).toBeTruthy();
    const dialog = screen.getByRole("dialog", {
      name: "Raden i kullistan har andra uppgifter",
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Avbryt" }));
    await waitFor(() =>
      expect(
        screen.queryByText("Raden i kullistan har andra uppgifter"),
      ).toBeNull(),
    );
    expect(registerIndividual).not.toHaveBeenCalled();
  }, 20000);

  it("shows the paper's own number before the paper check has answered (an unnumbered litter's first paper)", async () => {
    let answer: (v: unknown) => void = () => {};
    const save = await open([
      {
        position: 2,
        row: 2,
        label: "Stina",
        observed_sex: "male",
        observed_color: "Viltgrå",
        fate: "undecided",
      },
    ]);
    // a new paper number whose check is still on its way: litter 7 on the paper, not the suggestion's 1
    checkIndividualNumber.mockImplementation(
      () => new Promise((resolve) => (answer = resolve)),
    );
    fireEvent.change(
      screen.getByRole("textbox", { name: /^Individnummer på pappret/ }),
      { target: { value: "G1-2572" } },
    );
    fireEvent.click(save);
    try {
      expect(
        await screen.findByText(
          "G1-2572 hör till rad 2, Stina (hane, Viltgrå).",
        ),
      ).toBeTruthy();
    } finally {
      answer({ success: false, error: "x" });
    }
  }, 20000);

  it("asks nothing for an empty open row", async () => {
    const save = await open([
      {
        position: 1,
        row: 1,
        label: null,
        observed_sex: null,
        observed_color: null,
        fate: "undecided",
      },
    ]);
    fireEvent.click(save);
    await waitFor(() => expect(registerIndividual).toHaveBeenCalledTimes(1));
    expect(
      screen.queryByText("Raden i kullistan har andra uppgifter"),
    ).toBeNull();
  }, 20000);
});

// #548: Registrera ändå answers for the row, the position and the number the question showed, no other
describe("RegisterRabbitDialog when the row changes while its question is open", () => {
  const changed =
    "Kaninens nummer eller rad i kullistan har ändrats sedan frågan visades. Kontrollera numret och registrera igen.";
  const kit = (id: number, position: number, sex: string | null = "male") => ({
    id,
    position,
    row: position,
    label: "Stina",
    observed_sex: sex,
    observed_color: null as string | null,
    fate: "undecided",
  });
  const read = (number: string, rows: ReturnType<typeof kit>[]) => ({
    success: true,
    data: {
      ...suggestion,
      suggested: number,
      suggested_position: Number(number.slice(-1)),
      litter_number: Number(number.slice(-2, -1)),
      breeding_id: 4,
      can_issue_certificate: true,
      certificate_blocked_reason: null,
      rows,
    },
  });
  const unread = { success: false, error: "Kunde inte hämta numret." };
  const register = () => screen.getByRole("button", { name: "Registrera" });
  const question = () =>
    screen.queryByText("Raden i kullistan har andra uppgifter");

  // The litter's number is changed, and Registrera is pressed while the numbers are read again
  const openWithReread = async (digit?: number) => {
    suggestIndividualNumber.mockResolvedValueOnce(
      read("G1-2511", [kit(11, 1)]),
    );
    let answer: (v: unknown) => void = () => {};
    suggestIndividualNumber.mockImplementationOnce(
      () => new Promise((resolve) => (answer = resolve)),
    );
    getLitterNumber.mockResolvedValue({
      success: true,
      data: {
        litter_number: 1,
        low: 1,
        high: null,
        registered: 0,
        renumbered: 0,
        may_change: true,
      },
    });
    changeLitterNumber.mockResolvedValue({
      success: true,
      data: { litter_number: 3 },
    });
    registerIndividual.mockResolvedValue({ success: false, error: "x" });
    render(
      <RegisterRabbitDialog
        open
        onClose={() => {}}
        herdId="G1"
        breeding={{
          id: 4,
          birth_date: "2025-05-10",
          litter_number: 1,
          litter_size: 5,
          litter_size6w: 3,
        }}
      />,
    );
    if (digit) {
      await clickInAct("Lås upp");
      await clickInAct("Ja, lås upp");
      fireEvent.mouseDown(
        await screen.findByRole("combobox", { name: "Välj position" }),
      );
      fireEvent.click(screen.getByRole("option", { name: String(digit) }));
    }
    await clickInAct("Lås upp kullnumret");
    const unlock = within(
      await screen.findByRole("dialog", { name: "Lås upp kullnumret?" }),
    );
    fireEvent.change(await unlock.findByLabelText("Kullnummer"), {
      target: { value: "3" },
    });
    await clickInAct("Ändra kullnumret");
    fireEvent.change(
      await screen.findByRole("textbox", { name: /^Färg(\s*\*)?$/ }),
      { target: { value: "Viltgrå" } },
    );
    return (v: unknown) => act(async () => answer(v));
  };

  it.each([
    ["another position", read("G1-2532", [kit(11, 1), kit(12, 2, null)]), 12],
    ["another number", read("G1-2531", [kit(11, 1, null)]), 11],
    ["another row", read("G1-2511", [kit(13, 1, null)]), 13],
  ])(
    "sends nothing for %s, shows the number now, and registers that on Registrera",
    async (_what, next, row) => {
      const answer = await openWithReread();
      await clickInAct("Registrera");
      expect(
        screen.getByText("G1-2511 hör till rad 1, Stina (hane)."),
      ).toBeTruthy();
      await answer(next);
      await clickInAct("Registrera ändå");
      expect(registerIndividual).not.toHaveBeenCalled();
      expect(await screen.findByText(changed)).toBeTruthy();
      await waitFor(() => expect(question()).toBeNull());
      expect(
        screen.getByRole("dialog", {
          name: `Registrera kanin — ${next.data.suggested}`,
        }),
      ).toBeTruthy();
      await clickInAct("Registrera");
      expect(registerIndividual.mock.calls[0][0]).toMatchObject({
        expected_row: row,
        expected_number: next.data.suggested,
      });
      expect(screen.queryByText(changed)).toBeNull();
    },
    20000,
  );

  it("asks again when the row that holds the new number differs too", async () => {
    const answer = await openWithReread();
    await clickInAct("Registrera");
    await answer(read("G1-2532", [kit(12, 2)]));
    await clickInAct("Registrera ändå");
    await clickInAct("Registrera");
    expect(
      screen.getByText("G1-2532 hör till rad 2, Stina (hane)."),
    ).toBeTruthy();
    expect(registerIndividual).not.toHaveBeenCalled();
    await clickInAct("Registrera ändå");
    expect(registerIndividual.mock.calls[0][0]).toMatchObject({
      expected_row: 12,
      expected_number: "G1-2532",
    });
  }, 20000);

  it.each([
    ["fate", { fate: "died" }, "Rad 1 är markerad som död.", "hane"],
    [
      "fate that ends in a full stop",
      { fate: "kept_unregistered" },
      "Rad 1 är markerad som behålls oreg.",
      "hane",
    ],
    [
      "colour",
      { observed_color: "Svart" },
      "Kaninen du registrerar är Viltgrå.",
      "hane, Svart",
    ],
  ])(
    "sends nothing when the row got another %s, and asks about that",
    async (_what, change, asked, details) => {
      const answer = await openWithReread();
      await clickInAct("Registrera");
      expect(screen.queryByText(asked)).toBeNull();
      await answer(read("G1-2511", [{ ...kit(11, 1), ...change }]));
      await clickInAct("Registrera ändå");
      expect(registerIndividual).not.toHaveBeenCalled();
      expect(await screen.findByText(changed)).toBeTruthy();
      await clickInAct("Registrera");
      expect(screen.getByText(asked)).toBeTruthy();
      expect(screen.getByText(/ hör till rad 1, /).textContent).toBe(
        `G1-2511 hör till rad 1, Stina (${details}).`,
      );
      await clickInAct("Registrera ändå");
      expect(registerIndividual.mock.calls[0][0]).toMatchObject({
        expected_row: 11,
        expected_number: "G1-2511",
      });
    },
    20000,
  );

  it("asks again when the row's details changed after the yes", async () => {
    const answer = await openWithReread();
    await clickInAct("Registrera");
    await clickInAct("Registrera ändå"); // refused by the server
    expect(registerIndividual).toHaveBeenCalledTimes(1);
    await answer(read("G1-2511", [{ ...kit(11, 1), fate: "died" }]));
    await clickInAct("Registrera");
    expect(screen.getByText("Rad 1 är markerad som död.")).toBeTruthy();
    expect(registerIndividual).toHaveBeenCalledTimes(1);
  }, 20000);

  it("registers when the new answer is the same", async () => {
    const answer = await openWithReread();
    await clickInAct("Registrera");
    await answer(read("G1-2511", [kit(11, 1), kit(12, 2)]));
    await clickInAct("Registrera ändå");
    expect(registerIndividual.mock.calls[0][0]).toMatchObject({
      expected_row: 11,
      expected_number: "G1-2511",
    });
  }, 20000);

  it("sends what the question showed while the new answer is on its way, for the server to check", async () => {
    await openWithReread();
    await clickInAct("Registrera");
    await clickInAct("Registrera ändå");
    expect(registerIndividual.mock.calls[0][0]).toMatchObject({
      expected_row: 11,
      expected_number: "G1-2511",
    });
  }, 20000);

  it("sends nothing when the numbers could not be read again, and keeps that error", async () => {
    const answer = await openWithReread();
    await clickInAct("Registrera");
    await answer({ success: false, error: "Kunde inte hämta numret." });
    await clickInAct("Registrera ändå");
    expect(registerIndividual).not.toHaveBeenCalled();
    expect(await screen.findByText("Kunde inte hämta numret.")).toBeTruthy();
    expect(screen.queryByText(changed)).toBeNull();
    await waitFor(() => expect(question()).toBeNull());
    expect(screen.queryByRole("button", { name: "Registrera" })).toBeNull();
    suggestIndividualNumber.mockResolvedValue(read("G1-2511", [kit(11, 1)]));
    await clickInAct("Försök igen");
    expect(screen.queryByText("Kunde inte hämta numret.")).toBeNull();
    expect((register() as HTMLButtonElement).disabled).toBe(false);
    expect(registerIndividual).not.toHaveBeenCalled();
  }, 20000);

  it("sends nothing when the paper's check moved the rabbit to another row, also from Pappret rättas", async () => {
    const check = (stamboken: string) => ({
      stamboken_number: stamboken,
      paper_number: "G1-2511",
      status: "conflict",
      conflicts: [],
      choices: ["use_stamboken_number", "paper_is_right"],
      actions: [],
    });
    const reread = await openWithReread();
    choosePaper();
    fireEvent.change(screen.getByRole("textbox", { name: /^Intygsnummer/ }), {
      target: { value: "P-77" },
    });
    let answer: (v: unknown) => void = () => {};
    checkIndividualNumber.mockImplementation(
      () => new Promise((resolve) => (answer = resolve)),
    );
    const paper = screen.getByRole("textbox", {
      name: /^Individnummer på pappret/,
    });
    fireEvent.change(paper, { target: { value: "G1-2511" } });
    await waitFor(() => expect(checkIndividualNumber).toHaveBeenCalled());
    await attachCertificatePhoto();
    await clickInAct("Registrera");
    expect(
      screen.getByText("G1-2511 hör till rad 1, Stina (hane)."),
    ).toBeTruthy();
    await act(async () => answer({ success: true, data: check("G1-2512") }));
    await clickInAct("Registrera ändå");
    expect(registerIndividual).not.toHaveBeenCalled();
    expect(await screen.findByText(changed)).toBeTruthy();

    // the server's own refusal: Pappret rättas asks about its row, which another answer then takes away
    registerIndividual.mockResolvedValue({
      success: false,
      error: "x",
      numberCheck: check("G1-2511"),
    });
    await clickInAct("Registrera");
    await clickInAct("Pappret rättas");
    expect(
      screen.getByText("G1-2511 hör till rad 1, Stina (hane)."),
    ).toBeTruthy();
    await reread(read("G1-2532", [kit(13, 1)]));
    await clickInAct("Registrera ändå");
    expect(registerIndividual).toHaveBeenCalledTimes(1); // the one before the conflict
    expect(await screen.findByText(changed)).toBeTruthy();
    await waitFor(() =>
      expect(screen.queryByText("Pappret rättas")).toBeNull(),
    );
  }, 20000);

  it("binds a paper registration to the number the question showed, and reads the paper's check again when the server refuses it", async () => {
    const check = (stamboken: string) => ({
      success: true,
      data: {
        stamboken_number: stamboken,
        paper_number: "G1-2511",
        status: stamboken === "G1-2511" ? "match" : "conflict",
        conflicts: [],
        choices: [],
        actions: [],
      },
    });
    const reread = await openWithReread();
    choosePaper();
    fireEvent.change(screen.getByRole("textbox", { name: /^Intygsnummer/ }), {
      target: { value: "P-77" },
    });
    checkIndividualNumber.mockResolvedValue(check("G1-2521"));
    fireEvent.change(
      screen.getByRole("textbox", { name: /^Individnummer på pappret/ }),
      { target: { value: "G1-2511" } },
    );
    await screen.findByRole("dialog", { name: "Registrera kanin — G1-2521" });
    await attachCertificatePhoto();
    await clickInAct("Registrera");
    expect(
      screen.getByText("G1-2521 hör till rad 1, Stina (hane)."),
    ).toBeTruthy();
    // the litter is number 1 by now: the paper's number is right, but the question named another
    await reread(read("G1-2511", [kit(11, 1)]));
    suggestIndividualNumber.mockResolvedValue(read("G1-2511", [kit(11, 1)]));
    checkIndividualNumber.mockResolvedValue(check("G1-2511"));
    registerIndividual.mockResolvedValueOnce({
      success: false,
      error: "Numret är nu G1-2511.",
      errorTitle: "number_changed",
      errorStatus: 409,
    });
    await clickInAct("Registrera ändå");
    expect(registerIndividual.mock.calls[0][0]).toMatchObject({
      paper_number: "G1-2511",
      expected_row: 11,
      expected_number: "G1-2521",
    });
    expect(await screen.findByText("Numret är nu G1-2511.")).toBeTruthy();
    await clickInAct("Registrera");
    expect(
      screen.getByText("G1-2511 hör till rad 1, Stina (hane)."),
    ).toBeTruthy();
    await clickInAct("Registrera ändå");
    expect(registerIndividual.mock.calls[1][0]).toMatchObject({
      paper_number: "G1-2511",
      expected_number: "G1-2511",
    });
  }, 20000);

  it("sends the row's details as shown, also when no question was asked: the server refuses changed ones", async () => {
    const answer = await openWithReread();
    await clickInAct("Registrera");
    await clickInAct("Registrera ändå");
    expect(registerIndividual.mock.calls[0][0].expected_row_details).toEqual({
      fate: "undecided",
      label: "Stina",
      observed_sex: "male",
      observed_color: null,
    });
    await answer(read("G1-2511", [kit(11, 1, null)]));
    await clickInAct("Registrera");
    expect(question()).toBeNull();
    expect(registerIndividual.mock.calls[1][0].expected_row_details).toEqual({
      fate: "undecided",
      label: "Stina",
      observed_sex: null,
      observed_color: null,
    });
  }, 20000);

  it.each(["has not answered", "failed"])(
    "binds a paper registration to the number shown when the paper's position is taken and its check %s",
    async (how) => {
      suggestIndividualNumber.mockResolvedValue({
        success: true,
        data: {
          ...read("G1-2512", [kit(12, 2)]).data,
          used_positions: [1],
          available_positions: [2, 3, 4, 5],
        },
      });
      checkIndividualNumber.mockImplementation(() =>
        how === "failed"
          ? Promise.resolve({ success: false, error: "x" })
          : new Promise(() => {}),
      );
      registerIndividual.mockResolvedValue({ success: false, error: "x" });
      render(
        <RegisterRabbitDialog
          open
          onClose={() => {}}
          herdId="G1"
          breeding={{
            id: 4,
            birth_date: "2025-05-10",
            litter_number: 1,
            litter_size: 5,
            litter_size6w: 3,
          }}
        />,
      );
      await waitFor(() => expect(suggestIndividualNumber).toHaveBeenCalled());
      choosePaper();
      fireEvent.change(
        screen.getByRole("textbox", { name: /^Färg(\s*\*)?$/ }),
        { target: { value: "Viltgrå" } },
      );
      fireEvent.change(screen.getByRole("textbox", { name: /^Intygsnummer/ }), {
        target: { value: "P-77" },
      });
      fireEvent.change(
        screen.getByRole("textbox", { name: /^Individnummer på pappret/ }),
        { target: { value: "G1-2511" } },
      );
      await waitFor(() => expect(checkIndividualNumber).toHaveBeenCalled());
      await attachCertificatePhoto();
      await clickInAct("Registrera");
      expect(
        screen.getByText("G1-2512 hör till rad 2, Stina (hane)."),
      ).toBeTruthy();
      await clickInAct("Registrera ändå");
      expect(registerIndividual.mock.calls[0][0]).toMatchObject({
        paper_number: "G1-2511",
        expected_row: 12,
        expected_number: "G1-2512",
      });
    },
    20000,
  );

  // Registrera ändå, and then the server asks for the litters to be renumbered: this litter from 1 to 2
  const renumberAfterYes = async (
    moved: boolean,
    next: unknown,
    byOther = false,
  ) => {
    suggestIndividualNumber
      .mockResolvedValueOnce(read("G1-2511", [kit(11, 1)]))
      .mockResolvedValue(next);
    registerIndividual
      .mockResolvedValueOnce({
        success: false,
        error: "x",
        errorTitle: "litter_order_conflict",
      })
      .mockResolvedValue({ success: false, error: "x" });
    const rabbit = {
      number: "G1-2521",
      new_number: "G1-2531",
      digital: true,
      paper: false,
      sold: false,
    };
    checkLitterOrder.mockResolvedValue({
      success: true,
      data: {
        consistent: false,
        may_renumber: true,
        conflicts: [
          {
            breeding_id: 4,
            current_litter_number: 1,
            suggested_litter_number: 2,
            birth_date: "2025-05-10",
            rabbits: moved ? [rabbit] : [],
          },
        ],
        digest: "d1",
      },
    });
    renumberLitters.mockImplementation(async () => {
      if (!byOther) return { success: true, data: { changes: [] } };
      checkLitterOrder.mockResolvedValue({
        success: true,
        data: { consistent: true, conflicts: [], digest: "d2" },
      });
      return { success: false, error: "x", errorTitle: "renumber_changed" };
    });
    render(
      <RegisterRabbitDialog
        open
        onClose={() => {}}
        herdId="G1"
        breeding={{
          id: 4,
          birth_date: "2025-05-10",
          litter_number: 1,
          litter_size: 5,
          litter_size6w: 3,
        }}
      />,
    );
    fireEvent.change(
      await screen.findByRole("textbox", { name: /^Färg(\s*\*)?$/ }),
      { target: { value: "Viltgrå" } },
    );
    await clickInAct("Registrera");
    await clickInAct("Registrera ändå");
    await confirmRenumber();
  };

  it.each([
    ["the numbers were read again", read("G1-2532", [kit(12, 2)]), false],
    ["the numbers could not be read again", unread, false],
    ["someone else renumbered", read("G1-2531", [kit(11, 1)]), true],
  ])(
    "goes on after the renumber with the row of the yes and the number of the list shown, when %s",
    async (_when, next, byOther) => {
      await renumberAfterYes(false, next, byOther);
      await waitFor(() => expect(registerIndividual).toHaveBeenCalledTimes(2));
      expect(registerIndividual.mock.calls[1][0]).toMatchObject({
        expected_row: 11,
        expected_row_details: { fate: "undecided", observed_sex: "male" },
        expected_number: "G1-2521",
      });
    },
    20000,
  );

  // The numbers are still being read again at the yes, and the answer comes while the renumber is asked about
  it.each([
    ["another row has the next number", read("G1-2512", [kit(12, 2, null)])],
    [
      "the row changed",
      read("G1-2511", [{ ...kit(11, 1), fate: "kept_unregistered" }]),
    ],
    ["the numbers could not be read", unread],
  ])(
    "registers the row and number of the yes on Klar when, before the renumber, %s",
    async (_when, late) => {
      const answer = await openWithReread();
      registerIndividual.mockResolvedValueOnce({
        success: false,
        error: "x",
        errorTitle: "litter_order_conflict",
      });
      checkLitterOrder.mockResolvedValue({
        success: true,
        data: {
          consistent: false,
          may_renumber: true,
          conflicts: [
            {
              breeding_id: 4,
              current_litter_number: 1,
              suggested_litter_number: 2,
              birth_date: "2025-05-10",
              rabbits: [
                {
                  number: "G1-2521",
                  new_number: "G1-2531",
                  digital: true,
                  paper: false,
                  sold: false,
                },
              ],
            },
          ],
          digest: "d1",
        },
      });
      renumberLitters.mockResolvedValue({
        success: true,
        data: { changes: [] },
      });
      suggestIndividualNumber.mockResolvedValue(late);
      await clickInAct("Registrera");
      await clickInAct("Registrera ändå");
      await answer(late);
      await confirmRenumber();
      await clickInAct("Klar");
      expect(question()).toBeNull();
      expect(registerIndividual).toHaveBeenCalledTimes(2);
      expect(registerIndividual.mock.calls[1][0]).toMatchObject({
        expected_row: 11,
        expected_row_details: {
          fate: "undecided",
          label: "Stina",
          observed_sex: "male",
        },
        expected_number: "G1-2521",
      });
    },
    20000,
  );

  it.each([
    ["the row is the same", read("G1-2521", [kit(11, 1)])],
    ["another row has the next number", read("G1-2522", [kit(12, 2, null)])],
    ["another row with other details has it", read("G1-2522", [kit(12, 2)])],
    ["the numbers could not be read again", unread],
  ])(
    "goes on from the list of moved rabbits with the row of the yes and the number of the list, when %s",
    async (_when, next) => {
      await renumberAfterYes(true, next);
      await clickInAct("Klar");
      expect(question()).toBeNull();
      expect(registerIndividual).toHaveBeenCalledTimes(2);
      expect(registerIndividual.mock.calls[1][0]).toMatchObject({
        expected_row: 11,
        expected_row_details: { fate: "undecided", observed_sex: "male" },
        expected_number: "G1-2521",
      });
    },
    20000,
  );

  it("goes back to the form with the number now when the server refuses the row on Klar", async () => {
    await renumberAfterYes(true, read("G1-2522", [kit(12, 2, null)]));
    registerIndividual.mockResolvedValue({
      success: false,
      error: "Kullistan har ändrats.",
      errorTitle: "row_changed",
      errorStatus: 409,
    });
    await clickInAct("Klar");
    expect(registerIndividual).toHaveBeenCalledTimes(2);
    expect(await screen.findByText("Kullistan har ändrats.")).toBeTruthy();
    expect(
      screen.getByRole("dialog", { name: "Registrera kanin — G1-2522" }),
    ).toBeTruthy();
  }, 20000);

  it("reads the numbers again on Försök igen when they could not be read after a refusal, and keeps the form", async () => {
    const answer = await openWithReread();
    await clickInAct("Registrera");
    await answer(read("G1-2511", [kit(11, 1)]));
    registerIndividual.mockResolvedValue({
      success: false,
      error: "Kullistan har ändrats.",
      errorTitle: "row_changed",
      errorStatus: 409,
    });
    suggestIndividualNumber.mockResolvedValue(unread);
    await clickInAct("Registrera ändå");
    expect(await screen.findByText("Kullistan har ändrats.")).toBeTruthy();
    suggestIndividualNumber.mockResolvedValue(
      read("G1-2512", [kit(12, 2, null)]),
    );
    await clickInAct("Försök igen");
    expect(registerIndividual).toHaveBeenCalledTimes(1); // the number is shown before it is registered
    expect(screen.queryByText("Kullistan har ändrats.")).toBeNull();
    expect(
      screen.getByRole("dialog", { name: "Registrera kanin — G1-2512" }),
    ).toBeTruthy();
    await clickInAct("Registrera");
    expect(registerIndividual.mock.calls[1][0]).toMatchObject({
      color: "Viltgrå",
      expected_row: 12,
      expected_number: "G1-2512",
    });
  }, 20000);

  // A renumber sends the same registration again, so nothing may be typed while the server answers
  const refused = (errorTitle: string, errorStatus: number) => ({
    success: false,
    error: "Nej.",
    errorTitle,
    errorStatus,
  });
  const inconsistent = {
    success: true,
    data: {
      consistent: false,
      may_renumber: true,
      conflicts: [
        {
          breeding_id: 4,
          current_litter_number: 3,
          suggested_litter_number: 2,
          birth_date: "2025-05-10",
        },
      ],
      digest: "d1",
    },
  };
  it.each([
    ["409", refused("row_changed", 409), undefined],
    ["408", refused("Request Timeout", 408), undefined],
    ["503", refused("unexpected_error", 503), undefined],
    ["a dropped connection", new Error("network"), undefined],
    [
      "a litter order that could not be read",
      refused("litter_order_conflict", 409),
      new Error("network"),
    ],
    [
      "a closed question about the litters",
      refused("litter_order_conflict", 409),
      inconsistent,
    ],
  ])(
    "locks the form while the server answers, and unlocks it after %s",
    async (_what, result, order) => {
      const answer = await openWithReread(7);
      await answer(read("G1-2531", [kit(11, 1, null)]));
      suggestIndividualNumber.mockResolvedValue(
        read("G1-2531", [kit(11, 1, null)]),
      );
      const locked = () =>
        [
          screen.getByRole("textbox", { name: "Namn", hidden: true }),
          screen.getByRole("textbox", { name: /^Färg(\s*\*)?$/, hidden: true }),
          screen.getByRole("combobox", { name: "Välj position", hidden: true }),
          screen.getByRole("combobox", { name: /^Intyg/, hidden: true }),
        ].map((field) => !!field.closest("[inert]"));
      const settle = (v: unknown) =>
        v instanceof Error ? Promise.reject(v) : Promise.resolve(v);
      const waits: (() => void)[] = [];
      const later = (v: unknown) => () =>
        new Promise((resolve) => waits.push(() => resolve(settle(v))));
      registerIndividual.mockImplementation(later(result));
      checkLitterOrder.mockImplementation(later(order));
      expect(locked()).toEqual([false, false, false, false]);
      await clickInAct("Registrera");
      expect(locked()).toEqual([true, true, true, true]);
      await act(async () => waits[0]());
      if (order) {
        expect(locked()).toEqual([true, true, true, true]);
        await act(async () => waits[1]());
      }
      if (order === inconsistent) await clickInAct("Nej, avbryt");
      await waitFor(() =>
        expect(locked()).toEqual([false, false, false, false]),
      );
      expect(register()).toHaveProperty("disabled", false);
    },
    20000,
  );

  it("offers Försök igen after a timeout (408), with the photo and what was filled in", async () => {
    const answer = await openWithReread();
    await answer(read("G1-2511", [kit(11, 1, null)]));
    choosePaper();
    fireEvent.change(screen.getByRole("textbox", { name: /^Intygsnummer/ }), {
      target: { value: "P-77" },
    });
    checkIndividualNumber.mockResolvedValue({ success: false, error: "x" });
    fireEvent.change(
      screen.getByRole("textbox", { name: /^Individnummer på pappret/ }),
      { target: { value: "G1-2511" } },
    );
    await attachCertificatePhoto();
    registerIndividual.mockResolvedValue({
      success: false,
      error: "Kullistan har ändrats.",
      errorTitle: "row_changed",
      errorStatus: 409,
    });
    suggestIndividualNumber.mockResolvedValue({
      success: false,
      error: "Request timeout",
      errorTitle: "Request Timeout",
      errorStatus: 408,
    });
    await clickInAct("Registrera");
    expect(registerIndividual).toHaveBeenCalledTimes(1);
    suggestIndividualNumber.mockResolvedValue(
      read("G1-2511", [kit(13, 1, null)]),
    );
    await clickInAct("Försök igen");
    await clickInAct("Registrera");
    expect(registerIndividual).toHaveBeenCalledTimes(2);
    expect(registerIndividual.mock.calls[1][0]).toMatchObject({
      sex: "female",
      color: "Viltgrå",
      paper_certificate: "P-77",
      paper_number: "G1-2511",
      photo_item_id: PHOTO_ITEM_ID,
      attested: true,
      expected_row: 13,
    });
  }, 20000);

  it.each([
    ["is still free", [1, 7], 7, "G1-2537"],
    ["was taken meanwhile", [1, 2], undefined, "G1-2531"],
  ])(
    "keeps the digit the user chose when the new litter number could not be read, and it %s",
    async (_what, available_positions, position, number) => {
      const next = read("G1-2531", [kit(11, 1, null)]);
      const answer = await openWithReread(7);
      await answer({ ...unread, errorStatus: 503 });
      suggestIndividualNumber.mockResolvedValue({
        ...next,
        data: { ...next.data, available_positions },
      });
      await clickInAct("Försök igen");
      expect(
        screen.getByRole("dialog", { name: `Registrera kanin — ${number}` }),
      ).toBeTruthy();
      await clickInAct("Registrera");
      expect(registerIndividual.mock.calls[0][0].position).toBe(position);
      expect(registerIndividual.mock.calls[0][0].expected_number).toBe(number);
    },
    20000,
  );

  it("offers no Försök igen when the litter is refused: reading again gives the same answer", async () => {
    const answer = await openWithReread();
    await answer({
      success: false,
      error: "Åtkomst nekad",
      errorTitle: "Forbidden",
      errorStatus: 403,
    });
    expect(await screen.findByText("Åtkomst nekad")).toBeTruthy();
    expect((register() as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Försök igen" })).toBeNull();
  }, 20000);

  it("takes the yes for a zero-padded paper number when the check answers with the same number", async () => {
    await openWithReread();
    choosePaper();
    fireEvent.change(screen.getByRole("textbox", { name: /^Intygsnummer/ }), {
      target: { value: "P-77" },
    });
    let answer: (v: unknown) => void = () => {};
    checkIndividualNumber.mockImplementation(
      () => new Promise((resolve) => (answer = resolve)),
    );
    fireEvent.change(
      screen.getByRole("textbox", { name: /^Individnummer på pappret/ }),
      { target: { value: "g1-25011" } },
    );
    await waitFor(() => expect(checkIndividualNumber).toHaveBeenCalled());
    await attachCertificatePhoto();
    await clickInAct("Registrera");
    expect(question()).toBeTruthy();
    await act(async () =>
      answer({
        success: true,
        data: {
          stamboken_number: "G1-2511",
          paper_number: "G1-2511",
          status: "match",
          conflicts: [],
          choices: [],
          actions: [],
        },
      }),
    );
    await clickInAct("Registrera ändå");
    expect(screen.queryByText(changed)).toBeNull();
    expect(registerIndividual.mock.calls[0][0]).toMatchObject({
      paper_number: "g1-25011",
      expected_row: 11,
      expected_number: "G1-2511",
    });
  }, 20000);
});

// #463: a paper certificate is photographed and attested, in every mode of the dialog
describe("RegisterRabbitDialog with a photo of the paper certificate", () => {
  const registered = {
    success: true,
    data: {
      individual: { number: "G1-2521", name: null },
      certificate: null,
      certificate_error: null,
    },
  };
  async function renderLitter(withoutPhotoReason?: string) {
    suggestIndividualNumber.mockResolvedValue({
      success: true,
      data: {
        ...suggestion,
        suggested: "G1-2521",
        breeding_id: 4,
        can_issue_certificate: true,
        certificate_blocked_reason: null,
      },
    });
    checkIndividualNumber.mockResolvedValue({ success: false, error: "x" });
    registerIndividual.mockResolvedValue(registered);
    render(
      <RegisterRabbitDialog
        open
        onClose={() => {}}
        herdId="G1"
        withoutPhotoReason={withoutPhotoReason}
        breeding={{
          id: 4,
          birth_date: "2025-05-10",
          litter_number: 2,
          litter_size: 5,
          litter_size6w: 4,
        }}
      />,
    );
    await waitFor(() => expect(suggestIndividualNumber).toHaveBeenCalled());
    choosePaper();
    fireEvent.change(screen.getByRole("textbox", { name: /^Färg(\s*\*)?$/ }), {
      target: { value: "Viltgrå" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: /^Intygsnummer/ }), {
      target: { value: "P-77" },
    });
    fireEvent.change(
      screen.getByRole("textbox", { name: /^Individnummer på pappret/ }),
      { target: { value: "G1-2521" } },
    );
  }
  const save = () => screen.getByRole("button", { name: "Registrera" });

  it("refuses Registrera without a photo at the photo field and moves the focus there", async () => {
    await renderLitter();
    tickAttestation();
    fireEvent.click(save());
    expect(
      await screen.findByText("Ladda upp fotot av intyget först."),
    ).toBeDefined();
    expect(document.activeElement).toBe(
      screen.getByLabelText("Ta foto av intyget"),
    );
    expect(registerIndividual).not.toHaveBeenCalled();
  }, 20000);

  it("refuses Registrera without the tick at the checkbox and moves the focus there", async () => {
    await renderLitter();
    await chooseCertificatePhoto();
    fireEvent.click(save());
    expect(
      await screen.findByText(
        "Bekräfta att uppgifterna stämmer med pappersintyget.",
      ),
    ).toBeDefined();
    expect(document.activeElement).toBe(
      screen.getByRole("checkbox", { name: /stämmer med pappersintyget/ }),
    );
    expect(registerIndividual).not.toHaveBeenCalled();
  }, 20000);

  it("sends photo_item_id and attested from a litter", async () => {
    await renderLitter();
    await attachCertificatePhoto();
    fireEvent.click(save());
    await waitFor(() => expect(registerIndividual).toHaveBeenCalledOnce());
    expect(registerIndividual.mock.calls[0][0]).toMatchObject({
      breeding_id: 4,
      certificate_type: "paper",
      photo_item_id: PHOTO_ITEM_ID,
      attested: true,
    });
  }, 20000);

  it("sends what does not match with the photo", async () => {
    await renderLitter();
    await attachCertificatePhoto();
    fireEvent.change(
      screen.getByRole("textbox", { name: /^Stämmer något inte\?/ }),
      { target: { value: " Farfar står fel, det ska vara G1-2401. " } },
    );
    fireEvent.click(save());
    await waitFor(() => expect(registerIndividual).toHaveBeenCalledOnce());
    expect(registerIndividual.mock.calls[0][0]).toMatchObject({
      photo_note: "Farfar står fel, det ska vara G1-2401.",
    });
  }, 20000);

  it("sends no note when the box is left empty", async () => {
    await renderLitter();
    await attachCertificatePhoto();
    fireEvent.click(save());
    await waitFor(() => expect(registerIndividual).toHaveBeenCalledOnce());
    expect(registerIndividual.mock.calls[0][0].photo_note).toBeUndefined();
  }, 20000);

  it("says a refused photo at the photo field", async () => {
    await renderLitter();
    await attachCertificatePhoto();
    registerIndividual.mockResolvedValue({
      success: false,
      error: "Fotot finns inte längre.",
      errorTitle: "photo_gone",
      errorField: "photo",
    });
    // a browser gives a field in a locked form no focus; jsdom does
    const lockedAtFocus: boolean[] = [];
    const onFocus = (e: FocusEvent) =>
      lockedAtFocus.push(!!(e.target as Element).closest("[inert]"));
    document.addEventListener("focusin", onFocus);
    fireEvent.click(save());
    expect(await screen.findByText("Fotot finns inte längre.")).toBeDefined();
    // the field takes the focus in an effect, right after the render that shows the text
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByLabelText("Ta foto av intyget"),
      ),
    );
    document.removeEventListener("focusin", onFocus);
    expect(lockedAtFocus).toEqual([false]);
  }, 20000);

  it("sends photo_item_id and attested from Lägg till kanin", async () => {
    suggestIndividualNumber.mockResolvedValue({
      success: true,
      data: suggestion,
    });
    registerIndividual.mockResolvedValue(registered);
    render(
      <RegisterRabbitDialog
        open
        onClose={() => {}}
        herdId="G1"
        genebankId={1}
      />,
    );
    pick(/^Mor/, /Saga/);
    pick(/^Far/, /Storm/);
    fireEvent.change(
      screen
        .getByRole("group", { name: /Födelsedatum/ })
        .parentElement!.querySelector("input")!,
      { target: { value: "2025-05-10" } },
    );
    await screen.findByRole("dialog", { name: "Registrera kanin — G1-2511" });
    fireEvent.change(screen.getByRole("spinbutton", { name: /Antal födda/ }), {
      target: { value: "5" },
    });
    // the count alive at 6 weeks lifts the certificate block
    fireEvent.change(
      screen.getByRole("spinbutton", { name: /Levande i kullen/ }),
      { target: { value: "4" } },
    );
    fireEvent.change(screen.getByRole("textbox", { name: /^Färg(\s*\*)?$/ }), {
      target: { value: "Viltgrå" },
    });
    choosePaper();
    await attachCertificatePhoto();
    fireEvent.change(screen.getByRole("textbox", { name: /^Intygsnummer/ }), {
      target: { value: "P-77" },
    });
    fireEvent.change(
      screen.getByRole("textbox", { name: /^Individnummer på pappret/ }),
      { target: { value: "G1-2511" } },
    );
    fireEvent.click(save());
    await waitFor(() => expect(registerIndividual).toHaveBeenCalledOnce());
    const payload = registerIndividual.mock.calls[0][0];
    expect(payload).not.toHaveProperty("breeding_id");
    expect(payload).toMatchObject({
      certificate_type: "paper",
      photo_item_id: PHOTO_ITEM_ID,
      attested: true,
    });
  }, 20000);

  it("asks for no photo when a manager registers without one (#334)", async () => {
    await renderLitter("Pappret finns inte kvar");
    expect(screen.queryByLabelText("Ta foto av intyget")).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
    fireEvent.click(save());
    await waitFor(() => expect(registerIndividual).toHaveBeenCalledOnce());
    const payload = registerIndividual.mock.calls[0][0];
    expect(payload.photo_item_id).toBeUndefined();
    expect(payload.attested).toBeUndefined();
    expect(payload.without_photo_reason).toBe("Pappret finns inte kvar");
  }, 20000);

  it("shows no photo field for Digitalt, and drops the photo when the source changes", async () => {
    await renderLitter();
    await attachCertificatePhoto();
    fireEvent.mouseDown(select("Intyg"));
    fireEvent.click(screen.getByRole("option", { name: /Digitalt/ }));
    expect(screen.queryByLabelText("Ta foto av intyget")).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
    choosePaper();
    expect(screen.getByLabelText("Ta foto av intyget")).toBeDefined();
    expect(screen.queryByText("Fotot är uppladdat.")).toBeNull();
    expect(
      (
        screen.getByRole("checkbox", {
          name: /stämmer med pappersintyget/,
        }) as HTMLInputElement
      ).checked,
    ).toBe(false);
  }, 20000);
});
