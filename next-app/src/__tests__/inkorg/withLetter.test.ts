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
    ["G", "Gmira", "mira"],
    ["G", "GELSA", "ELSA"],
    ["G", "GGustav", "Gustav"],
    ["G", "GGX1-2512", "GX1-2512"],
    ["G", "GX", "GX"], // on the way to GX1
    ["M", "MX", "MX"],
    ["G", "GXerxes", "Xerxes"],
    ["", "1274-2512", "1274-2512"],
  ])("%s shown, %s typed: %s", (letter, raw, stored) => {
    expect(withLetter(letter, raw)).toBe(stored);
  });
});

describe("withLetter, a field that has something", () => {
  it("leaves a letter after the letter alone: a name being typed", () => {
    expect(withLetter("G", "Gu", false)).toBe("Gu");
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

  it("adds the genebank's letter to a number read without it", () => {
    const bare = {
      fields: {
        farfar: { value: null, source: "avviker", read: "9003 2012" },
        farmor: { value: "G9003-2112", source: "härlett" }, // never read
      },
    } as unknown as Proposal;
    expect(initialGrandparents(bare, "G")).toMatchObject({
      farfar: "G9003-2012",
      farmor: "",
    });
  });

  it("takes what was read, except an unsure or unreadable number", () => {
    expect(initialGrandparents(proposal)).toEqual({
      morfar: "G9004-2011",
      mormor: "G9004-2112",
      farfar: "",
      farmor: "",
    });
  });
});
