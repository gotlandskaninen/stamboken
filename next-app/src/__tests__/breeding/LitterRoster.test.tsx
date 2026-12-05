import React from "react";
import { describe, it, expect, afterEach, vi } from "vitest";
import {
  render,
  screen,
  cleanup,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import "@/i18n";
import { LitterRoster } from "@/components/herd/LitterRoster";
import type { RosterBunny } from "@/app/(app)/stamboken/(dashboard)/min-besattning/actions";

const { getLitterRoster, patchBunny, addBunnies } = vi.hoisted(() => ({
  getLitterRoster: vi.fn(),
  patchBunny: vi.fn(),
  addBunnies: vi.fn(),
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
  reorderRoster: vi.fn(),
}));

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
      "Kullen har 5 levande i kullistan men 3 levande vid 6 veckor. Markera 2 kaniner som döda innan intyg kan utfärdas.",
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
    // Kit 4 (preselected) is marked Slaktad inline: 4 alive, 1 left to mark
    fireEvent.change(screen.getAllByLabelText("Öde")[3], {
      target: { value: "culled" },
    });
    const confirm = (await screen.findByRole("button", {
      name: "Markera 1 som döda",
    })) as HTMLButtonElement;
    await waitFor(() => expect(confirm.disabled).toBe(false)); // the fate save
    fireEvent.click(confirm);

    await waitFor(() => expect(patchBunny).toHaveBeenCalledTimes(2));
    expect(patchBunny.mock.calls).toEqual([
      [4, { fate: "culled" }, "prod"],
      [3, { fate: "died" }, "prod"],
    ]);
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
        }}
        herdId="G1"
      />,
    );
    const rows = await screen.findAllByTestId("unlisted-row");
    expect(rows.map((r) => r.textContent)).toEqual([
      "G1-2511Första",
      "G1-2512",
    ]);
    expect(screen.getByText("Kullista (6 av 6)")).toBeTruthy();
    expect(
      screen.getByText("Alla 6 ungar är tillagda i kullistan."),
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: /Lägg till ungar/ }),
    ).toBeNull();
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
        breeding={{ id: 1, birth_date: "2025-01-10", litter_size: 9 }}
        herdId="G1"
      />,
    );
    const rows = await screen.findAllByTestId("kit-row");
    const full = rows.map((r) => r.textContent?.includes("Kullen är full"));
    expect(full).toEqual([false, false, true]);
  });
});

describe("LitterRoster after a fate change", () => {
  it("reads the roster again for the new suggested numbers", async () => {
    getLitterRoster.mockResolvedValueOnce({
      success: true,
      data: [{ ...kit(1, "culled"), provisional_number: null }],
    });
    getLitterRoster.mockResolvedValue({ success: true, data: [kit(1)] });
    patchBunny.mockResolvedValue({ success: true, data: {} });
    render(
      <LitterRoster
        breeding={{ id: 1, birth_date: "2025-01-10", litter_size: 1 }}
        herdId="G1"
      />,
    );
    fireEvent.change(await screen.findByLabelText("Öde"), {
      target: { value: "undecided" },
    });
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
    expect(screen.queryByText(/är tillagda i kullistan/)).toBeNull();
  });
});

