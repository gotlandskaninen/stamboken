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
import { getColors } from "@/app/(app)/stamboken/(dashboard)/min-besattning/actions";

const {
  promoteBunny,
  updateBreeding,
  checkIndividualNumber,
  checkLitterOrder,
  renumberLitters,
  suggestIndividualNumber,
  askFirstLitter,
} = vi.hoisted(() => ({
  suggestIndividualNumber: vi.fn(),
  // no question unless a test asks for it: clearAllMocks keeps the implementation
  askFirstLitter: vi.fn(async () => ({
    success: true,
    data: { ask: false, high: null as number | null },
  })),
  promoteBunny: vi.fn(),
  updateBreeding: vi.fn(),
  checkIndividualNumber: vi.fn(),
  checkLitterOrder: vi.fn(),
  renumberLitters: vi.fn(),
}));

vi.mock(
  "@/components/register/PaperNumberBoxes",
  () => import("../paperNumberStub"),
);
vi.mock("@/app/(app)/stamboken/(dashboard)/min-besattning/actions", () => ({
  askFirstLitter,
  suggestIndividualNumber,
  promoteBunny,
  updateBreeding,
  checkIndividualNumber,
  checkLitterOrder,
  renumberLitters,
  getColors: vi.fn().mockResolvedValue(null),
  uploadCertificatePhoto: () => uploadedPhoto(),
}));
const modeNow = vi.hoisted(() => ({ value: "prod" }));
vi.mock("@/lib/mode-context", () => ({ useMode: () => modeNow.value }));
// The signed-in user: the herd's own by default, who may attest a digital certificate
const userNow = vi.hoisted(() => ({
  is_owner: ["G1"] as string[] | null,
  fullname: "Test Testsson" as string | null,
}));
vi.mock("@/lib/user-context", () => ({
  useUser: () => userNow,
  useOptionalUser: () => null, // the check page hint, as without a provider
}));

afterEach(() => {
  modeNow.value = "prod";
  userNow.is_owner = ["G1"];
  userNow.fullname = "Test Testsson";
  cleanup();
  sessionStorage.clear();
  vi.clearAllMocks();
});

describe("RegisterRabbitDialog without alive at 6 weeks", () => {
  it("asks for it before a certificate and sends it with the registration", async () => {
    promoteBunny.mockResolvedValue({
      success: false,
      error:
        "Kullen har 3 levande i kullistan men 2 levande vid 6 veckor. Markera 1 kanin som död innan intyg kan utfärdas.",
      errorTitle: "roster_alive_exceeds_6w",
    });
    render(
      <RegisterRabbitDialog
        open
        onClose={() => {}}
        bunny={{
          id: 9,
          breeding_id: 4,
          slot_order: 1,
          observed_sex: "female",
          observed_color: "Viltgrå",
          label: null,
          notes: null,
          fate: "undecided",
          provisional_number: "G1-2511",
          individual: null,
        }}
        breeding={{ id: 4, litter_size: 4, litter_size6w: null }}
        herdId="G1"
      />,
    );
    const field = () =>
      screen.queryByRole("spinbutton", {
        name: /Levande i kullen efter 6 veckor/,
      });
    // A certificate is always issued (digital by default): the field shows at once
    expect(screen.getByText("Digitalt")).toBeTruthy(); // the certificate select
    const save = screen.getByRole("button", { name: "Registrera" });
    expect(field()).not.toBeNull();
    expect((save as HTMLButtonElement).disabled).toBe(true);
    // required, and it says why Registrera waits for it
    expect((field() as HTMLInputElement).required).toBe(true);
    expect(
      screen.getByText(
        /Fyll i hur många kaniner som var levande efter 6 veckor/,
      ),
    ).toBeTruthy();

    fireEvent.change(field()!, { target: { value: "2" } });
    fireEvent.click(save);

    await screen.findByText(/Markera 1 kanin som död/);
    expect(promoteBunny).toHaveBeenCalledWith(
      9,
      expect.objectContaining({
        certificate_type: "digital",
        litter_size6w: 2,
      }),
      "prod",
    );
    await waitFor(() => expect(promoteBunny).toHaveBeenCalledTimes(1));
    // Kept on the litter after the refusal, so the roster offers the kits to mark dead
    await waitFor(() =>
      expect(updateBreeding).toHaveBeenCalledWith(
        4,
        { litter_size6w: 2 },
        "prod",
      ),
    );
    expect(
      (
        screen.getByRole("spinbutton", {
          name: /Levande i kullen efter 6 veckor/,
        }) as HTMLInputElement
      ).value,
    ).toBe("2");
  }, 20000); // the full MUI dialog renders slowly under the parallel suite

  it("leaves it unset when the paper's number conflicts", async () => {
    const check = {
      stamboken_number: "G1-2522",
      paper_number: "G1-2512",
      status: "conflict",
      conflicts: [],
      choices: ["use_stamboken_number", "paper_is_right"],
      actions: [],
    };
    checkIndividualNumber.mockResolvedValue({ success: true, data: check });
    promoteBunny.mockResolvedValue({
      success: false,
      error: "Individnumret på pappersintyget stämmer inte med Stambokens.",
      errorTitle: "number_conflict",
      numberCheck: check,
    });
    render(
      <RegisterRabbitDialog
        open
        onClose={() => {}}
        bunny={{
          id: 9,
          breeding_id: 4,
          slot_order: 1,
          observed_sex: "female",
          observed_color: "Viltgrå",
          label: null,
          notes: null,
          fate: "undecided",
          provisional_number: "G1-2521",
          individual: null,
        }}
        breeding={{ id: 4, litter_size: 4, litter_size6w: null }}
        herdId="G1"
      />,
    );
    fireEvent.mouseDown(screen.getByText("Digitalt"));
    fireEvent.click(screen.getByRole("option", { name: /Papper/ }));
    await attachCertificatePhoto();
    fireEvent.change(screen.getByRole("textbox", { name: /^Intygsnummer/ }), {
      target: { value: "P-77" },
    });
    fireEvent.change(
      screen.getByRole("textbox", { name: /^Individnummer på pappret/ }),
      {
        target: { value: "G1-2512" },
      },
    );
    fireEvent.change(
      screen.getByRole("spinbutton", {
        name: /Levande i kullen efter 6 veckor/,
      }),
      {
        target: { value: "2" },
      },
    );
    fireEvent.click(screen.getByRole("button", { name: "Registrera" }));

    await screen.findByRole("dialog", {
      name: "Individnumret på pappret stämmer inte med Stamboken",
    });
    // the dry run asks for the row's number
    await waitFor(() =>
      expect(checkIndividualNumber).toHaveBeenCalledWith(
        expect.objectContaining({ bunny_id: 9 }),
        "prod",
      ),
    );
    expect(promoteBunny).toHaveBeenCalledWith(
      9,
      expect.objectContaining({ paper_number: "G1-2512", litter_size6w: 2 }),
      "prod",
    );
    expect(updateBreeding).not.toHaveBeenCalled();
  }, 20000); // the full MUI dialog renders slowly under the parallel suite
});

