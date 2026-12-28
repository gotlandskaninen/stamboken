import { expect, it } from "vitest";
import { writtenRows } from "@/app/(app)/stamboken/(dashboard)/inskick/ny/TranscriptionFields";

it("lists what the sender wrote, in the paper's order (#756)", () => {
  expect(
    writtenRows({
      anteckning: "Farfar står fel",
      farfar: { genbanksnr: "G9001-2401" },
      ogonfarg: "Brun",
      farg_pa_intyget: "Blågrå",
      farg: "Viltgrå",
      namn: "Lotta",
    }),
  ).toEqual([
    ["Namn", "Lotta"],
    ["Färg", "Viltgrå"],
    ["Så står det på intyget", "Blågrå"],
    ["Ögonfärg", "Brun"],
    ["Farfar, individnummer", "G9001-2401"],
    ["Anteckning", "Farfar står fel"],
  ]);
});
