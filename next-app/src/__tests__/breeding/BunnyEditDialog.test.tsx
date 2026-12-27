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
vi.mock("@/app/(app)/stamboken/(dashboard)/fargatlas/actions", () => ({
  getFargatlas: vi.fn().mockResolvedValue(null),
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
      herdId="G1"
      colorOptions={[
        { id: 3, name: "Svart", comment: null },
        { id: 22, name: "Viltgrå", comment: null },
        { id: 31, name: "Svartbrokig", comment: null },
      ]}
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

describe("BunnyEditDialog färg", () => {
  const color = () =>
    screen.getByRole("combobox", { name: "Färg" }) as HTMLInputElement;
  const save = async () => {
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    await waitFor(() => expect(patchBunny).toHaveBeenCalled());
    return patchBunny.mock.calls[0][1];
  };
  const choose = (name: string) => {
    fireEvent.mouseDown(color());
    fireEvent.click(screen.getByRole("option", { name }));
  };

  it("saves a colour from the list and a note beside it", async () => {
    open();
    choose("22 Viltgrå");
    expect(color().value).toBe("22 Viltgrå");
    fireEvent.change(screen.getByRole("textbox", { name: "Färganteckning" }), {
      target: { value: "lite ljus" },
    });
    expect(await save()).toMatchObject({
      observed_color: "Viltgrå",
      color_note: "lite ljus",
    });
  });

  it("can take a chosen colour away again", async () => {
    open();
    choose("3 Svart");
    fireEvent.click(screen.getByTitle("Ta bort färgen"));
    expect(await save()).toMatchObject({
      observed_color: null,
      color_note: null,
    });
  });

  it("says what the server says when the colour is not on the list", async () => {
    open();
    patchBunny.mockResolvedValue({
      success: false,
      error: "Välj färgen ur listan.",
      errorTitle: "unknown_color",
    });
    await save();
    expect(await screen.findByText("Välj färgen ur listan.")).toBeTruthy();
  });
});

describe("BunnyEditDialog skriven färg", () => {
  const type = (text: string) => {
    const field = screen.getByRole("combobox", { name: "Färg" });
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: text } });
    fireEvent.blur(field);
    return field as HTMLInputElement;
  };
  const spara = () =>
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));

  it("says so instead of dropping text that is no colour", async () => {
    open();
    const field = type("ljusbrun");
    spara();
    expect(await screen.findByText(/Välj en färg ur listan/)).toBeTruthy();
    expect(field.value).toBe("ljusbrun");
    expect(patchBunny).not.toHaveBeenCalled();
  });

  it("takes a whole name typed out as the choice", async () => {
    open();
    type("viltgrå");
    spara();
    await waitFor(() => expect(patchBunny).toHaveBeenCalled());
    expect(patchBunny.mock.calls[0][1].observed_color).toBe("Viltgrå");
  });
});

describe("BunnyEditDialog när färglistan inte går att hämta", () => {
  it("still saves after text typed while it was loading", async () => {
    getAuditHistory.mockResolvedValue({ data: [] });
    patchBunny.mockResolvedValue({ success: true, data: {} });
    const dialog = (loading: boolean) => (
      <BunnyEditDialog
        open
        bunny={roster[0]}
        roster={roster}
        onClose={() => {}}
        onSaved={() => {}}
        onDeleted={() => {}}
        herdId="G1"
        colorOptions={[]}
        colorsLoading={loading}
      />
    );
    const { rerender } = render(dialog(true));
    const field = screen.getByRole("combobox", { name: "Färg" });
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: "vilt" } });
    rerender(dialog(false));
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));
    await waitFor(() => expect(patchBunny).toHaveBeenCalled());
  });
});

describe("BunnyEditDialog och annonsen (#60)", () => {
  it.each([true, false])("säger att namnet syns i annonsen: %s", (ads) => {
    render(
      <BunnyEditDialog
        open
        ads={ads}
        bunny={roster[0]}
        roster={roster}
        onClose={() => {}}
        onSaved={() => {}}
        onDeleted={() => {}}
        herdId="G1"
        colorOptions={[]}
      />,
    );
    expect(!!screen.queryByText(/^Syns i annonsen/)).toBe(ads);
  });
});

describe("BunnyEditDialog skrivet tecken för tecken", () => {
  const field = () =>
    screen.getByRole("combobox", { name: "Färg" }) as HTMLInputElement;
  // one change per key, as a keyboard does
  const type = (text: string) => {
    fireEvent.focus(field());
    for (let n = 1; n <= text.length; n++)
      fireEvent.change(field(), { target: { value: text.slice(0, n) } });
    fireEvent.blur(field());
  };
  const spara = () =>
    fireEvent.click(screen.getByRole("button", { name: "Spara" }));

  it("does not stop at a shorter name on the way", async () => {
    open();
    type("Svartbrokig");
    spara();
    await waitFor(() => expect(patchBunny).toHaveBeenCalled());
    expect(patchBunny.mock.calls[0][1].observed_color).toBe("Svartbrokig");
  });

  it("keeps and reports text typed over a chosen colour", async () => {
    open();
    fireEvent.mouseDown(field());
    fireEvent.click(screen.getByRole("option", { name: "22 Viltgrå" }));
    type("ljusbrun");
    spara();
    expect(await screen.findByText(/Välj en färg ur listan/)).toBeTruthy();
    expect(field().value).toBe("ljusbrun");
    expect(patchBunny).not.toHaveBeenCalled();
  });
});
