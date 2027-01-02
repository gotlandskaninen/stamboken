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
import { LitterRoster } from "@/components/herd/LitterRoster";
import type { RosterBunny } from "@/app/(app)/stamboken/(dashboard)/min-besattning/actions";

const { getLitterRoster, patchBunny, addBunnies, reorderRoster, dnd } =
  vi.hoisted(() => ({
    getLitterRoster: vi.fn(),
    patchBunny: vi.fn(),
    addBunnies: vi.fn(),
    reorderRoster: vi.fn(),
    // The drop handler, so a test can drop without dragging in jsdom
    dnd: {
      onBeforeDragStart: (() => {}) as (start: unknown) => void,
      onDragEnd: (() => {}) as (result: unknown) => void,
    },
  }));

vi.mock("@/lib/mode-context", () => ({ useMode: () => "prod" }));
// The dialogs are loaded with next/dynamic: a stub shows the kit and the ways out
vi.mock("next/dynamic", () => ({
  default: () =>
    function DialogStub(props: {
      bunny: { id: number };
      onClose: () => void;
      onRegisterAnother?: () => void;
      onDeleted?: (bunny: { id: number }) => void;
      onSaved?: (fate: string) => void;
    }) {
      return (
        <div role="dialog" aria-label={`Unge ${props.bunny.id}`}>
          <button type="button" onClick={props.onClose}>
            Avbryt
          </button>
          {props.onRegisterAnother && (
            <button type="button" onClick={props.onRegisterAnother}>
              Nästa
            </button>
          )}
          {props.onSaved && (
            <button type="button" onClick={() => props.onSaved!("undecided")}>
              Spara
            </button>
          )}
          {props.onSaved && (
            <button type="button" onClick={() => props.onSaved!("died")}>
              Spara som död
            </button>
          )}
          {props.onDeleted && (
            <button type="button" onClick={() => props.onDeleted!(props.bunny)}>
              Ta bort ungen
            </button>
          )}
        </div>
      );
    },
}));
vi.mock("@/app/(app)/stamboken/(dashboard)/min-besattning/actions", () => ({
  getLitterRoster,
  patchBunny,
  addBunnies,
  reorderRoster,
  getColors: vi.fn().mockResolvedValue({
    Gotlandskanin: [{ id: 22, name: "Viltgrå", comment: null }],
  }),
}));
vi.mock("@hello-pangea/dnd", async (importOriginal) => {
  const m = await importOriginal<typeof import("@hello-pangea/dnd")>();
  return {
    ...m,
    DragDropContext: (
      props: React.ComponentProps<typeof m.DragDropContext>,
    ) => {
      // Not connected: fail loudly rather than ignore every drop
      dnd.onBeforeDragStart = (props.onBeforeDragStart ??
        (() => {
          throw new Error("onBeforeDragStart is not connected");
        })) as (start: unknown) => void;
      dnd.onDragEnd = props.onDragEnd as (result: unknown) => void;
      return <m.DragDropContext {...props} />;
    },
  };
});

function kit(
  id: number,
  fate: string = "undecided",
  individual: Record<string, unknown> | null = null,
): RosterBunny {
  return {
    id,
    breeding_id: 1,
    slot_order: id,
    observed_sex: null,
    observed_color: null,
    label: null,
    notes: null,
    fate: fate as RosterBunny["fate"],
    provisional_number: individual ? null : `G1-251${id}`,
    individual,
  };
}

// 5 alive (registered, 3 undecided, kept unregistered), 1 died, 1 culled; 3 alive at 6 weeks
const roster = [
  kit(1, "registered", { number: "G1-2511" }),
  kit(2),
  kit(3),
  kit(4),
  kit(5, "kept_unregistered"),
  kit(6, "died"),
  kit(7, "culled"),
];

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("LitterRoster out of sync with alive at 6 weeks", () => {
  it("warns and marks the confirmed selection dead, nothing before", async () => {
    getLitterRoster.mockResolvedValue({ success: true, data: roster });
    patchBunny.mockResolvedValue({ success: true, data: {} });
    render(
      <LitterRoster
        breeding={{
          id: 1,
          birth_date: "2025-01-10",
          litter_size: 7,
          litter_size6w: 3,
        }}
        herdId="G1"
      />,
    );

    await screen.findByText(
      "Kullen har 5 levande i kullistan men 3 levande vid 6 veckor. Markera 2 kaniner som döda här, eller när du registrerar nästa kanin.",
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Välj kaniner att markera som döda" }),
    );

    const box = (position: number) =>
      screen.queryByLabelText(
        `Markera unge ${position} som död`,
      ) as HTMLInputElement | null;
    expect([2, 3, 4, 5].map((p) => box(p)?.checked)).toEqual([
      false,
      true,
      true,
      false,
    ]);
    expect(box(1)).toBeNull(); // registered
    expect(box(6)).toBeNull(); // already dead
    expect(box(7)).toBeNull(); // culled
    expect(patchBunny).not.toHaveBeenCalled();

    // The breeder knows kit 2 died, not kit 4
    fireEvent.click(box(4)!);
    fireEvent.click(box(2)!);
    fireEvent.click(screen.getByRole("button", { name: "Markera 2 som döda" }));

    await waitFor(() => expect(patchBunny).toHaveBeenCalledTimes(2));
    expect(patchBunny).toHaveBeenCalledWith(3, { fate: "died" }, "prod");
    expect(patchBunny).toHaveBeenCalledWith(2, { fate: "died" }, "prod");
  });

  it("leaves out a kit whose fate changed while choosing", async () => {
    // The roster read again after the fate change has kit 4 Slaktad
    getLitterRoster.mockResolvedValueOnce({ success: true, data: roster });
    getLitterRoster.mockResolvedValue({
      success: true,
      data: roster.map((b) => (b.id === 4 ? { ...b, fate: "culled" } : b)),
    });
    patchBunny.mockResolvedValue({ success: true, data: {} });
    render(
      <LitterRoster
        breeding={{ id: 1, birth_date: "2025-01-10", litter_size6w: 3 }}
        herdId="G1"
      />,
    );
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Välj kaniner att markera som döda",
      }),
    );
    // Kit 4 (preselected) was made Slaktad: closing its edit dialog reads the
    // roster again, with 4 alive and 1 left to mark
    fireEvent.click(
      screen.getAllByRole("button", { name: /^Redigera unge \d+$/ })[2],
    );
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Avbryt",
      }),
    );
    const confirm = (await screen.findByRole("button", {
      name: "Markera 1 som döda",
    })) as HTMLButtonElement;
    fireEvent.click(confirm);

    await waitFor(() => expect(patchBunny).toHaveBeenCalledTimes(1));
    expect(patchBunny).toHaveBeenCalledWith(3, { fate: "died" }, "prod");
  });

  it("keeps the confirm off until the roster is read again after a save", async () => {
    let read: (value: unknown) => void = () => {};
    getLitterRoster.mockResolvedValueOnce({ success: true, data: roster });
    getLitterRoster.mockReturnValueOnce(
      new Promise((resolve) => {
        read = resolve;
      }),
    );
    render(
      <LitterRoster
        breeding={{ id: 1, birth_date: "2025-01-10", litter_size6w: 3 }}
        herdId="G1"
      />,
    );
    try {
      fireEvent.click(
        await screen.findByRole("button", {
          name: "Välj kaniner att markera som döda",
        }),
      );
      // Kit 4 (preselected) is saved as Slaktad in its dialog
      fireEvent.click(
        screen.getAllByRole("button", { name: /^Redigera unge \d+$/ })[2],
      );
      fireEvent.click(
        within(screen.getByRole("dialog")).getByRole("button", {
          name: "Spara",
        }),
      );
      const stale = screen.getByRole("button", { name: "Markera 2 som döda" });
      expect((stale as HTMLButtonElement).disabled).toBe(true);
    } finally {
      read({
        success: true,
        data: roster.map((b) => (b.id === 4 ? { ...b, fate: "culled" } : b)),
      });
    }
    const confirm = await screen.findByRole("button", {
      name: "Markera 1 som döda",
    });
    await waitFor(() =>
      expect((confirm as HTMLButtonElement).disabled).toBe(false),
    );
  });

  it("keeps the confirm off when the roster cannot be read again after a save", async () => {
    getLitterRoster.mockResolvedValueOnce({ success: true, data: roster });
    getLitterRoster.mockResolvedValue({ success: false, error: "down" });
    render(
      <LitterRoster
        breeding={{ id: 1, birth_date: "2025-01-10", litter_size6w: 3 }}
        herdId="G1"
      />,
    );
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Välj kaniner att markera som döda",
      }),
    );
    fireEvent.click(
      screen.getAllByRole("button", { name: /^Redigera unge \d+$/ })[2],
    );
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Spara" }),
    );
    await screen.findByText("Kunde inte hämta unglistan");
    expect(screen.queryByRole("button", { name: /som döda$/ })).toBeNull();
    expect(screen.queryAllByTestId("kit-row")).toHaveLength(0);
  });

  it("lets only the latest read unlock the confirm", async () => {
    const reads: ((value: unknown) => void)[] = [];
    getLitterRoster.mockResolvedValueOnce({ success: true, data: roster });
    getLitterRoster.mockImplementation(
      () => new Promise((resolve) => reads.push(resolve)),
    );
    render(
      <LitterRoster
        breeding={{ id: 1, birth_date: "2025-01-10", litter_size6w: 3 }}
        herdId="G1"
      />,
    );
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Välj kaniner att markera som döda",
      }),
    );
    // Two saves in a row: two reads, the first answers first
    for (let i = 0; i < 2; i++) {
      fireEvent.click(
        screen.getAllByRole("button", { name: /^Redigera unge \d+$/ })[2],
      );
      fireEvent.click(
        within(screen.getByRole("dialog")).getByRole("button", {
          name: "Spara",
        }),
      );
    }
    await waitFor(() => expect(reads).toHaveLength(2));
    await act(async () => {
      reads[0]({
        success: true,
        data: roster.map((b) => (b.id === 4 ? { ...b, fate: "culled" } : b)),
      });
    });
    const confirm = screen.getByRole("button", { name: /som döda$/ });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);

    await act(async () => {
      reads[1]({
        success: true,
        data: roster.map((b) =>
          b.id === 3 || b.id === 4 ? { ...b, fate: "culled" } : b,
        ),
      });
    });
    expect(screen.queryByRole("button", { name: /som döda$/ })).toBeNull();
  });

  it("shows no warning when the roster agrees", async () => {
    getLitterRoster.mockResolvedValue({ success: true, data: roster });
    render(
      <LitterRoster
        breeding={{ id: 1, birth_date: "2025-01-10", litter_size6w: 5 }}
        herdId="G1"
      />,
    );
    await screen.findAllByTestId("kit-row");
    expect(screen.queryByText(/levande vid 6 veckor/)).toBeNull();
  });
});

