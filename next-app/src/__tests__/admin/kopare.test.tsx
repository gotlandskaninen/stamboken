import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  waitFor,
  fireEvent,
  cleanup,
} from "@testing-library/react";

const eraseBuyer = vi.fn();
vi.mock("@/app/(app)/stamboken/(dashboard)/admin/kopare/actions", () => ({
  eraseBuyer: (id: number) => eraseBuyer(id),
}));

import { BuyerList } from "@/app/(app)/stamboken/(dashboard)/admin/kopare/BuyerList";

const buyer = {
  id: 7,
  name: "Test Köpare",
  town: "Visby",
  postal_address: null,
  email: null,
  phone: null,
  contact_consent: false,
  membership_optin: false,
  email_notice_only: true,
  purge_at: "2031-01-01T00:00:00+01:00",
  sales: [
    {
      number: "G1-2111",
      name: null,
      date: "2026-01-01",
      seller_herd: "G1",
      withdrawn: false,
    },
  ],
};

describe("BuyerList", () => {
  beforeEach(() => eraseBuyer.mockReset());
  afterEach(cleanup);

  it("shows the buyer, the rabbit and who sold it", () => {
    render(<BuyerList buyers={[buyer]} truncated={false} />);
    expect(screen.getByText("Test Köpare, Visby")).toBeTruthy();
    expect(screen.getByText("G1-2111")).toBeTruthy();
    expect(screen.getByText(/kontakta via säljaren/)).toBeTruthy();
  });

  it("erases only after the dialog says what goes and what stays", async () => {
    eraseBuyer.mockResolvedValue(undefined);
    render(<BuyerList buyers={[buyer]} truncated={false} />);
    fireEvent.click(
      screen.getByRole("button", { name: "Ta bort köparens uppgifter" }),
    );
    expect(eraseBuyer).not.toHaveBeenCalled();
    expect(
      screen.getByText(/Försäljningen och kaninens historik står kvar/),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Ta bort" }));
    await waitFor(() => expect(eraseBuyer).toHaveBeenCalledWith(7));
  });

  it("says so when nothing is found", () => {
    render(<BuyerList buyers={[]} truncated={false} />);
    expect(screen.getByText("Inga köpare hittades.")).toBeTruthy();
  });
});
