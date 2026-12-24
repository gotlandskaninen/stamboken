import "@/i18n";
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

const actions = vi.hoisted(() => ({ addNote: vi.fn() }));
vi.mock("@/app/(app)/stamboken/(dashboard)/inkorg/actions", () => actions);

vi.mock("@/lib/mode-context", () => ({ useMode: () => "prod" }));

import { WriteNote } from "@/app/(app)/stamboken/(dashboard)/inkorg/WriteNote";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("WriteNote (#403)", () => {
  const write = () => {
    render(
      <WriteNote
        itemId={7}
        choices={[{ about: "innehavaren", herd: "G1" }, { about: "ingen" }]}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Skriv anteckning" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Anteckning" }), {
      target: { value: "Lovade en bild" },
    });
    fireEvent.click(screen.getByRole("radio", { name: "Innehavaren av G1" }));
    fireEvent.click(screen.getByRole("button", { name: "Spara anteckningen" }));
  };

  it("keeps what was typed when the server fails", async () => {
    actions.addNote.mockResolvedValue({
      ok: false,
      problem: { detail: "Det gick inte att nå servern. Försök igen." },
    });
    write();
    expect(await screen.findByRole("alert")).toHaveTextContent("Försök igen");
    expect(screen.getByRole("textbox", { name: "Anteckning" })).toHaveValue(
      "Lovade en bild",
    );
  });

  it("sends the text and whom it concerns, and closes", async () => {
    actions.addNote.mockResolvedValue({ ok: true, data: {} });
    write();
    await waitFor(() =>
      expect(screen.queryByRole("textbox")).not.toBeInTheDocument(),
    );
    expect(actions.addNote).toHaveBeenCalledWith(
      7,
      "Lovade en bild",
      "innehavaren",
      expect.anything(),
    );
  });
});