describe("LitterRoster Registrera on a kit that is not Obestämd", () => {
  it("names the fate as the reason, not a full litter", async () => {
    getLitterRoster.mockResolvedValue({
      success: true,
      data: [{ ...kit(1, "kept_unregistered"), provisional_number: null }],
    });
    render(
      <LitterRoster
        breeding={{ id: 1, birth_date: "2025-01-10", litter_size: 9 }}
        herdId="G1"
      />,
    );
    const button = await screen.findByRole("button", { name: "Registrera" });
    fireEvent.mouseOver(button.parentElement!);
    await screen.findByText("Bara en unge som är Obestämd kan registreras");
  });

  it("keeps Registrera off for a kit that is not Obestämd, even with a stale number", async () => {
    // Before 6 weeks: the fate, not the age, is the reason
    getLitterRoster.mockResolvedValue({
      success: true,
      data: [kit(1, "kept_unregistered"), kit(2, "died")],
    });
    const soon = new Date(Date.now() - 34 * 86400000)
      .toISOString()
      .slice(0, 10);
    render(
      <LitterRoster
        breeding={{ id: 1, birth_date: soon, litter_size: 9 }}
        herdId="G1"
      />,
    );
    const buttons = await screen.findAllByRole("button", {
      name: "Registrera",
    });
    expect(buttons.map((b) => (b as HTMLButtonElement).disabled)).toEqual([
      true,
      true,
    ]);
    fireEvent.mouseOver(buttons[1].parentElement!);
    await screen.findByText("Bara en unge som är Obestämd kan registreras");
    expect(screen.queryByText(/Kan registreras om/)).toBeNull();
  });

  it("keeps Registrera off for a kept kit after 6 weeks, also with a number shown", async () => {
    getLitterRoster.mockResolvedValue({
      success: true,
      data: [kit(1, "kept_unregistered")],
    });
    render(
      <LitterRoster
        breeding={{ id: 1, birth_date: "2025-01-10", litter_size: 9 }}
        herdId="G1"
      />,
    );
    const button = await screen.findByRole("button", { name: "Registrera" });
    expect((button as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("LitterRoster registration order", () => {
  it("offers Registrera only on the first kit still to be decided", async () => {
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
    const buttons = await screen.findAllByRole("button", {
      name: "Registrera",
    });
    expect(buttons.map((b) => (b as HTMLButtonElement).disabled)).toEqual([
      true,
      false,
      true,
    ]);
    fireEvent.mouseOver(buttons[2].parentElement!);
    await screen.findByText(
      "Ungarna registreras uppifrån i kullistan. Dra ungen uppåt om den ska registreras före de andra.",
    );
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

  it("reads the roster again when adding kits is refused as full", async () => {
    getLitterRoster.mockResolvedValue({ success: true, data: [kit(1)] });
    addBunnies.mockResolvedValue({
      success: false,
      error: "Kullen har redan 2 av 2 ungar",
      errorTitle: "litter_full",
    });
    render(
      <LitterRoster
        breeding={{ id: 1, birth_date: "2025-01-10", litter_size: 2 }}
        herdId="G1"
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: /Lägg till/ }));
    await screen.findByText(
      "Kullen är full — det går inte att lägga till fler ungar än antalet födda.",
    );
    await waitFor(() => expect(getLitterRoster).toHaveBeenCalledTimes(2));
  });

  it("reads the roster again when a fate is refused", async () => {
    getLitterRoster.mockResolvedValue({ success: true, data: [kit(1)] });
    patchBunny.mockResolvedValue({ success: false, error: "conflict" });
    render(
      <LitterRoster
        breeding={{ id: 1, birth_date: "2025-01-10", litter_size: 2 }}
        herdId="G1"
      />,
    );
    fireEvent.change(await screen.findByLabelText("Öde"), {
      target: { value: "culled" },
    });
    await screen.findByText("Kunde inte spara öde");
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
    expect(before.map((b) => (b as HTMLButtonElement).disabled)).toEqual([
      false,
      true,
    ]);
    fireEvent.click(before[0]);
    fireEvent.click(await screen.findByRole("button", { name: "Avbryt" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    await screen.findByText("G1-2511");
    // Now the second kit is the one to register
    const after = screen.getAllByRole("button", { name: "Registrera" });
    expect(after.map((b) => (b as HTMLButtonElement).disabled)).toEqual([
      false,
    ]);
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

  it("offers no next kit when the litter has no number left for it", async () => {
    const full = { ...kit(2), provisional_number: null };
    getLitterRoster.mockResolvedValue({ success: true, data: [kit(1), full] });
    render(<LitterRoster breeding={litter} herdId="G1" />);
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
    render(<LitterRoster breeding={litter} herdId="G1" />);
    fireEvent.click(
      (await screen.findAllByRole("button", { name: "Registrera" }))[0],
    );
    fireEvent.click(await screen.findByRole("button", { name: "Nästa" }));
    await waitFor(() => expect(getLitterRoster).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("LitterRoster undo of a deleted kit", () => {
  it("reads the roster again when the kit cannot be added back", async () => {
    getLitterRoster.mockResolvedValue({ success: true, data: [kit(1)] });
    addBunnies.mockResolvedValue({
      success: false,
      error: "Kullen har redan 1 av 1 ungar",
      errorTitle: "litter_full",
    });
    render(
      <LitterRoster
        breeding={{ id: 1, birth_date: "2025-01-10", litter_size: 1 }}
        herdId="G1"
      />,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Redigera ungens uppgifter" }),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Ta bort ungen" }),
    );
    await waitFor(() => expect(getLitterRoster).toHaveBeenCalledTimes(2));
    fireEvent.click(await screen.findByRole("button", { name: "Ångra" }));
    await screen.findByText("Kunde inte återskapa ungen");
    await waitFor(() => expect(getLitterRoster).toHaveBeenCalledTimes(3));
  });
});
