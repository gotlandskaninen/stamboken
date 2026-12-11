import { describe, it, expect } from "vitest";
import {
  moveLast,
  numberChanges,
  numbersAfter,
  pinRegistered,
  swapRows,
} from "@/components/herd/rosterRows";
import type { RosterBunny } from "@/app/(app)/stamboken/(dashboard)/min-besattning/actions";

function row(
  id: number,
  number: string | null,
  extra: Partial<RosterBunny> = {},
): RosterBunny {
  return {
    id,
    breeding_id: 1,
    slot_order: id,
    observed_sex: null,
    observed_color: null,
    label: null,
    notes: null,
    fate: "undecided",
    provisional_number: number,
    individual: null,
    ...extra,
  };
}
const registered = (id: number, number: string) =>
  row(id, null, { fate: "undecided", individual: { number } });

// Rows 1..4: row 2 is registered and keeps its place
const roster = [
  row(1, "G1-2511"),
  registered(2, "G1-2512"),
  row(3, "G1-2513"),
  row(4, "G1-2514"),
];
const ids = (rows: RosterBunny[]) => rows.map((r) => r.id);

describe("pinRegistered", () => {
  it("keeps registered rows at their index and fills the rest in the order sent", () => {
    const dropped = [roster[3], roster[1], roster[2], roster[0]];
    expect(ids(pinRegistered(roster, dropped))).toEqual([4, 2, 3, 1]);
    const dropped2 = [roster[1], roster[3], roster[0], roster[2]];
    expect(ids(pinRegistered(roster, dropped2))).toEqual([4, 2, 1, 3]);
  });
});

describe("numbersAfter and numberChanges", () => {
  it("deals the numbers held now out to the unregistered rows in the new order", () => {
    const order = pinRegistered(roster, [
      roster[3],
      roster[1],
      roster[2],
      roster[0],
    ]);
    const after = numbersAfter(roster, order);
    expect([...after.entries()]).toEqual([
      [4, "G1-2511"],
      [3, "G1-2513"],
      [1, "G1-2514"],
    ]);
    expect(
      numberChanges(roster, order).map((c) => [c.bunny.id, c.from, c.to]),
    ).toEqual([
      [1, "G1-2511", "G1-2514"],
      [4, "G1-2514", "G1-2511"],
    ]);
  });

  it("reports nothing when the order does not change", () => {
    expect(numberChanges(roster, roster)).toEqual([]);
  });

  it("reports a kit that gains or loses its number", () => {
    const rows = [row(1, "G1-2511"), row(2, null)];
    expect(
      numberChanges(rows, [rows[1], rows[0]]).map((c) => [
        c.bunny.id,
        c.from,
        c.to,
      ]),
    ).toEqual([
      [1, "G1-2511", null],
      [2, null, "G1-2511"],
    ]);
  });

  it("does not report a row with another fate", () => {
    const withDead = [row(1, "G1-2511"), row(2, "G1-2512", { fate: "died" })];
    const order = [withDead[1], withDead[0]];
    expect(numberChanges(withDead, order).map((c) => c.bunny.id)).toEqual([1]);
  });
});

describe("moveLast and swapRows", () => {
  it("moves the rows last, registered rows pinned", () => {
    expect(ids(moveLast(roster, [1]))).toEqual([3, 2, 4, 1]);
  });

  it("exchanges two rows' places", () => {
    expect(ids(swapRows(roster, 1, 4))).toEqual([4, 2, 3, 1]);
  });
});
