import { expect, it } from "vitest";
import { compareTranscription } from "@/app/(app)/stamboken/(dashboard)/inkorg/lib";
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

it("compares the paper's own words for a colour, not the sentence about them (#786)", () => {
  const colour = (field: object) => ({ fields: { color: field }, checks: [] });
  expect(
    compareTranscription(
      colour({
        source: "osäker",
        read: "Svart (på intyget står: Kolsvart)",
        paper: "Kolsvart",
      }) as never,
      colour({ source: "osäker", read: "Kolsvart" }) as never,
      { farg_pa_intyget: "Kolsvart" },
    )?.same,
  ).toBe(true);
});

it("lists what the sender was told that did not match (#786)", () => {
  expect(
    writtenRows({
      far: { genbanksnr: "g9001-2411" },
      farfar: { genbanksnr: "G9001-2001" },
      svar: { farfar: "annan_foralder" },
    }).at(-1),
  ).toEqual([
    "Farfar, Stambokens svar vid inskicket",
    "Stamboken har en annan far till G9001-2411.",
  ]);
});
