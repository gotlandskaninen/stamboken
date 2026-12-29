import { expect, it } from "vitest";
import { compareTranscription } from "@/app/(app)/stamboken/(dashboard)/inkorg/lib";
import { writtenRows } from "@/app/(app)/stamboken/(dashboard)/inskick/ny/TranscriptionFields";

it("lists what the sender wrote, in the paper's order (#756)", () => {
  expect(
    writtenRows({
      anteckning: "Farfar står fel",
      farfar: { genbanksnr: "G9001-2401" },
      ogonfarg: "Brun",
      farganteckning: "Blågrå",
      farg: "Viltgrå",
      namn: "Lotta",
    }),
  ).toEqual([
    ["Namn", "Lotta"],
    ["Färg", "Viltgrå"],
    ["Färganteckning", "Blågrå"],
    ["Ögonfärg", "Brun"],
    ["Farfar, individnummer", "G9001-2401"],
    ["Anteckning", "Farfar står fel"],
  ]);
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

it("compares a chosen date as understood, not as typed (#786)", () => {
  const born = (read: string) => ({
    fields: {
      birth_date: { value: "2025-05-10", source: "läst" as const, read },
    },
    checks: [],
  });
  expect(
    compareTranscription(born("2025-05-10"), born("10/5-25"), {
      fodelsedatum: "2025-05-10",
    })?.same,
  ).toBe(true);
});
