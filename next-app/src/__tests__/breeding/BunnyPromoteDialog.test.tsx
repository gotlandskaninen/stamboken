import React from "react";
import { describe, it, expect, afterEach, vi } from "vitest";
import {
  render,
  screen,
  cleanup,
  fireEvent,
  waitFor,
  act,
} from "@testing-library/react";
import "@/i18n";
import { BunnyPromoteDialog } from "@/components/herd/BunnyPromoteDialog";

const {
  promoteBunny,
  updateBreeding,
  checkIndividualNumber,
  checkLitterOrder,
  renumberLitters,
} = vi.hoisted(() => ({
  promoteBunny: vi.fn(),
  updateBreeding: vi.fn(),
  checkIndividualNumber: vi.fn(),
  checkLitterOrder: vi.fn(),
  renumberLitters: vi.fn(),
}));

vi.mock("@/app/(app)/stamboken/(dashboard)/min-besattning/actions", () => ({
  promoteBunny,
  updateBreeding,
  checkIndividualNumber,
  checkLitterOrder,
  renumberLitters,
  getColors: vi.fn().mockResolvedValue(null),
}));
vi.mock("@/lib/mode-context", () => ({ useMode: () => "prod" }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("BunnyPromoteDialog without alive at 6 weeks", () => {
  it("asks for it before a certificate and sends it with the registration", async () => {
    promoteBunny.mockResolvedValue({
      success: false,
      error:
        "Kullen har 3 levande i kullistan men 2 levande vid 6 veckor. Markera 1 kaniner som döda innan intyg kan utfärdas.",
      errorTitle: "roster_alive_exceeds_6w",
    });
    render(
      <BunnyPromoteDialog
        open
        onClose={() => {}}
        onPromoted={() => {}}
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
      screen.queryByLabelText(/Levande i kullen efter 6 veckor/);
    // A certificate is always issued (digital by default): the field shows at once
    expect(screen.getByText("Digitalt")).toBeTruthy(); // the certificate select
    const save = screen.getByRole("button", { name: "Registrera" });
    expect(field()).not.toBeNull();
    expect((save as HTMLButtonElement).disabled).toBe(true);

    fireEvent.change(field()!, { target: { value: "2" } });
    fireEvent.click(save);

    await screen.findByText(/Markera 1 kaniner som döda/);
    // Saved by the promote's own transaction: a refused registration leaves the litter as it was
    expect(promoteBunny).toHaveBeenCalledWith(
      9,
      expect.objectContaining({
        certificate_type: "digital",
        litter_size6w: 2,
      }),
      "prod",
    );
    await waitFor(() => expect(promoteBunny).toHaveBeenCalledTimes(1));
    // Refused for the roster: kept on the litter so the roster offers the kits to mark dead
    await waitFor(() =>
      expect(updateBreeding).toHaveBeenCalledWith(
        4,
        { litter_size6w: 2 },
        "prod",
      ),
    );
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
      <BunnyPromoteDialog
        open
        onClose={() => {}}
        onPromoted={() => {}}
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
    fireEvent.change(screen.getByLabelText(/^Intygsnummer/), {
      target: { value: "P-77" },
    });
    fireEvent.change(screen.getByLabelText(/^Individnummer på pappret/), {
      target: { value: "G1-2512" },
    });
    fireEvent.change(screen.getByLabelText(/Levande i kullen efter 6 veckor/), {
      target: { value: "2" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Registrera" }));

    await screen.findByRole("dialog", {
      name: "Individnumret på pappret stämmer inte med Stamboken",
    });
    expect(promoteBunny).toHaveBeenCalledWith(
      9,
      expect.objectContaining({ paper_number: "G1-2512", litter_size6w: 2 }),
      "prod",
    );
    expect(updateBreeding).not.toHaveBeenCalled();
  }, 20000); // the full MUI dialog renders slowly under the parallel suite
});

describe("BunnyPromoteDialog litter renumbering", () => {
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
      <BunnyPromoteDialog
        open
        onClose={() => {}}
        onPromoted={() => {}}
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
        }}
        herdId="G1"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Registrera" }));
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Numrera om kullar automatiskt",
      }),
    );

    await screen.findByText("Kunde inte numrera om kullarna");
    // Not stuck: both buttons are usable again and the dialog can be dismissed.
    expect(
      (
        screen.getByRole("button", {
          name: "Numrera om kullar automatiskt",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false);
    expect(
      (screen.getByRole("button", { name: "Avbryt" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
  }, 20000);
});

describe("BunnyPromoteDialog renumber bound to the list shown (#397)", () => {
  const conflict = {
    breeding_id: 4,
    current_litter_number: 3,
    suggested_litter_number: 2,
    birth_date: "2025-05-01",
  };
  const renderDialog = () =>
    render(
      <BunnyPromoteDialog
        open
        onClose={() => {}}
        onPromoted={() => {}}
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
        }}
        herdId="G1"
      />,
    );
  const confirm = async () => {
    fireEvent.click(screen.getByRole("button", { name: "Registrera" }));
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Numrera om kullar automatiskt",
      }),
    );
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
  }, 20000);

  it("shows the new list when it changed, and registers when nothing blocks any more", async () => {
    promoteBunny.mockResolvedValue({
      success: false,
      error: "x",
      errorTitle: "litter_order_conflict",
    });
    checkLitterOrder
      .mockResolvedValueOnce({
        success: true,
        data: { consistent: false, conflicts: [conflict], digest: "d1" },
      })
      .mockResolvedValueOnce({
        success: true,
        data: { consistent: false, conflicts: [conflict], digest: "d2" },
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
    expect(promoteBunny).toHaveBeenCalledTimes(1);
    fireEvent.click(
      screen.getByRole("button", { name: "Numrera om kullar automatiskt" }),
    );
    await waitFor(() => expect(promoteBunny).toHaveBeenCalledTimes(2));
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
describe("BunnyPromoteDialog on a litter with a preliminary count", () => {
  it("asks for alive at 6 weeks and sends it", async () => {
    promoteBunny.mockResolvedValue({ success: false, error: "x" });
    render(
      <BunnyPromoteDialog
        open
        onClose={() => {}}
        onPromoted={() => {}}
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
    fireEvent.change(screen.getByLabelText(/Levande i kullen efter 6 veckor/), {
      target: { value: "3" },
    });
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
      individual: { number: "G1-2511", name: null },
      certificate: null,
      certificate_error,
    },
  };
}

describe("BunnyPromoteDialog after a registration", () => {
  it("reads the roster again when the cross on a phone closes it", async () => {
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
      const onPromoted = vi.fn();
      const onClose = vi.fn();
      render(
        <BunnyPromoteDialog
          open
          onClose={onClose}
          onPromoted={onPromoted}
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
      expect(onPromoted).toHaveBeenCalledTimes(1);
      expect(onClose).not.toHaveBeenCalled();
    } finally {
      window.matchMedia = matchMedia;
    }
  }, 20000);

  it("closes on Avbryt after an out-of-order refusal", async () => {
    promoteBunny.mockResolvedValue({
      success: false,
      error: "Promote bunnies in slot order (lowest keeper first)",
      errorTitle: "out_of_order",
    });
    const onPromoted = vi.fn();
    const onClose = vi.fn();
    render(
      <BunnyPromoteDialog
        open
        onClose={onClose}
        onPromoted={onPromoted}
        bunny={undecidedKit}
        breeding={{ id: 4, litter_size: 4, litter_size6w: 4 }}
        herdId="G1"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Registrera" }));
    await screen.findByText("Måste registreras i ordning");
    const cancel = screen.getAllByRole("button", {
      name: "Avbryt",
    })[0] as HTMLButtonElement;
    await waitFor(() => expect(cancel.disabled).toBe(false)); // the transition
    fireEvent.click(cancel);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onPromoted).not.toHaveBeenCalled();
  }, 20000);

  it("offers the next kit only when there is one", async () => {
    promoteBunny.mockResolvedValue(promoted());
    const onRegisterAnother = vi.fn();
    const { rerender } = render(
      <BunnyPromoteDialog
        open
        onClose={() => {}}
        onPromoted={() => {}}
        onRegisterAnother={onRegisterAnother}
        bunny={undecidedKit}
        breeding={{ id: 4, litter_size: 4, litter_size6w: 4 }}
        herdId="G1"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Registrera" }));
    const historyBack = vi.spyOn(window.history, "back");
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Registrera en till i kullen",
      }),
    );
    expect(onRegisterAnother).toHaveBeenCalledTimes(1);
    // the dialog's history entry goes with it (drift #165)
    expect(historyBack).toHaveBeenCalledTimes(1);
    historyBack.mockRestore();

    rerender(
      <BunnyPromoteDialog
        open
        onClose={() => {}}
        onPromoted={() => {}}
        bunny={undecidedKit}
        breeding={{ id: 4, litter_size: 4, litter_size6w: 4 }}
        herdId="G1"
      />,
    );
    expect(
      screen.queryByRole("button", { name: "Registrera en till i kullen" }),
    ).toBeNull();
  }, 20000);

  it.each(["individual_lookup_failed", "roster_alive_exceeds_6w"])(
    "says in Swedish that the certificate failed when the API gives %s",
    async (key) => {
      promoteBunny.mockResolvedValue(promoted(key));
      render(
        <BunnyPromoteDialog
          open
          onClose={() => {}}
          onPromoted={() => {}}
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

describe("BunnyPromoteDialog refusals", () => {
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
        <BunnyPromoteDialog
          open
          onClose={() => {}}
          onPromoted={() => {}}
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
describe("BunnyPromoteDialog and the phone's Back", () => {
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
      <BunnyPromoteDialog
        open
        onClose={onClose}
        onPromoted={() => {}}
        bunny={undecidedKit}
        breeding={{ id: 4, litter_size: 4, litter_size6w: 4 }}
        herdId="G1"
      />,
    );
    fireEvent.mouseDown(screen.getByText("Digitalt"));
    fireEvent.click(screen.getByRole("option", { name: /Papper/ }));
    const certificate = screen.getByLabelText(/^Intygsnummer/);
    const paperNumber = screen.getByLabelText(/^Individnummer på pappret/);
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