describe("LitterRoster with rabbits that have no roster row", () => {
  it("shows them and counts them against the litter size", async () => {
    // A migrated litter: two rabbits with numbers, four kits on the roster
    getLitterRoster.mockResolvedValue({
      success: true,
      data: [
        kit(3, "culled"),
        kit(4, "culled"),
        kit(5, "culled"),
        kit(6, "died"),
      ],
      unlisted: [
        { id: 11, number: "G1-2511", name: "Första" },
        { id: 12, number: "G1-2512", name: null },
      ],
    });
    render(
      <LitterRoster
        breeding={{
          id: 1,
          birth_date: "2025-01-10",
          litter_size: 6,
          litter_size6w: 5,
          // The read's unlisted rabbits carry no sex; the page has it
          individuals: [{ number: "G1-2511", name: "Första", sex: "female" }],
        }}
        herdId="G1"
      />,
    );
    const rows = await screen.findAllByTestId("unlisted-row");
    expect(rows.map((r) => r.textContent)).toEqual([
      "1G1-2511Första♀ HonaRegistrerad",
      "2G1-2512Registrerad",
    ]);
    expect(screen.getByText("Kullista (6 av 6)")).toBeTruthy();
    expect(screen.queryByText("Inte tillagd i kullistan")).toBeNull();
    expect(screen.queryByRole("button", { name: /Lägg till/ })).toBeNull();
  });
});

describe("LitterRoster kits without a suggested number", () => {
  it("says the litter is full only for a kit still to be decided", async () => {
    const noNumber = (id: number, fate: string) => ({
      ...kit(id, fate),
      provisional_number: null,
    });
    getLitterRoster.mockResolvedValue({
      success: true,
      data: [
        noNumber(1, "culled"),
        noNumber(2, "died"),
        noNumber(3, "undecided"),
      ],
    });
    render(
      <LitterRoster
        breeding={{
          id: 1,
          birth_date: "2025-01-10",
          litter_size: 9,
          litter_number: 1,
        }}
        herdId="G1"
      />,
    );
    const rows = await screen.findAllByTestId("kit-row");
    const full = rows.map((r) => r.textContent?.includes("Kullen är full"));
    expect(full).toEqual([false, false, true]);
  });

  it("gives an open row of a litter without a number Registrera and a dash", async () => {
    getLitterRoster.mockResolvedValue({
      success: true,
      data: [{ ...kit(1), provisional_number: null }],
    });
    render(
      <LitterRoster
        breeding={{ id: 1, birth_date: "2025-01-10", litter_size: 1 }}
        herdId="G1"
      />,
    );
    const [row] = await screen.findAllByTestId("kit-row");
    expect(row.textContent).not.toContain("Kullen är full");
    expect(
      within(row).getByRole("button", { name: /Registrera/ }),
    ).toBeTruthy();
  });

  it("hides Registrera on an open row of a blocked litter without a number", async () => {
    getLitterRoster.mockResolvedValue({
      success: true,
      data: [{ ...kit(1), provisional_number: null }],
    });
    render(
      <LitterRoster
        breeding={{
          id: 1,
          birth_date: "2025-01-10",
          litter_number: null,
          registration_closed: "no_litter_number",
        }}
        herdId="G1"
      />,
    );
    const [row] = await screen.findAllByTestId("kit-row");
    expect(
      within(row).queryByRole("button", { name: /Registrera/ }),
    ).toBeNull();
  });
});

describe("LitterRoster after the edit dialog", () => {
  it("reads the roster again for the new suggested numbers", async () => {
    getLitterRoster.mockResolvedValueOnce({
      success: true,
      data: [{ ...kit(1, "culled"), provisional_number: null }],
    });
    getLitterRoster.mockResolvedValue({ success: true, data: [kit(1)] });
    render(
      <LitterRoster
        breeding={{ id: 1, birth_date: "2025-01-10", litter_size: 1 }}
        herdId="G1"
      />,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: /^Redigera unge \d+$/ }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Avbryt" }));
    await screen.findByText("G1-2511");
    expect(getLitterRoster).toHaveBeenCalledTimes(2);
  });
});

