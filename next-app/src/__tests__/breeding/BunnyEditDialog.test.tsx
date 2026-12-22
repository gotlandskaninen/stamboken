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
import { BunnyEditDialog } from "@/components/herd/BunnyEditDialog";
import type { RosterBunny } from "@/app/(app)/stamboken/(dashboard)/min-besattning/actions";

const { patchBunny, deleteBunny, getAuditHistory, reorderRoster } = vi.hoisted(
  () => ({
    patchBunny: vi.fn(),
    deleteBunny: vi.fn(),
    getAuditHistory: vi.fn(),
    reorderRoster: vi.fn(),
  }),
);

vi.mock("@/app/(app)/stamboken/(dashboard)/min-besattning/actions", () => ({
  patchBunny,
  deleteBunny,
  getAuditHistory,
  reorderRoster,
}));
vi.mock("@/lib/mode-context", () => ({ useMode: () => "prod" }));

function kit(id: number, extra: Partial<RosterBunny> = {}): RosterBunny {
  return {
    id,
    breeding_id: 1,
    slot_order: id,
    observed_sex: null,
    observed_color: null,
    label: null,
    notes: null,
    fate: "undecided",
    provisional_number: `G1-251${id}`,
    individual: null,
    ...extra,
  };
}

const roster = [
  kit(1),
  kit(2, { individual: { number: "G1-2512" }, provisional_number: null }),
  kit(3, { label: "Stina", observed_sex: "female" }),
];

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function open(onSaved = vi.fn(), onRosterChanged = vi.fn()) {
  getAuditHistory.mockResolvedValue({ data: [] });
  patchBunny.mockResolvedValue({ success: true, data: {} });
  reorderRoster.mockResolvedValue({ success: true, data: null });
  render(
    <BunnyEditDialog
      open
      bunny={roster[0]}
      roster={roster}
      firstPosition={1}
      onClose={() => {}}
      onSaved={onSaved}
      onRosterChanged={onRosterChanged}
      onDeleted={() => {}}
    />,
  );
  return onSaved;
}

describe("BunnyEditDialog Byt nummer med", () => {
  it("offers Ingen and the other unregistered rows with their numbers", () => {
    open();
    fireEvent.mouseDown(
      screen.getByRole("combobox", { name: "Byt nummer med" }),
    );
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([
      "Ingen",
      "Stina (hona), G1-2513",
    ]);
  });

  it("saves, then sends the order with the two rows exchanged", async () => {
    const onSaved = open();
    fireEvent.mouseDown(
      screen.getByRole("combobox", { name: "Byt nummer med" }),
    );
    fireEvent.click(screen.getByRole("option", { name: /Stina/ }));
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    await waitFor(() =>
      expect(reorderRoster).toHaveBeenCalledWith(1, [3, 2, 1], "prod", [2]),
    );
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
  });

  it("shows the server's text and asks for a new read when the registered rows changed", async () => {
    const onRosterChanged = vi.fn();
    const onSaved = open(vi.fn(), onRosterChanged);
    reorderRoster.mockResolvedValue({
      success: false,
      error: "Kullistan har ändrats av någon annan.",
      errorTitle: "roster_changed",
    });
    fireEvent.mouseDown(
      screen.getByRole("combobox", { name: "Byt nummer med" }),
    );
    fireEvent.click(screen.getByRole("option", { name: /Stina/ }));
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    await screen.findByText("Kullistan har ändrats av någon annan.");
    expect(onSaved).not.toHaveBeenCalled();
    expect(onRosterChanged).toHaveBeenCalled();
  });

  it("clears the choice after roster_changed so a second Spara swaps nothing", async () => {
    open();
    reorderRoster.mockResolvedValueOnce({
      success: false,
      error: "Kullistan har ändrats av någon annan.",
      errorTitle: "roster_changed",
    });
    fireEvent.mouseDown(
      screen.getByRole("combobox", { name: "Byt nummer med" }),
    );
    fireEvent.click(screen.getByRole("option", { name: /Stina/ }));
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    await screen.findByText("Kullistan har ändrats av någon annan.");
    fireEvent.click(await screen.findByRole("button", { name: "Spara" }));
    await waitFor(() => expect(patchBunny).toHaveBeenCalledTimes(2));
    expect(reorderRoster).toHaveBeenCalledTimes(1);
  });

  it("sends no order without a choice", async () => {
    const onSaved = open();
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith("undecided"));
    expect(reorderRoster).not.toHaveBeenCalled();
  });
});
