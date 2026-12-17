import React from "react";
import { describe, it, expect, afterEach, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import {
  act,
  render,
  screen,
  cleanup,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import sv from "../../../messages/sv.json";
import i18next from "i18next";
import { ThemeProvider, createTheme } from "@mui/material/styles";
import { BreedingList } from "@/components/herd/BreedingList";
import { SnackbarProvider } from "@/components/SnackbarProvider";
import {
  checkLitterOrder,
  getLitterRoster,
  renumberLitters,
} from "@/app/(app)/stamboken/(dashboard)/min-besattning/actions";

vi.mock("@/lib/mode-context", () => ({ useMode: () => "prod" }));
vi.mock("@/components/herd/RegisterRabbitDialog", () => ({
  RegisterRabbitDialog: (props: {
    bunny?: { id: number };
    position?: number;
    breeding: { id: number };
    onRegisterAnother?: () => void;
  }) => (
    <div
      data-testid="register-rabbit-dialog"
      data-breeding={props.breeding.id}
      data-bunny={props.bunny?.id ?? ""}
      data-position={props.position ?? ""}
      data-another={props.onRegisterAnother ? "yes" : "no"}
    />
  ),
}));
vi.mock(
  "@/app/(app)/stamboken/(dashboard)/min-besattning/actions",
  async (original) => ({
    ...(await original<object>()),
    checkLitterOrder: vi.fn(async () => ({
      success: true,
      data: { consistent: true, conflicts: [], digest: "d0" },
    })),
    getLitterRoster: vi.fn(async () => ({
      success: true,
      data: [],
      unlisted: [],
    })),
    renumberLitters: vi.fn(async () => ({
      success: true,
      data: { changes: [] },
    })),
  }),
);

const theme = createTheme();
const swedish = i18next.createInstance();
swedish.init({ lng: "sv", resources: { sv: { translation: sv } } });

// Mock the i18n module
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) => {
      if (
        key.startsWith("breeding.registrationClosed.") ||
        key === "addRabbit.errorMaxReached" ||
        /^(addRabbit\.conflict\.flow\.|numberConflict\.|common\.(close|retry|cancel)|breeding\.(deleteLitter|cannotDelete))/.test(
          key,
        )
      )
        return swedish.t(key, opts);
      const translations: Record<string, string> = {
        "breeding.noBreedings":
          "Inga kullar eller parningar registrerade ännu.",
        "breeding.litterSize": "födda",
        "breeding.aliveAt6wShort": "vid 6v",
        "breeding.born": "Född",
        "breeding.mating": "Parning",
        "breeding.details": "Detaljer",
        "breeding.preliminary": "preliminärt",
        "breeding.confirmCount": "Bekräfta antalet",
      };
      return translations[key] || key;
    },
  }),
}));

const mockBreedings = [
  {
    id: 1,
    mother: "G1274-2041",
    mother_name: "Emma",
    father: "G1158-1624",
    father_name: "Eric",
    birth_date: "2026-03-15",
    breed_date: "2026-02-12",
    litter_size: 6,
    litter_size6w: 5,
    birth_notes: "",
    breed_notes: "",
  },
  {
    id: 2,
    mother: "G1274-2042",
    mother_name: "Charlie",
    father: "G1310-1814",
    father_name: "Asceron",
    birth_date: "2023-05-06",
    breed_date: "2023-04-05",
    litter_size: 9,
    litter_size6w: 4,
    birth_notes: "Stor kull",
    breed_notes: "",
  },
  {
    id: 3,
    mother: "G1115-1971",
    mother_name: "Gryningsvinda",
    father: "G1310-1814",
    father_name: "Asceron",
    birth_date: null,
    breed_date: "2024-04-10",
    litter_size: null,
    litter_size6w: null,
    birth_notes: null,
    breed_notes: "Planerad parning",
  },
];

function renderWithTheme(ui: React.ReactElement) {
  // a wrapper, so that rerender keeps the providers
  return render(ui, {
    wrapper: ({ children }) => (
      <ThemeProvider theme={theme}>
        <SnackbarProvider>{children}</SnackbarProvider>
      </ThemeProvider>
    ),
  });
}

afterEach(cleanup);