describe("LitterRoster with more kits than were born", () => {
  it("says so instead of calling the litter complete", async () => {
    getLitterRoster.mockResolvedValue({
      success: true,
      data: [kit(1), kit(2)],
      unlisted: [{ id: 11, number: "G1-2513", name: null }],
    });
    render(
      <LitterRoster
        breeding={{ id: 1, birth_date: "2025-01-10", litter_size: 2 }}
        herdId="G1"
      />,
    );
    await screen.findByText(
      "Kullistan har fler ungar än antalet födda (3 av 2). Ta bort de som inte hör till kullen.",
    );
    expect(screen.queryByText("Inte tillagd i kullistan")).toBeNull();
  });
});

describe("LitterRoster Registrera", () => {
  it("is on no kit that is not Obestämd, even with a stale number", async () => {
    getLitterRoster.mockResolvedValue({
      success: true,
      data: [
        kit(1, "kept_unregistered"),
        { ...kit(2, "died"), provisional_number: null },
      ],
    });
    render(
      <LitterRoster
        breeding={{ id: 1, birth_date: "2025-01-10", litter_size: 2 }}
        herdId="G1"
      />,
    );
    const rows = await screen.findAllByTestId("kit-row");
    expect(rows.map((r) => r.textContent?.includes("Behålls oreg."))).toEqual([
      true,
      false,
    ]);
    expect(rows[1].textContent).toContain("Död");
    expect(screen.queryByRole("button", { name: "Registrera" })).toBeNull();
  });

  it("is on every open kit that holds a number, not on a kit with a fate", async () => {
    getLitterRoster.mockResolvedValue({
      success: true,
      data: [kit(1, "culled"), kit(2), kit(3)],
    });
    render(
      <LitterRoster
        breeding={{ id: 1, birth_date: "2025-01-10", litter_size: 9 }}
        herdId="G1"
      />,
    );
    const rows = await screen.findAllByTestId("kit-row");
    const buttons = screen.getAllByRole("button", { name: "Registrera" });
    expect(buttons).toHaveLength(2);
    expect(rows[1].contains(buttons[0])).toBe(true);
    expect(rows[2].contains(buttons[1])).toBe(true);
    for (const b of buttons)
      expect((b as HTMLButtonElement).disabled).toBe(false);
  });

  it("shows the number plain, without (förslag), on an open kit", async () => {
    getLitterRoster.mockResolvedValue({ success: true, data: [kit(2)] });
    render(
      <LitterRoster
        breeding={{ id: 1, birth_date: "2025-01-10", litter_size: 9 }}
        herdId="G1"
      />,
    );
    const row = (await screen.findAllByTestId("kit-row"))[0];
    expect(row.textContent).toContain("G1-2512");
    expect(row.textContent).not.toContain("förslag");
  });

  it("strikes the number of a kit that died and says it is not used", async () => {
    getLitterRoster.mockResolvedValue({
      success: true,
      data: [kit(2), kit(3, "died")],
    });
    render(
      <LitterRoster
        breeding={{ id: 1, birth_date: "2025-01-10", litter_size: 9 }}
        herdId="G1"
      />,
    );
    const row = (await screen.findAllByTestId("kit-row"))[1];
    expect(row.textContent).toContain("används inte");
    const number = within(row).getByText("G1-2513");
    expect(number.className).toContain("is-unused");
    expect(
      within(screen.getAllByTestId("kit-row")[0]).queryByText("används inte"),
    ).toBeNull();
  });

  it("explains under the ledger that the number belongs to the row", async () => {
    getLitterRoster.mockResolvedValue({ success: true, data: [kit(1)] });
    render(
      <LitterRoster
        breeding={{ id: 1, birth_date: "2025-01-10", litter_size: 9 }}
        herdId="G1"
      />,
    );
    await screen.findByText(/Individnumret hör till raden/);
  });

  it("says nothing about row numbers where a number does not end with its row's Nr", async () => {
    getLitterRoster.mockResolvedValue({ success: true, data: [kit(2)] });
    render(
      <LitterRoster
        breeding={{ id: 1, birth_date: "2025-01-10", litter_size: 9 }}
        herdId="G1"
      />,
    );
    await screen.findAllByTestId("kit-row");
    expect(screen.queryByText(/Individnumret hör till raden/)).toBeNull();
  });

  it("shows the server's text when the registered rows changed, and reads the roster again", async () => {
    getLitterRoster.mockResolvedValue({
      success: true,
      data: [kit(1), kit(2), kit(3, "registered", { number: "G1-2513" })],
    });
    reorderRoster.mockResolvedValue({
      success: false,
      error: "Kullistan har ändrats av någon annan.",
      errorTitle: "roster_changed",
    });
    render(
      <LitterRoster
        breeding={{ id: 1, birth_date: "2025-01-10", litter_size: 3 }}
        herdId="G1"
      />,
    );
    await screen.findAllByTestId("kit-row");
    act(() => {
      dnd.onBeforeDragStart({});
      dnd.onDragEnd({
        draggableId: "1",
        source: { index: 0, droppableId: "litter-roster-1" },
        destination: { index: 1, droppableId: "litter-roster-1" },
      });
    });
    await screen.findByText("Kullistan har ändrats av någon annan.");
    expect(reorderRoster).toHaveBeenCalledWith(1, [2, 1, 3], "prod", [3]);
    await waitFor(() => expect(getLitterRoster).toHaveBeenCalledTimes(2));
  });
});

