import "@testing-library/jest-dom/vitest";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";

// The registration dialog stands in with what it hands back to the report after saving.
const refresh = vi.fn();
vi.mock("@/redux/api/apiSlice", () => ({
  useFetchIndividualsQuery: () => ({ isFetching: false }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
let where = "hos_mig"; // what the stand-in hands back as "var är kaninen nu"
vi.mock(
  "@/app/(app)/stamboken/(dashboard)/arsrapport/AddRabbit",
  async (original) => ({
    ...(await original<object>()),
    AddRabbitDialog: ({
      onClose,
    }: {
      onClose: (registered: unknown[]) => void;
    }) => (
      <button
        type="button"
        onClick={() =>
          onClose([
            [{ id: 2, number: "G9001-2", item_id: 7, listed: true }, where],
          ])
        }
      >
        Registrerad
      </button>
    ),
  }),
);

import {
  ReportForm,
  forgetTabWrites,
} from "@/app/(app)/stamboken/(dashboard)/arsrapport/ReportForm";
import { ADD_FROM_CERTIFICATE } from "@/app/(app)/stamboken/(dashboard)/arsrapport/AddRabbit";
import { view } from "./fixtures";

// The tab is in the testmiljö: demo takes an explicit sb_mode cookie (#320).
beforeEach(() => {
  document.cookie = "sb_mode=demo; path=/";
});

const actions = () =>
  ({
    saveDraft: vi.fn(() =>
      Promise.resolve({
        ok: true,
        data: { updated_at: "2026-12-31T10:00:00+00:00", submission_key: null },
      }),
    ),
    searchPurchaseRabbits: vi
      .fn()
      .mockResolvedValue({ ok: true, data: { items: [] } }),
    findPurchaseRabbit: vi.fn().mockResolvedValue({
      ok: false,
      problem: { status: 422, extensions: { code: "inte_i_stamboken" } },
    }),
    dryRun: vi.fn(),
    submitReport: vi.fn(),
    withdrawReport: vi.fn(),
    getGenebankHerds: vi.fn(() =>
      Promise.resolve({ success: true, herds: [] }),
    ), // the sale dialog's herd picker
  }) as never;

// a helper's paper form, as paper.test.tsx sets it up
const PAPER_ITEM = {
  id: 5,
  received_at: "2027-01-03T10:00:00+00:00",
  state: "tagen",
  account_end: "12",
};
const PAPER = {
  documentIds: [11],
  intygPending: false,
  archive: vi.fn() as never,
  leave: vi.fn(),
};

beforeEach(() => {
  forgetTabWrites(); // module memory of the tab, as after a hard load
  window.scrollTo = vi.fn(); // jsdom does not implement it
  window.localStorage.clear();
  refresh.mockReset();
  where = "hos_mig";
});
afterEach(cleanup);

const buttonName = "Lägg till en kanin som saknas";

async function registerRabbit() {
  fireEvent.click(screen.getByRole("button", { name: buttonName }));
  fireEvent.change(screen.getByLabelText("Kaninens nummer"), {
    target: { value: "G9001-2" },
  });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Fortsätt" }));
  });
  fireEvent.click(screen.getByRole("button", { name: "Registrerad" }));
}

describe("registration from the report", () => {
  it("explains how to add a rabbit when the list is empty", () => {
    render(
      <ReportForm
        env="demo"
        view={view({ rabbits: [] })}
        actions={actions()}
      />,
    );
    // the empty list says it once, in its own words, just above the button
    expect(
      screen.getAllByText(
        (_, el) =>
          !!el?.matches("p") && el.textContent!.includes(ADD_FROM_CERTIFICATE),
      ),
    ).toHaveLength(1);
    expect(screen.queryByText(/Kontakta genbanksansvarig/)).toBeNull();
    expect(screen.getByRole("button", { name: buttonName })).toBeTruthy();
  });

  it("is not offered on a paper form, which the queue registers from", () => {
    render(
      <ReportForm
        env="demo"
        view={view({ access: "helper", source: "paper", item: PAPER_ITEM })}
        actions={actions()}
        post={5}
        paper={PAPER}
      />,
    );
    expect(screen.queryByRole("button", { name: buttonName })).toBeNull();
  });

  it("reads the page again on Back when a save went out while the list was being read again", async () => {
    vi.useFakeTimers();
    const a = actions() as unknown as { saveDraft: ReturnType<typeof vi.fn> };
    const { rerender, unmount } = render(
      <ReportForm env="demo" view={view()} actions={a as never} />,
    );
    await registerRabbit(); // the list is asked for again
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100); // the row's new choice is saved meanwhile
    });
    expect(a.saveDraft).toHaveBeenCalled();
    const read = view(); // the list that answers, read before that save
    rerender(<ReportForm env="demo" view={read} actions={a as never} />);
    unmount();
    refresh.mockReset();
    render(<ReportForm env="demo" view={read} actions={a as never} />); // Back
    await act(async () => {});
    expect(refresh).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it("after a registration: the list is read again, the note says it stays, and the row takes 'var är kaninen nu'", async () => {
    render(<ReportForm env="demo" view={view()} actions={actions()} />);
    await registerRabbit();
    expect(refresh).toHaveBeenCalled();
    expect(
      screen.getByText(/^G[0-9]+-[0-9]+ är registrerad\. Den finns kvar/),
    ).toHaveAttribute("role", "status");
    const row = document.getElementById("rabbit-2")!;
    expect(
      within(row).getByRole("radio", { name: "Finns kvar" }),
    ).toBeChecked();
  });

  it("a rabbit registered as sold opens the sale dialog for a link too, whose sale Skicka registers (#897)", async () => {
    where = "sald";
    render(
      <ReportForm
        link
        env="demo"
        view={view({ access: "code", can_sell: false })}
        actions={actions()}
      />,
    );
    await registerRabbit();
    expect(screen.getByRole("dialog", { name: "Såld: G9001-2" })).toBeTruthy();
  });
});
