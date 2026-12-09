import type { RosterBunny } from "@/app/(app)/stamboken/(dashboard)/min-besattning/actions";

/** An open kit: no rabbit made from it, and no fate (dead, culled, kept or sold) chosen */
export const isUndecided = (b: RosterBunny) =>
  !b.individual && b.fate === "undecided";

/** The kit the litter list's own Registrera takes (the API registers the first open one), with its Nr in the list:
 *  the litter's rabbits without a row come first. */
export function firstOpenKit(
  roster: RosterBunny[],
  unlistedCount: number,
): { bunny: RosterBunny; position: number } | null {
  const i = roster.findIndex(isUndecided);
  return i < 0 ? null : { bunny: roster[i], position: unlistedCount + i + 1 };
}