describe("LitterRoster as a ledger", () => {
  it("shows a registered kit as Registrerad with a link, not Obestämd", async () => {
    getLitterRoster.mockResolvedValue({
      success: true,
      // The API sends the rabbit's short_info: number, name and sex
      data: [
        kit(1, "registered", {
          number: "G1-2511",
          name: "Första",
          sex: "female",
        }),
        kit(2),
      ],
    });
    render(
      <LitterRoster
        breeding={{
          id: 1,
          birth_date: "2025-01-10",
          litter_size: 2,
          individuals: [{ number: "G1-2511", name: "Första", sex: "female" }],
        }}
        herdId="G1"
      />,
    );
    const [registered] = await screen.findAllByTestId("kit-row");
    expect(registered.textContent).toBe("1G1-2511Första♀ HonaRegistrerad");
    expect(
      registered.querySelector('a[href="/stamboken/individ/G1-2511"]'),
    ).not.toBeNull();
    expect(
      screen.getAllByRole("button", { name: /^Redigera unge \d+$/ }),
    ).toHaveLength(1); // only the kit still to be decided
  });

  it("has a line for each kit not added and adds them in one go", async () => {
    getLitterRoster.mockResolvedValue({ success: true, data: [kit(1)] });
    addBunnies.mockResolvedValue({ success: true, data: [] });
    render(
      <LitterRoster
        breeding={{ id: 1, birth_date: "2025-01-10", litter_size: 3 }}
        herdId="G1"
      />,
    );
    expect(await screen.findAllByText("Inte tillagd i kullistan")).toHaveLength(
      2,
    );
    expect(screen.queryByLabelText("Antal")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "+ Lägg till 2" }));
    await waitFor(() => expect(addBunnies).toHaveBeenCalledWith(1, "prod", 2));
  });

  it("names a registered kit from the roster when the page has not caught up", async () => {
    getLitterRoster.mockResolvedValue({
      success: true,
      data: [
        {
          ...kit(1, "registered", {
            number: "G1-2511",
            name: "Första",
            sex: "female",
          }),
          label: "Prickig",
          notes: "Vit fläck",
        },
      ],
    });
    render(
      <LitterRoster
        breeding={{ id: 1, birth_date: "2025-01-10", litter_size: 1 }}
        herdId="G1"
      />,
    );
    const [row] = await screen.findAllByTestId("kit-row");
    expect(row.textContent).toBe("1G1-2511Första♀ HonaVit fläckRegistrerad");
  });

  it("names a registered kit from the roster read over the page", async () => {
    getLitterRoster.mockResolvedValue({
      success: true,
      data: [
        kit(1, "registered", { number: "G1-2511", name: "Ny", sex: "male" }),
      ],
    });
    render(
      <LitterRoster
        breeding={{
          id: 1,
          birth_date: "2025-01-10",
          litter_size: 1,
          individuals: [{ number: "G1-2511", name: "Gammal", sex: "female" }],
        }}
        herdId="G1"
      />,
    );
    const [row] = await screen.findAllByTestId("kit-row");
    expect(row.textContent).toBe("1G1-2511Ny♂ HaneRegistrerad");
  });

  it("reads again when a rabbit is renamed on the page", async () => {
    const named = (name: string | null) => ({
      success: true,
      data: [kit(1, "registered", { number: "G1-2511", name })],
    });
    getLitterRoster.mockResolvedValueOnce(named("Gammal"));
    getLitterRoster.mockResolvedValue(named(null));
    const litter = { id: 1, birth_date: "2025-01-10", litter_size: 1 };
    const { rerender } = render(
      <LitterRoster
        breeding={{
          ...litter,
          individuals: [{ number: "G1-2511", name: "Gammal" }],
        }}
        herdId="G1"
      />,
    );
    await screen.findByText("Gammal");
    // The name was removed elsewhere; the page catches up first
    rerender(
      <LitterRoster
        breeding={{
          ...litter,
          individuals: [{ number: "G1-2511", name: null }],
        }}
        herdId="G1"
      />,
    );
    await waitFor(() => expect(getLitterRoster).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByText("Gammal")).toBeNull());
  });

  it("reads again when the page counts another row", async () => {
    getLitterRoster.mockResolvedValueOnce({ success: true, data: [kit(1)] });
    getLitterRoster.mockResolvedValue({
      success: true,
      data: [kit(1), kit(2)],
    });
    const litter = { id: 1, birth_date: "2025-01-10", litter_size: 2 };
    const { rerender } = render(
      <LitterRoster
        breeding={{ ...litter, bunnies_undecided: 1 }}
        herdId="G1"
      />,
    );
    expect(await screen.findAllByTestId("kit-row")).toHaveLength(1);
    // A delete refused as roster_changed reloads the page with the new count
    rerender(
      <LitterRoster
        breeding={{ ...litter, bunnies_undecided: 2 }}
        herdId="G1"
      />,
    );
    await waitFor(() =>
      expect(screen.getAllByTestId("kit-row")).toHaveLength(2),
    );
  });

  it("shows the litter's rabbits and no empty lines when the roster cannot be read", async () => {
    getLitterRoster.mockResolvedValue({ success: false, error: "down" });
    render(
      <LitterRoster
        breeding={{
          id: 1,
          birth_date: "2025-01-10",
          litter_size: 3,
          individuals: [{ id: 11, number: "G1-2511", name: "Första" }],
        }}
        herdId="G1"
      />,
    );
    await screen.findByText("Kunde inte hämta unglistan");
    expect(screen.getByRole("link", { name: "G1-2511" })).toBeTruthy();
    expect(screen.queryByText("Inte tillagd i kullistan")).toBeNull();
    expect(screen.queryByRole("button", { name: /Lägg till/ })).toBeNull();
  });

  it("shows a rabbit registered meanwhile when the roster cannot be read again", async () => {
    getLitterRoster.mockResolvedValueOnce({
      success: true,
      data: [kit(1, "registered", { number: "G1-2511" }), kit(2)],
    });
    getLitterRoster.mockResolvedValue({ success: false, error: "down" });
    const litter = { id: 1, birth_date: "2025-01-10", litter_size: 3 };
    const { rerender } = render(
      <LitterRoster
        breeding={{ ...litter, individuals: [{ number: "G1-2511" }] }}
        herdId="G1"
      />,
    );
    await screen.findByRole("button", { name: "+ Lägg till 1" });

    // "Lägg till kanin" registered a third rabbit; reading the roster fails
    rerender(
      <LitterRoster
        breeding={{
          ...litter,
          individuals: [{ number: "G1-2511" }, { number: "G1-2513" }],
        }}
        herdId="G1"
      />,
    );
    await screen.findByText("Kunde inte hämta unglistan");
    expect(screen.getByRole("link", { name: "G1-2513" })).toBeTruthy();
    expect(screen.getAllByRole("link", { name: "G1-2511" })).toHaveLength(1);
    expect(screen.queryByText("Inte tillagd i kullistan")).toBeNull();
    expect(screen.queryByRole("button", { name: /Lägg till/ })).toBeNull();
  });

  it("keeps the count field for a litter without a born count", async () => {
    getLitterRoster.mockResolvedValue({ success: true, data: [kit(1)] });
    render(
      <LitterRoster
        breeding={{ id: 1, birth_date: "2025-01-10" }}
        herdId="G1"
      />,
    );
    await screen.findAllByTestId("kit-row");
    expect(screen.getByLabelText("Antal")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "+ Lägg till ungar" }),
    ).toBeTruthy();
    expect(screen.queryByText("Inte tillagd i kullistan")).toBeNull();
  });
});