describe("RegisterRabbitDialog litter renumbering", () => {
  it("returns to the conflict dialog with an error when the renumber call rejects", async () => {
    promoteBunny.mockResolvedValue({
      success: false,
      error: "x",
      errorTitle: "litter_order_conflict",
    });
    checkLitterOrder.mockResolvedValue({
      success: true,
      data: {
        consistent: false,
        conflicts: [
          {
            breeding_id: 4,
            current_litter_number: 3,
            suggested_litter_number: 2,
            birth_date: "2025-05-01",
          },
        ],
      },
    });
    renumberLitters.mockRejectedValue(new Error("network down"));
    render(
      <RegisterRabbitDialog
        open
        onClose={() => {}}
        bunny={{
          id: 9,
          breeding_id: 4,
          slot_order: 1,
          observed_sex: "female",
          observed_color: "Viltgrå",
          label: null,
          notes: null,
          fate: "undecided",
          provisional_number: "G1-2511",
          individual: null,
        }}
        breeding={{
          id: 4,
          litter_size: 4,
          litter_size6w: 2,
          birth_date: "2025-05-01",
          litter_number: 1,
        }}
        herdId="G1"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Registrera" }));
    await confirmRenumber();

    await screen.findByText("Kunde inte numrera om kullarna");
    // Not stuck: both buttons are usable again and the dialog can be dismissed.
    expect(
      (
        screen.getByRole("button", {
          name: "Ja, numrera om och registrera",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false);
    expect(
      (
        screen.getByRole("button", {
          name: "Nej, avbryt",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false);
  }, 20000);

  // #490: after the renumber the paper's number is checked again, so the dialog shows the litter's new number
  it("checks the paper's number again after the renumber", async () => {
    const check = (stamboken: string) => ({
      success: true,
      data: {
        stamboken_number: stamboken,
        paper_number: "G1-2521",
        status: stamboken === "G1-2521" ? "match" : "conflict",
        conflicts: [],
        choices: [],
        actions: [],
      },
    });
    checkIndividualNumber.mockResolvedValue(check("G1-25101"));
    promoteBunny.mockResolvedValue({
      success: false,
      error: "x",
      errorTitle: "litter_order_conflict",
    });
    checkLitterOrder.mockResolvedValue({
      success: true,
      data: {
        consistent: false,
        conflicts: [
          {
            breeding_id: 4,
            current_litter_number: 10,
            suggested_litter_number: 2,
            birth_date: "2025-02-15",
          },
        ],
      },
    });
    renumberLitters.mockResolvedValue({ success: true, data: {} });
    render(
      <RegisterRabbitDialog
        open
        onClose={() => {}}
        bunny={{
          id: 9,
          breeding_id: 4,
          slot_order: 1,
          observed_sex: "female",
          observed_color: "Viltgrå",
          label: null,
          notes: null,
          fate: "undecided",
          provisional_number: "G1-25101",
          individual: null,
        }}
        breeding={{
          id: 4,
          litter_size: 4,
          litter_size6w: 4,
          birth_date: "2025-02-15",
        }}
        herdId="G1"
      />,
    );
    fireEvent.mouseDown(screen.getByText("Digitalt"));
    fireEvent.click(screen.getByRole("option", { name: /Papper/ }));
    fireEvent.change(screen.getByRole("textbox", { name: /^Intygsnummer/ }), {
      target: { value: "P-77" },
    });
    fireEvent.change(
      screen.getByRole("textbox", { name: /^Individnummer på pappret/ }),
      { target: { value: "G1-2521" } },
    );
    await screen.findByText("G1-25101");
    await attachCertificatePhoto();
    checkIndividualNumber.mockResolvedValue(check("G1-2521"));
    fireEvent.click(screen.getByRole("button", { name: "Registrera" }));
    await confirmRenumber();
    await waitFor(() => expect(checkIndividualNumber).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("G1-2521")).toBeTruthy();
  }, 20000);

  // #490: the dialog from a registration knows the herd and leaves registered rabbits to the genebank manager
  it("leaves the renumber to the genebank manager when the owner may not confirm", async () => {
    promoteBunny.mockResolvedValue({
      success: false,
      error: "x",
      errorTitle: "litter_order_conflict",
    });
    checkLitterOrder.mockResolvedValue({
      success: true,
      data: {
        consistent: false,
        year: 2025,
        digest: "d",
        may_renumber: false,
        conflicts: [
          {
            breeding_id: 4,
            current_litter_number: 3,
            suggested_litter_number: 2,
            birth_date: "2025-05-01",
            open_kits: 1,
            rabbits: [
              {
                number: "G1-2532",
                new_number: "G1-2522",
                digital: false,
                paper: true,
                sold: false,
              },
            ],
          },
        ],
      },
    });
    render(
      <RegisterRabbitDialog
        open
        onClose={() => {}}
        bunny={{
          id: 9,
          breeding_id: 4,
          slot_order: 1,
          observed_sex: "female",
          observed_color: "Viltgrå",
          label: null,
          notes: null,
          fate: "undecided",
          provisional_number: "G1-2531",
          individual: null,
        }}
        breeding={{
          id: 4,
          litter_size: 4,
          litter_size6w: 2,
          birth_date: "2025-05-01",
          litter_number: 1,
        }}
        herdId="G1"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Registrera" }));
    await screen.findByText(
      "Omnumreringen berör registrerade kaniner, så genbanksansvarig gör den.",
    );
    expect(
      screen.getByText(/G1-253… blir G1-252…/), // the herd code, not "-253…"
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Ja, numrera om och registrera" }),
    ).toBeNull();
    // no "väljer du Avbryt": the owner has no button to choose
    expect(screen.queryByText(/Har du redan märkt ungarna/)).toBeNull();
    expect(
      screen.getByRole("button", { name: "Kopiera meddelandet" }),
    ).toBeTruthy();
  }, 20000);
});

describe("RegisterRabbitDialog renumber bound to the list shown (#397)", () => {
  const conflict = {
    breeding_id: 4,
    current_litter_number: 3,
    suggested_litter_number: 2,
    birth_date: "2025-05-01",
  };
  const renderDialog = () =>
    render(
      <RegisterRabbitDialog
        open
        onClose={() => {}}
        bunny={{
          id: 9,
          breeding_id: 4,
          slot_order: 1,
          observed_sex: "female",
          observed_color: "Viltgrå",
          label: null,
          notes: null,
          fate: "undecided",
          provisional_number: "G1-2511",
          individual: null,
        }}
        breeding={{
          id: 4,
          litter_size: 4,
          litter_size6w: 2,
          birth_date: "2025-05-01",
          litter_number: 1,
        }}
        herdId="G1"
      />,
    );
  const confirm = async () => {
    fireEvent.click(screen.getByRole("button", { name: "Registrera" }));
    await confirmRenumber();
  };

  it("asks about this litter, confirms with the list's digest and the server's year", async () => {
    promoteBunny.mockResolvedValue({
      success: false,
      error: "x",
      errorTitle: "litter_order_conflict",
    });
    checkLitterOrder.mockResolvedValue({
      success: true,
      data: {
        consistent: false,
        conflicts: [conflict],
        digest: "d1",
        year: 2026,
      },
    });
    renumberLitters.mockResolvedValue({ success: true, data: { changes: [] } });
    renderDialog();
    await confirm();
    await waitFor(() => expect(promoteBunny).toHaveBeenCalledTimes(2));
    expect(checkLitterOrder).toHaveBeenCalledWith("G1", 2025, false, 4);
    expect(renumberLitters).toHaveBeenCalledWith(
      "G1",
      2026,
      true,
      "prod",
      "d1",
    );
    // the number shown, with the litter's number of the list
    expect(promoteBunny.mock.calls[1][1].expected_number).toBe("G1-2521");
  }, 20000);

  it("lists what to do when registered rabbits moved, and registers on Klar", async () => {
    promoteBunny.mockResolvedValue({
      success: false,
      error: "x",
      errorTitle: "litter_order_conflict",
    });
    checkLitterOrder.mockResolvedValue({
      success: true,
      data: {
        consistent: false,
        conflicts: [
          {
            ...conflict,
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
    renderDialog();
    await confirm();
    expect(
      await screen.findByText("G1-2531 blir G1-2521 (digitalt intyg)"),
    ).toBeTruthy();
    expect(promoteBunny).toHaveBeenCalledTimes(1);
    expect(promoteBunny.mock.calls[0][1].expected_number).toBe("G1-2511");
    // the paper still says the old number
    promoteBunny.mockResolvedValue({
      success: false,
      error: "x",
      errorTitle: "number_conflict",
      numberCheck: {
        stamboken_number: "G1-2521",
        paper_number: "G1-2511",
        status: "conflict",
        conflicts: [],
        choices: ["use_stamboken_number", "paper_is_right"],
        actions: [],
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "Klar" }));
    await waitFor(() => expect(promoteBunny).toHaveBeenCalledTimes(2));
    // the row's number follows its litter: the one from before the renumber is refused as changed
    expect(promoteBunny.mock.calls[1][1].expected_number).toBe("G1-2521");

    const fix = await screen.findByRole<HTMLButtonElement>("button", {
      name: "Pappret rättas",
    });
    await waitFor(() => expect(fix.disabled).toBe(false));
    fireEvent.click(fix);
    await waitFor(() => expect(promoteBunny).toHaveBeenCalledTimes(3));
    expect(promoteBunny.mock.calls[2][1]).toMatchObject({
      expected_number: "G1-2521",
      resolution: {
        expected_number: "G1-2521",
        choice: "use_stamboken_number",
      },
    });
  }, 20000);

  it("shows the new list when it changed, and registers when nothing blocks any more", async () => {
    promoteBunny
      .mockResolvedValueOnce({
        success: false,
        error: "x",
        errorTitle: "litter_order_conflict",
      })
      .mockResolvedValueOnce(promoted());
    checkLitterOrder
      .mockResolvedValueOnce({
        success: true,
        data: { consistent: false, conflicts: [conflict], digest: "d1" },
      })
      .mockResolvedValueOnce({
        success: true,
        data: {
          consistent: false,
          conflicts: [{ ...conflict, current_litter_number: 4 }],
          digest: "d2",
        },
      })
      .mockResolvedValueOnce({
        success: true,
        data: { consistent: true, conflicts: [], digest: "d3" },
      });
    renumberLitters.mockResolvedValue({
      success: false,
      error: "changed",
      errorStatus: 409,
      errorTitle: "renumber_changed",
    });
    renderDialog();
    await confirm();
    await screen.findByText(/Kullarna har ändrats sedan listan visades/);
    // the new list, not the first one: kull 4 now, where it was 3
    expect(screen.getByRole("cell", { name: "4" })).toBeTruthy();
    expect(screen.queryByRole("cell", { name: "3" })).toBeNull();
    expect(promoteBunny).toHaveBeenCalledTimes(1);
    await confirmRenumber();
    await screen.findByText("Kanin registrerad som G1-2511");
    expect(promoteBunny).toHaveBeenCalledTimes(2);
    expect(promoteBunny.mock.calls[1][1].expected_number).toBe("G1-2521");
    expect(checkLitterOrder).toHaveBeenCalledTimes(3);
    expect(renumberLitters).toHaveBeenLastCalledWith(
      "G1",
      2025,
      true,
      "prod",
      "d2",
    );
  }, 20000);
});

// Round 2 of the step-4b review: a preliminary count is asked for like a missing one and sent with the
// certificate, whose count replaces it.
describe("RegisterRabbitDialog on a litter with a preliminary count", () => {
  it("asks for alive at 6 weeks and sends it", async () => {
    promoteBunny.mockResolvedValue({ success: false, error: "x" });
    render(
      <RegisterRabbitDialog
        open
        onClose={() => {}}
        bunny={{
          id: 9,
          breeding_id: 4,
          slot_order: 1,
          observed_sex: "female",
          observed_color: "Viltgrå",
          label: null,
          notes: null,
          fate: "undecided",
          provisional_number: "G1-2511",
          individual: null,
        }}
        breeding={{
          id: 4,
          litter_size: 5,
          litter_size6w: 5,
          litter_size6w_preliminary: true,
        }}
        herdId="G1"
      />,
    );
    const save = screen.getByRole("button", { name: "Registrera" });
    expect((save as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(
      screen.getByRole("spinbutton", {
        name: /Levande i kullen efter 6 veckor/,
      }),
      {
        target: { value: "3" },
      },
    );
    fireEvent.click(save);
    await waitFor(() =>
      expect(promoteBunny).toHaveBeenCalledWith(
        9,
        expect.objectContaining({ litter_size6w: 3 }),
        "prod",
      ),
    );
  }, 20000);
});

const undecidedKit = {
  id: 9,
  breeding_id: 4,
  slot_order: 1,
  observed_sex: "female",
  observed_color: "Viltgrå",
  label: null,
  notes: null,
  fate: "undecided" as const,
  provisional_number: "G1-2511",
  individual: null,
};

function promoted(certificate_error: string | null = null) {
  return {
    success: true,
    data: {
      individual: { id: 1, number: "G1-2511", name: null },
      certificate: null,
      certificate_error,
    },
  };
}

describe("RegisterRabbitDialog after a registration", () => {
  it("closes through onClose, which reads the roster again, when the cross on a phone is pressed", async () => {
    const matchMedia = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: true,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    })) as typeof window.matchMedia;
    try {
      promoteBunny.mockResolvedValue(promoted());
      const onClose = vi.fn();
      render(
        <RegisterRabbitDialog
          open
          onClose={onClose}
          bunny={undecidedKit}
          breeding={{ id: 4, litter_size: 4, litter_size6w: 4 }}
          herdId="G1"
        />,
      );
      fireEvent.click(screen.getByRole("button", { name: "Registrera" }));
      await screen.findByText("Kanin registrerad som G1-2511");
      const cross = screen.getByRole("button", {
        name: "Avbryt",
      }) as HTMLButtonElement;
      await waitFor(() => expect(cross.disabled).toBe(false)); // the transition
      fireEvent.click(cross);
      expect(onClose).toHaveBeenCalledTimes(1); // the roster reads again on close
    } finally {
      window.matchMedia = matchMedia;
    }
  }, 20000);

  it("asks before the first digital certificate numbers a litter without a number (#513)", async () => {
    askFirstLitter.mockResolvedValueOnce({
      success: true,
      data: { ask: true, high: 2 },
    });
    promoteBunny.mockResolvedValue({ success: false, error: "x" });
    render(
      <RegisterRabbitDialog
        open
        onClose={() => {}}
        bunny={{ ...undecidedKit, provisional_number: null }}
        breeding={{
          id: 4,
          birth_date: "2025-05-10",
          litter_number: null,
          litter_size: 4,
          litter_size6w: 4,
        }}
        herdId="G1"
      />,
    );
    fireEvent.click(await screen.findByRole("radio", { name: /^Nej/ }));
    expect(askFirstLitter).toHaveBeenCalledWith("G1", "2025-05-10", {
      breeding_id: 4,
    });
    expect(screen.getByText("Då blir den kull 2.")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Registrera" }));
    await waitFor(() => expect(promoteBunny).toHaveBeenCalledTimes(1));
    expect(promoteBunny.mock.calls[0][1].litter_number).toBe(2);
  }, 20000);

  it("sends the number it showed, and a number_changed refusal leaves the dialog open", async () => {
    promoteBunny.mockResolvedValue({
      success: false,
      error: "Radens nummer har ändrats, det är nu G1-2512.",
      errorTitle: "number_changed",
      errorNumber: "G1-2512",
    });
    const onClose = vi.fn();
    render(
      <RegisterRabbitDialog
        open
        onClose={onClose}
        bunny={undecidedKit}
        breeding={{ id: 4, litter_size: 4, litter_size6w: 4 }}
        herdId="G1"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Registrera" }));
    await screen.findByText("Radens nummer har ändrats, det är nu G1-2512.");
    expect(promoteBunny).toHaveBeenCalledWith(
      9,
      expect.objectContaining({ expected_number: "G1-2511" }),
      "prod",
    );
    // the retry sends the row's current number, not the stale one
    await waitFor(() =>
      expect(
        (
          screen.getByRole("button", {
            name: "Registrera",
          }) as HTMLButtonElement
        ).disabled,
      ).toBe(false),
    );
    fireEvent.click(screen.getByRole("button", { name: "Registrera" }));
    await waitFor(() => expect(promoteBunny).toHaveBeenCalledTimes(2));
    expect(promoteBunny.mock.calls[1][1].expected_number).toBe("G1-2512");
    const cancel = screen.getAllByRole("button", {
      name: "Avbryt",
    })[0] as HTMLButtonElement;
    await waitFor(() => expect(cancel.disabled).toBe(false)); // the transition
    fireEvent.click(cancel);
    expect(onClose).toHaveBeenCalledTimes(1);
  }, 20000);

  it("offers the next kit only when there is one", async () => {
    promoteBunny.mockResolvedValue(promoted());
    const onRegisterAnother = vi.fn();
    const { rerender } = render(
      <RegisterRabbitDialog
        open
        onClose={() => {}}
        onRegisterAnother={onRegisterAnother}
        bunny={undecidedKit}
        breeding={{ id: 4, litter_size: 4, litter_size6w: 4 }}
        herdId="G1"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Registrera" }));
    expect(await screen.findByRole("button", { name: "Rätta" })).toBeDefined();
    const historyBack = vi.spyOn(window.history, "back");
    await clickInAct("Registrera en till i kullen");
    expect(onRegisterAnother).toHaveBeenCalledTimes(1);
    // the dialog's history entry goes with it (drift #165)
    expect(historyBack).toHaveBeenCalledTimes(1);
    historyBack.mockRestore();

    rerender(
      <RegisterRabbitDialog
        open
        onClose={() => {}}
        bunny={undecidedKit}
        breeding={{ id: 4, litter_size: 4, litter_size6w: 4 }}
        herdId="G1"
      />,
    );
    expect(
      screen.queryByRole("button", { name: "Registrera en till i kullen" }),
    ).toBeNull();
    expect(
      screen
        .getByRole("button", { name: "Klar" })
        .classList.contains("MuiButton-contained"),
    ).toBe(true);
    expect(screen.queryByRole("button", { name: "Stäng" })).toBeNull();
  }, 20000);

  it("shows Klar when the server says the litter is full despite another open kit", async () => {
    const result = promoted();
    promoteBunny.mockResolvedValue({
      ...result,
      data: { ...result.data, litter_full: true },
    });
    const onClose = vi.fn();
    render(
      <RegisterRabbitDialog
        open
        onClose={onClose}
        onRegisterAnother={vi.fn()}
        bunny={undecidedKit}
        breeding={{ id: 4, litter_size: 4, litter_size6w: 4 }}
        herdId="G1"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Registrera" }));
    await screen.findByText("Kanin registrerad som G1-2511");
    await clickInAct("Klar");
    expect(onClose).toHaveBeenCalledOnce();
  });

  it.each(["individual_lookup_failed", "roster_alive_exceeds_6w"])(
    "says in Swedish that the certificate failed when the API gives %s",
    async (key) => {
      promoteBunny.mockResolvedValue(promoted(key));
      render(
        <RegisterRabbitDialog
          open
          onClose={() => {}}
          bunny={undecidedKit}
          breeding={{ id: 4, litter_size: 4, litter_size6w: 4 }}
          herdId="G1"
        />,
      );
      fireEvent.click(screen.getByRole("button", { name: "Registrera" }));
      await screen.findByText(
        "Kaninen är registrerad, men intyget kunde inte skapas. Se eller skapa intyget på kaninens sida.",
      );
      expect(screen.queryByText(key, { exact: false })).toBeNull();
    },
    20000,
  );
});

describe("RegisterRabbitDialog with more kits alive than at 6 weeks (#931)", () => {
  const text =
    "1 unge i kullistan markeras som död, så att kullen har 4 levande efter 6 veckor.";
  const refused = (rows: unknown[] | null, changes = {}) => ({
    success: false,
    error: "Kullen har 5 levande i kullistan …",
    errorTitle: "roster_alive_exceeds_6w",
    errorStatus: 422,
    markDead: { litter: 5, count: 1, alive: 4, rows, text },
    ...changes,
  });
  const open = () =>
    render(
      <RegisterRabbitDialog
        open
        onClose={() => {}}
        bunny={undecidedKit}
        breeding={{ id: 4, litter_size: 5, litter_size6w: 4 }}
        herdId="G1"
      />,
    );
  // found, not got: it says something else while the last press is out
  const save = () => screen.findByRole("button", { name: "Registrera" });

  it("tells what it marks at the first press and marks it at the second", async () => {
    promoteBunny
      .mockResolvedValueOnce(refused(null))
      .mockResolvedValueOnce(
        refused(null, {
          errorStatus: 409,
          error: "Kullistan har ändrats sedan du öppnade formuläret.",
          errorTitle: "mark_dead_changed",
          markDead: {
            litter: 5,
            count: 2,
            alive: 3,
            rows: null,
            text: "2 ungar …",
          },
        }),
      )
      .mockResolvedValueOnce(promoted());
    open();
    fireEvent.click(await save());
    const told = await screen.findByText(text);
    expect(told.parentElement!.textContent).toContain(
      "Inget är sparat än. Stämmer det trycker du på Registrera igen.",
    );
    expect(promoteBunny.mock.lastCall?.[1]).not.toHaveProperty("mark_dead");
    fireEvent.click(await save());
    await screen.findByText("2 ungar …");
    screen.getByText(/^Kullistan har ändrats/);
    expect(promoteBunny.mock.lastCall?.[1]).toMatchObject({
      mark_dead: { litter: 5, count: 1, alive: 4 },
    });
    fireEvent.click(await save());
    await screen.findByText(/^Kanin registrerad som/);
    expect(promoteBunny.mock.lastCall?.[1]).toMatchObject({
      mark_dead: { litter: 5, count: 2, alive: 3 },
    });
  }, 20000);

  it("waits for the breeder to choose when the kits can be told apart", async () => {
    promoteBunny.mockResolvedValue(
      refused([
        { id: 11, name: "Unge 2", text: "Unge 2: hona" },
        { id: 12, name: "Unge 3", text: "Unge 3: hane" },
      ]),
    );
    open();
    fireEvent.click(await save());
    const box = await screen.findByRole("group", {
      name: "Vilken unge är död?",
    });
    expect(((await save()) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByText(/Vet inte/)).toBeNull(); // the queue's only
    fireEvent.click(within(box).getByRole("radio", { name: "Unge 3: hane" }));
    fireEvent.click(await save());
    await waitFor(() =>
      expect(promoteBunny.mock.lastCall?.[1]).toMatchObject({
        mark_dead: { litter: 5, count: 1, alive: 4, rows: [12] },
      }),
    );
  }, 20000);
});

describe("RegisterRabbitDialog refusals", () => {
  it.each([
    [
      "litter_size_required",
      "Litter size must be set before promotion",
      "Fyll i antal födda i kullen innan en unge kan registreras.",
    ],
    [
      "litter_full",
      "Kullen har redan lika många kaniner som antal födda.",
      "Kullen har redan lika många kaniner som antal födda.",
    ],
    [
      "litter_size_too_small",
      "Kullen har redan 3 kaniner eller ungar i kullistan, fler än 2 födda.",
      "Kullen har redan 3 kaniner eller ungar i kullistan, fler än 2 födda.",
    ],
    [
      "litter_size6w_preliminary",
      "Antalet levande vid 6 veckor är bara en förhandsuppgift. Ange det bekräftade antalet.",
      "Antalet levande vid 6 veckor är bara en förhandsuppgift. Ange det bekräftade antalet.",
    ],
    [
      "certificate_quota_exceeded",
      "Kullen har inga fler intyg kvar",
      "Kullen har inga fler intyg kvar: antalet intyg har nått antalet levande ungar vid 6 veckor.",
    ],
  ])(
    "explains %s",
    async (errorTitle, error, text) => {
      promoteBunny.mockResolvedValue({ success: false, error, errorTitle });
      render(
        <RegisterRabbitDialog
          open
          onClose={() => {}}
          bunny={undecidedKit}
          breeding={{ id: 4, litter_size: 4, litter_size6w: 4 }}
          herdId="G1"
        />,
      );
      fireEvent.click(screen.getByRole("button", { name: "Registrera" }));
      await screen.findByText(text);
    },
    20000,
  );
});

// drift #165: a mistyped paper number is corrected in the form, not by starting over
describe("RegisterRabbitDialog and the phone's Back", () => {
  it("steps back from the conflict to the form with what was typed, then out", async () => {
    const check = {
      stamboken_number: "G1-2511",
      paper_number: "G1-2521",
      status: "conflict",
      conflicts: [],
      choices: ["use_stamboken_number", "paper_is_right"],
      actions: [],
    };
    checkIndividualNumber.mockResolvedValue({ success: true, data: check });
    promoteBunny.mockResolvedValue({
      success: false,
      error: "Individnumret på pappersintyget stämmer inte med Stambokens.",
      errorTitle: "number_conflict",
      numberCheck: check,
    });
    const onClose = vi.fn();
    const back = () =>
      act(() => {
        window.dispatchEvent(new PopStateEvent("popstate"));
      });
    render(
      <RegisterRabbitDialog
        open
        onClose={onClose}
        bunny={undecidedKit}
        breeding={{ id: 4, litter_size: 4, litter_size6w: 4 }}
        herdId="G1"
      />,
    );
    fireEvent.mouseDown(screen.getByText("Digitalt"));
    fireEvent.click(screen.getByRole("option", { name: /Papper/ }));
    await attachCertificatePhoto();
    const certificate = screen.getByRole("textbox", { name: /^Intygsnummer/ });
    const paperNumber = screen.getByRole("textbox", {
      name: /^Individnummer på pappret/,
    });
    fireEvent.change(certificate, { target: { value: "P-77" } });
    fireEvent.change(paperNumber, { target: { value: "G1-2521" } });
    fireEvent.click(screen.getByRole("button", { name: "Registrera" }));
    const title = "Individnumret på pappret stämmer inte med Stamboken";
    await screen.findByRole("dialog", { name: title });
    await waitFor(() =>
      expect(
        (
          screen.getByRole("button", {
            name: "Pappret stämmer",
          }) as HTMLButtonElement
        ).disabled,
      ).toBe(false),
    );

    back();
    expect(screen.queryByRole("dialog", { name: title })).toBeNull();
    expect((certificate as HTMLInputElement).value).toBe("P-77");
    expect((paperNumber as HTMLInputElement).value).toBe("G1-2521");
    expect(onClose).not.toHaveBeenCalled();

    back();
    expect(onClose).toHaveBeenCalledOnce();
  }, 20000);
});

describe("RegisterRabbitDialog with a roster row", () => {
  const litter = { id: 4, litter_size: 4, litter_size6w: 4 };
  const renderRow = (
    bunny: Omit<typeof undecidedKit, "label" | "observed_sex"> & {
      label: string | null;
      observed_sex: string | null;
    } = undecidedKit,
    onClose = () => {},
  ) =>
    render(
      <RegisterRabbitDialog
        open
        onClose={onClose}
        bunny={bunny}
        position={2}
        breeding={litter}
        herdId="G1"
      />,
    );
  const save = () => screen.getByRole("button", { name: "Registrera" });
  const keyOf = (call: number) =>
    promoteBunny.mock.calls[call][1].registration_key;

  it("names the kit in the title by its Nr and label, and prefills the row's sex and colour", () => {
    renderRow({ ...undecidedKit, label: "Lilla", observed_sex: "male" });
    expect(
      screen.getByRole("dialog", { name: "Registrera unge 2 – Lilla" }),
    ).toBeTruthy();
    expect(screen.getAllByRole("combobox").map((c) => c.textContent)).toContain(
      "Hane",
    );
    expect(
      (screen.getByRole("textbox", { name: /^Namn/ }) as HTMLInputElement)
        .value,
    ).toBe("Lilla");
  });

  it("names Kön, Färg and Intyg for a screen reader", async () => {
    vi.mocked(getColors).mockResolvedValueOnce({
      Gotlandskanin: [{ id: 11, name: "Svart", comment: null }],
    });
    renderRow();
    // Färg is the colour list's combobox once it has loaded, not the free-text fallback
    expect(await screen.findByRole("combobox", { name: /^Färg/ })).toBeTruthy();
    expect(screen.getByRole("combobox", { name: /^Kön/ })).toBeTruthy();
    expect(screen.getByRole("combobox", { name: /^Intyg/ })).toBeTruthy();
  });

  it("names the kit without a label by its Nr alone", () => {
    renderRow();
    expect(
      screen.getByRole("dialog", { name: "Registrera unge 2" }),
    ).toBeTruthy();
  });

  it("defaults to Digitalt and keeps Papper selectable", () => {
    renderRow();
    fireEvent.mouseDown(screen.getByText("Digitalt"));
    const options = screen.getAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual(["Papper", "Digitalt"]);
    expect(options.every((o) => o.getAttribute("aria-disabled") === null)).toBe(
      true,
    );
  });

  it("sends photo_item_id and attested with a paper certificate, and refuses without them (#463)", async () => {
    promoteBunny.mockResolvedValue(promoted());
    renderRow(undecidedKit);
    fireEvent.mouseDown(screen.getByText("Digitalt"));
    fireEvent.click(screen.getByRole("option", { name: /Papper/ }));
    fireEvent.change(screen.getByRole("textbox", { name: /^Intygsnummer/ }), {
      target: { value: "P-77" },
    });
    fireEvent.change(
      screen.getByRole("textbox", { name: /^Individnummer på pappret/ }),
      { target: { value: "G1-2511" } },
    );
    fireEvent.click(save());
    expect(
      await screen.findByText("Ladda upp fotot av intyget först."),
    ).toBeTruthy();
    await chooseCertificatePhoto();
    fireEvent.click(save());
    expect(
      await screen.findByText(
        "Bekräfta att uppgifterna stämmer med pappersintyget.",
      ),
    ).toBeTruthy();
    expect(promoteBunny).not.toHaveBeenCalled();
    tickAttestation();
    fireEvent.click(save());
    await waitFor(() => expect(promoteBunny).toHaveBeenCalledTimes(1));
    expect(promoteBunny.mock.calls[0][1]).toMatchObject({
      certificate_type: "paper",
      photo_item_id: PHOTO_ITEM_ID,
      attested: true,
    });
  }, 20000);

  it("offers no digital certificate in a herd the user does not belong to, such as the genebank manager's view of a member's herd", () => {
    userNow.is_owner = ["G2"];
    renderRow();
    // the server answers digital_certificate_forbidden (403): paper is the choice, and the dialog says why
    expect(screen.queryByText("Digitalt")).toBeNull();
    fireEvent.mouseDown(screen.getByText("Papper"));
    const options = screen.getAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual(["Papper", "Digitalt"]);
    expect(options[0].getAttribute("aria-disabled")).toBeNull();
    expect(options[1].getAttribute("aria-disabled")).toBe("true");
    expect(
      screen.getByText(/Bara den som har tillgång till besättningen/),
    ).toBeTruthy();
  });

  it("offers no digital certificate to an account without a name: it goes on the certificate", () => {
    userNow.fullname = "  ";
    renderRow();
    expect(screen.queryByText("Digitalt")).toBeNull();
    fireEvent.mouseDown(screen.getByText("Papper"));
    expect(
      screen
        .getByRole("option", { name: "Digitalt" })
        .getAttribute("aria-disabled"),
    ).toBe("true");
    expect(screen.getByText(/Ditt konto saknar namn/)).toBeTruthy();
  });

  it("brings a refusal into view: it shows above the form, far from the button", async () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    promoteBunny.mockResolvedValue({
      success: false,
      error: "Åtkomst nekad",
      errorStatus: 403,
    });
    renderRow();
    fireEvent.click(save());
    const alert = await screen.findByText("Åtkomst nekad");
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalled());
    expect(alert.closest('[role="alert"]')).toBe(
      scrollIntoView.mock.contexts[0],
    );
  });

  it("keeps the key after a lost answer, also when the dialog is closed and reopened, until an answer comes", async () => {
    promoteBunny.mockResolvedValue({
      success: false,
      error: "unexpected_error",
    });
    const first = renderRow();
    fireEvent.click(save());
    await waitFor(() => expect(promoteBunny).toHaveBeenCalledTimes(1));
    const key = keyOf(0);
    expect(key).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-/);
    expect(sessionStorage.getItem("registration-key:prod:G1:4")).toBe(key);

    // no status (a rejected action) or a 5xx is as unsure: the key stays, and the text says so
    await screen.findByText(/Svaret kom inte fram/);
    await waitFor(() =>
      expect((save() as HTMLButtonElement).disabled).toBe(false),
    );
    promoteBunny.mockResolvedValue({
      success: false,
      error: "x",
      errorStatus: 502,
    });
    fireEvent.click(save());
    await waitFor(() => expect(promoteBunny).toHaveBeenCalledTimes(2));
    expect(keyOf(1)).toBe(key);

    first.unmount();
    promoteBunny.mockResolvedValue({
      success: false,
      error: "Ogiltig färg",
      errorTitle: "unknown_color",
      errorStatus: 422,
    });
    renderRow();
    fireEvent.click(save());
    await waitFor(() => expect(promoteBunny).toHaveBeenCalledTimes(3));
    expect(keyOf(2)).toBe(key);
    // a 422 came before the key was used: the key stays, the next try sends it again
    await waitFor(() =>
      expect((save() as HTMLButtonElement).disabled).toBe(false),
    );
    expect(sessionStorage.getItem("registration-key:prod:G1:4")).toBe(key);
    promoteBunny.mockResolvedValue(promoted());
    fireEvent.click(save());
    await waitFor(() => expect(promoteBunny).toHaveBeenCalledTimes(4));
    expect(keyOf(3)).toBe(key);
    await screen.findByText("Kanin registrerad som G1-2511");
    expect(sessionStorage.getItem("registration-key:prod:G1:4")).toBeNull();
  }, 20000);

  it("saves the key before the call is sent, and keeps it when the action is rejected or times out", async () => {
    let storedDuringCall: string | null = null;
    promoteBunny.mockImplementationOnce(async () => {
      storedDuringCall = sessionStorage.getItem("registration-key:prod:G1:4");
      throw new Error("lost connection to Next");
    });
    renderRow();
    fireEvent.click(save());
    await screen.findByText(/Svaret kom inte fram/);
    expect(storedDuringCall).toMatch(/^[0-9a-f]{8}-/);
    expect(sessionStorage.getItem("registration-key:prod:G1:4")).toBe(
      storedDuringCall,
    );

    // fetchApi's own timeout is a 408: as unsure as no answer
    promoteBunny.mockResolvedValueOnce({
      success: false,
      error: "Servern svarade inte i tid",
      errorTitle: "Timeout",
      errorStatus: 408,
    });
    await waitFor(() =>
      expect((save() as HTMLButtonElement).disabled).toBe(false),
    );
    fireEvent.click(save());
    await waitFor(() => expect(promoteBunny).toHaveBeenCalledTimes(2));
    await screen.findByText(/Svaret kom inte fram/);
    expect(keyOf(1)).toBe(storedDuringCall);
    expect(sessionStorage.getItem("registration-key:prod:G1:4")).toBe(
      storedDuringCall,
    );
  }, 20000);

  it("names the pending key by herd, mother and birth date: the same for every way in", async () => {
    sessionStorage.setItem(
      "registration-key:prod:G1:G1-1911:2025-05-10",
      "22222222-2222-4222-8222-222222222222",
    );
    promoteBunny.mockResolvedValue({ success: false, error: "x" });
    render(
      <RegisterRabbitDialog
        open
        onClose={() => {}}
        bunny={undecidedKit}
        breeding={{
          ...litter,
          mother: "G1-1911",
          birth_date: "2025-05-10",
          litter_number: 1,
        }}
        herdId="G1"
      />,
    );
    fireEvent.click(save());
    await waitFor(() => expect(promoteBunny).toHaveBeenCalledOnce());
    expect(keyOf(0)).toBe("22222222-2222-4222-8222-222222222222");
  }, 20000);

  it("keeps the key through a 408 and a 401 until the registration goes through", async () => {
    promoteBunny.mockResolvedValueOnce({
      success: false,
      error: "Servern svarade inte i tid",
      errorTitle: "Timeout",
      errorStatus: 408,
    });
    renderRow();
    fireEvent.click(save());
    await waitFor(() => expect(promoteBunny).toHaveBeenCalledTimes(1));
    const key = keyOf(0);
    await waitFor(() =>
      expect((save() as HTMLButtonElement).disabled).toBe(false),
    );
    promoteBunny.mockResolvedValueOnce({
      success: false,
      error: "Session expired",
      errorTitle: "Not authenticated",
      errorStatus: 401,
    });
    fireEvent.click(save());
    await waitFor(() => expect(promoteBunny).toHaveBeenCalledTimes(2));
    expect(keyOf(1)).toBe(key);
    await waitFor(() =>
      expect((save() as HTMLButtonElement).disabled).toBe(false),
    );
    expect(sessionStorage.getItem("registration-key:prod:G1:4")).toBe(key);
    promoteBunny.mockResolvedValueOnce(promoted());
    fireEvent.click(save());
    await screen.findByText("Kanin registrerad som G1-2511");
    expect(keyOf(2)).toBe(key);
    expect(sessionStorage.getItem("registration-key:prod:G1:4")).toBeNull();
  }, 20000);

  it("keeps one pending key per database: a success in the test environment leaves the production key", async () => {
    const prodKey = "11111111-1111-4111-8111-111111111111";
    sessionStorage.setItem("registration-key:prod:G1:4", prodKey);
    modeNow.value = "demo";
    promoteBunny.mockResolvedValue(promoted());
    renderRow();
    fireEvent.click(save());
    await screen.findByText("Kanin registrerad som G1-2511");
    expect(keyOf(0)).not.toBe(prodKey);
    expect(sessionStorage.getItem("registration-key:demo:G1:4")).toBeNull();
    expect(sessionStorage.getItem("registration-key:prod:G1:4")).toBe(prodKey);
  }, 20000);

  it("says when the answer was a replay of a registration that had gone through", async () => {
    promoteBunny.mockResolvedValue({ ...promoted(), replayed: true });
    renderRow();
    fireEvent.click(save());
    await screen.findByText(
      "Registreringen hade redan gått igenom: kaninen är G1-2511.",
    );
    expect(screen.queryByText("Kanin registrerad som G1-2511")).toBeNull();
  }, 20000);

  it("clears the key after a registration", async () => {
    sessionStorage.setItem(
      "registration-key:prod:G1:4",
      "11111111-1111-4111-8111-111111111111",
    );
    promoteBunny.mockResolvedValue(promoted());
    renderRow();
    fireEvent.click(save());
    await screen.findByText("Kanin registrerad som G1-2511");
    expect(keyOf(0)).toBe("11111111-1111-4111-8111-111111111111");
    expect(sessionStorage.getItem("registration-key:prod:G1:4")).toBeNull();
  }, 20000);

  it("shows the detail and a link to the rabbit the key already made", async () => {
    promoteBunny.mockResolvedValue({
      success: false,
      error:
        "Kaninen registrerades redan som G1-2511. Ändra uppgifterna på kaninens sida.",
      errorTitle: "registration_key_reused",
      errorStatus: 409,
      errorNumber: "G1-2511",
    });
    sessionStorage.setItem(
      "registration-key:prod:G1:4",
      "11111111-1111-4111-8111-111111111111",
    );
    renderRow();
    fireEvent.click(save());
    await screen.findByText(/Kaninen registrerades redan som G1-2511/);
    expect(
      screen.getByRole("link", { name: "Visa G1-2511" }).getAttribute("href"),
    ).toBe("/stamboken/individ/G1-2511");
    expect(sessionStorage.getItem("registration-key:prod:G1:4")).toBeNull();
  }, 20000);
});

describe("RegisterRabbitDialog takes the row's colour note", () => {
  const register = async (typed?: string) => {
    promoteBunny.mockResolvedValue({ success: false, error: "x" });
    render(
      <RegisterRabbitDialog
        open
        onClose={() => {}}
        bunny={{
          id: 9,
          breeding_id: 4,
          slot_order: 1,
          observed_sex: "female",
          observed_color: "Viltgrå",
          color_note: "lite ljus",
          label: null,
          notes: null,
          fate: "undecided",
          provisional_number: "G1-2511",
          individual: null,
        }}
        breeding={{ id: 4, litter_size: 4, litter_size6w: 4 }}
        herdId="G1"
      />,
    );
    const note = screen.getByRole("textbox", {
      name: "Färganteckning",
    }) as HTMLInputElement;
    expect(note.value).toBe("lite ljus");
    if (typed !== undefined)
      fireEvent.change(note, { target: { value: typed } });
    fireEvent.click(screen.getByRole("button", { name: "Registrera" }));
    await waitFor(() => expect(promoteBunny).toHaveBeenCalledTimes(1));
    return promoteBunny.mock.calls[0][1];
  };

  it("filled in from the row", async () => {
    expect(await register()).toMatchObject({
      color: "Viltgrå",
      color_note: "lite ljus",
    });
  }, 20000);

  it('sends "" when it is taken away, so the server does not take the row\'s', async () => {
    expect((await register("")).color_note).toBe("");
  }, 20000);
});

describe("RegisterRabbitDialog from a row without a note", () => {
  it('sends "", so a note written meanwhile does not follow unseen', async () => {
    promoteBunny.mockResolvedValue({ success: false, error: "x" });
    render(
      <RegisterRabbitDialog
        open
        onClose={() => {}}
        bunny={{
          id: 9,
          breeding_id: 4,
          slot_order: 1,
          observed_sex: "female",
          observed_color: "Viltgrå",
          label: null,
          notes: null,
          fate: "undecided",
          provisional_number: "G1-2511",
          individual: null,
        }}
        breeding={{ id: 4, litter_size: 4, litter_size6w: 4 }}
        herdId="G1"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Registrera" }));
    await waitFor(() => expect(promoteBunny).toHaveBeenCalledTimes(1));
    expect(promoteBunny.mock.calls[0][1].color_note).toBe("");
  }, 20000);
});
