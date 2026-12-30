import { describe, expect, it } from "vitest";
import { addressErrors, joinAddress, splitAddress } from "@/lib/buyerAddress";

const fields = (street: string, postal_code: string, town: string) => ({
  street,
  postal_code,
  town,
});

describe("a buyer's address in three fields (#840)", () => {
  it.each([
    ["Testgatan 1, 623 55 Visby", "Visby", "Testgatan 1", "623 55", "Visby"],
    ["Testgatan 1 62355 VISBY", "Visby", "Testgatan 1", "623 55", "Visby"],
    ["Testgatan 1, 623 55", "Visby", "Testgatan 1", "623 55", "Visby"],
    ["c/o Ex, Testgatan 1", "Visby", "c/o Ex, Testgatan 1", "", "Visby"],
    ["Testgatan 1, Visby", "visby", "Testgatan 1", "", "visby"],
    ["Visby", "Visby", "", "", "Visby"],
    ["623 55 Visby", "Visby", "", "623 55", "Visby"],
    [null, "Visby", "", "", "Visby"],
    ["Box 12345", "Visby", "Box 12345", "", "Visby"],
    ["Postbox 12345", "Visby", "Postbox 12345", "", "Visby"],
    // another town in the line: nothing is guessed or dropped
    [
      "Testgatan 1, 623 55 Visby",
      "Slite",
      "Testgatan 1, 623 55 Visby",
      "",
      "Slite",
    ],
    [
      "Storgata 1, 0150 Oslo, Norge",
      "Oslo",
      "Storgata 1, 0150 Oslo, Norge",
      "",
      "Oslo",
    ],
    ["Testgatan 1 Visby", "Visby", "Testgatan 1 Visby", "", "Visby"],
  ])("splits %s (%s)", (line, town, street, code, postort) => {
    expect(splitAddress(line, town)).toEqual(fields(street, code, postort));
  });

  it("joins to the line of the försäljningsbevis, and back", () => {
    const line = joinAddress(fields(" Testgatan 1 ", "62355", " Visby "));
    expect(line).toBe("Testgatan 1, 623 55 Visby");
    expect(splitAddress(line, "Visby")).toEqual(
      fields("Testgatan 1", "623 55", "Visby"),
    );
  });

  it("asks an ordinary seller for all three, a manager for the postort", () => {
    expect(
      Object.keys(addressErrors(fields("", "", ""), { strict: true })),
    ).toEqual(["street", "postal_code", "town"]);
    expect(addressErrors(fields("", "", "Visby"))).toEqual({});
    expect(addressErrors(fields("", "1234", "Visby")).postal_code).toMatch(
      /fem siffror/,
    );
    expect(
      addressErrors(fields("", "", "Visby"), { needsLine: true }).street,
    ).toBeTruthy();
  });
});