describe("LitterRoster questions, full litters and undo", () => {
  const litter = { id: 1, birth_date: "2025-01-10", litter_size: 3 };
  const drag = () =>
    act(() => {
      dnd.onBeforeDragStart({});
      dnd.onDragEnd({
        draggableId: "1",
        source: { index: 0, droppableId: "litter-roster-1" },
        destination: { index: 1, droppableId: "litter-roster-1" },
      });
    });
  const named = (id: number) => ({ ...kit(id), label: `Unge ${id}` });

  it("sends the registered rows of the roster the question was asked on", async () => {
    getLitterRoster.mockResolvedValueOnce({
      success: true,
      data: [named(1), named(2), kit(3, "registered", { number: "G1-2513" })],
    });
    // Someone registers another kit before Ja is clicked
    getLitterRoster.mockResolvedValue({
      success: true,
      data: [named(1), kit(2, "registered", { number: "G1-2512" }), named(3)],
    });
    reorderRoster.mockResolvedValue({ success: true, data: null });
    const { rerender } = render(<LitterRoster breeding={litter} herdId="G1" />);
    await screen.findAllByTestId("kit-row");
    drag();
    const dialog = await screen.findByRole("dialog");
    // A read between the question and Ja: kit 2 is registered now, kit 3 open
    rerender(
      <LitterRoster
        breeding={{ ...litter, individuals: [{ number: "G1-2512" }] }}
        herdId="G1"
      />,
    );
    await waitFor(() => expect(getLitterRoster).toHaveBeenCalledTimes(2));
    fireEvent.click(within(dialog).getByRole("button", { name: "Ja, flytta" }));
    await waitFor(() => expect(reorderRoster).toHaveBeenCalled());
    expect(reorderRoster.mock.calls[0][3]).toEqual([3]);
  });

  it("asks nothing and reorders at once when the litter is full", async () => {
    getLitterRoster.mockResolvedValue({
      success: true,
      full: true,
      data: [named(1), named(2), named(3)],
    });
    reorderRoster.mockResolvedValue({ success: true, data: null });
    render(<LitterRoster breeding={litter} herdId="G1" />);
    await screen.findAllByTestId("kit-row");
    drag();
    await waitFor(() => expect(reorderRoster).toHaveBeenCalled());
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("LitterRoster after a failed read", () => {
  it("offers no new kits when the roster cannot be read after adding", async () => {
    getLitterRoster.mockResolvedValueOnce({ success: true, data: [kit(1)] });
    getLitterRoster.mockResolvedValue({ success: false, error: "down" });
    addBunnies.mockResolvedValue({ success: true, data: [] });
    render(
      <LitterRoster
        breeding={{ id: 1, birth_date: "2025-01-10" }}
        herdId="G1"
      />,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "+ Lägg till ungar" }),
    );
    await screen.findByText("Kunde inte hämta unglistan");
    expect(addBunnies).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: /Lägg(er)? till/ })).toBeNull();
  });

  it("reads the roster again after a reorder", async () => {
    getLitterRoster.mockResolvedValueOnce({
      success: true,
      data: [kit(1), kit(2), kit(3)],
    });
    getLitterRoster.mockResolvedValue({
      success: true,
      data: [kit(2), kit(1), kit(3)],
    });
    reorderRoster.mockResolvedValue({
      success: true,
      data: [kit(2), kit(1), kit(3)],
    });
    render(
      <LitterRoster
        breeding={{ id: 1, birth_date: "2025-01-10", litter_size: 3 }}
        herdId="G1"
      />,
    );
    await screen.findAllByTestId("kit-row");
    act(() => {
      dnd.onBeforeDragStart({});
      dnd.onDragEnd({
        draggableId: "1",
        source: { index: 0, droppableId: "litter-roster-1" },
        destination: { index: 1, droppableId: "litter-roster-1" },
      });
    });
    await waitFor(() => expect(getLitterRoster).toHaveBeenCalledTimes(2));
  });

  it("drops nothing when the roster changed during the drag", async () => {
    getLitterRoster.mockResolvedValue({
      success: true,
      data: [kit(1), kit(2), kit(3)],
    });
    const litter = { id: 1, birth_date: "2025-01-10", litter_size: 3 };
    const { rerender } = render(<LitterRoster breeding={litter} herdId="G1" />);
    await screen.findAllByTestId("kit-row");
    // Kit 1 is dragged to after kit 2 ...
    act(() => dnd.onBeforeDragStart({}));
    // ... while a read shows kit 3 before kit 2: kit 1 keeps its index
    getLitterRoster.mockResolvedValue({
      success: true,
      data: [kit(1), kit(3), kit(2)],
    });
    rerender(
      <LitterRoster breeding={{ ...litter, litter_number: 2 }} herdId="G1" />,
    );
    await waitFor(() =>
      expect(screen.getAllByTestId("kit-row")[1].textContent).toContain("3"),
    );
    act(() => {
      dnd.onDragEnd({
        draggableId: "1",
        source: { index: 0, droppableId: "litter-roster-1" },
        destination: { index: 1, droppableId: "litter-roster-1" },
      });
    });
    expect(reorderRoster).not.toHaveBeenCalled();
  });

  it("keeps the dropped order when a read already running answers", async () => {
    let read: (value: unknown) => void = () => {};
    let reorder: (value: unknown) => void = () => {};
    getLitterRoster.mockResolvedValueOnce({
      success: true,
      data: [kit(1), kit(2), kit(3)],
    });
    getLitterRoster.mockReturnValueOnce(
      new Promise((resolve) => {
        read = resolve;
      }),
    );
    getLitterRoster.mockResolvedValue({
      success: true,
      data: [kit(2), kit(1), kit(3)],
    });
    reorderRoster.mockReturnValue(
      new Promise((resolve) => {
        reorder = resolve;
      }),
    );
    render(
      <LitterRoster
        breeding={{ id: 1, birth_date: "2025-01-10", litter_size: 3 }}
        herdId="G1"
      />,
    );
    await screen.findAllByTestId("kit-row");
    // A save in the pencil's dialog starts a read
    fireEvent.click(
      screen.getAllByRole("button", { name: /^Redigera unge \d+$/ })[0],
    );
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Spara" }),
    );
    // Kit 1 is dropped after kit 2 before that read answers
    act(() => {
      dnd.onBeforeDragStart({});
      dnd.onDragEnd({
        draggableId: "1",
        source: { index: 0, droppableId: "litter-roster-1" },
        destination: { index: 1, droppableId: "litter-roster-1" },
      });
    });
    await act(async () => {
      read({ success: true, data: [kit(1), kit(2), kit(3)] });
    });
    expect(screen.getAllByTestId("kit-row")[0].textContent).toContain(
      "G1-2512",
    );
    await act(async () => {
      reorder({ success: true });
    });
    await waitFor(() => expect(getLitterRoster).toHaveBeenCalledTimes(3));
  });

  it("drops nothing when the roster could not be read during the drag", async () => {
    getLitterRoster.mockResolvedValueOnce({
      success: true,
      data: [kit(1), kit(2), kit(3)],
    });
    getLitterRoster.mockResolvedValue({ success: false, error: "down" });
    // A registered rabbit on the page keeps the ledger shown after the failure
    const litter = {
      id: 1,
      birth_date: "2025-01-10",
      litter_size: 4,
      individuals: [{ number: "G1-2599" }],
    };
    const { rerender } = render(<LitterRoster breeding={litter} herdId="G1" />);
    await screen.findAllByTestId("kit-row");
    act(() => dnd.onBeforeDragStart({}));
    rerender(
      <LitterRoster breeding={{ ...litter, litter_number: 2 }} herdId="G1" />,
    );
    await screen.findByText("Kunde inte hämta unglistan");
    act(() => {
      dnd.onDragEnd({
        draggableId: "1",
        source: { index: 0, droppableId: "litter-roster-1" },
        destination: { index: 1, droppableId: "litter-roster-1" },
      });
    });
    expect(reorderRoster).not.toHaveBeenCalled();
  });

  it("says so and keeps the roster when a reorder throws", async () => {
    getLitterRoster.mockResolvedValue({
      success: true,
      data: [kit(1), kit(2), kit(3)],
    });
    reorderRoster.mockRejectedValue(new Error("network"));
    render(
      <LitterRoster
        breeding={{ id: 1, birth_date: "2025-01-10", litter_size: 3 }}
        herdId="G1"
      />,
    );
    await screen.findAllByTestId("kit-row");
    act(() => {
      dnd.onBeforeDragStart({});
      dnd.onDragEnd({
        draggableId: "1",
        source: { index: 0, droppableId: "litter-roster-1" },
        destination: { index: 1, droppableId: "litter-roster-1" },
      });
    });
    await screen.findByText("Kunde inte spara ny ordning");
    await waitFor(() => expect(getLitterRoster).toHaveBeenCalledTimes(2));
    expect(screen.getAllByTestId("kit-row")).toHaveLength(3);
  });

  it("writes nothing when a kit is dropped where it was", async () => {
    getLitterRoster.mockResolvedValue({
      success: true,
      data: [kit(1), kit(2), kit(3)],
    });
    render(
      <LitterRoster
        breeding={{ id: 1, birth_date: "2025-01-10", litter_size: 3 }}
        herdId="G1"
      />,
    );
    await screen.findAllByTestId("kit-row");
    act(() => {
      dnd.onBeforeDragStart({});
      dnd.onDragEnd({
        draggableId: "1",
        source: { index: 0, droppableId: "litter-roster-1" },
        destination: { index: 0, droppableId: "litter-roster-1" },
      });
    });
    expect(reorderRoster).not.toHaveBeenCalled();
  });

  it("keeps the old rows hidden while it reads again after a failure", async () => {
    let read: (value: unknown) => void = () => {};
    getLitterRoster.mockResolvedValueOnce({
      success: true,
      data: [kit(1), kit(2)],
    });
    getLitterRoster.mockResolvedValueOnce({ success: false, error: "down" });
    getLitterRoster.mockReturnValueOnce(
      new Promise((resolve) => {
        read = resolve;
      }),
    );
    const litter = { id: 1, birth_date: "2025-01-10", litter_size: 3 };
    const { rerender } = render(
      <LitterRoster breeding={{ ...litter, individuals: [] }} herdId="G1" />,
    );
    await screen.findAllByTestId("kit-row");
    const registered = { ...litter, individuals: [{ number: "G1-2513" }] };
    rerender(<LitterRoster breeding={registered} herdId="G1" />);
    await screen.findByText("Kunde inte hämta unglistan");

    // "Ändra kull" starts a new read; until it answers, nothing old comes back
    rerender(
      <LitterRoster
        breeding={{ ...registered, litter_number: 2 }}
        herdId="G1"
      />,
    );
    await waitFor(() => expect(getLitterRoster).toHaveBeenCalledTimes(3));
    try {
      expect(screen.queryAllByTestId("kit-row")).toHaveLength(0);
      expect(screen.getByRole("link", { name: "G1-2513" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: /Lägg till/ })).toBeNull();
    } finally {
      read({
        success: true,
        data: [kit(1), kit(2), kit(3, "registered", { number: "G1-2513" })],
      });
    }
    await waitFor(() =>
      expect(screen.getAllByTestId("kit-row")).toHaveLength(3),
    );
  });

  it("reads again instead of restoring the rows when a reorder is refused", async () => {
    getLitterRoster.mockResolvedValueOnce({
      success: true,
      data: [kit(1), kit(2), kit(3)],
    });
    // Kit 1 was deleted meanwhile, so the API refuses the order
    getLitterRoster.mockResolvedValue({
      success: true,
      data: [kit(2), kit(3)],
    });
    reorderRoster.mockResolvedValue({ success: false, error: "bad order" });
    render(
      <LitterRoster
        breeding={{ id: 1, birth_date: "2025-01-10", litter_size: 3 }}
        herdId="G1"
      />,
    );
    await screen.findAllByTestId("kit-row");
    act(() => {
      dnd.onBeforeDragStart({});
      dnd.onDragEnd({
        draggableId: "1",
        source: { index: 0, droppableId: "litter-roster-1" },
        destination: { index: 1, droppableId: "litter-roster-1" },
      });
    });
    await waitFor(() => expect(getLitterRoster).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(screen.getAllByTestId("kit-row")).toHaveLength(2),
    );
  });

  it("counts a kit registered meanwhile once", async () => {
    getLitterRoster.mockResolvedValueOnce({ success: true, data: [kit(1)] });
    getLitterRoster.mockResolvedValue({ success: false, error: "down" });
    const litter = { id: 1, birth_date: "2025-01-10", litter_size: 1 };
    const { rerender } = render(
      <LitterRoster breeding={{ ...litter, individuals: [] }} herdId="G1" />,
    );
    await screen.findAllByTestId("kit-row");

    rerender(
      <LitterRoster
        breeding={{ ...litter, individuals: [{ number: "G1-2511" }] }}
        herdId="G1"
      />,
    );
    await screen.findByText("Kunde inte hämta unglistan");
    expect(screen.queryAllByTestId("kit-row")).toHaveLength(0);
    expect(screen.getAllByTestId("unlisted-row")).toHaveLength(1);
    expect(screen.queryByText(/av 1/)).toBeNull();
    expect(screen.queryByText(/fler ungar än antalet födda/)).toBeNull();
  });
});

