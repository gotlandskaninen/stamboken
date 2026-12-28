import "@testing-library/jest-dom/vitest";
import "@/i18n";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ModeProvider } from "@/lib/mode-context";
import { FollowUp } from "@/app/(app)/stamboken/(dashboard)/inkorg/FollowUp";

const { setFollowUp } = vi.hoisted(() => ({ setFollowUp: vi.fn() }));
vi.mock("@/app/(app)/stamboken/(dashboard)/inkorg/actions", () => ({
  setFollowUp,
}));

const page = {
  assigned_at: "2026-12-19T08:00:00+00:00",
  state: "tagen" as const,
  state_changed_at: "2026-12-19T08:00:00+00:00",
};
const shown = (follow_up_on: string | null) => ({
  ...page,
  assigned_to: 1,
  follow_up_on,
});
const show = (on: string | null, mine = true) =>
  render(
    <ModeProvider mode="prod">
      <FollowUp
        item={{
          id: 12,
          assigned_to: { id: 1, name: "Stina Test" },
          ...page,
          follow_up_on: on,
        }}
        mine={mine}
      />
    </ModeProvider>,
  );
const click = (name: string | RegExp) =>
  act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });

beforeEach(() => {
  // half past midnight in Stockholm, still the 20th in UTC
  vi.useFakeTimers({ now: Date.parse("2026-12-20T23:30:00Z") });
  setFollowUp.mockReset().mockResolvedValue({ ok: true, data: {} });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("Påminn mig (#743)", () => {
  it("saves a day in one click, counted from today in Stockholm", async () => {
    show(null);
    await click("Påminn mig");
    await click("Om två veckor (4 januari 2027)");
    expect(setFollowUp).toHaveBeenCalledWith(
      12,
      "2027-01-04",
      "prod",
      shown(null),
    );
    expect(screen.queryByText("När vill du bli påmind?")).toBeNull();
  });

  it("saves another day, from tomorrow and 90 days on", async () => {
    show(null);
    await click("Påminn mig");
    const other = screen.getByLabelText("Annan dag");
    expect(other).toHaveAttribute("min", "2026-12-22");
    expect(other).toHaveAttribute("max", "2027-03-21");
    fireEvent.change(other, { target: { value: "2026-12-24" } });
    await click("Spara dagen");
    expect(setFollowUp).toHaveBeenCalledWith(
      12,
      "2026-12-24",
      "prod",
      shown(null),
    );
  });

  it("says the day, changes it and removes it", async () => {
    show("2026-12-24");
    expect(screen.getByRole("status")).toHaveTextContent(
      "Du blir påmind den 24 december.",
    );
    expect(screen.queryByRole("button", { name: "Påminn mig" })).toBeNull();
    await click("Välj en annan dag");
    await click("Om en vecka (28 december)");
    expect(setFollowUp).toHaveBeenLastCalledWith(
      12,
      "2026-12-28",
      "prod",
      shown("2026-12-24"),
    );
    await click("Ta bort påminnelsen");
    expect(setFollowUp).toHaveBeenLastCalledWith(
      12,
      null,
      "prod",
      shown("2026-12-24"),
    );
  });

  it.each([
    ["2026-12-21", "Ärendet skulle följas upp i dag."],
    ["2026-12-20", "Ärendet skulle följas upp den 20 december."],
  ])("says that the day has come (%s)", (on, text) => {
    show(on);
    expect(screen.getByRole("status")).toHaveTextContent(text);
  });

  it("keeps the form when the day was not saved, and says why", async () => {
    show(null);
    await click("Påminn mig");
    setFollowUp.mockResolvedValueOnce({
      ok: false,
      problem: { detail: "Vera Test har posten." },
    });
    await click(/^Om en vecka/);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Vera Test har posten.",
    );
    setFollowUp.mockRejectedValueOnce(new Error("offline"));
    await click(/^Om en vecka/);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Det gick inte att nå servern.",
    );
    expect(screen.getByText("När vill du bli påmind?")).toBeInTheDocument();
  });

  it("tells a colleague the day while it is to come, without a button", () => {
    show("2026-12-24", false);
    expect(
      screen.getByText("Stina Test följer upp ärendet den 24 december."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
    cleanup();
    show("2026-12-21", false);
    expect(screen.queryByText(/följer upp/)).toBeNull();
  });
});
