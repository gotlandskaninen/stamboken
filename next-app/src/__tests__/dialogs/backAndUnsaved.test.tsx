import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from "@testing-library/react";
import "@/i18n";
import { renderWithPickers as render } from "../withPickers";
import { AnswerSaleDialog } from "@/app/(app)/stamboken/(dashboard)/min-besattning/SaleRequestDialogs";
import { ConfirmCountDialog } from "@/app/(app)/stamboken/(dashboard)/arsrapport/LitterDialog";
import { KitDialog } from "@/app/(app)/stamboken/(dashboard)/arsrapport/KitDialog";
import { SoldDialog } from "@/app/(app)/stamboken/(dashboard)/arsrapport/SoldDialog";
import { AskHelpDialog } from "@/components/herd/AskHelpDialog";

// #689, review round 2: Back, Escape and a click outside lose nothing, and never lock a dialog.

const sales = vi.hoisted(() => ({
  approveSaleRequest: vi.fn(),
  rejectSaleRequest: vi.fn(),
  sendSaleRequest: vi.fn(),
  findSaleRabbit: vi.fn(),
}));
vi.mock(
  "@/app/(app)/stamboken/(dashboard)/min-besattning/actions",
  () => sales,
);
vi.mock("@/lib/mode-context", () => ({ useMode: () => "demo" }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

// A closed dialog's own history.back() lands a moment later: before that, the next test's Back is taken for it.
afterEach(async () => {
  const landed = new Promise((resolve) =>
    window.addEventListener("popstate", resolve, { once: true }),
  );
  cleanup();
  if (window.history.state?.backStep)
    await Promise.race([landed, new Promise((r) => setTimeout(r, 500))]);
});

const back = () =>
  act(() => void window.dispatchEvent(new PopStateEvent("popstate")));
const question = () => screen.queryByText("Stäng utan att spara?");
const never = () => new Promise<never>(() => {});

it("a sale answer on its way keeps its dialog open", async () => {
  sales.approveSaleRequest.mockImplementation(never);
  const onClose = vi.fn();
  render(
    <AnswerSaleDialog
      request={
        {
          id: 1,
          number: "G1-2501",
          herd: "G2",
          sale_date: "2026-05-01",
        } as never
      }
      onClose={onClose}
    />,
  );
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /^Godkänn/ }));
  });
  back();
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  // its own Avbryt too: a late answer then has no newer opening to close
  fireEvent.click(screen.getByRole("button", { name: "Avbryt" }));
  expect(onClose).not.toHaveBeenCalled();
});

it("a litter count on its way keeps its dialog, and its answer names the litter", async () => {
  let answer!: (value: unknown) => void;
  const change = vi.fn(
    () => new Promise((resolve) => (answer = resolve)),
  ) as never;
  const onClose = vi.fn();
  render(
    <ConfirmCountDialog
      litter={
        {
          id: 7,
          birth_date: "2025-05-01",
          litter_size: 5,
          litter_size6w: 5,
          preliminary: true,
        } as never
      }
      change={change}
      onSaved={vi.fn()}
      onClose={onClose}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Bekräfta antalet" }));
  back();
  expect(onClose).not.toHaveBeenCalled();
  // nothing typed now would reach the server: the answer closes the dialog
  const count = screen.getByLabelText("Levande vid 6 veckor");
  expect((count as HTMLInputElement).disabled).toBe(true);
  // the same for every field of a saving dialog, without naming each one
  expect(count.closest(".MuiDialogContent-root")!.hasAttribute("inert")).toBe(
    true,
  );
  await act(async () => answer({ ok: true, data: { litters: [] } }));
  expect(onClose).toHaveBeenCalledWith(7);
});

it("a sale that cannot reach the server says so and lets the dialog close", async () => {
  const onClose = vi.fn();
  render(
    <SoldDialog
      open
      number="M9007-2412"
      year={2025}
      genebankId={2}
      ownHerd="M9007"
      loadHerds={never}
      existing={{ till: "M9001", ar: 2025, manad: 12, dag: 31, kopare: null }}
      submitted={null}
      canSell
      addressRequired
      onSave={vi.fn()}
      onRegister={() => Promise.reject(new Error("offline"))}
      onClose={onClose}
    />,
  );
  fireEvent.click(screen.getByRole("checkbox"));
  await act(async () => {
    fireEvent.click(
      screen.getByRole("button", { name: "Spara försäljningen" }),
    );
  });
  expect(screen.getByText(/Det gick inte att nå servern/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Avbryt" }));
  expect(onClose).toHaveBeenCalledOnce();
});

describe("asks before something typed is lost", () => {
  it("Få hjälp: the question typed", async () => {
    const onClose = vi.fn();
    render(
      <AskHelpDialog
        open
        intro={null}
        failed={() => null}
        send={vi.fn()}
        onClose={onClose}
      />,
    );
    fireEvent.change(screen.getByLabelText("Din fråga"), {
      target: { value: "Vem är fadern?" },
    });
    back();
    expect(question()).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    // Back on the question goes on with the form
    back();
    await waitFor(() => expect(question()).toBeNull());
    expect(screen.getByDisplayValue("Vem är fadern?")).toBeTruthy();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "Stäng" }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("a kit's certificate: the number typed, before any photo", () => {
    const onClose = vi.fn();
    render(
      <KitDialog
        herd="G1"
        year={2026}
        upload={never}
        send={never}
        onSent={vi.fn()}
        onClose={onClose}
      />,
    );
    fireEvent.change(screen.getByLabelText("Ungens nummer"), {
      target: { value: "G1-2601" },
    });
    back();
    expect(
      screen.getByText("Intyget är inte skickat. Stäng ändå?"),
    ).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });
});
