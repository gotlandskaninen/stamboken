import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  forgetTabWrites,
  ReportForm,
  type ReportActions,
} from "@/app/(app)/stamboken/(dashboard)/arsrapport/ReportForm";
import { rabbit, view, waiting } from "./fixtures";
import "@/i18n";

// The tab is in the testmiljö: demo takes an explicit sb_mode cookie (#320).
beforeEach(() => {
  document.cookie = "sb_mode=demo; path=/";
});

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const actions = {
  saveDraft: vi.fn<ReportActions["saveDraft"]>(),
  dryRun: vi.fn(),
  submitReport: vi.fn(),
  withdrawReport: vi.fn(),
  reportPurchase: vi.fn(),
  sendPurchasePhotos: vi.fn(),
  searchPurchaseRabbits: vi
    .fn()
    .mockResolvedValue({ ok: true, data: { items: [] } }),
  findPurchaseRabbit: vi.fn(),
  requestPurchase: vi.fn(),
  getGenebankHerds: vi.fn(),
} satisfies ReportActions;

afterEach(() => {
  cleanup();
  forgetTabWrites();
  localStorage.clear();
  vi.clearAllMocks();
  vi.useRealTimers();
});

it.each([true, false])(
  "shows the two waiting choices and keeps them outside the counter (link %s)",
  (link) => {
    const { rerender } = render(
      <ReportForm
        env="demo"
        link={link || undefined}
        view={view({ vantande: [waiting] })}
        actions={actions}
      />,
    );
    expect(
      screen.getByRole("heading", { name: "Väntande kaniner" }),
    ).toBeTruthy();
    const row = within(
      screen.getByRole("group", { name: /G9002-2601 Kanel från G9002/ }),
    );
    expect(row.getByRole("radio", { name: "Finns kvar" })).toBeTruthy();
    expect(row.queryByRole("radio", { name: "Såld" })).toBeNull();
    fireEvent.click(row.getByRole("radio", { name: "Död" }));
    expect(row.getByLabelText("År")).toBeTruthy();
    fireEvent.click(row.getByRole("button", { name: "Rensa svar" }));
    expect(row.queryByLabelText("År")).toBeNull();
    expect(screen.getByText("0 av 2 klara")).toBeTruthy();
    rerender(
      <ReportForm
        env="demo"
        link={link || undefined}
        view={view({ vantande: [] })}
        actions={actions}
      />,
    );
    expect(
      screen.queryByRole("heading", { name: "Väntande kaniner" }),
    ).toBeNull();
  },
);

it("autosaves a waiting answer and uses it on the ordinary row after transfer", async () => {
  vi.useFakeTimers();
  actions.saveDraft.mockResolvedValue({
    ok: true,
    data: { updated_at: "2026-12-31T12:00:00Z", submission_key: null },
  });
  const form = render(
    <ReportForm
      env="demo"
      view={view({ vantande: [waiting] })}
      actions={actions}
    />,
  );
  const row = within(screen.getByRole("group", { name: /G9002-2601 Kanel/ }));
  fireEvent.click(row.getByRole("radio", { name: "Finns kvar" }));
  fireEvent.change(row.getByLabelText("Vikt"), { target: { value: "2,8" } });
  await act(() => vi.advanceTimersByTimeAsync(2100));
  const body = actions.saveDraft.mock.calls[0][2];
  expect(body.vantande?.[3]).toMatchObject({ val: "kvar", vikt: 2.8 });
  expect(body.rabbits[3]).toBeUndefined();
  form.unmount();
  forgetTabWrites();
  render(
    <ReportForm
      env="demo"
      view={view({
        rabbits: [
          rabbit(3, {
            number: waiting.number,
            name: waiting.name,
            svar: body.vantande![3],
          }),
        ],
        vantande: [],
        draft: {
          data: body,
          own: true,
          updated_at: "2026-12-31T12:00:00Z",
          submission_key: null,
        },
      })}
      actions={actions}
    />,
  );
  expect(
    (screen.getByRole("radio", { name: "Finns kvar" }) as HTMLInputElement)
      .checked,
  ).toBe(true);
  expect((screen.getByLabelText("Vikt") as HTMLInputElement).value).toBe("2,8");
  fireEvent.change(screen.getByLabelText("Vikt"), { target: { value: "3,1" } });
  await act(() => vi.advanceTimersByTimeAsync(2100));
  const confirmed = actions.saveDraft.mock.calls[1][2];
  expect(confirmed.rabbits[3]).toMatchObject({ val: "kvar", vikt: 3.1 });
  expect(confirmed.vantande?.[3]).toBeUndefined();
});

it("drops a waiting rabbit's weight refusal once the weight is corrected (#562)", async () => {
  actions.dryRun.mockResolvedValue({
    ok: true,
    data: { ok: true, refusals: [], warnings: [] },
  });
  render(
    <ReportForm
      env="demo"
      view={view({ vantande: [waiting] })}
      actions={actions}
    />,
  );
  const row = within(screen.getByRole("group", { name: /G9002-2601 Kanel/ }));
  fireEvent.click(row.getByRole("radio", { name: "Finns kvar" }));
  fireEvent.change(row.getByLabelText("Vikt"), { target: { value: "ca 3" } });
  for (const n of [1, 2]) {
    const other = within(
      screen.getByRole("group", { name: new RegExp(`G9001-${n}\\b`) }),
    );
    fireEvent.click(other.getByLabelText("Finns kvar"));
    fireEvent.change(other.getByLabelText("Vikt"), {
      target: { value: "2,8" },
    });
  }
  await act(async () => {
    fireEvent.click(
      screen.getByRole("button", { name: "Skicka årsrapporten" }),
    );
  });
  expect(screen.queryByText(/Välj Finns kvar, Död eller Såld\./)).toBeNull();
  expect(screen.getAllByRole("link", { name: /G9002-2601/ })).not.toHaveLength(
    0,
  );
  fireEvent.change(row.getByLabelText("Vikt"), { target: { value: "2,8 kg" } });
  expect(screen.queryByRole("link", { name: /G9002-2601/ })).toBeNull();
  expect(
    screen.queryByText("Ange vikten i kilo, till exempel 2,8."),
  ).toBeNull();
});
