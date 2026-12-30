import React from "react";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { BuyerAddressFields } from "@/components/individual/BuyerAddressFields";
import type { AddressDraft } from "@/lib/buyerAddress";

vi.stubGlobal(
  "fetch",
  vi.fn(async () => ({
    ok: true,
    json: async () => ({
      towns: [
        ["Klintehamn", "Gotland", 0, 0, ["62355", "62354"]],
        ["Visby", "Gotland", 0, 0, ["62141"]],
      ],
    }),
  })),
);

beforeAll(async () => {
  await import("@/i18n");
});
afterEach(cleanup);

function Form() {
  const [value, setValue] = React.useState<AddressDraft>({
    street: "",
    postal_code: "",
    town: "",
  });
  return (
    <BuyerAddressFields
      value={value}
      onChange={(changes) => setValue((v) => ({ ...v, ...changes }))}
      strict
    />
  );
}

const field = (label: RegExp) => screen.getByLabelText<HTMLInputElement>(label);
const type = (label: RegExp, value: string) =>
  fireEvent.change(field(label), { target: { value } });

describe("the postort from the postcode (#840)", () => {
  it("fills an empty Postort, and follows a changed postcode", async () => {
    render(<Form />);
    type(/^Postnummer/, "62355");
    await waitFor(() => expect(field(/^Postort/).value).toBe("Klintehamn"));
    fireEvent.blur(field(/^Postnummer/));
    expect(field(/^Postnummer/).value).toBe("623 55");
    type(/^Postnummer/, "621 41");
    await waitFor(() => expect(field(/^Postort/).value).toBe("Visby"));
  });

  it("takes its suggestion away with an emptied postcode (#840)", async () => {
    render(<Form />);
    type(/^Postnummer/, "62355");
    await waitFor(() => expect(field(/^Postort/).value).toBe("Klintehamn"));
    type(/^Postnummer/, "");
    expect(field(/^Postort/).value).toBe("");
  });

  it("fills again for another postcode of the same postort (#840)", async () => {
    render(<Form />);
    type(/^Postnummer/, "62355");
    await waitFor(() => expect(field(/^Postort/).value).toBe("Klintehamn"));
    type(/^Postnummer/, "62354");
    await waitFor(() => expect(field(/^Postort/).value).toBe("Klintehamn"));
  });

  it("takes its suggestion away for a postcode the list lacks", async () => {
    render(<Form />);
    type(/^Postnummer/, "62355");
    await waitFor(() => expect(field(/^Postort/).value).toBe("Klintehamn"));
    type(/^Postnummer/, "62381");
    await waitFor(() => expect(field(/^Postort/).value).toBe(""));
  });

  it("keeps what the user typed and asks about it, without refusing", async () => {
    render(<Form />);
    type(/^Postort/, "Visby");
    type(/^Postnummer/, "623 55");
    expect(
      await screen.findByText(
        "Postnummer 623 55 hör till Klintehamn. Stämmer orten?",
      ),
    ).toBeTruthy();
    expect(field(/^Postort/).value).toBe("Visby");
    expect(field(/^Postort/).getAttribute("aria-invalid")).toBe("false");
  });

  it("says at the field what is missing or wrong, once it has been left", () => {
    render(<Form />);
    expect(screen.queryByText("Skriv köparens gatuadress.")).toBeNull();
    fireEvent.blur(field(/^Gatuadress/));
    expect(screen.getByText("Skriv köparens gatuadress.")).toBeTruthy();
    type(/^Postnummer/, "1234");
    fireEvent.blur(field(/^Postnummer/));
    expect(screen.getByText(/fem siffror/)).toBeTruthy();
  });
});