describe("BreedingList", () => {
  it("renders breeding entries with parent names", () => {
    renderWithTheme(
      <BreedingList breedings={mockBreedings} isLoading={false} />,
    );

    // Mother × Father names should be visible
    expect(screen.getByText(/Emma/)).toBeDefined();
    expect(screen.getByText(/Eric/)).toBeDefined();
    expect(screen.getByText(/Charlie/)).toBeDefined();
    // Asceron appears in two breedings (id 2 and 3)
    expect(screen.getAllByText(/Asceron/).length).toBe(2);
    expect(screen.getByText(/Gryningsvinda/)).toBeDefined();
  });

  it("renders Okänd instead of a link for a litter without parents", () => {
    const orphan = [
      {
        ...mockBreedings[0],
        mother: null,
        mother_name: null,
        father: null,
        father_name: null,
      },
    ];
    const { container } = renderWithTheme(
      <BreedingList breedings={orphan} isLoading={false} />,
    );
    expect(screen.getAllByText("Okänd").length).toBe(2);
    expect(container.querySelector('a[href$="/individ/null"]')).toBeNull();
  });

  it("shows year group headers", () => {
    renderWithTheme(
      <BreedingList breedings={mockBreedings} isLoading={false} />,
    );

    // Litters group by birth year; the 2024 mating has no birth date yet and
    // therefore renders in the leading "Pågående parningar" section instead of
    // a 2024 year group (handoff README).
    expect(screen.getByText("2026")).toBeDefined();
    expect(screen.getByText("2023")).toBeDefined();
    expect(screen.getByText("Pågående parningar")).toBeDefined();
    expect(screen.queryByText("2024")).toBeNull();
  });

  it("shows empty state when no breedings", () => {
    renderWithTheme(<BreedingList breedings={[]} isLoading={false} />);

    expect(
      screen.getByText("Inga kullar eller parningar registrerade ännu."),
    ).toBeDefined();
  });

  it("shows loading spinner when isLoading", () => {
    renderWithTheme(<BreedingList breedings={[]} isLoading={true} />);

    expect(screen.getByRole("progressbar")).toBeDefined();
  });

  it("shows litter size chip for entries with litter_size", () => {
    renderWithTheme(
      <BreedingList breedings={mockBreedings} isLoading={false} />,
    );

    // First breeding: 6 födda, 5 vid 6v
    expect(screen.getByText("6 födda, 5 vid 6v")).toBeDefined();
    // Second breeding: 9 födda, 4 vid 6v
    expect(screen.getByText("9 födda, 4 vid 6v")).toBeDefined();
  });

  it("expands card on click to show details", () => {
    renderWithTheme(
      <BreedingList breedings={mockBreedings} isLoading={false} />,
    );

    // The second breeding has birth_notes "Stor kull"
    // Before clicking, the note should not be visible (collapsed)
    // Click on the second breeding card to expand it
    const charlieText = screen.getByText(/Charlie/);
    const card = charlieText.closest('[data-testid="breeding-card"]');
    expect(card).not.toBeNull();
    fireEvent.click(card!);

    // After expanding, "Stor kull" should be visible
    expect(screen.getByText("Stor kull")).toBeDefined();
  });

  it("lists the offspring under Avkommor only when the kullista is not shown", () => {
    const litter = [
      {
        ...mockBreedings[1],
        individuals: [{ number: "G1274-2311", name: "Junior", sex: "male" }],
      },
    ];
    renderWithTheme(<BreedingList breedings={litter} isLoading={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Detaljer" }));
    expect(screen.getByText(/breeding\.offspring/)).toBeDefined();
    cleanup();

    // The kullista lists the same rabbits with links: no second list above it
    renderWithTheme(
      <BreedingList
        breedings={litter}
        isLoading={false}
        canEdit
        herdId="G1274"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Detaljer" }));
    expect(screen.queryByText(/breeding\.offspring/)).toBeNull();
  });

  it("marks a preliminary litter and confirms its count as it stands", () => {
    const onConfirmCount = vi.fn(() => Promise.resolve(true));
    const preliminary = [
      {
        ...mockBreedings[0],
        litter_size6w: 6,
        litter_size6w_preliminary: true,
      },
    ];
    renderWithTheme(
      <BreedingList
        breedings={preliminary}
        isLoading={false}
        canEdit
        onConfirmCount={onConfirmCount}
      />,
    );
    expect(screen.getByText(/6 vid 6v \(preliminärt\)/)).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Detaljer" }));
    fireEvent.click(screen.getByRole("button", { name: "Bekräfta antalet" }));
    expect(onConfirmCount).toHaveBeenCalledWith(1, 6);
  });

  it("has no preliminary mark or button on a confirmed litter", () => {
    renderWithTheme(
      <BreedingList
        breedings={[mockBreedings[0]]}
        isLoading={false}
        canEdit
        onConfirmCount={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Detaljer" }));
    expect(screen.queryByText(/preliminärt/)).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Bekräfta antalet" }),
    ).toBeNull();
  });
});

// The server decides whether registering in the litter waits for a renumber: promotion's rule, where a paper
// certificate's number may skip ahead (step-4b review), and an unnumbered litter born before a numbered one, an open
// mating counted from its date + 30 days (#397).
describe("BreedingList's register button", () => {
  it.each([
    [
      "litter_size",
      "Alla platser i kullen är använda. Föddes det fler ungar? Tryck Redigera och rätta antalet födda.",
    ],
    ["no_litter_number", sv.breeding.registrationClosed.no_litter_number],
    ["ceiling", sv.addRabbit.errorMaxReached],
  ])("disables registration and explains %s on the card", (reason, message) => {
    renderWithTheme(
      <BreedingList
        breedings={[{ ...mockBreedings[1], registration_closed: reason }]}
        isLoading={false}
        canEdit
        herdId="G1274"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Detaljer" }));
    const button = screen.getByRole("button", { name: "addRabbit.title" });
    expect(button).toBeDisabled();
    expect(screen.getByText(message, { selector: "p.sb-meta" })).toBeVisible();
    expect(button).toHaveAccessibleDescription(message);
  });

  it("asks the server about this litter when registration_closed is absent", async () => {
    renderWithTheme(
      <BreedingList
        breedings={[{ ...mockBreedings[1], birth_date: "2025-05-06" }]}
        isLoading={false}
        canEdit
        herdId="G1274"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Detaljer" }));
    fireEvent.click(screen.getByRole("button", { name: "addRabbit.title" }));
    await vi.waitFor(() =>
      expect(checkLitterOrder).toHaveBeenCalledWith(
        "G1274",
        2025,
        false,
        mockBreedings[1].id,
      ),
    );
  });

  const kit = (id: number, fate: string, individual: object | null = null) => ({
    id,
    breeding_id: 2,
    slot_order: id,
    observed_sex: null,
    observed_color: null,
    label: null,
    notes: null,
    fate,
    provisional_number: null,
    individual,
  });
  // The card's own roster reads it too, so the answer stays until the test is done
  afterEach(() =>
    vi.mocked(getLitterRoster).mockResolvedValue({
      success: true,
      data: [],
      unlisted: [],
    }),
  );
  const clickRegister = (litterNumber: number | null = 1) => {
    renderWithTheme(
      <BreedingList
        breedings={[
          {
            ...mockBreedings[1],
            birth_date: "2025-05-06",
            litter_number: litterNumber,
          },
        ]}
        isLoading={false}
        canEdit
        herdId="G1274"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Detaljer" }));
    fireEvent.click(screen.getByRole("button", { name: "addRabbit.title" }));
  };

  it("opens the dialog with the litter's first open kit and its Nr", async () => {
    vi.mocked(getLitterRoster).mockResolvedValue({
      success: true,
      data: [
        kit(10, "died"),
        kit(11, "undecided", { number: "G1274-2511" }),
        kit(12, "undecided"),
        kit(13, "undecided"),
      ],
      unlisted: [{ number: "G1274-2501" }],
    } as never);
    clickRegister();
    const dialog = await screen.findByTestId("register-rabbit-dialog");
    expect(dialog.dataset.bunny).toBe("12");
    expect(dialog.dataset.position).toBe("4"); // one rabbit without a row, then rows 1-3
    expect(dialog.dataset.breeding).toBe(String(mockBreedings[1].id));
  });

  it("opens the dialog with the litter alone when no kit is open", async () => {
    vi.mocked(getLitterRoster).mockResolvedValue({
      success: true,
      data: [kit(10, "died"), kit(11, "kept_unregistered")],
      unlisted: [],
    } as never);
    clickRegister();
    const dialog = await screen.findByTestId("register-rabbit-dialog");
    expect(dialog.dataset.bunny).toBe("");
    expect(dialog.dataset.breeding).toBe(String(mockBreedings[1].id));
  });

  it("offers Registrera en till only when another open kit has a number", async () => {
    const numbered = (id: number) => ({
      ...kit(id, "undecided"),
      provisional_number: `G1274-251${id}`,
    });
    vi.mocked(getLitterRoster).mockResolvedValue({
      success: true,
      data: [numbered(1), numbered(2)],
      unlisted: [],
    } as never);
    clickRegister();
    expect(
      (await screen.findByTestId("register-rabbit-dialog")).dataset.another,
    ).toBe("yes");
    cleanup();
    vi.mocked(getLitterRoster).mockResolvedValue({
      success: true,
      data: [numbered(1), kit(2, "died"), kit(3, "undecided")],
      unlisted: [],
    } as never);
    clickRegister();
    expect(
      (await screen.findByTestId("register-rabbit-dialog")).dataset.another,
    ).toBe("no");
  });

  it("offers Registrera en till for another open kit in an unnumbered litter", async () => {
    vi.mocked(getLitterRoster).mockResolvedValue({
      success: true,
      data: [kit(1, "undecided"), kit(2, "undecided")],
      unlisted: [],
    } as never);
    clickRegister(null);
    expect(
      (await screen.findByTestId("register-rabbit-dialog")).dataset.another,
    ).toBe("yes");
  });

  it("shows the error and opens no dialog when the roster cannot be read", async () => {
    vi.mocked(getLitterRoster).mockResolvedValue({
      success: false,
      error: "unexpected_error",
    } as never);
    clickRegister();
    await waitFor(() =>
      expect(
        screen.getAllByText("litterRoster.errorFetch").length,
      ).toBeGreaterThan(0),
    );
    expect(screen.queryByTestId("register-rabbit-dialog")).toBeNull();
  });

  it("renumbers the year checked and the list shown (#397)", async () => {
    // a December mating counts in the next year: its date in the list is the year before
    vi.mocked(checkLitterOrder).mockResolvedValueOnce({
      success: true,
      data: {
        consistent: false,
        conflicts: [
          {
            breeding_id: 7,
            current_litter_number: 1,
            suggested_litter_number: 2,
            birth_date: "2024-12-20",
          },
          {
            breeding_id: mockBreedings[1].id,
            current_litter_number: null,
            suggested_litter_number: 1,
            birth_date: "2025-01-06",
          },
        ],
        digest: "d1",
      },
    });
    renderWithTheme(
      <BreedingList
        breedings={[
          {
            ...mockBreedings[1],
            birth_date: "2025-01-06",
            litter_number: null,
          },
        ]}
        isLoading={false}
        canEdit
        herdId="G1274"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Detaljer" }));
    fireEvent.click(screen.getByRole("button", { name: "addRabbit.title" }));
    fireEvent.click(
      await screen.findByRole("button", {
        name: "addRabbit.conflict.renumber",
      }),
    );
    await vi.waitFor(() =>
      expect(renumberLitters).toHaveBeenCalledWith(
        "G1274",
        2025,
        true,
        "prod",
        "d1",
      ),
    );
  });
  it("confirms with the year the server checked the litter in", async () => {
    // the birth date was corrected to 2026 since the list was read
    vi.mocked(checkLitterOrder).mockResolvedValueOnce({
      success: true,
      data: {
        consistent: false,
        conflicts: [
          {
            breeding_id: mockBreedings[1].id,
            current_litter_number: null,
            suggested_litter_number: 1,
            birth_date: "2026-01-02",
          },
        ],
        digest: "d2",
        year: 2026,
      },
    });
    renderWithTheme(
      <BreedingList
        breedings={[{ ...mockBreedings[1], birth_date: "2025-12-30" }]}
        isLoading={false}
        canEdit
        herdId="G1274"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Detaljer" }));
    fireEvent.click(screen.getByRole("button", { name: "addRabbit.title" }));
    fireEvent.click(
      await screen.findByRole("button", {
        name: "addRabbit.conflict.renumber",
      }),
    );
    await vi.waitFor(() =>
      expect(renumberLitters).toHaveBeenCalledWith(
        "G1274",
        2026,
        true,
        "prod",
        "d2",
      ),
    );
  });

  it("shows the new list when it changed before the confirm", async () => {
    const conflict = {
      breeding_id: mockBreedings[1].id,
      current_litter_number: 2,
      suggested_litter_number: 1,
      birth_date: "2025-05-06",
    };
    vi.mocked(checkLitterOrder)
      .mockResolvedValueOnce({
        success: true,
        data: { consistent: false, conflicts: [conflict], digest: "d1" },
      })
      .mockResolvedValueOnce({
        success: true,
        data: { consistent: false, conflicts: [conflict], digest: "d2" },
      });
    vi.mocked(renumberLitters).mockResolvedValueOnce({
      success: false,
      error: "changed",
      errorStatus: 409,
      errorTitle: "renumber_changed",
    });
    renderWithTheme(
      <BreedingList
        breedings={[{ ...mockBreedings[1], birth_date: "2025-05-06" }]}
        isLoading={false}
        canEdit
        herdId="G1274"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Detaljer" }));
    fireEvent.click(screen.getByRole("button", { name: "addRabbit.title" }));
    fireEvent.click(
      await screen.findByRole("button", {
        name: "addRabbit.conflict.renumber",
      }),
    );
    expect(
      await screen.findByText("addRabbit.conflict.renumberChanged"),
    ).toBeTruthy();
    expect(checkLitterOrder).toHaveBeenLastCalledWith(
      "G1274",
      2025,
      false,
      mockBreedings[1].id,
    );
  });

  it("goes on with the registration when the changed list no longer blocks it", async () => {
    // litters 1 and 6 since the view: a gap, which registration allows, so nothing is left to renumber
    vi.mocked(checkLitterOrder)
      .mockResolvedValueOnce({
        success: true,
        data: {
          consistent: false,
          conflicts: [
            {
              breeding_id: mockBreedings[1].id,
              current_litter_number: 2,
              suggested_litter_number: 1,
              birth_date: "2025-05-06",
            },
          ],
          digest: "d1",
          year: 2025,
        },
      })
      .mockResolvedValueOnce({
        success: true,
        data: { consistent: true, conflicts: [], digest: "d3", year: 2025 },
      });
    vi.mocked(renumberLitters).mockResolvedValueOnce({
      success: false,
      error: "changed",
      errorStatus: 409,
      errorTitle: "renumber_changed",
    });
    renderWithTheme(
      <BreedingList
        breedings={[{ ...mockBreedings[1], birth_date: "2025-05-06" }]}
        isLoading={false}
        canEdit
        herdId="G1274"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Detaljer" }));
    fireEvent.click(screen.getByRole("button", { name: "addRabbit.title" }));
    fireEvent.click(
      await screen.findByRole("button", {
        name: "addRabbit.conflict.renumber",
      }),
    );
    expect(await screen.findByTestId("register-rabbit-dialog")).toBeTruthy();
    expect(checkLitterOrder).toHaveBeenLastCalledWith(
      "G1274",
      2025,
      false,
      mockBreedings[1].id,
    );
    expect(screen.queryByText("addRabbit.conflict.renumberChanged")).toBeNull();
  });
});

describe("BreedingList opened from a to-do", () => {
  it("opens and scrolls to the breeding the link names", () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    renderWithTheme(
      <BreedingList breedings={mockBreedings} isLoading={false} openId={2} />,
    );
    const card = screen
      .getByText(/Charlie/)
      .closest('[data-testid="breeding-card"]');
    expect(screen.getByText("Stor kull")).toBeDefined();
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(scrollIntoView.mock.instances[0]).toBe(card);
  });

  it("opens another card when the link changes while the list is shown", () => {
    Element.prototype.scrollIntoView = vi.fn();
    const { rerender } = renderWithTheme(
      <BreedingList breedings={mockBreedings} isLoading={false} openId={2} />,
    );
    rerender(
      <ThemeProvider theme={theme}>
        <BreedingList breedings={mockBreedings} isLoading={false} openId={1} />
      </ThemeProvider>,
    );
    const [first, second] = ["Emma", "Charlie"].map((n) =>
      screen
        .getByText(n, { exact: false })
        .closest('[data-testid="breeding-card"]')!
        .querySelector("[aria-expanded]"),
    );
    expect(first?.getAttribute("aria-expanded")).toBe("true");
    expect(second?.getAttribute("aria-expanded")).toBe("false");
  });
});

// A deleted litter leaves a gap (#490): the renumber dialog opens at once, or a year's button opens it.
describe("deleting a litter", () => {
  const litter = {
    ...mockBreedings[0],
    birth_date: "2026-08-20",
    breed_date: "2026-07-20",
    father_name: null,
    bunnies_decided: 2,
    bunnies_undecided: 3,
  };
  function show(changes = {}) {
    const onDelete = vi.fn(async () => true);
    renderWithTheme(
      <BreedingList
        breedings={[{ ...litter, ...changes }]}
        isLoading={false}
        onDelete={onDelete}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Detaljer" }));
    return onDelete;
  }
  const start = () =>
    fireEvent.click(
      screen.getByRole("button", { name: "breeding.deleteTooltip" }),
    );
  const confirm = () =>
    fireEvent.click(screen.getByRole("button", { name: "Ta bort kullen" }));

  it.each(["keep", "delete"])(
    "confirms the roster and sends mating=%s",
    (mating) => {
      const onDelete = show();
      start();
      expect(
        screen.getByRole("dialog", { name: "Ta bort kullen?" }),
      ).toBeTruthy();
      expect(
        screen.getByText(
          "Ta bort kullen efter Emma × G1158-1624, född 20 augusti 2026? 5 ungar i kullistan tas också bort. Det går inte att ångra.",
        ),
      ).toBeTruthy();
      expect(
        screen.getByRole("radiogroup", {
          name: "Kullen kom från parningen 20 juli 2026.",
        }),
      ).toBeTruthy();
      expect(
        (
          screen.getByRole("radio", {
            name: "Behåll parningen, den väntar då på kull",
          }) as HTMLInputElement
        ).checked,
      ).toBe(true);
      if (mating === "delete")
        fireEvent.click(
          screen.getByRole("radio", { name: "Ta bort parningen också" }),
        );
      expect(onDelete).not.toHaveBeenCalled();
      confirm();
      expect(onDelete).toHaveBeenCalledWith(litter.id, {
        roster: 5,
        mating,
        born: litter.birth_date,
      });
    },
  );

  it("can cancel an empty litter and confirms zero rows without a mating choice", () => {
    const onDelete = show({
      breed_date: null,
      bunnies_decided: 0,
      bunnies_undecided: 0,
    });
    start();
    expect(
      screen.getByText(
        "Ta bort kullen efter Emma × G1158-1624, född 20 augusti 2026? Det går inte att ångra.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("radio")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Avbryt" }));
    expect(onDelete).not.toHaveBeenCalled();
    start();
    confirm();
    expect(onDelete).toHaveBeenCalledWith(litter.id, {
      roster: 0,
      born: litter.birth_date,
    });
  });

  it("deletes an open mating directly", () => {
    const onDelete = show({ birth_date: null });
    start();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(onDelete).toHaveBeenCalledWith(litter.id, { onlyOpen: true });
  });

  it.each([
    [
      1,
      "Kullen har 1 registrerad kanin. Ångra registreringen på kaninens sida först.",
    ],
    [
      2,
      "Kullen har 2 registrerade kaniner. Ångra registreringarna på kaninernas sidor först.",
    ],
  ] as const)("explains how to undo %i registrations", (count, message) => {
    show({
      individuals: Array.from({ length: count }, (_, i) => ({
        number: `G1-261${i + 1}`,
      })),
    });
    expect(
      screen.getByText(
        `${message} Har det gått mer än sju dagar, kontakta genbanksansvarig.`,
      ),
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "breeding.deleteTooltip" }),
    ).toBeNull();
  });
});

describe("BreedingList renumber from delete and year (#490)", () => {
  const gap = (extra = {}) => ({
    success: true as const,
    data: {
      consistent: false,
      conflicts: [
        {
          breeding_id: 5,
          current_litter_number: 3,
          suggested_litter_number: 2,
          birth_date: "2030-04-01",
          mother: "G1-2811",
          father: null,
        },
        {
          breeding_id: 6,
          current_litter_number: 4,
          suggested_litter_number: 3,
          birth_date: "2030-05-01",
          mother: "G1-2812",
          father: "G1-2733",
        },
      ],
      digest: "dg",
      ...extra,
    },
  });
  const numbered = {
    ...mockBreedings[1],
    birth_date: "2030-03-01",
    litter_number: 2,
  };
  const deleteIt = async (
    onDelete: () => Promise<boolean>,
    b: { id: number; [key: string]: unknown } = numbered,
  ) => {
    renderWithTheme(
      <BreedingList
        breedings={[b]}
        isLoading={false}
        canEdit
        herdId="G1"
        openId={b.id}
        onDelete={onDelete}
      />,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "breeding.deleteTooltip" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Ta bort kullen" }));
  };

  it("asks about the year after a numbered litter is deleted", async () => {
    vi.mocked(checkLitterOrder).mockClear();
    vi.mocked(checkLitterOrder).mockResolvedValueOnce(gap());
    await deleteIt(async () => true);
    expect(await screen.findByText("Numrera om kullarna 2030?")).toBeTruthy();
    expect(
      screen.getByText(/Kull 2 är borttagen\. Kullarna 3 och 4 blir 2 och 3\./),
    ).toBeTruthy();
    expect(
      screen
        .getAllByRole("cell")
        .some((cell) => cell.textContent?.startsWith("G1-2811 × okänd")),
    ).toBe(true);
    expect(checkLitterOrder).toHaveBeenCalledWith("G1", 2030);
  });

  it("asks nothing for a breeding without a litter number", async () => {
    vi.mocked(checkLitterOrder).mockClear();
    const onDelete = vi.fn(async () => true);
    await deleteIt(onDelete, { ...numbered, litter_number: null });
    await waitFor(() => expect(onDelete).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    expect(checkLitterOrder).not.toHaveBeenCalled();
  });

  it("asks nothing when the delete failed", async () => {
    vi.mocked(checkLitterOrder).mockClear();
    const onDelete = vi.fn(async () => false);
    await deleteIt(onDelete);
    await waitFor(() => expect(onDelete).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    expect(checkLitterOrder).not.toHaveBeenCalled();
  });

  it("asks nothing when the delete leaves no gap", async () => {
    vi.mocked(checkLitterOrder).mockClear();
    vi.mocked(checkLitterOrder).mockResolvedValueOnce({
      success: true,
      data: { consistent: true, conflicts: [], digest: "d0" },
    });
    await deleteIt(async () => true);
    await waitFor(() =>
      expect(checkLitterOrder).toHaveBeenCalledWith("G1", 2030),
    );
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("asks nothing when only an unnumbered litter would get a number", async () => {
    vi.mocked(checkLitterOrder).mockClear();
    vi.mocked(checkLitterOrder).mockResolvedValueOnce({
      success: true,
      data: {
        consistent: false,
        conflicts: [
          {
            breeding_id: 8,
            current_litter_number: null,
            suggested_litter_number: 2,
            birth_date: "2030-06-01",
          },
        ],
        digest: "d1",
      },
    });
    await deleteIt(async () => true);
    await waitFor(() =>
      expect(checkLitterOrder).toHaveBeenCalledWith("G1", 2030),
    );
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("asks nothing when the later litters move up instead", async () => {
    vi.mocked(checkLitterOrder).mockClear();
    // two unnumbered litters born first: litter 3 becomes 4, the gap stays
    vi.mocked(checkLitterOrder).mockResolvedValueOnce({
      success: true,
      data: {
        consistent: false,
        conflicts: [
          {
            breeding_id: 8,
            current_litter_number: null,
            suggested_litter_number: 1,
            birth_date: "2030-01-01",
          },
          {
            breeding_id: 9,
            current_litter_number: null,
            suggested_litter_number: 2,
            birth_date: "2030-01-15",
          },
          {
            breeding_id: 5,
            current_litter_number: 1,
            suggested_litter_number: 3,
            birth_date: "2030-02-01",
          },
          {
            breeding_id: 6,
            current_litter_number: 3,
            suggested_litter_number: 4,
            birth_date: "2030-05-01",
          },
        ],
        digest: "d2",
      },
    });
    await deleteIt(async () => true);
    await waitFor(() =>
      expect(checkLitterOrder).toHaveBeenCalledWith("G1", 2030),
    );
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("closes after a delete when the changed list no longer closes the gap", async () => {
    vi.mocked(checkLitterOrder).mockClear();
    vi.mocked(checkLitterOrder)
      .mockResolvedValueOnce(gap())
      .mockResolvedValueOnce({
        success: true,
        data: {
          consistent: false,
          conflicts: [
            {
              breeding_id: 8,
              current_litter_number: null,
              suggested_litter_number: 4,
              birth_date: "2030-06-01",
            },
          ],
          digest: "d3",
        },
      });
    vi.mocked(renumberLitters).mockResolvedValueOnce({
      success: false,
      error: "changed",
      errorStatus: 409,
      errorTitle: "renumber_changed",
    });
    await deleteIt(async () => true);
    fireEvent.click(
      await screen.findByRole("button", { name: "Ja, numrera om" }),
    );
    await waitFor(() => expect(checkLitterOrder).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByText("addRabbit.conflict.renumberChanged")).toBeNull();
  });

  it("says the litter is gone and checks again when the check after a delete fails", async () => {
    vi.mocked(checkLitterOrder)
      .mockResolvedValueOnce({ success: false, error: "unexpected_error" })
      .mockResolvedValueOnce(gap());
    await deleteIt(async () => true);
    expect(
      await screen.findByText(
        "Kullen är borttagen, men kullnumren kunde inte kontrolleras.",
      ),
    ).toBeTruthy();
    // the year's heading may be gone with the litter: the retry is on the error
    fireEvent.click(screen.getByRole("button", { name: "Försök igen" }));
    expect(await screen.findByText("Numrera om kullarna 2030?")).toBeTruthy();
    expect(
      screen.queryByText(
        "Kullen är borttagen, men kullnumren kunde inte kontrolleras.",
      ),
    ).toBeNull();
  });

  it("shows only the latest year asked when an earlier answer comes later", async () => {
    let earlier: (v: any) => void = () => {};
    vi.mocked(checkLitterOrder)
      .mockReturnValueOnce(new Promise((r) => (earlier = r)))
      .mockResolvedValueOnce(gap());
    renderWithTheme(
      <BreedingList
        breedings={[
          { ...numbered, id: 90, birth_date: "2029-03-01" },
          numbered,
        ]}
        isLoading={false}
        canEdit
        herdId="G1"
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Numrera om kullarna 2029" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Numrera om kullarna 2030" }),
    );
    expect(await screen.findByText("Numrera om kullarna 2030")).toBeTruthy();
    await act(async () => earlier(gap({ digest: "late" })));
    expect(screen.queryByText("Numrera om kullarna 2029")).toBeNull();
    expect(screen.getByText("Numrera om kullarna 2030")).toBeTruthy();
  });

  it("hides Numrera om from a user who may not renumber the herd", () => {
    renderWithTheme(
      <BreedingList
        breedings={[numbered]}
        isLoading={false}
        canEdit
        canRenumber={false}
        herdId="G1"
      />,
    );
    expect(screen.getByTestId("year-heading").textContent).toBe("2030");
    expect(
      screen.queryByRole("button", { name: "Numrera om kullarna 2030" }),
    ).toBeNull();
  });

  it("lets the year's button wait while the order is fetched", async () => {
    let answer: (v: any) => void = () => {};
    vi.mocked(checkLitterOrder).mockReturnValueOnce(
      new Promise((r) => (answer = r)),
    );
    renderWithTheme(
      <BreedingList
        breedings={[numbered]}
        isLoading={false}
        canEdit
        herdId="G1"
      />,
    );
    const button = screen.getByRole("button", {
      name: "Numrera om kullarna 2030",
    }) as HTMLButtonElement;
    fireEvent.click(button);
    await waitFor(() => expect(button.disabled).toBe(true));
    answer(gap());
    await waitFor(() => expect(button.disabled).toBe(false));
  });

  it("lets the registration's check win over an earlier year check", async () => {
    // a litter old enough to register (a future birth date offers no registration)
    let earlier: (v: any) => void = () => {};
    vi.mocked(checkLitterOrder)
      .mockReturnValueOnce(new Promise((r) => (earlier = r)))
      .mockResolvedValueOnce(gap({ year: 2025 }));
    renderWithTheme(
      <BreedingList
        breedings={[{ ...numbered, birth_date: "2025-05-06" }]}
        isLoading={false}
        canEdit
        herdId="G1"
      />,
    );
    const yearButton = screen.getByRole("button", {
      name: "Numrera om kullarna 2025",
    }) as HTMLButtonElement;
    fireEvent.click(yearButton);
    fireEvent.click(screen.getByRole("button", { name: "Detaljer" }));
    fireEvent.click(screen.getByRole("button", { name: "addRabbit.title" }));
    const register = { name: "addRabbit.conflict.renumber" };
    expect(await screen.findByRole("button", register)).toBeTruthy();
    // the year's answer comes last: its button stops waiting in the same render that would replace the dialog
    earlier(gap({ digest: "late" }));
    await waitFor(() => expect(yearButton.disabled).toBe(false));
    expect(screen.queryByRole("button", { name: "Ja, numrera om" })).toBeNull();
    expect(screen.getByRole("button", register)).toBeTruthy();
  });

  it("says so when the litter order could not be fetched", async () => {
    vi.mocked(checkLitterOrder).mockResolvedValueOnce({
      success: false,
      error: "unexpected_error",
    });
    renderWithTheme(
      <BreedingList
        breedings={[numbered]}
        isLoading={false}
        canEdit
        herdId="G1"
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Numrera om kullarna 2030" }),
    );
    expect(
      await screen.findByText(
        "Kullarnas ordning kunde inte hämtas. Försök igen.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens the dialog from the year heading and confirms with the digest", async () => {
    vi.mocked(checkLitterOrder).mockClear();
    vi.mocked(checkLitterOrder).mockResolvedValueOnce(gap());
    renderWithTheme(
      <BreedingList
        breedings={[numbered]}
        isLoading={false}
        canEdit
        herdId="G1"
      />,
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: "Numrera om kullarna 2030",
      }),
    );
    expect(await screen.findByText("Numrera om kullarna 2030")).toBeTruthy();
    expect(
      screen.getByText(/Kullarna numreras i födelseordning\. Kullarna 3 och 4/),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Ja, numrera om" }));
    await waitFor(() =>
      expect(renumberLitters).toHaveBeenLastCalledWith(
        "G1",
        2030,
        true,
        "prod",
        "dg",
      ),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // no registered rabbit moved: a line at the edge says it is done
    expect(
      await screen.findByText("Kullarna 2030 är omnumrerade."),
    ).toBeTruthy();
  });

  it("stays as the list of what to do when registered rabbits moved", async () => {
    vi.mocked(checkLitterOrder).mockResolvedValueOnce(
      gap({
        conflicts: [
          {
            breeding_id: 5,
            current_litter_number: 3,
            suggested_litter_number: 2,
            birth_date: "2030-04-01",
            rabbits: [
              {
                number: "G1-3031",
                new_number: "G1-3021",
                digital: false,
                paper: true,
                sold: false,
              },
            ],
          },
        ],
      }),
    );
    renderWithTheme(
      <BreedingList
        breedings={[numbered]}
        isLoading={false}
        canEdit
        herdId="G1"
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Numrera om kullarna 2030" }),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Ja, numrera om" }),
    );
    expect(
      await screen.findByText("Kullarna 2030 är omnumrerade"),
    ).toBeTruthy();
    expect(
      screen.getByText("G1-3031 blir G1-3021 (pappersintyg)"),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Klar" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("says a year in order is in order", async () => {
    vi.mocked(checkLitterOrder).mockResolvedValueOnce({
      success: true,
      data: { consistent: true, conflicts: [], digest: "d0" },
    });
    renderWithTheme(
      <BreedingList
        breedings={[numbered]}
        isLoading={false}
        canEdit
        herdId="G1"
      />,
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: "Numrera om kullarna 2030",
      }),
    );
    expect(
      await screen.findByText("Kullarna 2030 står redan i födelseordning."),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Ja, numrera om" })).toBeNull();
  });

  it("asks again for the whole year, without a litter, when the list changed", async () => {
    vi.mocked(checkLitterOrder).mockClear();
    vi.mocked(checkLitterOrder)
      .mockResolvedValueOnce(gap())
      .mockResolvedValueOnce(gap({ digest: "dg2" }));
    vi.mocked(renumberLitters).mockResolvedValueOnce({
      success: false,
      error: "changed",
      errorStatus: 409,
      errorTitle: "renumber_changed",
    });
    renderWithTheme(
      <BreedingList
        breedings={[numbered]}
        isLoading={false}
        canEdit
        herdId="G1"
      />,
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: "Numrera om kullarna 2030",
      }),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Ja, numrera om" }),
    );
    expect(
      await screen.findByText("addRabbit.conflict.renumberChanged"),
    ).toBeTruthy();
    expect(checkLitterOrder).toHaveBeenLastCalledWith(
      "G1",
      2030,
      false,
      undefined,
    );
  });

  it("leaves the confirm to the genebank manager when may_renumber is false", async () => {
    const writeText = vi.fn(async () => {});
    Object.assign(navigator, { clipboard: { writeText } });
    vi.mocked(checkLitterOrder).mockResolvedValueOnce(
      gap({
        may_renumber: false,
        conflicts: [
          {
            breeding_id: 5,
            current_litter_number: 3,
            suggested_litter_number: 2,
            birth_date: "2030-04-01",
            mother: "G1-2811",
            father: null,
            rabbits: [
              {
                number: "G1-3031",
                new_number: "G1-3021",
                digital: true,
                paper: false,
                sold: false,
              },
            ],
          },
        ],
      }),
    );
    renderWithTheme(
      <BreedingList
        breedings={[numbered]}
        isLoading={false}
        canEdit
        herdId="G1"
      />,
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: "Numrera om kullarna 2030",
      }),
    );
    await screen.findByText("Numrera om kullarna 2030");
    expect(screen.queryByRole("button", { name: "Ja, numrera om" })).toBeNull();
    expect(screen.getByRole("button", { name: "Stäng" })).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "Kopiera meddelandet" }),
    );
    await screen.findByRole("button", { name: "Kopierat" });
    expect(writeText).toHaveBeenCalledWith(
      "Hej! Kan du numrera om kullarna 2030 i besättning G1 i födelseordning? Kull 3 blir 2. Det berör registrerade kaniner: G1-3031.",
    );
  });
});
