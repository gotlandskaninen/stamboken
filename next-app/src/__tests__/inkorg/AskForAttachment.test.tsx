import "@/i18n";
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("@/app/(app)/stamboken/(dashboard)/inkorg/actions", () => ({
  changeState: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

import { AskForAttachment } from "@/app/(app)/stamboken/(dashboard)/inkorg/[id]/AskForAttachment";
import { ModeProvider } from "@/lib/mode-context";

afterEach(() => {
  cleanup();
  sessionStorage.clear();
});

it("keeps what is written when the case is left, until one cancels (#868)", async () => {
  const show = () =>
    render(
      <ModeProvider mode="prod">
        <AskForAttachment itemId={7} userId={3} />
      </ModeProvider>,
    );
  const first = show();
  fireEvent.click(screen.getByRole("button"));
  fireEvent.change(screen.getByRole("textbox"), {
    target: { value: "Skicka fotot igen" },
  });
  first.unmount();
  const second = show();
  expect(await screen.findByRole("textbox")).toHaveValue("Skicka fotot igen");
  fireEvent.click(screen.getByRole("button", { name: "Avbryt" }));
  second.unmount();
  show();
  expect(screen.queryByRole("textbox")).toBeNull();
});
