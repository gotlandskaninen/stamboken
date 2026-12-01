import { describe, it, expect, afterEach, vi } from "vitest";
import {
  isOutsideGenebankHerd,
  kitsAtMost,
  matingQuestion,
  minSaleDate,
  stockholmToday,
  toIsoDate,
  validateSaleDate,
} from "@/utils/saleRules";

describe("minSaleDate", () => {
  it("is birth + 43 days when the latest tracking row is the birth row", () => {
    const min = minSaleDate("2021-02-01", [{ date: "2021-02-01" }]);
    expect(toIsoDate(min!)).toBe("2021-03-16");
  });

  it("is birth + 43 days when there is no tracking at all", () => {
    expect(toIsoDate(minSaleDate("2021-02-01", [])!)).toBe("2021-03-16");
    expect(toIsoDate(minSaleDate("2021-02-01", null)!)).toBe("2021-03-16");
  });

  it("is the day after the latest tracking date otherwise (order-independent)", () => {
    const min = minSaleDate("2021-02-01", [
      { date: "2021-02-01" },
      { date: "2021-06-10" },
      { date: "2021-04-01" },
    ]);
    expect(toIsoDate(min!)).toBe("2021-06-11");
  });

  it("returns null without any dates", () => {
    expect(minSaleDate(null, [])).toBeNull();
  });
});

describe("validateSaleDate", () => {
  const today = new Date(2026, 9, 1);
  const min = new Date(2026, 8, 1);

  it("accepts today and the minimum date", () => {
    expect(
      validateSaleDate(new Date(2026, 9, 1, 23, 59), min, today),
    ).toBeNull();
    expect(validateSaleDate(new Date(2026, 8, 1), min, today)).toBeNull();
  });

  it("rejects future, too early and missing/invalid dates", () => {
    expect(validateSaleDate(new Date(2026, 9, 2), min, today)).toBe("future");
    expect(validateSaleDate(new Date(2026, 7, 31), min, today)).toBe(
      "tooEarly",
    );
    expect(validateSaleDate(null, min, today)).toBe("invalid");
    expect(validateSaleDate(new Date("nope"), min, today)).toBe("invalid");
  });
});

describe("stockholmToday", () => {
  afterEach(() => vi.useRealTimers());

  it("uses the Stockholm date, not the browser's: already tomorrow there, still today in New York", () => {
    // 22:30 UTC = 00:30 CEST in Stockholm (Oct 2) but 18:30 EDT in New York (Oct 1).
    const instant = new Date("2026-10-01T22:30:00Z");
    expect(toIsoDate(stockholmToday(instant))).toBe("2026-10-02");
  });

  it("handles winter time (CET, UTC+1)", () => {
    expect(toIsoDate(stockholmToday(new Date("2026-01-15T23:30:00Z")))).toBe(
      "2026-01-16",
    );
    expect(toIsoDate(stockholmToday(new Date("2026-01-15T22:30:00Z")))).toBe(
      "2026-01-15",
    );
  });

  it("is what validateSaleDate checks against by default", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-01T22:30:00Z"));
    expect(validateSaleDate(new Date(2026, 9, 2), null)).toBeNull();
    expect(validateSaleDate(new Date(2026, 9, 3), null)).toBe("future");
  });
});

describe("isOutsideGenebankHerd", () => {
  it("recognises GX1 and MX1 only", () => {
    expect(isOutsideGenebankHerd("GX1")).toBe(true);
    expect(isOutsideGenebankHerd("MX1")).toBe(true);
    expect(isOutsideGenebankHerd("G1274")).toBe(false);
  });
});

// #355, as the API's sale_mating: 26–38 days before the sale is asked, fewer moves by itself, more is none of it.
describe("matingQuestion", () => {
  const sale = "2026-10-31";
  it("asks about a mating 26 to 38 days before the sale day", () => {
    expect(matingQuestion(["2026-10-05"], sale, sale)).toBe("2026-10-05"); // 26 days
    expect(matingQuestion(["2026-09-23"], sale, sale)).toBe("2026-09-23"); // 38 days
  });

  it("asks nothing about a younger, an older or a later mating", () => {
    expect(matingQuestion(["2026-10-06"], sale, sale)).toBeNull(); // 25 days: it moves by itself
    expect(matingQuestion(["2026-09-22"], sale, sale)).toBeNull(); // 39 days
    expect(matingQuestion(["2026-11-01"], sale, sale)).toBeNull(); // after the sale
    expect(matingQuestion(undefined, sale, sale)).toBeNull();
  });

  it("takes the mating nearest 31 days before the sale", () => {
    expect(matingQuestion(["2026-09-25", "2026-09-30"], sale, sale)).toBe(
      "2026-09-30",
    );
  });

  it("asks about any mating within 38 days of a month without its day", () => {
    expect(matingQuestion(["2026-10-25"], "2026-10-01", sale)).toBe(
      "2026-10-25",
    );
    expect(matingQuestion(["2026-08-24"], "2026-10-01", sale)).toBe(
      "2026-08-24",
    );
    expect(matingQuestion(["2026-08-23"], "2026-10-01", sale)).toBeNull();
  });
});

describe("matingQuestion and kitsAtMost on odd dates (#355)", () => {
  it("asks nothing about a day the month does not have, rather than throw", () => {
    expect(
      matingQuestion(["2025-03-25"], "2025-04-31", "2025-04-31"),
    ).toBeNull();
  });

  it("gives the kits' greatest age from the earliest birth, 26 days after the mating", () => {
    expect(kitsAtMost("2026-10-01", "2026-10-31")).toBe(4);
    expect(kitsAtMost("2026-10-05", "2026-10-31")).toBeNull(); // 26 days: born today at the most
  });
});
