import { describe, expect, it } from "vitest";
import {
  initialGrandparents,
  withLetter,
  type Proposal,
} from "@/app/(app)/stamboken/(dashboard)/inkorg/lib";

describe("withLetter (#445)", () => {
  it.each([
    ["G", "G", ""],
    ["G", "g", ""],
    ["G", "1274-2512", "G1274-2512"],
    ["G", "G1", "G1"],
    ["M", "MM1274-2512", "M1274-2512"],
    ["G", "GM1274-2512", "M1274-2512"],
    ["G", "M1274-2512", "M1274-2512"],
    ["G", "GX1-2512", "GX1-2512"],
    ["G", "GMira", "Mira"],
    ["G", "Gustav", "Gustav"],
    ["", "1274-2512", "1274-2512"],
  ])("%s shown, %s typed: %s", (letter, raw, stored) => {
    expect(withLetter(letter, raw)).toBe(stored);
  });
});

describe("the grandparents' values (#445): they have no field", () => {
  const proposal = {
    fields: {
      morfar: { value: "G9004-2011", source: "läst", read: "G9004 2011" },
      mormor: { value: null, source: "avviker", read: "g9004 2112" },
      farfar: { value: null, source: "osäker", read: "G9003 2011" },
      farmor: { value: null, source: "avviker", read: "G9OO3-2112" },
    },
    checks: [],
  } as unknown as Proposal;

  it("takes what was read, except an unsure or unreadable number", () => {
    expect(initialGrandparents(proposal)).toEqual({
      morfar: "G9004-2011",
      mormor: "G9004-2112",
      farfar: "",
      farmor: "",
    });
  });
});