describe("LitterRoster after changes outside the roster", () => {
  it("reads the roster again when the litter changes", async () => {
    getLitterRoster.mockResolvedValue({ success: true, data: [kit(1)] });
    const litter = { id: 1, birth_date: "2025-01-10", litter_size: 3 };
    const { rerender } = render(
      <LitterRoster breeding={{ ...litter, individuals: [] }} herdId="G1" />,
    );
    await screen.findAllByTestId("kit-row");
    expect(getLitterRoster).toHaveBeenCalledTimes(1);

    // "Lägg till kanin" registered a rabbit in the litter
    rerender(
      <LitterRoster
        breeding={{ ...litter, individuals: [{ number: "G1-2512" }] }}
        herdId="G1"
      />,
    );
    await waitFor(() => expect(getLitterRoster).toHaveBeenCalledTimes(2));

    // "Ändra kull" changed the litter size
    rerender(
      <LitterRoster
        breeding={{
          ...litter,
          litter_size: 4,
          individuals: [{ number: "G1-2512" }],
        }}
        herdId="G1"
      />,
    );
    await waitFor(() => expect(getLitterRoster).toHaveBeenCalledTimes(3));
  });

  it.each([
    [
      "litter_full",
      "Kullen är full — det går inte att lägga till fler ungar än antalet födda.",
    ],
    ["no_birth", "Parningen har ingen registrerad födsel. Ladda om sidan."],
  ])("reloads after adding kits returns %s", async (errorTitle, message) => {
    getLitterRoster.mockResolvedValue({ success: true, data: [kit(1)] });
    addBunnies.mockResolvedValue({
      success: false,
      error: errorTitle,
      errorTitle,
    });
    render(
      <LitterRoster
        breeding={{ id: 1, birth_date: "2025-01-10", litter_size: 2 }}
        herdId="G1"
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: /Lägg till/ }));
    await screen.findByText(message);
    await waitFor(() => expect(getLitterRoster).toHaveBeenCalledTimes(2));
  });
});

