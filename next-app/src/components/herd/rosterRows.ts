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

/** The order the server applies to a dropped order: registered rows keep their index, the others fill the
 *  remaining places in the order sent. */
export function pinRegistered(
  roster: RosterBunny[],
  dropped: RosterBunny[],
): RosterBunny[] {
  const rest = dropped.filter((b) => !b.individual);
  let next = 0;
  return roster.map((b) => (b.individual ? b : rest[next++]));
}

/** The numbers the unregistered rows would hold in `order`: the numbers they hold now, in list order, dealt out
 *  in the new order; rows beyond them get none. */
export function numbersAfter(
  roster: RosterBunny[],
  order: RosterBunny[],
): Map<number, string | null> {
  const numbers = roster
    .filter((b) => !b.individual && b.provisional_number != null)
    .map((b) => b.provisional_number as string);
  const after = new Map<number, string | null>();
  order
    .filter((b) => !b.individual)
    .forEach((b, i) => after.set(b.id, numbers[i] ?? null));
  return after;
}

export interface NumberChange {
  bunny: RosterBunny;
  /** null: the kit had no number */
  from: string | null;
  /** null: the kit gets no number */
  to: string | null;
}

/** The open kits whose number differs in `order` (already pinned), also one that gains or loses its number */
export function numberChanges(
  roster: RosterBunny[],
  order: RosterBunny[],
): NumberChange[] {
  const after = numbersAfter(roster, order);
  return roster.flatMap((bunny) => {
    const to = after.get(bunny.id) ?? null;
    const from = bunny.provisional_number ?? null;
    return isUndecided(bunny) && after.has(bunny.id) && to !== from
      ? [{ bunny, from, to }]
      : [];
  });
}

/** A kit with something typed in: a number that moves under it is worth a question */
export const hasData = (b: RosterBunny) =>
  !!(b.label || b.notes || b.observed_sex || b.observed_color || b.color_note);

/** The roster with the given rows moved last, the rest in their order */
export function moveLast(roster: RosterBunny[], ids: number[]): RosterBunny[] {
  const moved = roster.filter((b) => ids.includes(b.id));
  return pinRegistered(roster, [
    ...roster.filter((b) => !ids.includes(b.id)),
    ...moved,
  ]);
}

/** The roster with two rows' places exchanged */
export function swapRows(
  roster: RosterBunny[],
  a: number,
  b: number,
): RosterBunny[] {
  return roster.map((r) =>
    r.id === a
      ? (roster.find((x) => x.id === b) ?? r)
      : r.id === b
        ? (roster.find((x) => x.id === a) ?? r)
        : r,
  );
}

/** A kit as the questions name it: its label, else "Unge {Nr}", and its observed sex in brackets */
export function kitName(
  b: RosterBunny,
  position: number,
  t: (key: string, options?: Record<string, unknown>) => string,
  withSex = true,
): string {
  const sex =
    withSex && b.observed_sex
      ? ` (${t(b.observed_sex === "male" ? "litterRoster.kitMale" : "litterRoster.kitFemale")})`
      : "";
  return (b.label || t("litterRoster.kitName", { position })) + sex;
}
