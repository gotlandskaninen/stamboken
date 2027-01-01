import "@testing-library/jest-dom/vitest";
import "@/i18n";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ModeProvider } from "@/lib/mode-context";
import { QueueUndoProvider } from "@/app/(app)/stamboken/(dashboard)/inkorg/QueueUndo";
import { takeItem } from "@/app/(app)/stamboken/(dashboard)/inkorg/actions";
import { ItemControls } from "@/app/(app)/stamboken/(dashboard)/inkorg/ItemControls";

const push = vi.hoisted(() => vi.fn());
vi.mock("@/app/(app)/stamboken/(dashboard)/inkorg/actions", () => ({
  takeItem: vi.fn(async () => ({ ok: true, data: { undo: "over" } })),
  releaseItem: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

afterEach(() => {
  cleanup();
  push.mockClear();
});

const me = { id: 1, is_manager: [1], is_admin: false };
const other = { id: 9, name: "Konto Nio" };
const view = (changes: Record<string, unknown>) =>
  render(
    <ModeProvider mode="prod">
      <QueueUndoProvider>
        <ItemControls
          item={{
            id: 12,
            state: "ny",
            genebank_id: 1,
            assigned_to: null,
            assigned_at: null,
            state_changed_at: "2026-11-14T07:00:00+00:00",
            rabbit_number: "G1274-2511",
            ...changes,
          }}
          user={me}
          myGenebanks={[1]}
        />
      </QueueUndoProvider>
    </ModeProvider>,
  );
const mine = { state: "tagen", assigned_to: { id: 1, name: "Konto 1" } };
const button = (name: string) => screen.getByRole("button", { name });
const filled = (e: HTMLElement) => !e.classList.contains("sb-btn-secondary");

describe("the buttons of a case (#697)", () => {
  it("a photo check's step takes it, and opens it once taken", () => {
    view({ ref_type: "individual" });
    expect(filled(button("Börja jämföra"))).toBe(true);
    cleanup();
    view({ ref_type: "individual", ...mine });
    expect(screen.getByRole("link", { name: "Börja jämföra" })).toHaveAttribute(
      "href",
      "/stamboken/inkorg/12",
    );
  });

  it("a photo check another has keeps Ta över", () => {
    view({ ref_type: "individual", state: "tagen", assigned_to: other });
    expect(filled(button("Ta över från Konto"))).toBe(true);
  });

  it("Ta över hides its name from Tyck till when the handler is the sender", () => {
    const held = { state: "tagen", assigned_to: other };
    view({ ...held, sender: other });
    expect(button("Ta över från Konto").dataset.tyckTill).toBe("dolj");
    cleanup();
    view({ ...held, sender: { id: 7, name: "Konto Sju" } });
    expect(button("Ta över från Konto").dataset.tyckTill).toBeUndefined();
  });

  it.each([
    ["kopanmalan", "G1274-2511"],
    ["sale_proposal", "G1274-2511"],
    ["individual", null],
  ])("%s with rabbit %s is taken by a plain button", (ref_type, number) => {
    view({ ref_type, rabbit_number: number });
    expect(filled(button("Jag tar den"))).toBe(false);
    expect(screen.queryByText("Börja registrera")).not.toBeInTheDocument();
    cleanup();
    view({ ref_type, rabbit_number: number, ...mine });
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it.each(["vantar_uppfodare", "vantar_foralder", "ofullstandig"])(
    "my waiting case with a step of its own (%s) offers Arbeta vidare (#740)",
    (state) => {
      view({ ref_type: "kopanmalan", ...mine, state });
      expect(filled(button("Arbeta vidare"))).toBe(false);
    },
  );

  it("Arbeta vidare sends the assignment on the page", async () => {
    vi.mocked(takeItem).mockResolvedValue({
      ok: true,
      data: { undo: "u" } as never,
    });
    const assigned_at = "2026-11-14T08:00:00+00:00";
    const state_changed_at = "2026-11-14T09:00:00+00:00";
    view({
      ref_type: "kopanmalan",
      ...mine,
      state: "ofullstandig",
      assigned_at,
      state_changed_at,
    });
    await act(async () => {
      fireEvent.click(button("Arbeta vidare"));
    });
    expect(takeItem).toHaveBeenCalledWith(
      12,
      "prod",
      {
        assigned_to: 1,
        assigned_at,
        state: "ofullstandig",
        state_changed_at,
      },
      false,
    );
  });

  it("Arbeta vidare is neither on a case in work nor on another's", () => {
    view({ ref_type: "kopanmalan", ...mine });
    expect(screen.queryByText("Arbeta vidare")).not.toBeInTheDocument();
    cleanup();
    view({ ref_type: "kopanmalan", state: "ofullstandig", assigned_to: other });
    expect(screen.queryByText("Arbeta vidare")).not.toBeInTheDocument();
  });

  it.each([
    ["individual", 1], // its step opens the case
    ["kopanmalan", 0], // its step has its own button in the list
    ["sale_proposal", 0],
  ])("%s taken over opens %i time", async (ref_type, times) => {
    view({ ref_type, state: "tagen", assigned_to: other });
    await act(async () => {
      fireEvent.click(button("Ta över från Konto"));
    });
    expect(push).toHaveBeenCalledTimes(times);
  });

  it("an upload is unchanged", () => {
    view({ ref_type: null });
    expect(filled(button("Börja registrera"))).toBe(true);
  });
});