describe("LitterRoster promote dialog", () => {
  const litter = { id: 1, birth_date: "2025-01-10", litter_size: 9 };

  it("reads the roster again when a refused registration is cancelled", async () => {
    // Kit 1 was registered on another device: the API refused this one out of order
    getLitterRoster.mockResolvedValueOnce({
      success: true,
      data: [kit(1), kit(2)],
    });
    getLitterRoster.mockResolvedValue({
      success: true,
      data: [kit(1, "registered", { number: "G1-2511" }), kit(2)],
    });
    render(<LitterRoster breeding={litter} herdId="G1" />);
    const before = await screen.findAllByRole("button", { name: "Registrera" });
    expect(before).toHaveLength(2); // on both open kits
    fireEvent.click(before[0]);
    fireEvent.click(await screen.findByRole("button", { name: "Avbryt" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    await screen.findByText("G1-2511");
    // Now the second kit is the one to register
    const rows = screen.getAllByTestId("kit-row");
    const after = screen.getByRole("button", { name: "Registrera" });
    expect(rows[1].contains(after)).toBe(true);
    expect((after as HTMLButtonElement).disabled).toBe(false);
  });

  it("opens the next kit that can be registered", async () => {
    getLitterRoster.mockResolvedValueOnce({
      success: true,
      data: [kit(1), kit(2)],
    });
    getLitterRoster.mockResolvedValue({
      success: true,
      data: [kit(1, "registered", { number: "G1-2511" }), kit(2)],
    });
    render(<LitterRoster breeding={litter} herdId="G1" />);
    fireEvent.click(
      (await screen.findAllByRole("button", { name: "Registrera" }))[0],
    );
    await screen.findByRole("dialog", { name: "Unge 1" });
    fireEvent.click(screen.getByRole("button", { name: "Nästa" }));
    // Closed at once, so nothing can be pressed while the roster is read
    expect(screen.queryByRole("dialog")).toBeNull();
    await screen.findByRole("dialog", { name: "Unge 2" });
  });

  it("opens the next kit even when a newer read overtakes", async () => {
    const reads: ((value: unknown) => void)[] = [];
    getLitterRoster.mockResolvedValueOnce({
      success: true,
      data: [kit(1), kit(2)],
    });
    getLitterRoster.mockImplementation(
      () => new Promise((resolve) => reads.push(resolve)),
    );
    const { rerender } = render(
      <LitterRoster breeding={{ ...litter, individuals: [] }} herdId="G1" />,
    );
    fireEvent.click(
      (await screen.findAllByRole("button", { name: "Registrera" }))[0],
    );
    await screen.findByRole("dialog", { name: "Unge 1" });
    fireEvent.click(screen.getByRole("button", { name: "Nästa" }));
    // The page catches up with the registration and reads the roster too
    rerender(
      <LitterRoster
        breeding={{ ...litter, individuals: [{ number: "G1-2511" }] }}
        herdId="G1"
      />,
    );
    await waitFor(() => expect(reads).toHaveLength(2));
    // The older read fails; the newer one shows kit 2 registered meanwhile
    await act(async () => {
      reads[0]({ success: false, error: "down" });
      reads[1]({
        success: true,
        data: [
          kit(1, "registered", { number: "G1-2511" }),
          kit(2, "registered", { number: "G1-2512" }),
          kit(3),
        ],
      });
    });
    await screen.findByRole("dialog", { name: "Unge 3" });
  });

  it("opens no kit when the roster is rearranged before the next one opens", async () => {
    let read: (value: unknown) => void = () => {};
    getLitterRoster.mockResolvedValueOnce({
      success: true,
      data: [kit(1), kit(2), kit(3)],
    });
    getLitterRoster.mockReturnValueOnce(
      new Promise((resolve) => {
        read = resolve;
      }),
    );
    getLitterRoster.mockResolvedValue({
      success: true,
      data: [kit(1, "registered", { number: "G1-2511" }), kit(3), kit(2)],
    });
    reorderRoster.mockResolvedValue({ success: true });
    render(<LitterRoster breeding={litter} herdId="G1" />);
    fireEvent.click(
      (await screen.findAllByRole("button", { name: "Registrera" }))[0],
    );
    fireEvent.click(await screen.findByRole("button", { name: "Nästa" }));
    // Kit 3 is dragged before kit 2 while the roster is read
    act(() => {
      dnd.onBeforeDragStart({});
      dnd.onDragEnd({
        draggableId: "3",
        source: { index: 2, droppableId: "litter-roster-1" },
        destination: { index: 1, droppableId: "litter-roster-1" },
      });
    });
    await act(async () => {
      read({
        success: true,
        data: [kit(1, "registered", { number: "G1-2511" }), kit(2), kit(3)],
      });
    });
    await waitFor(() => expect(getLitterRoster).toHaveBeenCalledTimes(3));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens no kit when the next one is read during a drag", async () => {
    let read: (value: unknown) => void = () => {};
    getLitterRoster.mockResolvedValueOnce({
      success: true,
      data: [kit(1), kit(2), kit(3)],
    });
    getLitterRoster.mockReturnValueOnce(
      new Promise((resolve) => {
        read = resolve;
      }),
    );
    render(<LitterRoster breeding={litter} herdId="G1" />);
    fireEvent.click(
      (await screen.findAllByRole("button", { name: "Registrera" }))[0],
    );
    fireEvent.click(await screen.findByRole("button", { name: "Nästa" }));
    // A drag begins, and the read answers before the drop
    act(() => dnd.onBeforeDragStart({}));
    await act(async () => {
      read({
        success: true,
        data: [kit(1, "registered", { number: "G1-2511" }), kit(2), kit(3)],
      });
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens no next kit over the pencil's dialog opened meanwhile", async () => {
    let read: (value: unknown) => void = () => {};
    getLitterRoster.mockResolvedValueOnce({
      success: true,
      data: [kit(1), kit(2), kit(3)],
    });
    getLitterRoster.mockReturnValueOnce(
      new Promise((resolve) => {
        read = resolve;
      }),
    );
    render(<LitterRoster breeding={litter} herdId="G1" />);
    fireEvent.click(
      (await screen.findAllByRole("button", { name: "Registrera" }))[0],
    );
    fireEvent.click(await screen.findByRole("button", { name: "Nästa" }));
    // The breeder opens kit 3's pencil before the roster answers
    fireEvent.click(
      screen.getAllByRole("button", { name: /^Redigera unge \d+$/ })[2],
    );
    await act(async () => {
      read({
        success: true,
        data: [kit(1, "registered", { number: "G1-2511" }), kit(2), kit(3)],
      });
    });
    expect(screen.getByRole("dialog", { name: "Unge 3" })).toBeTruthy();
    expect(screen.queryByRole("dialog", { name: "Unge 2" })).toBeNull();
  });

  it("offers no next kit when the litter has no number left for it", async () => {
    const full = { ...kit(2), provisional_number: null };
    getLitterRoster.mockResolvedValue({ success: true, data: [kit(1), full] });
    render(
      <LitterRoster breeding={{ ...litter, litter_number: 1 }} herdId="G1" />,
    );
    fireEvent.click(
      (await screen.findAllByRole("button", { name: "Registrera" }))[0],
    );
    await screen.findByRole("dialog", { name: "Unge 1" });
    expect(screen.queryByRole("button", { name: "Nästa" })).toBeNull();
  });

  it("opens nothing when the next kit lost its number meanwhile", async () => {
    getLitterRoster.mockResolvedValueOnce({
      success: true,
      data: [kit(1), kit(2)],
    });
    getLitterRoster.mockResolvedValue({
      success: true,
      data: [
        kit(1, "registered", { number: "G1-2511" }),
        { ...kit(2), provisional_number: null },
      ],
    });
    render(
      <LitterRoster breeding={{ ...litter, litter_number: 1 }} herdId="G1" />,
    );
    fireEvent.click(
      (await screen.findAllByRole("button", { name: "Registrera" }))[0],
    );
    fireEvent.click(await screen.findByRole("button", { name: "Nästa" }));
    await waitFor(() => expect(getLitterRoster).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("LitterRoster undo of a deleted kit", () => {
  it.each([
    ["litter_full", "Kunde inte återskapa ungen"],
    ["no_birth", "Parningen har ingen registrerad födsel. Ladda om sidan."],
  ])("reloads when restore returns %s", async (errorTitle, message) => {
    getLitterRoster.mockResolvedValue({ success: true, data: [kit(1)] });
    addBunnies.mockResolvedValue({
      success: false,
      error: errorTitle,
      errorTitle,
    });
    render(
      <LitterRoster
        breeding={{ id: 1, birth_date: "2025-01-10", litter_size: 1 }}
        herdId="G1"
      />,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: /^Redigera unge \d+$/ }),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Ta bort ungen" }),
    );
    await waitFor(() => expect(getLitterRoster).toHaveBeenCalledTimes(2));
    fireEvent.click(await screen.findByRole("button", { name: "Ångra" }));
    await screen.findByText(message);
    await waitFor(() => expect(getLitterRoster).toHaveBeenCalledTimes(3));
  });
});

describe("LitterRoster undo restores the order", () => {
  it("sends restore with the registered rows when a deleted kit comes back", async () => {
    const registered = kit(9, "registered", { number: "G1-2519" });
    getLitterRoster.mockResolvedValue({
      success: true,
      data: [kit(1), registered],
    });
    addBunnies.mockResolvedValue({ success: true, data: [kit(5)] });
    reorderRoster.mockResolvedValue({ success: true, data: null });
    render(
      <LitterRoster
        breeding={{ id: 1, birth_date: "2025-01-10", litter_size: 3 }}
        herdId="G1"
      />,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: /^Redigera unge \d+$/ }),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Ta bort ungen" }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Ångra" }));
    await waitFor(() =>
      expect(reorderRoster).toHaveBeenCalledWith(
        1,
        expect.any(Array),
        "prod",
        [9],
        true,
      ),
    );
  });
});

describe("LitterRoster undo whose place is refused", () => {
  it("says so when a kit was registered meanwhile", async () => {
    getLitterRoster.mockResolvedValue({
      success: true,
      data: [kit(1), kit(2)],
    });
    addBunnies.mockResolvedValue({ success: true, data: [kit(5)] });
    reorderRoster.mockResolvedValue({
      success: false,
      error: "Kullistan har ändrats sedan du öppnade den.",
      errorTitle: "roster_changed",
    });
    render(
      <LitterRoster
        breeding={{ id: 1, birth_date: "2025-01-10", litter_size: 3 }}
        herdId="G1"
      />,
    );
    fireEvent.click(
      (
        await screen.findAllByRole("button", { name: /^Redigera unge \d+$/ })
      )[0],
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Ta bort ungen" }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Ångra" }));
    expect(
      await screen.findByText("Kullistan har ändrats sedan du öppnade den."),
    ).toBeTruthy();
  });
});

describe("LitterRoster numbers follow the row", () => {
  const litter = { id: 1, birth_date: "2025-01-10", litter_size: 3 };
  const drop = (from: number, to: number) =>
    act(() => {
      dnd.onBeforeDragStart({});
      dnd.onDragEnd({
        draggableId: String(from + 1),
        source: { index: from, droppableId: "litter-roster-1" },
        destination: { index: to, droppableId: "litter-roster-1" },
      });
    });

  it("reorders at once when no kit with data changes number", async () => {
    getLitterRoster.mockResolvedValue({
      success: true,
      data: [kit(1), kit(2), kit(3)],
    });
    reorderRoster.mockResolvedValue({ success: true, data: null });
    render(<LitterRoster breeding={litter} herdId="G1" />);
    await screen.findAllByTestId("kit-row");
    drop(0, 1);
    await waitFor(() =>
      expect(reorderRoster).toHaveBeenCalledWith(1, [2, 1, 3], "prod", []),
    );
    expect(screen.queryByText("Individnumret ändras")).toBeNull();
  });

  it("asks before a kit with data changes number, and moves on Ja", async () => {
    getLitterRoster.mockResolvedValue({
      success: true,
      data: [
        { ...kit(1), label: "Kalle", observed_sex: "male" },
        kit(2),
        kit(3),
      ],
    });
    reorderRoster.mockResolvedValue({ success: true, data: null });
    render(<LitterRoster breeding={litter} herdId="G1" />);
    await screen.findAllByTestId("kit-row");
    drop(0, 1);
    await screen.findByText("Individnumret ändras");
    expect(
      screen.getByText("Kalle (hane) får G1-2512 i stället för G1-2511."),
    ).toBeTruthy();
    expect(reorderRoster).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Ja, flytta" }));
    await waitFor(() =>
      expect(reorderRoster).toHaveBeenCalledWith(1, [2, 1, 3], "prod", []),
    );
  });

  it("keeps the order on Nej", async () => {
    getLitterRoster.mockResolvedValue({
      success: true,
      data: [{ ...kit(1), label: "Kalle" }, kit(2), kit(3)],
    });
    render(<LitterRoster breeding={litter} herdId="G1" />);
    await screen.findAllByTestId("kit-row");
    drop(0, 1);
    fireEvent.click(
      await screen.findByRole("button", { name: "Nej, behåll ordningen" }),
    );
    await waitFor(() =>
      expect(screen.queryByText("Individnumret ändras")).toBeNull(),
    );
    expect(reorderRoster).not.toHaveBeenCalled();
    expect(screen.getAllByTestId("kit-row")[0].textContent).toContain("Kalle");
  });

  it("asks to move the kits below up when a kit gets a fate, and moves it last on Ja", async () => {
    getLitterRoster.mockResolvedValue({
      success: true,
      data: [kit(1), kit(2), kit(3)],
    });
    reorderRoster.mockResolvedValue({ success: true, data: null });
    render(<LitterRoster breeding={litter} herdId="G1" />);
    await screen.findAllByTestId("kit-row");
    fireEvent.click(screen.getByRole("button", { name: "Redigera unge 1" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Spara som död" }),
    );
    await screen.findByText("Flytta upp ungarna under?");
    expect(screen.getByText(/Unge 1 är markerad som död\./)).toBeTruthy();
    expect(
      screen.getByText("Unge 2 får G1-2511 i stället för G1-2512."),
    ).toBeTruthy();
    expect(
      screen.getByText("Har du redan märkt ungarna väljer du Nej."),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Ja, flytta upp" }));
    await waitFor(() =>
      expect(reorderRoster).toHaveBeenCalledWith(1, [2, 3, 1], "prod", []),
    );
  });

  it("changes nothing on Nej, and asks nothing when no number would change", async () => {
    getLitterRoster.mockResolvedValue({
      success: true,
      data: [kit(1), kit(2), kit(3)],
    });
    render(<LitterRoster breeding={litter} herdId="G1" />);
    await screen.findAllByTestId("kit-row");
    fireEvent.click(screen.getByRole("button", { name: "Redigera unge 1" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Spara som död" }),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Nej, behåll numren" }),
    );
    expect(reorderRoster).not.toHaveBeenCalled();
    // The last kit dying moves nothing
    fireEvent.click(screen.getByRole("button", { name: "Redigera unge 3" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Spara som död" }),
    );
    await waitFor(() =>
      expect(screen.queryByText("Flytta upp ungarna under?")).toBeNull(),
    );
  });
});

describe("LitterRoster färg", () => {
  const coloured = {
    ...kit(1),
    observed_color: "Viltgrå",
    color_note: "lite ljus",
  };
  const show = () => {
    getLitterRoster.mockResolvedValue({ success: true, data: [coloured] });
    render(
      <LitterRoster
        breeding={{ id: 1, birth_date: "2025-01-10", litter_size: 1 }}
        herdId="G1"
      />,
    );
  };

  it("shows the colour's number and name, and the note", async () => {
    show();
    expect(await screen.findByText("22 Viltgrå")).toBeTruthy();
    expect(screen.getByText("· lite ljus")).toBeTruthy();
  });

  it("puts colour and note back when a deleted kit is restored", async () => {
    addBunnies.mockResolvedValue({ success: true, data: [kit(5)] });
    reorderRoster.mockResolvedValue({ success: true, data: null });
    show();
    fireEvent.click(
      await screen.findByRole("button", { name: /^Redigera unge \d+$/ }),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Ta bort ungen" }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Ångra" }));
    await waitFor(() =>
      expect(addBunnies).toHaveBeenCalledWith(1, "prod", 1, {
        observed_color: "Viltgrå",
        color_note: "lite ljus",
      }),
    );
  });
});
