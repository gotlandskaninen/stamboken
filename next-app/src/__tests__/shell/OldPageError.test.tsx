import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { UnrecognizedActionError } from "next/dist/client/components/unrecognized-action-error";
import DashboardError from "@/app/(app)/stamboken/(dashboard)/error";
import IndividualError from "@/app/(app)/stamboken/(dashboard)/individ/[number]/error";
import MedlemError from "@/app/(app)/medlem/error";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// #679: "Försök igen" keeps the old page, whose next save is refused too.
it.each([
  ["the dashboard", DashboardError],
  ["a rabbit's page", IndividualError],
  ["medlem", MedlemError],
])("%s asks for a reload when the server refused an old page", (_, Page) => {
  const reload = vi.fn();
  const reset = vi.fn();
  vi.stubGlobal("location", { reload });
  render(<Page error={new UnrecognizedActionError("x")} reset={reset} />);
  expect(screen.getByRole("alert").textContent).toContain(
    "Stamboken har uppdaterats, och det senaste du gjorde sparades inte.",
  );
  expect(screen.queryByRole("button", { name: "Försök igen" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Ladda om" }));
  expect(reload).toHaveBeenCalledTimes(1);

  cleanup();
  render(<Page error={new Error("annat")} reset={reset} />);
  fireEvent.click(screen.getByRole("button", { name: "Försök igen" }));
  expect(reset).toHaveBeenCalledTimes(1);
});
